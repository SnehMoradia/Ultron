import type { MemoryCategory, MemoryItem } from "./types";

const CATEGORY_BASE_WEIGHT: Record<MemoryCategory, number> = {
  identity: 45,
  goal: 32,
  preference: 28,
  task: 24,
  person: 18,
  watchlist: 16,
  meeting: 12,
};

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((token) => token.length >= 2)
  );
}

/**
 * Selects the most relevant memories for a given user message using pinned status,
 * category priority, keyword overlap, and recency.
 */
export function selectRelevantMemories(
  memories: MemoryItem[],
  query: string,
  limit = 24
): MemoryItem[] {
  if (!memories.length) return [];

  const queryTokens = tokenize(query);
  const now = Date.now();

  const scored = memories.map((mem) => {
    let score = CATEGORY_BASE_WEIGHT[mem.category] ?? 10;
    if (mem.pinned) score += 100;

    const memTokens = tokenize(mem.content);
    let overlap = 0;
    for (const token of queryTokens) {
      if (memTokens.has(token)) overlap += 1;
    }
    score += overlap * 26;

    // Slight recency boost (up to +15 within last 7 days)
    const ageMs = Math.max(0, now - new Date(mem.updatedAt).getTime());
    const ageDays = ageMs / (1000 * 60 * 60 * 24);
    score += Math.max(0, 15 - ageDays * 2);

    return { mem, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((item) => item.mem);
}

/**
 * Formats memories concisely for injection into Gemini system context.
 */
export function formatMemoriesForPrompt(memories: MemoryItem[]): string {
  if (!memories.length) {
    return "No saved facts about Boss yet.";
  }

  return memories
    .map(
      (m) =>
        `- [${m.category.toUpperCase()}${m.pinned ? " | PINNED" : ""}] ${m.content}`
    )
    .join("\n");
}
