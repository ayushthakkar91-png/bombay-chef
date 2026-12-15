import Link from "next/link";
import { ArrowRight, ToggleRight } from "lucide-react";

import { getStaffContext, can } from "@/lib/auth/dal";
import { listCategories, listItems, listAllergens } from "@/lib/repositories/admin-menu";
import { PageHeader } from "@/components/admin/ui";
import { MenuBoard } from "@/components/admin/menu/MenuBoard";

export default async function MenuPage() {
  const [ctx, categories, items, allergens] = await Promise.all([
    getStaffContext(),
    listCategories(),
    listItems(),
    listAllergens(),
  ]);

  const isManager = ctx ? can(ctx, "restaurant_manager") : false;

  // Without the rank to change the menu, this page is a set of links to the
  // one screen that is still useful: turning dishes on and off per branch.
  if (!isManager) {
    return (
      <>
        <PageHeader title="Menu" description={`${items.length} dishes across ${categories.length} sections.`} />
        <Link
          href="/admin/menu/availability"
          className="group flex items-center justify-between gap-4 rounded-lg border border-sand bg-surface p-5 transition-colors hover:border-brass/50 hover:bg-bg/30 sm:max-w-md"
        >
          <span className="flex items-center gap-3">
            <ToggleRight className="h-6 w-6 shrink-0 text-brass" strokeWidth={1.5} />
            <span>
              <span className="block font-medium text-text">Branch availability</span>
              <span className="block text-sm text-body">Turn dishes on or off for your branch</span>
            </span>
          </span>
          <ArrowRight className="h-4 w-4 shrink-0 text-body transition-transform group-hover:translate-x-0.5 group-hover:text-primary" aria-hidden />
        </Link>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Menu"
        description="Every section and the dishes in it. Edit a dish, or the section it sits in, from the row."
        actions={
          <Link
            href="/admin/menu/availability"
            className="inline-flex items-center gap-1.5 rounded-md border border-sand bg-surface px-3 py-2 text-sm text-text transition-colors hover:bg-bg/40"
          >
            <ToggleRight className="h-4 w-4" aria-hidden /> Branch availability
          </Link>
        }
      />
      <MenuBoard items={items} categories={categories} allergens={allergens} />
    </>
  );
}
