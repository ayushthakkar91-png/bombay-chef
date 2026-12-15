"use client";

import { useMemo, useState } from "react";
import { Flame, FolderPlus, Pencil, Plus, Search, Star, Trash2 } from "lucide-react";

import type { AdminItem, AdminCategory, Allergen } from "@/lib/repositories/admin-menu";
import { formatPence } from "@/lib/admin/validation";
import { Modal } from "../Modal";
import { Button, EmptyState, Select, TextInput } from "../primitives";
import { ItemForm, RowAvailability, SPICE } from "./ItemForm";
import { CategoryForm } from "./CategoryForm";

/**
 * The whole menu on one screen: each category, then the dishes under it.
 *
 * The admin used to split this across a Categories table and a Dishes
 * table, so seeing what a section actually contains meant filtering one
 * list by the other. A menu is read section by section — that is what a
 * menu IS — and this reads the same way, with the price where the eye
 * already goes and edit and delete on the row itself.
 */

type Group = { category: AdminCategory; items: AdminItem[] };

export function MenuBoard({
  items,
  categories,
  allergens,
}: {
  items: AdminItem[];
  categories: AdminCategory[];
  allergens: Allergen[];
}) {
  const [query, setQuery] = useState("");
  const [onlyUnavailable, setOnlyUnavailable] = useState("");
  const [addItemTo, setAddItemTo] = useState<string | null>(null);
  const [addCategory, setAddCategory] = useState(false);
  const [editingItem, setEditingItem] = useState<AdminItem | null>(null);
  const [editingCategory, setEditingCategory] = useState<AdminCategory | null>(null);

  const groups: Group[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = (i: AdminItem) =>
      (q === "" || i.name.toLowerCase().includes(q)) &&
      (onlyUnavailable === "" || (onlyUnavailable === "off" ? !i.isAvailable : i.isAvailable));
    const byCategory = new Map<string, AdminItem[]>();
    for (const i of items) {
      if (!match(i)) continue;
      const list = byCategory.get(i.categoryId) ?? [];
      list.push(i);
      byCategory.set(i.categoryId, list);
    }
    for (const list of byCategory.values()) {
      list.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
    }
    return [...categories]
      .sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title))
      .map((category) => ({ category, items: byCategory.get(category.id) ?? [] }));
  }, [items, categories, query, onlyUnavailable]);

  const filtering = query.trim() !== "" || onlyUnavailable !== "";
  const shown = groups.reduce((n, g) => n + g.items.length, 0);
  // While filtering, a section with no match is noise rather than structure.
  const visible = filtering ? groups.filter((g) => g.items.length > 0) : groups;

  if (categories.length === 0) {
    return (
      <>
        <EmptyState
          title="No categories yet"
          description="A menu is built from sections — Starters, Tandoor, Curries. Add one, then put dishes in it."
          action={<Button onClick={() => setAddCategory(true)}><FolderPlus className="h-4 w-4" /> Add the first category</Button>}
        />
        <Modal open={addCategory} onClose={() => setAddCategory(false)} title="New category">
          <CategoryForm mode="create" onDone={() => setAddCategory(false)} />
        </Modal>
      </>
    );
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-body/60" aria-hidden />
          <TextInput
            placeholder="Search dishes…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-56 pl-8"
            aria-label="Search dishes"
          />
        </div>
        <Select
          value={onlyUnavailable}
          onChange={(e) => setOnlyUnavailable(e.target.value)}
          aria-label="Filter by availability"
          className="w-40"
        >
          <option value="">All dishes</option>
          <option value="on">Available</option>
          <option value="off">Unavailable</option>
        </Select>
        <span className="text-sm text-body tabular-nums">
          {filtering ? `${shown} of ${items.length}` : `${items.length} dishes`}
        </span>
        <div className="ml-auto flex gap-2">
          <Button variant="secondary" onClick={() => setAddCategory(true)}>
            <FolderPlus className="h-4 w-4" /> New category
          </Button>
          <Button onClick={() => setAddItemTo(categories[0].id)}>
            <Plus className="h-4 w-4" /> New dish
          </Button>
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState title="No matches" description="Try a different search, or clear the availability filter." />
      ) : (
        <div className="flex flex-col gap-4">
          {visible.map(({ category, items: dishes }) => (
            <section key={category.id} className="overflow-hidden rounded-lg border border-sand bg-surface">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-sand bg-brass/8 px-4 py-2.5">
                <h2 className="font-medium text-text">{category.title}</h2>
                <span className="text-xs text-body tabular-nums">
                  {dishes.length} {dishes.length === 1 ? "dish" : "dishes"}
                </span>
                <div className="ml-auto flex items-center gap-1">
                  <Button variant="ghost" onClick={() => setAddItemTo(category.id)} aria-label={`Add a dish to ${category.title}`}>
                    <Plus className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" onClick={() => setEditingCategory(category)} aria-label={`Edit ${category.title}`}>
                    <Pencil className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              {dishes.length === 0 ? (
                <p className="px-4 py-5 text-sm text-body">
                  Nothing in this section yet.{" "}
                  <button type="button" onClick={() => setAddItemTo(category.id)} className="font-medium text-primary underline underline-offset-2">
                    Add a dish
                  </button>
                  .
                </p>
              ) : (
                <ul className="divide-y divide-sand">
                  {dishes.map((item) => (
                    <li
                      key={item.id}
                      className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 transition-colors hover:bg-bg/40 ${
                        item.isAvailable ? "" : "bg-bg/30"
                      }`}
                    >
                      <span className={`flex min-w-0 flex-1 items-center gap-2 ${item.isAvailable ? "text-text" : "text-body line-through decoration-body/40"}`}>
                        <span className="truncate font-medium">{item.name}</span>
                        {item.isSignature && <Star className="h-3.5 w-3.5 shrink-0 fill-brass text-brass" aria-label="Signature dish" />}
                        {item.spiceLevel ? (
                          <span className="flex shrink-0 items-center text-primary" aria-label={`Spice: ${SPICE[item.spiceLevel]}`}>
                            {Array.from({ length: item.spiceLevel }).map((_, i) => (
                              <Flame key={i} className="h-3.5 w-3.5" aria-hidden />
                            ))}
                          </span>
                        ) : null}
                      </span>

                      <span className="shrink-0 tabular-nums text-text">
                        {item.pricePence != null ? formatPence(item.pricePence) : item.price || "—"}
                      </span>

                      <span className="flex shrink-0 items-center gap-1">
                        <RowAvailability item={item} />
                        <Button variant="ghost" onClick={() => setEditingItem(item)} aria-label={`Edit ${item.name}`}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}

      {/* Deleting a dish lives inside its edit form, where the name and the
          price are on screen to confirm it is the right one. */}
      <p className="mt-4 flex items-center gap-1.5 text-xs text-body">
        <Trash2 className="h-3.5 w-3.5" aria-hidden />
        To remove a dish or a section, open it and use Delete.
      </p>

      <Modal open={addItemTo !== null} onClose={() => setAddItemTo(null)} title="New dish">
        {addItemTo && (
          <ItemForm
            key={addItemTo}
            mode="create"
            categories={categories}
            allergens={allergens}
            defaultCategoryId={addItemTo}
            onDone={() => setAddItemTo(null)}
          />
        )}
      </Modal>

      <Modal
        open={editingItem !== null}
        onClose={() => setEditingItem(null)}
        title={editingItem ? `Edit “${editingItem.name}”` : "Edit dish"}
      >
        {editingItem && (
          <ItemForm
            key={editingItem.id}
            mode="edit"
            item={editingItem}
            categories={categories}
            allergens={allergens}
            onDone={() => setEditingItem(null)}
          />
        )}
      </Modal>

      <Modal open={addCategory} onClose={() => setAddCategory(false)} title="New category">
        <CategoryForm mode="create" onDone={() => setAddCategory(false)} />
      </Modal>

      <Modal
        open={editingCategory !== null}
        onClose={() => setEditingCategory(null)}
        title={editingCategory ? `Edit “${editingCategory.title}”` : "Edit category"}
      >
        {editingCategory && (
          <CategoryForm key={editingCategory.id} mode="edit" category={editingCategory} onDone={() => setEditingCategory(null)} />
        )}
      </Modal>
    </>
  );
}
