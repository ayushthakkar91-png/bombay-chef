"use client";

import { useActionState, useState } from "react";

import { IDLE } from "@/lib/admin/validation";
import { MIN_REDEEM_PENCE, pointsToPence, penceToPoints } from "@/lib/loyalty/constants";
import { redeemPoints } from "@/app/account/_actions/loyalty";
import { useActionResult } from "@/components/admin/useActionResult";
import { AccountBanner } from "./forms";

/**
 * Points → money off. 1 point = 10p, from £5 in whole pounds. The customer
 * picks an amount they can afford; the server checks it again.
 */
export function UsePoints({ balance }: { balance: number }) {
  const [state, action] = useActionState(redeemPoints, IDLE);
  useActionResult(state);

  const worthPence = pointsToPence(balance);
  const maxPence = Math.floor(worthPence / 100) * 100;
  const options: number[] = [];
  for (let p = MIN_REDEEM_PENCE; p <= maxPence; p += 100) options.push(p);
  const [pence, setPence] = useState<number>(options[0] ?? MIN_REDEEM_PENCE);

  if (options.length === 0) {
    const short = penceToPoints(MIN_REDEEM_PENCE) - balance;
    return (
      <div className="bg-white border border-[#2A211C]/10 p-5">
        <p className="font-sans text-[14px] text-[#2B221D]">Your {balance} points are worth £{(worthPence / 100).toFixed(2)}.</p>
        <p className="font-sans text-[13px] text-[#5A524B] mt-1">You can use points from £5 — {short} more point{short === 1 ? "" : "s"} to go. 1 point = 10p.</p>
      </div>
    );
  }

  return (
    <div className="bg-white border border-[#2A211C]/10 p-5">
      <p className="font-sans text-[14px] text-[#2B221D]">Your {balance} points are worth £{(worthPence / 100).toFixed(2)}. 1 point = 10p.</p>
      <div className="mt-3"><AccountBanner state={state} /></div>
      <form action={action} className="mt-3 flex flex-col sm:flex-row gap-3 sm:items-end">
        <label className="flex-1">
          <span className="block text-[12px] tracking-[0.15em] uppercase font-sans text-[#5A524B] mb-1">Money off</span>
          <select name="pence" value={pence} onChange={(e) => setPence(Number(e.target.value))}
            className="w-full h-[46px] border border-[#2A211C]/20 bg-white px-3 font-sans text-[15px] text-[#2B221D] focus:outline-none focus:border-[#B08A3E]">
            {options.map((p) => <option key={p} value={p}>£{p / 100} off — {penceToPoints(p)} points</option>)}
          </select>
        </label>
        <button type="submit"
          className="inline-flex items-center justify-center h-[46px] px-6 bg-[#2B221D] text-[#F6F2EA] text-[12px] tracking-[0.15em] uppercase font-sans hover:bg-[#B08A3E] transition-colors">
          Get voucher
        </button>
      </form>
      <p className="font-sans text-[12px] text-[#5A524B] mt-3">You get a code to enter at checkout. Valid 60 days, one order.</p>
    </div>
  );
}
