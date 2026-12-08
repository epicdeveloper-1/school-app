"use client";

import { useEffect, useState } from "react";
import {
  DEFAULT_HIDE_HELPER_DESCRIPTIONS,
  loadHideHelperDescriptions,
  saveHideHelperDescriptions,
} from "@/lib/hide-helper-descriptions";

export function DisplaySettingsPanel() {
  const [hideHelpers, setHideHelpers] = useState(
    DEFAULT_HIDE_HELPER_DESCRIPTIONS,
  );
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void loadHideHelperDescriptions().then((value) => {
      if (cancelled) return;
      setHideHelpers(value);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function onChange(next: boolean) {
    setHideHelpers(next);
    await saveHideHelperDescriptions(next);
  }

  return (
    <section className="rounded-xl border border-border/70 bg-card/90 px-4 py-4">
      <h2 className="font-heading text-lg font-semibold text-ink">Display</h2>
      <p className="mt-0.5 text-sm text-muted-foreground">
        Less on-screen copy once you already know how things work.
      </p>
      <label className="mt-3 flex cursor-pointer gap-2.5 rounded-lg border border-border/60 bg-white/70 px-3 py-2.5 has-[:checked]:border-seafoam/50 has-[:checked]:bg-seafoam/5">
        <input
          type="checkbox"
          checked={hideHelpers}
          disabled={!ready}
          onChange={(e) => void onChange(e.target.checked)}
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
