import "server-only";

import { getServiceClient } from "@/lib/supabase/clients";

/**
 * A table's tab: what it has ordered, all evening.
 *
 * Reads only. Every write goes through a Server Action, as the rest of the
 * admin does, so the capability and role checks live in one place.
 */

export type TabLine = {
  id: string;
  itemId: string;
  name: string;
  unitPence: number;
  qty: number;
  modifiers: { id: string; name: string }[];
  notes: string | null;
  /** Null means the kitchen has not seen it, and only then may it change. */
  sentOrderId: string | null;
  sentAt: string | null;
  voidedAt: string | null;
};

export type Tab = {
  id: string;
  locationId: string;
  tableId: string;
  tableName: string;
  seats: number;
  openedAt: string;
  lines: TabLine[];
};

/** One square on the floor map. */
export type FloorTable = {
  id: string;
  name: string;
  seats: number;
  zone: string | null;
  tabId: string | null;
  /** Everything not voided, sent or not. What the table will be asked to pay. */
  totalPence: number;
  /** Lines the kitchen has not been given yet — the waiter still owes a tap. */
  unsentLines: number;
  openedAt: string | null;
};

type ItemRow = {
  id: string; tab_id: string; item_id: string; name: string;
  unit_price_pence: number; qty: number; notes: string | null;
  modifier_ids: string[] | null; modifier_names: string[] | null;
  sent_order_id: string | null; voided_at: string | null; added_at: string;
};

function toLine(r: ItemRow, sentAt: string | null): TabLine {
  const ids = r.modifier_ids ?? [];
  const names = r.modifier_names ?? [];
  return {
    id: r.id,
    itemId: r.item_id,
    name: r.name,
    unitPence: r.unit_price_pence,
    qty: r.qty,
    // Names and ids are written together and in step; zip defensively anyway,
    // because a half-written row should show a dish, not crash the floor.
    modifiers: ids.map((id, i) => ({ id, name: names[i] ?? "" })),
    notes: r.notes,
    sentOrderId: r.sent_order_id,
    sentAt,
    voidedAt: r.voided_at,
  };
}

const lineTotal = (l: { unitPence: number; qty: number; voidedAt: string | null }) =>
  l.voidedAt ? 0 : l.unitPence * l.qty;

/**
 * Every table in the branch, with whatever is open on it.
 *
 * Two queries rather than a join: the tables are the floor and must all show
 * even when nothing is open on them, and a join would drop the empty ones.
 */
export async function getFloor(locationId: string): Promise<FloorTable[] | null> {
  const supabase = getServiceClient();
  if (!supabase) return null;

  const { data: tables, error: tablesError } = await supabase
    .from("tables")
    .select("id, name, seats, zone, sort_order")
    .eq("location_id", locationId)
    .eq("is_active", true)
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });
  if (tablesError) {
    console.error("[dine-in-tabs] could not read the tables", tablesError.message);
    return null;
  }

  const { data: tabs, error: tabsError } = await supabase
    .from("dine_in_tabs")
    .select("id, table_id, opened_at")
    .eq("location_id", locationId)
    .eq("status", "open");
  if (tabsError) {
    console.error("[dine-in-tabs] could not read the open tabs", tabsError.message);
    return null;
  }

  const openTabs = tabs ?? [];
  const byTable = new Map(openTabs.map((t) => [t.table_id as string, t]));

  let items: ItemRow[] = [];
  if (openTabs.length) {
    const { data, error } = await supabase
      .from("dine_in_tab_items")
      .select("id, tab_id, item_id, name, unit_price_pence, qty, notes, modifier_ids, modifier_names, sent_order_id, voided_at, added_at")
      .in("tab_id", openTabs.map((t) => t.id as string));
    if (error) {
      console.error("[dine-in-tabs] could not read the tab lines", error.message);
      return null;
    }
    items = (data ?? []) as ItemRow[];
  }

  return (tables ?? []).map((t) => {
    const tab = byTable.get(t.id as string);
    const mine = tab ? items.filter((i) => i.tab_id === tab.id) : [];
    return {
      id: t.id as string,
      name: t.name as string,
      seats: t.seats as number,
      zone: (t.zone as string | null) ?? null,
      tabId: (tab?.id as string) ?? null,
      totalPence: mine.reduce((s, i) => s + (i.voided_at ? 0 : i.unit_price_pence * i.qty), 0),
      unsentLines: mine.filter((i) => !i.sent_order_id && !i.voided_at).length,
      openedAt: (tab?.opened_at as string) ?? null,
    };
  });
}

/** One tab, with its lines oldest first, and when each round went. */
export async function getTab(tabId: string): Promise<Tab | null> {
  const supabase = getServiceClient();
  if (!supabase) return null;

  const { data: tab, error } = await supabase
    .from("dine_in_tabs")
    .select("id, location_id, table_id, opened_at, status, tables ( name, seats )")
    .eq("id", tabId)
    .maybeSingle();
  if (error) {
    console.error("[dine-in-tabs] could not read the tab", error.message);
    return null;
  }
  if (!tab || tab.status !== "open") return null;

  const { data: rows, error: itemsError } = await supabase
    .from("dine_in_tab_items")
    .select("id, tab_id, item_id, name, unit_price_pence, qty, notes, modifier_ids, modifier_names, sent_order_id, voided_at, added_at")
    .eq("tab_id", tabId)
    .order("added_at", { ascending: true });
  if (itemsError) {
    console.error("[dine-in-tabs] could not read the tab lines", itemsError.message);
    return null;
  }

  // When each round went to the kitchen, so the screen can group by round
  // rather than showing a flat list the waiter has to decode.
  const orderIds = [...new Set((rows ?? []).map((r) => r.sent_order_id).filter(Boolean))] as string[];
  const sentAt = new Map<string, string>();
  if (orderIds.length) {
    const { data: orders } = await supabase
      .from("orders")
      .select("id, placed_at")
      .in("id", orderIds);
    for (const o of orders ?? []) if (o.placed_at) sentAt.set(o.id as string, o.placed_at as string);
  }

  const table = tab.tables as unknown as { name: string; seats: number } | null;
  return {
    id: tab.id as string,
    locationId: tab.location_id as string,
    tableId: tab.table_id as string,
    tableName: table?.name ?? "Table",
    seats: table?.seats ?? 0,
    openedAt: tab.opened_at as string,
    lines: (rows as ItemRow[] ?? []).map((r) => toLine(r, r.sent_order_id ? sentAt.get(r.sent_order_id) ?? null : null)),
  };
}

/** What the table pays: everything not voided. */
export function tabTotalPence(lines: TabLine[]): number {
  return lines.reduce((s, l) => s + lineTotal(l), 0);
}
