"use client";

import { useId, useState } from "react";

/**
 * An optional tip for the delivery driver.
 *
 * Nothing is selected when the page loads, so the total the customer was
 * quoted is the total they are asked to pay. Adding a tip takes one tap;
 * removing it takes the same tap again. There is no guilt copy, no "no
 * tip" button to decline out loud, and no default to notice and undo —
 * those are the patterns that cost checkouts, and this one is here to be
 * easy to ignore.
 *
 * Collection orders never see it: there is no driver.
 */

const PRESETS_PENCE = [100, 200, 300];
const MAX_TIP_PENCE = 5000;

const money = (pence: number) => `£${(pence / 100).toFixed(pence % 100 === 0 ? 0 : 2)}`;

export function DriverTip({
  valuePence,
  onChange,
}: {
  valuePence: number;
  onChange: (pence: number) => void;
}) {
  const [customOpen, setCustomOpen] = useState(false);
  const [customText, setCustomText] = useState("");
  const [customError, setCustomError] = useState<string | null>(null);
  const customId = useId();

  const isPreset = PRESETS_PENCE.includes(valuePence);

  const choosePreset = (pence: number) => {
    setCustomOpen(false);
    setCustomError(null);
    // Tapping the chosen amount again clears it, so there is no need for a
    // separate "no thanks" to press.
    onChange(valuePence === pence ? 0 : pence);
  };

  const openCustom = () => {
    setCustomOpen(true);
    if (isPreset) onChange(0);
  };

  const commitCustom = (raw: string) => {
    setCustomText(raw);
    const trimmed = raw.trim();
    if (trimmed === "") {
      setCustomError(null);
      onChange(0);
      return;
    }
    const pounds = Number(trimmed.replace(/^£/, ""));
    if (!Number.isFinite(pounds) || pounds < 0) {
      setCustomError("Enter an amount like 4.50.");
      onChange(0);
      return;
    }
    const pence = Math.round(pounds * 100);
    if (pence > MAX_TIP_PENCE) {
      setCustomError(`The most you can tip here is ${money(MAX_TIP_PENCE)}.`);
      onChange(0);
      return;
    }
    setCustomError(null);
    onChange(pence);
  };

  return (
    <section className="mt-5 border-t border-[#2A211C]/10 pt-5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-serif text-[18px] text-[#2B221D]">Tip your driver</h3>
        <span className="font-sans text-[12px] text-[#5A524B]">Optional</span>
      </div>

      <div className="mt-3 grid grid-cols-4 gap-2">
        {PRESETS_PENCE.map((pence) => {
          const selected = valuePence === pence && !customOpen;
          return (
            <button
              key={pence}
              type="button"
              onClick={() => choosePreset(pence)}
              aria-pressed={selected}
              className={`h-[48px] border font-sans text-[14px] transition-colors duration-200 ${
                selected
                  ? "border-[#5D0925] bg-[#5D0925]/5 text-[#5D0925]"
                  : "border-[#2A211C]/20 text-[#5A524B] hover:border-[#5D0925]/40"
              }`}
            >
              {money(pence)}
            </button>
          );
        })}
        <button
          type="button"
          onClick={openCustom}
          aria-pressed={customOpen}
          aria-expanded={customOpen}
          aria-controls={customId}
          className={`h-[48px] border font-sans text-[13px] transition-colors duration-200 ${
            customOpen
              ? "border-[#5D0925] bg-[#5D0925]/5 text-[#5D0925]"
              : "border-[#2A211C]/20 text-[#5A524B] hover:border-[#5D0925]/40"
          }`}
        >
          Other
        </button>
      </div>

      {customOpen && (
        <div id={customId} className="mt-3">
          <label htmlFor={`${customId}-input`} className="block font-sans text-[13px] text-[#5A524B]">
            Tip amount
          </label>
          <div className="mt-1.5 flex items-center border border-[#2A211C]/20 bg-white focus-within:border-[#5D0925]">
            <span aria-hidden className="pl-3 font-sans text-[15px] text-[#5A524B]">£</span>
            <input
              id={`${customId}-input`}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={customText}
              onChange={(e) => commitCustom(e.target.value)}
              placeholder="4.50"
              aria-invalid={customError ? true : undefined}
              aria-describedby={customError ? `${customId}-error` : undefined}
              className="h-[48px] w-full bg-transparent px-2 font-sans text-[15px] text-[#2B221D] placeholder:text-[#5A524B]/60 focus:outline-none"
            />
          </div>
          {customError && (
            <p id={`${customId}-error`} role="alert" className="mt-1.5 font-sans text-[13px] text-[#5D0925]">
              {customError}
            </p>
          )}
        </div>
      )}

      {/* Only speaks once there is something to say. An empty line reserved
          for a tip the customer has not left is a nudge. */}
      {valuePence > 0 && (
        <p className="mt-3 font-sans text-[13px] text-[#5A524B]">
          <span className="text-[#2B221D]">{money(valuePence)}</span> added for your driver.{" "}
          <button
            type="button"
            onClick={() => { setCustomOpen(false); setCustomText(""); setCustomError(null); onChange(0); }}
            className="underline underline-offset-2 transition-colors hover:text-[#5D0925]"
          >
            Remove
          </button>
        </p>
      )}
    </section>
  );
}
