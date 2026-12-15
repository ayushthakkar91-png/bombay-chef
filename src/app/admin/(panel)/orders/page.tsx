import { redirect } from "next/navigation";

/**
 * Orders is two screens, not a hub in front of them.
 *
 * This used to be a landing page of cards pointing at five others, which
 * is a click spent on a decision nobody wanted to make: during service you
 * want the live queue, and otherwise you want to search. Both are one tab
 * away from each other, so this sends you straight to the live queue.
 */
export default async function OrdersIndexPage({
  searchParams,
}: {
  searchParams: Promise<{ loc?: string }>;
}) {
  const { loc } = await searchParams;
  redirect(loc ? `/admin/orders/live?loc=${encodeURIComponent(loc)}` : "/admin/orders/live");
}
