import { OPTIONAL_NAVIGATION_ENTRIES } from "@t3tools/client-runtime/navigation-entries";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "./useLocalStorage";

const HiddenNavigationEntries = Schema.Array(Schema.Literals(OPTIONAL_NAVIGATION_ENTRIES));
export const DEFAULT_HIDDEN_NAVIGATION_ENTRIES: typeof HiddenNavigationEntries.Type = [
  "pullRequests",
  "issues",
];

export function isDefaultHiddenNavigationEntries(
  entries: typeof HiddenNavigationEntries.Type,
): boolean {
  return (
    entries.length === DEFAULT_HIDDEN_NAVIGATION_ENTRIES.length &&
    DEFAULT_HIDDEN_NAVIGATION_ENTRIES.every((entry) => entries.includes(entry))
  );
}

export function useHiddenNavigationEntries() {
  return useLocalStorage(
    "t3code.hiddenNavigationEntries",
    DEFAULT_HIDDEN_NAVIGATION_ENTRIES,
    HiddenNavigationEntries,
  );
}
