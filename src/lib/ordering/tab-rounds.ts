import { createHash } from "node:crypto";

/**
 * Sending a round from a table's tab, in the parts that are pure arithmetic.
 *
 * Both of these exist because two waiters will have the same table open on
 * two tablets, and neither tablet can be trusted to know what the other just
 * did. Keeping them here rather than inside the Server Action means the
 * reasoning can be tested without a database.
 */

/**
 * The key a round IS, rather than a key a tablet happened to mint.
 *
 * With a key minted per tablet, two waiters tapping Send on the same table
 * produce two keys that can never collide, so `orders` accepts both: two
 * kitchen tickets, the food cooked twice, two totals in the reports against
 * a tab that counts it once, and a till that will not reconcile.
 *
 * Derived from the tab and the exact set of lines going out, both tablets
 * produce the same key and the unique index on `orders.idempotency_key`
 * does what it is there for. A retry is then safe by construction too: the
 * same dishes hash to the same key, so tapping Send again after a lost reply
 * can only hand back the order that already exists.
 *
 * Shaped like a UUID on purpose. `validateDineInOrder` accepts only hex and
 * dashes, and a key it rejects would turn every send into "please reload".
 */
export function roundKey(tabId: string, lineIds: string[]): string {
  // Sorted, because "the same dishes" must not depend on the order the two
  // tablets happened to read them in.
  const d = createHash("sha256").update(`${tabId}|${[...lineIds].sort().join(",")}`).digest("hex");
  return `${d.slice(0, 8)}-${d.slice(8, 12)}-${d.slice(12, 16)}-${d.slice(16, 20)}-${d.slice(20, 32)}`;
}

/**
 * Which lines a round meant to stamp and genuinely did not.
 *
 * Stamping fewer rows than intended is not automatically a failure: the
 * other tablet sending the same round lands on the SAME order, and whichever
 * got there first stamped those rows with exactly this order id. Only a line
 * that ended up somewhere else — or nowhere — is lost, and a lost line is a
 * dish the next round cooks again and the bill charges twice.
 *
 * `recheck` is what the database said about the lines the update did not
 * return. A line missing from it entirely counts as loose: it was not found,
 * so nothing proves it was stamped.
 */
export function looseAfterStamp(
  intended: string[],
  stamped: string[],
  recheck: { id: string; sentOrderId: string | null }[],
  orderId: string,
): string[] {
  const done = new Set(stamped);
  for (const row of recheck) {
    if (row.sentOrderId === orderId) done.add(row.id);
  }
  return intended.filter((id) => !done.has(id));
}
