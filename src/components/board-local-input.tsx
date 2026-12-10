"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";
import { Input } from "@/components/ui/input";

type BoardLocalInputProps = Omit<
  ComponentProps<typeof Input>,
  "value" | "onChange"
> & {
  value: string;
  /** Called on every keystroke without requiring the parent to re-render. */
  onLiveValue: (value: string) => void;
  /**
   * Bump after an external clear/reset when `value` may be unchanged
   * (e.g. parent stayed "" while keystrokes were local-only).
   */
  syncNonce?: number;
};

/**
 * Controlled input that keeps keystrokes local. Parent `value` is only a
 * reset/sync channel (chips, clear, begin-edit) — do not update it per
 * character or the whole board will re-render behind the caret.
 */
export function BoardLocalInput({
  value,
  onLiveValue,
  syncNonce,
  ...rest
}: BoardLocalInputProps) {
  const [text, setText] = useState(value);
  const textRef = useRef(value);
  const onLiveValueRef = useRef(onLiveValue);
  onLiveValueRef.current = onLiveValue;

  useEffect(() => {
    if (value === textRef.current) return;
    textRef.current = value;
    setText(value);
  }, [value]);

  const prevSyncNonceRef = useRef(syncNonce);
  useEffect(() => {
    if (syncNonce === undefined) return;
    if (prevSyncNonceRef.current === syncNonce) return;
    prevSyncNonceRef.current = syncNonce;
    textRef.current = value;
    setText(value);
    // Force-apply current value when parent bumps syncNonce (value may be unchanged).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncNonce]);

  return (
    <Input
      {...rest}
      value={text}
      onChange={(e) => {
        const next = e.target.value;
        textRef.current = next;
        setText(next);
        onLiveValueRef.current(next);
      }}
    />
  );
}
