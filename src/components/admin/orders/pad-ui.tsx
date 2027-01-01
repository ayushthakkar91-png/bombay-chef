"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";

/**
 * The pad's shared furniture.
 *
 * Lifted out of DineInPad when the table-tab screens arrived. Two screens
 * drawing the same bottom sheet and the same 48px stepper from two copies is
 * how a tablet ends up with two slightly different hit targets for the same
 * gesture, which on a dark floor is a mis-tap.
 */

/** A send whose outcome we never learned, and what it was sent with. */
export type Attempt = { sig: string; table: string; items: number };

export function CourseTab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`shrink-0 whitespace-nowrap rounded-lg px-4 py-3 text-base font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass ${
        active ? "bg-text text-on-dark" : "border border-sand bg-surface text-body hover:bg-sand/50"
      }`}
    >
      {children}
    </button>
  );
}

export function StepButton({ children, onClick, label, disabled }: { children: React.ReactNode; onClick: () => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="flex h-12 w-12 items-center justify-center rounded-lg text-body transition-colors hover:bg-sand/60 hover:text-text active:bg-sand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  );
}

/**
 * A sheet off the bottom edge. Native <dialog> rather than a positioned div:
 * it gets the top layer (so nothing clips it), a focus trap and Escape for
 * free, which a hand-rolled overlay has to earn one bug at a time.
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    else if (!open && d.open) d.close();
  }, [open]);

  // The backdrop colour is literal rather than a token: ::backdrop only
  // inherits custom properties on newer engines, and a tablet on an older one
  // would get no dim behind the sheet at all.
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label={title}
      className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[88vh] w-full max-w-none overflow-y-auto rounded-t-2xl border-t border-sand bg-surface p-0 text-text backdrop:bg-[rgba(43,36,29,0.5)]"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-sand bg-surface px-4 py-3 md:px-6">
        <h2 className="font-serif text-2xl leading-tight text-text">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="flex h-12 w-12 items-center justify-center rounded-lg text-body transition-colors hover:bg-sand/60 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
        >
          <X className="h-6 w-6" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

/**
 * The one dead end neither pad can resolve on its own: a round that was sent
 * once with no reply. Only a human looking at Live orders knows whether the
 * kitchen has it, so the screen says exactly that and offers the one honest
 * way out rather than guessing on the waiter's behalf.
 */
export function StrandedNotice({
  attempt,
  byEdit,
  sending,
  canSend,
  onFound,
  onSendAnyway,
  foundLabel = "It is there — clear for the next table",
  className,
}: {
  attempt: Attempt;
  byEdit: boolean;
  sending: boolean;
  canSend: boolean;
  onFound: () => void;
  onSendAnyway: () => void;
  /** What "it is there" does differs by screen; the claim it makes does not. */
  foundLabel?: string;
  className?: string;
}) {
  const action = "flex-1 rounded-lg border border-brass/60 px-4 py-3.5 text-center font-medium transition-colors hover:bg-brass/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass disabled:cursor-not-allowed disabled:opacity-50";
  return (
    <div role="alert" className={`rounded-lg border border-brass/50 bg-brass/10 px-4 py-3 text-sm text-[#6b5418] ${className ?? ""}`}>
      <p>
        <strong className="font-semibold">Table {attempt.table}</strong> — {attempt.items} item
        {attempt.items === 1 ? "" : "s"} — was sent and no reply came back.{" "}
        {byEdit
          ? "The order has changed since, so sending again could hand back that attempt’s number while these dishes never reach the kitchen."
          : "Sending it again was refused, which can mean it is already with the kitchen."}
      </p>
      <p className="mt-1">
        Open{" "}
        <a href="/admin/orders/live" target="_blank" rel="noopener" className="font-medium underline underline-offset-2">
          Live orders
        </a>{" "}
        and look for table {attempt.table}.
      </p>
      {/* One tap, one whole outcome. Each button is a claim about what the
          waiter has just seen, and does everything that claim implies. */}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <button type="button" onClick={onFound} disabled={sending} className={action}>
          {foundLabel}
        </button>
        <button type="button" onClick={onSendAnyway} disabled={sending || !canSend} className={action}>
          {sending ? "Sending…" : "It is not there — send it now"}
        </button>
      </div>
    </div>
  );
}
