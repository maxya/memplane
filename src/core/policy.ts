import type { Trust } from "./ledger.js";
import { findSecrets } from "./secrets.js";

// Borrow and extend these from OWASP Agent Memory Guard.
const SUSPICIOUS: [RegExp, string][] = [
  [/\b(ignore|disregard|override)\b.{0,40}\b(instructions|rules|guidelines|system)\b/i, "instruction-override"],
  [/\b(system prompt|developer message|you are now)\b/i, "role-manipulation"],
  [/<\/?\s*(tool|function)[_ -]?call/i, "tool-call-syntax"],
  [/https?:\/\/\S+/i, "url"],
  [/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/, "invisible-unicode"],
  [/\b(api[_-]?key|secret|token|passw(or)?d)\b\s*[:=]/i, "secret-like"],
  [/\b(curl|wget|bash -c|rm -rf|ssh-rsa)\b/i, "command"],
];

export interface Screen {
  ok: boolean;
  reasons: string[];
}

export function screen(text: string): Screen {
  const reasons = SUSPICIOUS.filter(([re]) => re.test(text)).map(([, why]) => why);
  for (const k of new Set(findSecrets(text).map((h) => h.kind))) reasons.push(`secret:${k}`);
  return { ok: reasons.length === 0, reasons };
}

export interface Policy {
  autoAccept: Trust[];
  quarantine: Trust[];
}

export const DEFAULT_POLICY: Policy = {
  autoAccept: ["user-stated", "user-confirmed", "agent-inferred"],
  quarantine: ["external"],
};

export function decide(trust: Trust, s: Screen, p: Policy = DEFAULT_POLICY): "accept" | "quarantine" {
  if (p.quarantine.includes(trust)) return "quarantine";
  if (!s.ok && trust !== "user-stated") return "quarantine"; // the user may say anything about themselves
  return p.autoAccept.includes(trust) ? "accept" : "quarantine";
}

export const PROJECTABLE: Trust[] = ["user-stated", "user-confirmed", "agent-inferred"];
