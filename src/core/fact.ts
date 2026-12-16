import { ulid } from "ulid";
import { findSecrets } from "./secrets.js";

export interface Fact {
  id: string;
  text: string;
  tags: string[];
  file: string;
  line: number;
}

// "- Uses pnpm, never npm #tooling ^m01jdx4m7r..."
const FACT_RE = /^\s*[-*]\s+(.+?)\s+\^(m[0-9a-z]{10,26})\s*$/;
const TAG_RE = /(?:^|\s)#([\w-]+)/g;

/** Use the projected text consistently for screening, matching and ledger hashes. */
export function factBody(body: string) {
  const tags: string[] = [];
  const text = body
    .replace(TAG_RE, (raw, tag: string) => {
      if (findSecrets(tag).length) return raw;
      tags.push(tag);
      return "";
    })
    .replace(/\s+/g, " ")
    .trim();
  return { text, tags };
}

export function parseFacts(markdown: string, file: string): Fact[] {
  const facts: Fact[] = [];
  markdown.split(/\r?\n/).forEach((raw, i) => {
    const m = FACT_RE.exec(raw);
    if (!m) return;
    const body = m[1];
    const { text, tags } = factBody(body);
    facts.push({ id: m[2], text, tags, file, line: i + 1 });
  });
  return facts;
}

export const newFactId = (): string => `m${ulid().toLowerCase()}`;

export function renderFact(f: Pick<Fact, "id" | "text" | "tags">): string {
  const tags = f.tags.map((t) => ` #${t}`).join("");
  return `- ${f.text}${tags} ^${f.id}`;
}
