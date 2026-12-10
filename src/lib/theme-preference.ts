import { readStorage, writeStorage } from "./storage";

export const THEME_PREFERENCE_KEY = "theme-preference-v1";

export type ThemePreference = "light" | "dark";

export const DEFAULT_THEME_PREFERENCE: ThemePreference = "light";

const listeners = new Set<(value: ThemePreference) => void>();

export function parseThemePreference(raw: string | null): ThemePreference {
  return raw === "dark" ? "dark" : "light";
}

export function themePreferenceIsDark(value: ThemePreference): boolean {
  return value === "dark";
}

export function applyThemeToDocument(value: ThemePreference): void {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle(
    "dark",
    themePreferenceIsDark(value),
  );
}

export function subscribeThemePreference(
  listener: (value: ThemePreference) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function loadThemePreference(): Promise<ThemePreference> {
  const raw = await readStorage(THEME_PREFERENCE_KEY);
  return parseThemePreference(raw);
}

/** Reload preference from disk after a cloud pull and notify subscribers. */
export async function reloadThemePreferenceFromDisk(): Promise<ThemePreference> {
  const value = await loadThemePreference();
  applyThemeToDocument(value);
  for (const listener of listeners) listener(value);
  return value;
}

export async function saveThemePreference(
  value: ThemePreference,
): Promise<void> {
  await writeStorage(THEME_PREFERENCE_KEY, value);
  applyThemeToDocument(value);
  for (const listener of listeners) listener(value);
}