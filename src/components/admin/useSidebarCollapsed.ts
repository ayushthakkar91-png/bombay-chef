"use client";

import { useSyncExternalStore } from "react";

/** Where the collapsed/expanded choice is remembered, per browser. */
const KEY = "admin_sidebar_collapsed";

/**
 * Whether the admin sidebar is collapsed.
 *
 * This is browser state, not React state: the server has no way to know the
 * answer, and reading localStorage during render would make the first HTML
 * disagree with the first paint. useSyncExternalStore is the supported way
 * to say so — the server and the first client render both get `false`, then
 * React re-renders with the stored value.
 *
 * It also listens for `storage`, so collapsing the menu in one tab collapses
 * it in the others rather than leaving two tills disagreeing.
 */

let listeners: (() => void)[] = [];
const emit = () => { for (const l of listeners) l(); };

function subscribe(listener: () => void): () => void {
  listeners.push(listener);
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) emit(); };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners = listeners.filter((l) => l !== listener);
    window.removeEventListener("storage", onStorage);
  };
}

function getSnapshot(): boolean {
  try {
    return window.localStorage.getItem(KEY) === "1";
  } catch {
    // Private browsing, or site data blocked. Expanded is the safe answer.
    return false;
  }
}

const getServerSnapshot = (): boolean => false;

export function useSidebarCollapsed(): [boolean, () => void] {
  const collapsed = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const toggle = () => {
    try {
      window.localStorage.setItem(KEY, collapsed ? "0" : "1");
    } catch {
      // Nothing to persist to; the menu simply does not remember.
    }
    emit();
  };
  return [collapsed, toggle];
}
