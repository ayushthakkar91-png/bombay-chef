import { readFileSync, readdirSync } from "node:fs";
import { describe, it, expect } from "vitest";

/**
 * Every admin Server Action checks a capability.
 *
 * Hiding a link is not a permission check. The refund button was hidden for a
 * week while the action behind it stayed open to anyone who could craft the
 * request, and this test exists so that cannot happen again quietly: a new
 * action with no capability check fails here rather than in production.
 *
 * The exceptions are listed by name, each with the reason, so adding one is a
 * deliberate edit somebody has to justify in review.
 */
const UNGATED: Record<string, string> = {
  login: "Signing in — there is no staff context to check yet.",
  logout: "Signing out must never be refused.",
  getNotifications: "The header bell. Reads the activity feed under the caller's own RLS.",
  uploadImage: "Stores a file and returns its URL. Reads no business data, and both the menu and marketing screens use it.",
};

const DIR = "src/app/admin/_actions";

function actionsIn(file: string): { name: string; guarded: boolean }[] {
  const lines = readFileSync(`${DIR}/${file}`, "utf8").split(/\r?\n/);
  const out: { name: string; guarded: boolean }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^export async function ([A-Za-z0-9_]+)/.exec(lines[i]);
    if (!m) continue;
    // The whole function, up to the next top-level export.
    let end = lines.length;
    for (let j = i + 1; j < lines.length; j++) {
      if (/^export (async )?function /.test(lines[j])) { end = j; break; }
    }
    const body = lines.slice(i, end).join("\n");
    out.push({ name: m[1], guarded: /requireCapability\(|hasCapability\(/.test(body) });
  }
  return out;
}

describe("admin Server Actions are capability-checked", () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith(".ts"));

  it("finds the action files", () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it("leaves no action unguarded except the listed exceptions", () => {
    const unguarded: string[] = [];
    for (const f of files) {
      for (const a of actionsIn(f)) {
        if (!a.guarded && !(a.name in UNGATED)) unguarded.push(`${f}: ${a.name}`);
      }
    }
    expect(unguarded).toEqual([]);
  });

  it("keeps the exception list honest — every name on it still exists", () => {
    const all = new Set(files.flatMap((f) => actionsIn(f).map((a) => a.name)));
    for (const name of Object.keys(UNGATED)) expect(all.has(name)).toBe(true);
  });
});
