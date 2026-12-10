"use client";

import { useEffect } from "react";
import {
  applyThemeToDocument,
  loadThemePreference,
  reloadThemePreferenceFromDisk,
  subscribeThemePreference,
} from "@/lib/theme-preference";
import { DATA_SYNC_EVENT } from "@/lib/tag-data-sync";

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    let cancelled = false;
    void loadThemePreference().then((value) => {
      if (cancelled) return;
      applyThemeToDocument(value);
    });

    const unsubTheme = subscribeThemePreference(applyThemeToDocument);

    function onDataSynced() {
      void reloadThemePreferenceFromDisk();
    }
    window.addEventListener(DATA_SYNC_EVENT, onDataSynced);

    return () => {
      cancelled = true;
      unsubTheme();
      window.removeEventListener(DATA_SYNC_EVENT, onDataSynced);
    };
  }, []);

  return children;
}