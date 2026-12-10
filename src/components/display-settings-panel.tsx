"use client";

import { useEffect, useState } from "react";
import {
  DEFAULT_HIDE_HELPER_DESCRIPTIONS,
  loadHideHelperDescriptions,
  saveHideHelperDescriptions,
} from "@/lib/hide-helper-descriptions";
import {
  DEFAULT_THEME_PREFERENCE,
  loadThemePreference,
  saveThemePreference,
  themePreferenceIsDark,
  type ThemePreference,
} from "@/lib/theme-preference";

export function DisplaySettingsPanel() {
  const [hideHelpers, setHideHelpers] = useState(
    DEFAULT_HIDE_HELPER_DESCRIPTIONS,
  );
  const [darkMode, setDarkMode] = useState(
    themePreferenceIsDark(DEFAULT_THEME_PREFERENCE),
  );
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([loadHideHelperDescriptions(), loadThemePreference()]).then(
      ([helpers, theme]) => {
        if (cancelled) return;
        setHideHelpers(helpers);
        setDarkMode(themePreferenceIsDark(theme));
        setReady(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  async function onHideHelpersChange(next: boolean) {
    setHideHelpers(next);
    await saveHideHelperDescriptions(next);
  }

  async function onDarkModeChange(next: boolean) {
    setDarkMode(next);
    const theme: ThemePreference = next ? "dark" : "light";
    await saveThemePreference(theme);
  }

  const optionClassName =
    "mt-3 flex cursor-pointer gap-2.5 rounded-lg border border-border/60 bg-card/70 px-3 py-2.5 has-[:checked]:border-seafoam/50 has-[:checked]:bg-seafoam/5";

  return (
    <section className="rounded-xl border border-border/70 bg-card/90 px-4 py-4">
      <h2 className="font-heading text-lg font-semibold text-ink">Display</h2>
      <p className="mt-0.5 text-sm text-muted-foreground">
        Less on-screen copy once you already know how things work.
      </p>
      <label className={optionClassName}>
        <input
          type="checkbox"
          checked={darkMode}
          disabled={!ready}
          onChange={(e) => void onDarkModeChange(e.target.checked)}
          className="mt-1 size-3.5 shrink-0 accent-seafoam"
        />
        <span className="min-w-0">
          <span className="block text-sm font-medium text-ink">Dark mode</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">
            Deep seafoam background with the same accents as light mode. Syncs
            when signed in.
          </span>
        </span>
      </label>
      <label className={optionClassName}>
        <input
          type="checkbox"
          checked={hideHelpers}
          disabled={!ready}
          onChange={(e) => void onHideHelpersChange(e.target.checked)}
          className="mt-1 size-3.5 shrink-0 accent-seafoam"
        />
        <span className="min-w-0">
          <span className="block text-sm font-medium text-ink">
            Hide helper descriptions
          </span>
          <span className="mt-0.5 block text-xs text-muted-foreground">
            Hides subtitle tips under titles and labels (strategy blurb, “pick a
            tag…”, settings intros, and similar).
          </span>
        </span>
      </label>
    </section>
  );
}