/**
 * Edited-entry pairing. memplane recognizes its own entries by hash, so an agent editing one in place looks like
 * "ours removed + theirs added". When the two are similar enough, treat it as an edit of the same fact.
 */

const tokens = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

/** Token Jaccard similarity in [0, 1]. Two empty texts score 0 (nothing to compare). */
export function jaccard(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size === 0 && tb.size === 0) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return shared / (ta.size + tb.size - shared);
}

export const PAIR_THRESHOLD = 0.6;

/**
 * Pair removed entries (fact id + the text we projected) with added entries, one to one, best score first.
 * Only pairs scoring strictly above `threshold` are returned.
 */
export function pairEdits(
  removed: { id: string; text: string }[],
  added: string[],
  threshold = PAIR_THRESHOLD,
): { id: string; text: string }[] {
  const scored: { id: string; text: string; score: number }[] = [];
  for (const r of removed)
    for (const a of added) {
      const score = jaccard(r.text, a);
      if (score > threshold) scored.push({ id: r.id, text: a, score });
    }
  scored.sort((x, y) => y.score - x.score);
  const usedIds = new Set<string>();
  const usedTexts = new Set<string>();
  const out: { id: string; text: string }[] = [];
  for (const s of scored) {
    if (usedIds.has(s.id) || usedTexts.has(s.text)) continue;
    usedIds.add(s.id);
    usedTexts.add(s.text);
    out.push({ id: s.id, text: s.text });
  }
  return out;
}
