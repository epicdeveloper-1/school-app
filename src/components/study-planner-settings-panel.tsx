"use client";

import { useEffect, useState } from "react";
import { HelperText } from "@/components/helper-text";
import { studyPlannerApi } from "@/lib/study-planner/client-api";
import type { AppSettings } from "@/lib/study-planner/types";

export function StudyPlannerSettingsPanel() {
  const [appSettings, setAppSettings] = useState<AppSettings>({
    cursorApiKeySet: false,
  });
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [desktopAi, setDesktopAi] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setDesktopAi(Boolean(window.weeklyStrategy?.studyGetSettings));
    let cancelled = false;
    void studyPlannerApi.getSettings().then((settings) => {
      if (cancelled) return;
      setAppSettings(settings);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function saveApiKey() {
    setBusy(true);
    setStatus(null);
    try {
      const settings = await studyPlannerApi.setApiKey(
        apiKeyDraft.trim() || null,
      );
      setAppSettings(settings);
      setApiKeyDraft("");
      setStatus(settings.cursorApiKeySet ? "API key saved." : "API key cleared.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Could not save API key");
    } finally {
      setBusy(false);
    }
  }

  async function clearApiKey() {
    setBusy(true);
    setStatus(null);
    try {
      const settings = await studyPlannerApi.setApiKey(null);
      setAppSettings(settings);
      setStatus("API key cleared.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Could not clear API key");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-border/70 bg-card/90 px-4 py-4">
      <h2 className="font-heading text-lg font-semibold text-ink">
        Study Planner
      </h2>
      <HelperText className="mt-0.5 text-sm text-muted-foreground">
        Optional Cursor API key for “Generate with AI”. Uses your Cursor
        subscription usage. Key stays encrypted on this device
        {desktopAi ? "" : " (desktop app required)"}.
      </HelperText>

      <label className="mt-3 block text-xs font-medium text-muted-foreground">
        Cursor API key
        <input
          type="password"
          className="mt-1 h-9 w-full max-w-md rounded-lg border border-input bg-white px-2 text-sm text-ink disabled:opacity-60"
          placeholder={
            appSettings.cursorApiKeySet
              ? "•••••••• (saved — paste to replace)"
              : "cursor_..."
          }
          value={apiKeyDraft}
          onChange={(e) => setApiKeyDraft(e.target.value)}
          disabled={!desktopAi || busy}
        />
      </label>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="inline-flex h-9 items-center justify-center rounded-lg bg-ink px-3 text-sm font-medium text-primary-foreground transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          onClick={() => void saveApiKey()}
          disabled={!desktopAi || busy || !apiKeyDraft.trim()}
        >
          Save key
        </button>
        {appSettings.cursorApiKeySet && (
          <button
            type="button"
            className="inline-flex h-9 items-center justify-center rounded-lg border border-red-200 bg-red-50 px-3 text-sm font-medium text-red-800 transition-colors hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => void clearApiKey()}
            disabled={!desktopAi || busy}
          >
            Clear key
          </button>
        )}
        <span className="text-sm text-muted-foreground">
          {!desktopAi
            ? "Open the desktop app to manage the API key"
            : appSettings.cursorApiKeySet
              ? "Key on file"
              : "No key set — rules-only generate still works"}
        </span>
      </div>

      {status && (
        <p className="mt-2 text-sm text-ink" role="status">
          {status}
        </p>
      )}
    </section>
  );
}
