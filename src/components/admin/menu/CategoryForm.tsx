"use client";

import { useActionState } from "react";

import type { AdminCategory } from "@/lib/repositories/admin-menu";
import { IDLE } from "@/lib/admin/validation";
import { createCategory, updateCategory, deleteCategory } from "@/app/admin/_actions/categories";
import { useActionResult } from "../useActionResult";
import { Badge, Banner, Button, Field, SubmitButton, TextInput } from "../primitives";

/**
 * The category form and its delete button, shared by the Categories table
 * and the menu board so a category is edited the same way from either.
 */

export function CategoryForm({
  mode,
  category,
  onDone,
}: {
  mode: "create" | "edit";
  category?: AdminCategory;
  onDone: () => void;
}) {
  const action = mode === "create" ? createCategory : updateCategory;
  const [state, formAction] = useActionState(action, IDLE);
  useActionResult(state, onDone);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <Banner state={state} />

      {mode === "edit" && <input type="hidden" name="id" value={category!.id} />}

      <Field
        label="Slug"
        htmlFor="id"
        required={mode === "create"}
        error={state.errors?.id}
        hint={mode === "create" ? "Used in the menu anchor link. Can't be changed later." : undefined}
      >
        {mode === "create" ? (
          <TextInput id="id" name="id" placeholder="small-plates" defaultValue={state.values?.id} />
        ) : (
          <Badge>{category!.id}</Badge>
        )}
      </Field>

      <Field label="Display title" htmlFor="title" required error={state.errors?.title}>
        <TextInput
          id="title"
          name="title"
          placeholder="SMALL PLATES"
          defaultValue={state.values?.title ?? category?.title}
        />
      </Field>

      <Field label="Sort order" htmlFor="sortOrder" hint="Lower numbers appear first.">
        <TextInput
          id="sortOrder"
          name="sortOrder"
          type="number"
          inputMode="numeric"
          defaultValue={state.values?.sortOrder ?? category?.sortOrder ?? 0}
        />
      </Field>

      <div className="mt-1 flex items-center justify-between gap-3">
        {mode === "edit" ? <DeleteCategoryButton category={category!} onDone={onDone} /> : <span />}
        <div className="flex gap-2">
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <SubmitButton>{mode === "create" ? "Add category" : "Save changes"}</SubmitButton>
        </div>
      </div>
    </form>
  );
}

export function DeleteCategoryButton({ category, onDone }: { category: AdminCategory; onDone: () => void }) {
  const [state, formAction] = useActionState(deleteCategory, IDLE);
  useActionResult(state, onDone);
  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        const msg =
          category.itemCount > 0
            ? `Delete “${category.title}” and its ${category.itemCount} dish(es)? This can't be undone.`
            : `Delete “${category.title}”?`;
        if (!window.confirm(msg)) e.preventDefault();
      }}
    >
      <input type="hidden" name="id" value={category.id} />
      <SubmitButton variant="danger" pendingLabel="Deleting…">Delete</SubmitButton>
    </form>
  );
}
