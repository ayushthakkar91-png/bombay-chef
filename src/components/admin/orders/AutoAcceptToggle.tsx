"use client";

import { useState, useTransition } from "react";
import { Zap } from "lucide-react";

import { setAutoAcceptOrders } from "@/app/admin/_actions/ordering";

/**
 * Accept paid orders without anyone pressing Accept.
 *
 * It sits at the top of the live queue because that is the screen the
 * button it replaces lives on, and because the queue looks completely
 * different depending on which way this is set: an inbox to work through,
 * or a list of food to cook.
 *
 * Only a manager can change it. It is saved immediately rather than behind
 * a Save, since it is one switch and the result is visible underneath.
 */
export function AutoAcceptToggle({
  locationId,
  initialAutoAccept,
  canManage,
}: {
  locationId: string;
  initialAutoAccept: boolean;
  canManage: boolean;
}) {
  const [on, setOn] = useState(initialAutoAccept);
  const [pending, start] = useTransition();
  const [note, setNote] = useState<string | null>(null);

  const toggle = () => {
    const next = !on;
    // Move the switch straight away; put it back if the save is refused.
    setOn(next);
    setNote(null);
    start(async () => {
      const r = await setAutoAcceptOrders(locationId, next);
      if (!r.ok) {
        setOn(!next);
        setNote(r.error ?? "Couldn't save");
      }
    });
  };

  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-sand bg-surface px-5 py-3.5">
      <Zap className={`h-5 w-5 shrink-0 ${on ? "text-[#3a6b2e]" : "text-body/50"}`} strokeWidth={1.75} aria-hidden />

      <div className="min-w-0 flex-1">
        <p className="font-medium text-text">Accept orders automatically</p>
        <p className="text-sm text-body">
          {on
            ? "Paid orders go straight to the kitchen. Nobody has to press Accept."
            : "Every paid order waits for somebody to press Accept."}
        </p>
        {note && <p className="mt-1 text-sm text-[#8a2208]">{note}</p>}
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="Accept orders automatically"
        onClick={toggle}
        disabled={!canManage || pending}
        title={canManage ? undefined : "Only a manager can change this"}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
          on ? "bg-[#3a6b2e]" : "bg-sand"
        }`}
      >
        <span
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-surface shadow transition-all ${on ? "left-[1.375rem]" : "left-0.5"}`}
        />
      </button>
    </div>
  );
}
