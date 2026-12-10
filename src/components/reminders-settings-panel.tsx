"use client";

import { useEffect, useState } from "react";
import { HelperText } from "@/components/helper-text";
import {
  DEFAULT_REMINDERS_GROUP_BY_TAG,
  loadRemindersGroupByTag,
  saveRemindersGroupByTag,
} from "@/lib/reminders-display";

export function RemindersSettingsPanel() {
  const [groupByTag, setGroupByTag] = useState(DEFAULT_REMINDERS_GROUP_BY_TAG);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void loadRemindersGroupByTag().then((value) => {
      if (cancelled) return;
      setGroupByTag(value);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function onChange(next: boolean) {
    setGroupByTag(next);
    await saveRemindersGroupByTag(next);
  }

  return (
    <section className="rounded-xl border border-border/70 bg-card/90 px-4 py-4">
      <h2 className="font-heading text-lg font-semibold text-ink">Reminders</h2>
      <HelperText className="mt-0.5 text-sm text-muted-foreground">
        How open reminders are organized on the reminders page.
      </HelperText>
      <label className="mt-3 flex cursor-pointer gap-2.5 rounded-lg border border-border/60 bg-white/70 px-3 py-2.5 has-[:checked]:border-seafoam/50 has-[:checked]:bg-seafoam/5">
        <input
          type="checkbox"
          checked={groupByTag}
          disabled={!ready}
          onChange={(e) => void onChange(e.target.checked)}
          className="mt-1 size-3.5 shrink-0 accent-seafoam"
        />
        <span className="min-w-0">
          <span className="block text-sm font-medium text-ink">
            Group by tag
          </span>
          <span className="mt-0.5 block text-xs text-muted-foreground">
            Collapsible sections by course or lifestyle tag. Newest/oldest order
            is set on the reminders page; within each group, reminders follow
            that order.
          </span>
        </span>
      </label>
    </section>
  );
}