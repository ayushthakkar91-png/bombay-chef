import "server-only";

import { getServiceClient } from "@/lib/supabase/clients";
import type { Fulfilment } from "./constants";
import type { CartLineInput } from "./types";
import { freeDeliveryApplies } from "./delivery-tiers";
import { resolveModifier, type ModifierRow } from "./modifierRecovery";

/**
 * Server-authoritative cart pricing. Clients send only item ids, modifier ids,
 * quantities and notes; every price is recomputed here from the database so a
 * tampered client can never change what is charged. Used by checkout and the
 * cart summary. Runs with the service client (public/guest ordering).
 */

export type PricedLine = {
  itemId: string;
  name: string;
  unitPence: number;
  qty: number;
  modifiers: { id: string; name: string; pricePence: number }[];
  lineTotalPence: number;
  notes?: string;
};

export type PriceResult =
  | {
      ok: true;
      locationId: string;
      fulfilment: Fulfilment;
      lines: PricedLine[];
      subtotalPence: number;
      discountPence: number;
      deliveryFeePence: number;
      totalPence: number;
      prepTimeMin: number;
      etaMin: number;
      minOrderPence: number;
      promoApplied: string | null;
      promoId: string | null;
    }
  | { ok: false; error: string };

const MAX_QTY = 50;

type LocationConfig = {
  id: string;
  delivery_enabled: boolean;
  collection_enabled: boolean;
  delivery_fee_pence: number;
  min_order_pence: number;
  prep_time_min: number;
  delivery_time_min: number;
  free_delivery_over_pence: number | null;
};

export async function priceCart(
  locationId: string,
  fulfilment: Fulfilment,
  lines: CartLineInput[],
  promoCode?: string | null,
  customerId?: string | null,
  /** Distance-tiered delivery fee (pence) resolved from the postcode by
   *  checkDelivery. When provided (delivery to a served postcode), it replaces
   *  the flat delivery_fee_pence; falls back to the flat fee otherwise. */
  deliveryFeePenceOverride?: number | null,
  /** Staff are taking the order at the table, so the website's own on/off
   *  switches do not apply. Safe because those switches only say what the
   *  public may order online; a seated guest is already here, and every check
   *  on the dishes themselves still runs. Only pass it from a staff-gated
   *  Server Action, never with a value that came from the browser. */
  takenOnPremises = false,
): Promise<PriceResult> {
  const supabase = getServiceClient();
  if (!supabase) return { ok: false, error: "Ordering is temporarily unavailable." };
  if (!lines.length) return { ok: false, error: "Your basket is empty." };

  const { data: loc } = await supabase
    .from("locations")
    .select("id, delivery_enabled, collection_enabled, delivery_fee_pence, min_order_pence, prep_time_min, delivery_time_min, free_delivery_over_pence")
    .eq("id", locationId)
    .eq("is_active", true)
    .maybeSingle();
  if (!loc) return { ok: false, error: "That location isn't available." };
  const config = loc as LocationConfig;

  if (fulfilment === "delivery" && !config.delivery_enabled) return { ok: false, error: "Delivery isn't available here." };
  if (fulfilment === "collection" && !config.collection_enabled && !takenOnPremises) return { ok: false, error: "Collection isn't available here." };

  const itemIds = [...new Set(lines.map((l) => l.itemId))];
  const modifierIds = [...new Set(lines.flatMap((l) => l.modifierIds))];

  // Options do not hang off the dish directly: menu_items -> item_modifier_groups
  // -> item_modifiers. So the groups come first, and the options are fetched by
  // group. (item_modifiers has no item_id column; filtering on one silently
  // returned NOTHING and failed every line that had an option.)
  const [{ data: items, error: itemsError }, { data: overrides }, { data: groups, error: groupsError }] = await Promise.all([
    supabase.from("menu_items").select("id, name, price_pence, is_available").in("id", itemIds),
    supabase.from("location_menu_items").select("item_id, is_available, price_pence_override").eq("location_id", locationId).in("item_id", itemIds),
    modifierIds.length
      ? supabase.from("item_modifier_groups").select("id, item_id").in("item_id", itemIds)
      : Promise.resolve({ data: [] as { id: string; item_id: string }[], error: null }),
  ]);

  // A query that fails returns data: null, which reads exactly like "the menu
  // has nothing" — and the customer is then told their option is unavailable
  // when in truth we never looked. That is how a column name that did not
  // exist went unnoticed for days. A broken query now says so, and is kept out
  // of the menu's mouth.
  if (itemsError || groupsError) {
    console.error("[pricing] menu lookup failed", { itemsError, groupsError });
    return { ok: false, error: "Ordering is temporarily unavailable." };
  }

  // Every option belonging to the dishes being ordered, not only the ids the
  // browser sent — a dead id can only be recovered by name if the names are
  // here to match against. A handful of rows per dish.
  const groupRows = (groups ?? []) as { id: string; item_id: string }[];
  const dishOfGroup = new Map(groupRows.map((g) => [g.id, g.item_id]));
  let mods: ModifierRow[] = [];
  if (groupRows.length) {
    const { data: optionRows, error: optionsError } = await supabase
      .from("item_modifiers")
      .select("id, group_id, name, price_delta_pence, is_available")
      .in("group_id", groupRows.map((g) => g.id));
    if (optionsError) {
      console.error("[pricing] option lookup failed", optionsError);
      return { ok: false, error: "Ordering is temporarily unavailable." };
    }
    mods = ((optionRows ?? []) as { id: string; group_id: string; name: string; price_delta_pence: number | null; is_available: boolean | null }[])
      // Flattened to carry the dish, so the rest of the function (and the
      // recovery) can reason about "options of THIS dish" in one place.
      .map((o) => ({ id: o.id, item_id: dishOfGroup.get(o.group_id) ?? "", name: o.name, price_delta_pence: o.price_delta_pence, is_available: o.is_available }));
  }

  const itemMap = new Map((items ?? []).map((i) => [i.id as string, i]));
  const overrideMap = new Map((overrides ?? []).map((o) => [o.item_id as string, o]));

  const priced: PricedLine[] = [];
  for (const line of lines) {
    const item = itemMap.get(line.itemId);
    if (!item) return { ok: false, error: "An item in your basket is no longer available." };

    const override = overrideMap.get(line.itemId);
    const available = item.is_available !== false && (override?.is_available ?? true) !== false;
    if (!available) return { ok: false, error: `“${item.name}” is no longer available.` };

    const basePence = (override?.price_pence_override as number | null) ?? (item.price_pence as number | null);
    if (basePence == null) return { ok: false, error: `“${item.name}” can't be ordered online yet.` };

    const qty = Math.max(1, Math.min(MAX_QTY, Math.trunc(line.qty)));
    const chosen: { id: string; name: string; pricePence: number }[] = [];

    for (let i = 0; i < line.modifierIds.length; i++) {
      // The id first; by name on this dish if the id is gone (see
      // modifierRecovery.ts). The customer did not rebuild the menu and must
      // not be stopped from ordering by it — and this is the last line of
      // defence, so it cannot depend on the browser having repaired itself.
      const m = resolveModifier(mods, line.itemId, line.modifierIds[i], line.modifierNames?.[i]);
      if (!m) {
        // Genuinely withdrawn. Say which dish — "a selected option is no
        // longer available" with five dishes on screen tells nobody anything.
        return { ok: false, error: `“${item.name}”: one of the options you chose isn’t available any more. Please remove it and add it again.` };
      }
      chosen.push({ id: m.id, name: m.name, pricePence: m.price_delta_pence ?? 0 });
    }

    const unitPence = basePence + chosen.reduce((s, m) => s + m.pricePence, 0);
    priced.push({
      itemId: line.itemId,
      name: item.name as string,
      unitPence,
      qty,
      modifiers: chosen,
      lineTotalPence: unitPence * qty,
      notes: line.notes?.slice(0, 200),
    });
  }

  const subtotalPence = priced.reduce((s, l) => s + l.lineTotalPence, 0);

  if (fulfilment === "delivery" && subtotalPence < config.min_order_pence) {
    return { ok: false, error: `The minimum delivery order is £${(config.min_order_pence / 100).toFixed(2)}.` };
  }

  let deliveryFeePence = fulfilment === "delivery" ? (deliveryFeePenceOverride ?? config.delivery_fee_pence) : 0;
  // Free delivery once the subtotal reaches the branch's threshold (if set).
  if (fulfilment === "delivery" && freeDeliveryApplies(subtotalPence, config.free_delivery_over_pence)) {
    deliveryFeePence = 0;
  }

  // Promo
  let discountPence = 0;
  let promoApplied: string | null = null;
  let promoId: string | null = null;
  if (promoCode?.trim()) {
    const result = await applyPromo(promoCode.trim(), subtotalPence, deliveryFeePence, locationId, customerId ?? null);
    if (result.error) return { ok: false, error: result.error };
    discountPence = result.discountPence;
    if (result.freesDelivery) deliveryFeePence = 0;
    promoApplied = result.code;
    promoId = result.promoId;
  }

  const totalPence = Math.max(0, subtotalPence - discountPence + deliveryFeePence);
  const etaMin = fulfilment === "delivery" ? config.prep_time_min + config.delivery_time_min : config.prep_time_min;

  return {
    ok: true,
    locationId,
    fulfilment,
    lines: priced,
    subtotalPence,
    discountPence,
    deliveryFeePence,
    totalPence,
    prepTimeMin: config.prep_time_min,
    etaMin,
    minOrderPence: config.min_order_pence,
    promoApplied,
    promoId,
  };
}

type PromoResult = { discountPence: number; freesDelivery: boolean; code: string | null; promoId: string | null; error?: string };

async function applyPromo(
  code: string,
  subtotalPence: number,
  deliveryFeePence: number,
  locationId: string,
  customerId: string | null,
): Promise<PromoResult> {
  const supabase = getServiceClient();
  if (!supabase) return { discountPence: 0, freesDelivery: false, code: null, promoId: null };

  // Exact, case-insensitive match. Codes are stored/entered uppercase, so
  // uppercasing the input lets us use .eq (not .ilike): a raw user string in an
  // ilike pattern would let `_`/`%` act as wildcards and match codes the user
  // shouldn't be able to guess. .eq treats the input as a literal.
  const { data: promo } = await supabase
    .from("promo_codes")
    .select("id, code, kind, value, min_spend_pence, global_limit, used_count, location_id, customer_id, starts_at, ends_at, is_active")
    .eq("code", code.toUpperCase())
    .maybeSingle();

  const invalid: PromoResult = { discountPence: 0, freesDelivery: false, code: null, promoId: null, error: "That promo code isn't valid." };
  if (!promo || !promo.is_active) return invalid;

  // F4: a personal voucher (customer_id set) is usable ONLY by its owner. Guests
  // (customerId null) can never redeem a personal code. Returning the generic
  // "isn't valid" message avoids leaking which codes are personal.
  if (promo.customer_id && promo.customer_id !== customerId) return invalid;

  const now = Date.now();
  const fail = (error: string): PromoResult => ({ discountPence: 0, freesDelivery: false, code: null, promoId: null, error });
  if (promo.starts_at && new Date(promo.starts_at as string).getTime() > now) return fail("That promo code isn't active yet.");
  if (promo.ends_at && new Date(promo.ends_at as string).getTime() < now) return fail("That promo code has expired.");
  if (promo.location_id && promo.location_id !== locationId) return fail("That code isn't valid for this location.");
  if (promo.global_limit != null && (promo.used_count as number) >= (promo.global_limit as number)) return fail("That promo code has been fully redeemed.");
  if (subtotalPence < (promo.min_spend_pence as number)) {
    return fail(`Spend at least £${((promo.min_spend_pence as number) / 100).toFixed(2)} to use this code.`);
  }

  const promoId = promo.id as string;
  const kind = promo.kind as string;
  const value = promo.value as number;
  if (kind === "free_delivery") return { discountPence: 0, freesDelivery: true, code: promo.code as string, promoId };
  if (kind === "percent") return { discountPence: Math.min(subtotalPence, Math.round((subtotalPence * value) / 100)), freesDelivery: false, code: promo.code as string, promoId };
  // fixed
  return { discountPence: Math.min(subtotalPence, value), freesDelivery: false, code: promo.code as string, promoId };
}
