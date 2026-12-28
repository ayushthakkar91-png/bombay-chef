import { requireCapability } from "@/lib/auth/dal";

/**
 * Section guard for /admin/reservations.
 *
 * A layout rather than a check in each page: it covers every page beneath it,
 * including ones added later, and a page that forgets the check is the whole
 * failure this feature exists to prevent. The rank checks inside each page
 * still run — this only narrows, never widens.
 */
export default async function Layout({ children }: { children: React.ReactNode }) {
  await requireCapability("reservations");
  return <>{children}</>;
}
