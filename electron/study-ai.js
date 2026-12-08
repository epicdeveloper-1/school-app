const AI_TIMEOUT_MS = 25_000;

function extractJson(text) {
  const trimmed = String(text || "").trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence?.[1]) {
      return JSON.parse(fence[1].trim());
    }
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error("No JSON object found in AI response");
  }
}

function buildPrompt(plan) {
  const payload = {
    planName: plan.name,
    settings: plan.settings,
    subjects: (plan.subjects || []).map((s) => ({
      id: s.id,
      name: s.name,
      examDate: s.examDate,
      resources: (s.resources || []).map((r) => ({
        id: r.id,
        title: r.title,
        hours: r.hours,
        priority: r.priority ?? null,
        hasUrl: Boolean(r.url),
      })),
    })),
  };

  return `You are a study-plan assistant. Given subjects, resources (with estimated hours), exam dates, and settings, suggest a smart study order.

Return ONLY valid JSON (no markdown) with this exact shape:
{
  "resourceOrders": { "<subjectId>": ["<resourceId>", "..."] },
  "priorityTweaks": { "<resourceId>": <1-5> },
  "clarifications": ["up to 3 short clarifying questions if inputs are ambiguous; else empty array"],
  "rationale": "one short sentence on the ordering strategy"
}

Rules:
- Include every resource id exactly once per subject in resourceOrders.
- Prefer fundamentals before advanced, then practice/past papers near exams.
- Lower priority numbers are higher urgency (1 is first). Sooner exams should surface earlier when sensible.
- Keep clarifications brief and optional (max 3). Prefer empty array if clear.
- Be concise. Do not invent resources or subjects.

INPUT:
${JSON.stringify(payload)}`;
}

async function enhanceWithCursor(plan, apiKey) {
  const prompt = buildPrompt(plan);

  const run = async () => {
    const { Agent } = await import("@cursor/sdk");
    const result = await Agent.prompt(prompt, {
      apiKey,
      model: { id: "composer-2.5" },
      tools: [],
      local: { cwd: process.cwd(), settingSources: [] },
    });

    const structured = result?.structuredOutput;
    const text =
      typeof result?.result === "string"
        ? result.result
        : result?.result != null
          ? JSON.stringify(result.result)
          : "";

    if (!structured && !text) {
      throw new Error("Empty AI response");
    }

    const parsed =
      structured && typeof structured === "object"
        ? structured
        : extractJson(text);

    const resourceOrders = {};
    if (parsed.resourceOrders && typeof parsed.resourceOrders === "object") {
      for (const [sid, ids] of Object.entries(parsed.resourceOrders)) {
        if (Array.isArray(ids)) {
          resourceOrders[sid] = ids.filter((x) => typeof x === "string");
        }
      }
    }

    const priorityTweaks = {};
    if (parsed.priorityTweaks && typeof parsed.priorityTweaks === "object") {
      for (const [rid, p] of Object.entries(parsed.priorityTweaks)) {
        if (typeof p === "number" && p >= 1 && p <= 5) {
          priorityTweaks[rid] = Math.round(p);
        }
      }
    }

    const clarifications = Array.isArray(parsed.clarifications)
      ? parsed.clarifications.filter((q) => typeof q === "string").slice(0, 3)
      : [];

    return {
      resourceOrders,
      priorityTweaks,
      clarifications,
      rationale:
        typeof parsed.rationale === "string" && parsed.rationale.trim()
          ? parsed.rationale.trim()
          : "AI ordered resources by fundamentals-first and exam urgency.",
    };
  };

  return await Promise.race([
    run(),
    new Promise((_, reject) =>
      setTimeout(
        () => reject(new Error("AI timed out after 25s")),
        AI_TIMEOUT_MS,
      ),
    ),
  ]);
}

module.exports = {
  enhanceWithCursor,
};
