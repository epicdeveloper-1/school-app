import type { KeyboardEvent } from "react";
import {
  BoxTag,
  TagChipUndo,
  applyTagChipFromSpace,
  normalizeTaskTags,
  undoTagChip,
} from "@/lib/box-tags";

export type TagChipUndoState = TagChipUndo & { key: string };

/**
 * Space converts a trailing tag name into a tag chip; Backspace undoes.
 * Returns true when the event was handled.
 */
type TagChipTextField = HTMLInputElement | HTMLTextAreaElement;

export function handleTagChipKey(
  e: KeyboardEvent<TagChipTextField>,
  opts: {
    key: string;
    value: string;
    tags: BoxTag[];
    undoRef: { current: TagChipUndoState | null };
    onChange: (next: { value: string; tags: BoxTag[] }) => void;
    selectedTagIndex?: number | null;
    onSelectTag?: (index: number | null) => void;
  },
): boolean {
  const {
    value,
    tags,
    undoRef,
    onChange,
    selectedTagIndex = null,
    onSelectTag,
  } = opts;
  const input = e.currentTarget;
  const start = input.selectionStart ?? value.length;
  const end = input.selectionEnd ?? start;

  if (e.key === " " && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (start !== end) {
      undoRef.current = null;
      onSelectTag?.(null);
      return false;
    }
    const applied = applyTagChipFromSpace(value, start, tags);
    if (!applied) {
      undoRef.current = null;
      return false;
    }
    e.preventDefault();
    onChange({ value: applied.value, tags: applied.tags });
    undoRef.current = { ...applied.undo, key: opts.key };
    onSelectTag?.(null);
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(applied.cursor, applied.cursor);
    });
    return true;
  }

  if (e.key === "Backspace" && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const undo = undoRef.current;
    if (undo && undo.key === opts.key) {
      e.preventDefault();
      undoRef.current = null;
      onSelectTag?.(null);
      const restored = undoTagChip(value, undo);
      onChange({ value: restored.value, tags: restored.tags });
      requestAnimationFrame(() => {
        input.focus();
        input.setSelectionRange(restored.cursor, restored.cursor);
      });
      return true;
    }

    if (start === end) {
      if (
        selectedTagIndex != null &&
        selectedTagIndex >= 0 &&
        selectedTagIndex < tags.length
      ) {
        e.preventDefault();
        const nextTags = normalizeTaskTags(
          tags.filter((_, i) => i !== selectedTagIndex),
        );
        onChange({ value, tags: nextTags });
        onSelectTag?.(null);
        return true;
      }
      if (
        tags.length > 0 &&
        (value.length === 0 || start === 0)
      ) {
        e.preventDefault();
        const nextTags = normalizeTaskTags(tags.slice(0, -1));
        onChange({ value, tags: nextTags });
        onSelectTag?.(null);
        return true;
      }
    }
    return false;
  }

  if (e.key.length === 1 || e.key === "Delete" || e.key === "Enter") {
    undoRef.current = null;
    onSelectTag?.(null);
  }
  return false;
}