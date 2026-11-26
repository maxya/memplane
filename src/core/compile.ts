import type { FactState, Priority } from "./ledger.js";
import { PROJECTABLE } from "./policy.js";

export interface Budget {
  unit: "chars" | "lines";
  max: number;
  separator: number; // cost between items, in the same unit
}

export interface Candidate {
  id: string;
  text: string;
  state: FactState;
  /** Path of the fact file relative to facts/, e.g. "profile.md". Used for routing to target roles. */
  file?: string;
  tags?: string[];
}

const PRIORITY: Record<Priority, number> = { pin: 0, high: 1, normal: 2, low: 3 };

export function eligible(c: Candidate, target: string, scopes: string[]): boolean {
  const s = c.state;
  return (
    !s.forgotten &&
    PROJECTABLE.includes(s.trust) &&
    !s.demotedFor.has(target) &&
    (s.scope === "global" || scopes.includes(s.scope) || s.scope === `agent:${target}`)
  );
}

// Pinned first, then priority, then most recently confirmed.
export function rank(a: Candidate, b: Candidate): number {
  return (
    PRIORITY[a.state.priority] - PRIORITY[b.state.priority] || b.state.confirmedAt.localeCompare(a.state.confirmedAt)
  );
}

export const cost = (s: string, unit: Budget["unit"]): number =>
  unit === "chars" ? [...s].length : s.split("\n").length;

// Greedy fill in rank order; skip an item that doesn't fit and keep trying smaller ones.
export function fitToBudget(
  ranked: Candidate[],
  render: (c: Candidate) => string,
  budget: Budget,
  used = 0,
): { included: Candidate[]; dropped: Candidate[] } {
  const included: Candidate[] = [];
  const dropped: Candidate[] = [];
  let total = used;
  for (const c of ranked) {
    const sep = total > 0 ? budget.separator : 0;
    const size = cost(render(c), budget.unit) + sep;
    if (total + size <= budget.max) {
      included.push(c);
      total += size;
    } else dropped.push(c);
  }
  return { included, dropped };
}

export function compile(
  all: Candidate[],
  target: string,
  scopes: string[],
  budget: Budget,
  render: (c: Candidate) => string,
  used = 0,
) {
  const ranked = all.filter((c) => eligible(c, target, scopes)).sort(rank);
  return fitToBudget(ranked, render, budget, used);
}
