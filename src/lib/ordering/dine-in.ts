import type { CartLineInput } from "./types";

export type DineInOrderInput = {
  locationId: string;
  locationSlug: string;
  tableNumber: string;
  lines: CartLineInput[];
  notes?: string;
  idempotencyKey: string;
};

// A ticket prints the table number in a narrow field; anything longer gets cut off.
const MAX_TABLE_LENGTH = 16;

// Same shape as placePhoneOrder's check. This only rejects a malformed or stale
// key; collapsing a double-tap into one order is the lookup on the key in the action.
const IDEMPOTENCY_KEY_RE = /^[0-9a-f-]{20,}$/i;

/** The message to show the waiter, or null when the order may be sent. */
export function validateDineInOrder(input: DineInOrderInput): string | null {
  const table = input.tableNumber.trim();
  if (!table) return "Which table is this for?";
  if (table.length > MAX_TABLE_LENGTH) return "That table number is too long.";
  if (!input.lines.length) return "Nothing on the order yet.";
  if (!IDEMPOTENCY_KEY_RE.test(input.idempotencyKey)) return "Please reload the page and try again.";
  return null;
}
