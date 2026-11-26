/**
 * Key-shaped string detection. Pure. Used by screening (harvest, MCP) and by the pre-commit scan, so a secret
 * never reaches git or an agent's file. Specific detectors win over the generic high-entropy one.
 */
export interface SecretHit {
  kind: string;
  start: number;
  end: number;
}

const SPECIFIC: [string, RegExp][] = [
  ["private-key", /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g],
  ["aws-access-key", /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g],
  ["github-token", /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{22,255})\b/g],
  ["slack-token", /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g],
  ["api-key", /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g],
  ["google-api-key", /\bAIza[0-9A-Za-z_-]{35}\b/g],
];

const CANDIDATE = /[A-Za-z0-9+/=_-]{32,}/g;

/** Shannon entropy in bits per character. */
export function entropy(s: string): number {
  const counts = new Map<string, number>();
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) {
    const p = n / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

/**
 * A 32+ char token with letters AND digits and > 4.3 bits/char. Hex (max 4.0 bits/char, e.g. git SHAs) and plain
 * words never qualify; random base64/base62 tokens of that length score about 4.6 to 5.
 */
const highEntropy = (t: string) => /[A-Za-z]/.test(t) && /\d/.test(t) && entropy(t) > 4.3;

export function findSecrets(text: string): SecretHit[] {
  const hits: SecretHit[] = [];
  for (const [kind, re] of SPECIFIC)
    for (const m of text.matchAll(re)) hits.push({ kind, start: m.index, end: m.index + m[0].length });
  for (const m of text.matchAll(CANDIDATE)) {
    const start = m.index;
    const end = start + m[0].length;
    if (hits.some((h) => start < h.end && h.start < end)) continue;
    if (highEntropy(m[0])) hits.push({ kind: "high-entropy", start, end });
  }
  return hits.sort((a, b) => a.start - b.start);
}

/** Replace every secret with `[redacted <kind>]`. Nothing of the secret is kept. */
export function redact(text: string): string {
  let out = "";
  let at = 0;
  for (const h of findSecrets(text)) {
    out += `${text.slice(at, h.start)}[redacted ${h.kind}]`;
    at = h.end;
  }
  return out + text.slice(at);
}
