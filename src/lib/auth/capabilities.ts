/**
 * What one staff login is allowed to open, section by section.
 *
 * The role ladder (staff → super admin) answers "how senior are they", and
 * answers it as a single number: everything at rank 3 comes together. So the
 * only way to let somebody send a campaign was to make them a restaurant
 * manager, which also handed them sales takings, customer records, gift cards
 * and loyalty. There was no way to pick.
 *
 * Capabilities cut the other way — across the panel rather than up it. A login
 * may hold "marketing" without holding "reports".
 *
 * They NARROW a role, never widen it. A staff member ticked for Reports still
 * fails the rank check on the reports pages, because the database enforces the
 * ladder too and the app must not pretend otherwise. Think of the role as the
 * ceiling and the ticks as which rooms below it are unlocked.
 *
 * A login with NO rows keeps exactly the access its role always gave. That is
 * what every existing account has, so this feature changes nobody until
 * somebody is ticked.
 */

export const CAPABILITIES = [
  "orders",
  "kitchen",
  "activity",
  "reservations",
  "marketing",
  "reports",
  "customers",
  "menu",
  "inventory",
  "locations",
  "staff",
  "enquiries",
] as const;

export type Capability = (typeof CAPABILITIES)[number];

const CAP = new Set<string>(CAPABILITIES);

/** Is this one of the known capabilities? Guards anything read from a form. */
export function isCapability(s: string): s is Capability {
  return CAP.has(s);
}

export const CAPABILITY_LABEL: Record<Capability, string> = {
  orders: "Orders & phone orders",
  kitchen: "Kitchen screen",
  activity: "Activity & logs",
  reservations: "Reservations",
  marketing: "Marketing, campaigns & messaging",
  reports: "Reports, sales & insights",
  customers: "Customers, loyalty & gift cards",
  menu: "Menu",
  inventory: "Inventory & suppliers",
  locations: "Locations, hours & delivery",
  staff: "Staff, shifts & leave",
  enquiries: "Enquiries",
};

/** A line of help under each tick, so nobody has to guess what it opens. */
export const CAPABILITY_HINT: Record<Capability, string> = {
  orders: "Live orders, order history and taking an order over the phone.",
  kitchen: "The kitchen screen and its tickets.",
  activity: "What happened and when — the audit log.",
  reservations: "Bookings, tables and opening times for them.",
  marketing: "Campaigns, segments, promotions, the offers popup, SMS and WhatsApp.",
  reports: "Takings, sales reports and AI insights. This is the money.",
  customers: "Customer records, loyalty accounts and gift cards.",
  menu: "Dishes, categories, prices and options.",
  inventory: "Stock, waste, suppliers and purchasing.",
  locations: "Branch details, ordering hours, special dates and delivery charges.",
  staff: "Staff accounts, roles, shifts and leave.",
  enquiries: "Messages sent through the website contact form.",
};

/**
 * Which capability a panel path belongs to, longest prefix first.
 *
 * Ordered explicitly rather than sorted at runtime: "/admin/reports/loyalty"
 * has to land on reports before the shorter "/admin/reports" is even reached,
 * and a rule whose correctness depends on sort stability is a rule nobody can
 * check by reading it.
 */
const PATH_RULES: { prefix: string; capability: Capability }[] = [
  { prefix: "/admin/orders", capability: "orders" },
  { prefix: "/admin/kitchen", capability: "kitchen" },
  { prefix: "/admin/activity", capability: "activity" },
  { prefix: "/admin/reservations", capability: "reservations" },
  { prefix: "/admin/marketing", capability: "marketing" },
  { prefix: "/admin/messaging", capability: "marketing" },
  { prefix: "/admin/reports", capability: "reports" },
  { prefix: "/admin/insights", capability: "reports" },
  { prefix: "/admin/customers", capability: "customers" },
  { prefix: "/admin/giftcards", capability: "customers" },
  { prefix: "/admin/loyalty", capability: "customers" },
  { prefix: "/admin/menu", capability: "menu" },
  { prefix: "/admin/inventory", capability: "inventory" },
  { prefix: "/admin/locations", capability: "locations" },
  { prefix: "/admin/staff", capability: "staff" },
  { prefix: "/admin/enquiries", capability: "enquiries" },
];

/**
 * The capability a path needs, or null for one that everybody keeps.
 *
 * The dashboard, the daily-service screen and the account pages are not
 * ticked: a login that can open nothing at all would be a trap, with no page
 * to land on and no way back.
 */
export function capabilityForPath(pathname: string): Capability | null {
  for (const r of PATH_RULES) {
    if (pathname === r.prefix || pathname.startsWith(`${r.prefix}/`)) return r.capability;
  }
  return null;
}

/**
 * Does this login hold `capability`?
 *
 * `granted` is what the staff_permissions table holds for them. An empty list
 * means nobody has ever ticked anything for this account, which has to keep
 * meaning "whatever the role allows" — otherwise turning the feature on would
 * lock every existing manager out of the panel at once.
 */
export function holdsCapability(granted: Capability[], capability: Capability): boolean {
  if (granted.length === 0) return true;
  return granted.includes(capability);
}
