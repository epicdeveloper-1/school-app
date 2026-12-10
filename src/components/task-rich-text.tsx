"use client";

import { ExternalLink } from "lucide-react";
import { parseTaskLinks } from "@/lib/task-links";

type TaskRichTextProps = {
  text: string;
  dimmed?: boolean;
  className?: string;
  /** Read-only board: show a link icon instead of the label text. */
  compactLinks?: boolean;
};

/** Renders task body text with markdown `[label](url)` as clickable links. */
export function TaskRichText({
  text,
  dimmed,
  className,
  compactLinks,
}: TaskRichTextProps) {
  const segments = parseTaskLinks(text);
  let visible = 0;
  return (
    <span
      className={
        className ??
        (dimmed ? "text-muted-foreground" : "text-foreground")
      }
    >
      {segments.map((seg, i) => {
        const start = visible;
        visible += seg.type === "link" ? seg.label.length : seg.text.length;
        return seg.type === "link" ? (
          <a
            key={i}
            href={seg.href}
            target="_blank"
            rel="noopener noreferrer"
            data-vis-start={start}
            aria-label={seg.label}
            title={seg.label}
            className={
              compactLinks
                ? "mx-0.5 inline-flex shrink-0 align-middle text-seafoam no-underline hover:opacity-80"
                : "underline decoration-seafoam/50 underline-offset-2 hover:decoration-seafoam"
            }
            onClick={(e) => {
              e.stopPropagation();
              const open = window.weeklyStrategy?.openExternal;
              if (!open || !/^https?:\/\//i.test(seg.href)) return;
              e.preventDefault();
              void open(seg.href);
            }}
          >
            {compactLinks ? (
              <ExternalLink className="size-3.5" aria-hidden />
            ) : (
              seg.label
            )}
          </a>
        ) : (
          <span key={i} data-vis-start={start}>
            {seg.text}
          </span>
        );
      })}
    </span>
  );
}
