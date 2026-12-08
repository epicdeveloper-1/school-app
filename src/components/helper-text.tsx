"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  DEFAULT_HIDE_HELPER_DESCRIPTIONS,
  loadHideHelperDescriptions,
  subscribeHideHelperDescriptions,
} from "@/lib/hide-helper-descriptions";

/** Live preference: hide instructional subtitle blurbs when true. */
export function useHideHelperDescriptions(): boolean {
  const [hide, setHide] = useState(DEFAULT_HIDE_HELPER_DESCRIPTIONS);

  useEffect(() => {
    let cancelled = false;
    void loadHideHelperDescriptions().then((value) => {
      if (!cancelled) setHide(value);
    });
    const unsub = subscribeHideHelperDescriptions(setHide);
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  return hide;
}

/** Renders instructional copy unless the user hid helper descriptions. */
export function HelperText({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const hide = useHideHelperDescriptions();
  if (hide) return null;
  return <p className={className}>{children}</p>;
}
