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
};

/**
 * Controlled input that keeps keystrokes local. Parent `value` is only a
 * reset/sync channel (chips, clear, begin-edit) — do not update it per
 * character or the whole board will re-render behind the caret.
 */
export function BoardLocalInput({
  value,
  onLiveValue,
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
