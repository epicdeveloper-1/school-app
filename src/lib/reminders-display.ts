import type { Reminder } from "./reminders";
import { primaryTagSortKey } from "./box-tags";
import { readStorage, writeStorage } from "./storage";

/** Group open reminders into collapsible sections by primary tag. */
export const REMINDERS_GROUP_BY_TAG_KEY = "reminders-group-by-tag-v1";

export const DEFAULT_REMINDERS_GROUP_BY_TAG = false;

export type RemindersCreatedAtOrder = "newest" | "oldest";

const UNTAGGED_SORT_KEY = "\uffff";
export const REMINDERS_UNTAGGED_GROUP_LABEL = "Other";

const groupByTagListeners = new Set<(value: boolean) => void>();

export function parseRemindersGroupByTag(raw: string | null): boolean {
  if (raw === "1" || raw === "true") return true;
  if (raw === "0" || raw === "false") return false;
  return DEFAULT_REMINDERS_GROUP_BY_TAG;
}

export function subscribeRemindersGroupByTag(
  listener: (value: boolean) => void,
): () => void {
  groupByTagListeners.add(listener);
  return () => {
    groupByTagListeners.delete(listener);
  };
}

export async function loadRemindersGroupByTag(): Promise<boolean> {
  const raw = await readStorage(REMINDERS_GROUP_BY_TAG_KEY);
  return parseRemindersGroupByTag(raw);
}

export async function reloadRemindersGroupByTagFromDisk(): Promise<boolean> {
  const value = await loadRemindersGroupByTag();
  for (const listener of groupByTagListeners) listener(value);
  return value;
}

export async function saveRemindersGroupByTag(value: boolean): Promise<void> {
  await writeStorage(REMINDERS_GROUP_BY_TAG_KEY, value ? "1" : "0");
  for (const listener of groupByTagListeners) listener(value);
}

export function reminderTagGroupLabel(sortKey: string): string {
  return sortKey === UNTAGGED_SORT_KEY
    ? REMINDERS_UNTAGGED_GROUP_LABEL
    : sortKey;
}

export function compareRemindersByCreatedAt(
  a: Reminder,
  b: Reminder,
  order: RemindersCreatedAtOrder,
): number {
  const diff = a.createdAt - b.createdAt;
  return order === "newest" ? -diff : diff;
}

export function sortRemindersByCreatedAt(
  list: readonly Reminder[],
  order: RemindersCreatedAtOrder,
): Reminder[] {
  return [...list].sort((a, b) => compareRemindersByCreatedAt(a, b, order));
}

export type ReminderTagGroup = {
  sortKey: string;
  label: string;
  items: Reminder[];
};

export function groupRemindersByPrimaryTag(
  list: readonly Reminder[],
  order: RemindersCreatedAtOrder,
): ReminderTagGroup[] {
  const byKey = new Map<string, Reminder[]>();
  for (const reminder of list) {
    const key = primaryTagSortKey(reminder.tags);
    const bucket = byKey.get(key);
    if (bucket) bucket.push(reminder);
    else byKey.set(key, [reminder]);
  }
  return [...byKey.keys()]
    .sort((a, b) => a.localeCompare(b))
    .map((sortKey) => ({
      sortKey,
      label: reminderTagGroupLabel(sortKey),
      items: sortRemindersByCreatedAt(byKey.get(sortKey) ?? [], order),
    }));
}