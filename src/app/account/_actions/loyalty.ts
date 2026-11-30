"use server";

import { revalidatePath } from "next/cache";

import { requireCustomer } from "@/lib/auth/customer";
import { redeemReward, redeemPointsForMoney } from "@/lib/loyalty/service";

/** Points → money off. The amount comes from a <select>; the service re-checks it. */
export async function redeemPoints(_p: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await requireCustomer();
  const pence = Number.parseInt(String(form.get("pence") ?? ""), 10);
  if (!Number.isFinite(pence)) return fail("Choose an amount.");
  const res = await redeemPointsForMoney(ctx.userId, pence);
  if (!res.ok) return fail(res.error);
  return ok(`Done — use code ${res.code} at checkout for £${(pence / 100).toFixed(2)} off. It's also saved under your vouchers.`);
}
import { type ActionState, fail, ok, str } from "@/lib/admin/validation";

export async function redeem(_p: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await requireCustomer();
  const rewardId = str(form, "rewardId");
  if (!rewardId) return fail("Missing reward.");

  const res = await redeemReward(ctx.userId, rewardId);
  if (!res.ok) return fail(res.error);

  revalidatePath("/account/rewards");
  return ok(`Redeemed! Use code ${res.code} at checkout. It's saved below too.`);
}
