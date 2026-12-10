export type SubBox = {
  id: string;
  text: string;
  done: boolean;
  /** Estimated duration in minutes for sprint / day timing. */
  estimateMinutes?: number;
};

export function normalizeSubBoxList(raw: unknown): SubBox[] {
  if (!Array.isArray(raw)) return [];
  const out: SubBox[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const value = item as Partial<SubBox>;
    if (typeof value.id !== "string" || value.id.length === 0) continue;
    const estimate =
      typeof value.estimateMinutes === "number" &&
      Number.isFinite(value.estimateMinutes) &&
      value.estimateMinutes > 0
        ? Math.round(value.estimateMinutes)
        : undefined;
    out.push({
      id: value.id,
      text: typeof value.text === "string" ? value.text : "",
      done: Boolean(value.done),
      ...(estimate ? { estimateMinutes: estimate } : {}),
    });
  }
  return out;
}

/** Sum of sub-box estimates; undefined when there are no subs or none have time. */
export function subBoxEstimateSum(subs: SubBox[]): number | undefined {
  if (subs.length === 0) return undefined;
  let sum = 0;
  let any = false;
  for (const sub of subs) {
    if (
      typeof sub.estimateMinutes === "number" &&
      sub.estimateMinutes > 0
    ) {
      sum += sub.estimateMinutes;
      any = true;
    }
  }
  return any ? sum : undefined;
}

/** Minutes still open across incomplete sub-boxes. */
export function subBoxRemainingEstimateSum(subs: SubBox[]): number {
  return subs.reduce(
    (n, sub) => n + (sub.done ? 0 : (sub.estimateMinutes ?? 0)),
    0,
  );
}

export function normalizeSubBoxMap(
  raw: unknown,
): Record<string, SubBox[]> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const next: Record<string, SubBox[]> = {};
  for (const [id, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!id) continue;
    const subs = normalizeSubBoxList(list);
    if (subs.length > 0) next[id] = subs;
  }
  return Object.keys(next).length > 0 ? next : undefined;
}
