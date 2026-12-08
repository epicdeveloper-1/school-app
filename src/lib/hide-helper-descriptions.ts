import { readStorage, writeStorage } from "./storage";

/** When true, hide instructional subtitle blurbs under titles and labels. */
export const HIDE_HELPER_DESCRIPTIONS_KEY = "hide-helper-descriptions-v1";

export const DEFAULT_HIDE_HELPER_DESCRIPTIONS = false;

const listeners = new Set<(value: boolean) => void>();

export function parseHideHelperDescriptions(raw: string | null): boolean {
  return raw === "1" || raw === "true";
}

export function subscribeHideHelperDescriptions(
  listener: (value: boolean) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function loadHideHelperDescriptions(): Promise<boolean> {
  const raw = await readStorage(HIDE_HELPER_DESCRIPTIONS_KEY);
  return parseHideHelperDescriptions(raw);
}

/** Reload preference from disk after a cloud pull and notify subscribers. */
export async function reloadHideHelperDescriptionsFromDisk(): Promise<boolean> {
  const value = await loadHideHelperDescriptions();
  for (const listener of listeners) listener(value);
  return value;
}

export async function saveHideHelperDescriptions(
  value: boolean,
): Promise<void> {
  await writeStorage(HIDE_HELPER_DESCRIPTIONS_KEY, value ? "1" : "0");
  for (const listener of listeners) listener(value);
}
