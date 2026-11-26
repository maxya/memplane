/**
 * Parser for the memory-export text that ChatGPT, Claude and Gemini produce for the standard memory-export prompt
 * ("Format each entry as: `[date saved, if available] - memory content`", in one code block). Behavior matches the
 * Portable Memory reference adapter's fixture (test/fixtures/chatgpt/SOURCE.md): only the first fenced block is
 * read when there is one; `[date]` / ISO-date prefixes and `-` `–` `—` separators, bullets and numbers are
 * stripped; `##` headings and ALL-CAPS lines start a section; indented lines continue the previous entry; exact
 * duplicates collapse. Pure.
 */
export interface TransferEntry {
  text: string; // may contain "\n" for continuation lines
  line: number; // 1-based, within the block that was read
  section?: string;
  dateRaw?: string;
}

const SEP = "[-–—]";
const DATE_BRACKET = new RegExp(`^\\[([^\\]]*)\\]\\s*(?:${SEP}\\s*)?`);
const DATE_ISO = new RegExp(`^(\\d{4}-\\d{2}-\\d{2})\\s*${SEP}\\s*`);
const BULLET = /^(?:[-*+•]|\d+[.)])\s+/;

function body(text: string): string[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const open = lines.findIndex((l) => /^\s*(```|~~~)/.test(l));
  if (open === -1) return lines;
  const fence = lines[open].trim().slice(0, 3);
  const close = lines.findIndex((l, i) => i > open && l.trim().startsWith(fence));
  return lines.slice(open + 1, close === -1 ? undefined : close);
}

export function parseTransferText(text: string): TransferEntry[] {
  const out: TransferEntry[] = [];
  const seen = new Set<string>();
  let section: string | undefined;
  let last: TransferEntry | null = null;
  body(text).forEach((raw, i) => {
    const line = i + 1;
    if (raw.trim() === "") {
      last = null;
      return;
    }
    if (/^\s/.test(raw) && last) {
      last.text += `\n${raw.trim()}`; // continuation of the previous entry
      return;
    }
    const t = raw.trim();
    const heading = /^#{1,6}\s+(.+?)\s*#*$/.exec(t);
    if (heading || (/^[A-Z][A-Z0-9 &/_-]+$/.test(t) && /[A-Z]{2}/.test(t))) {
      section = heading ? heading[1] : t;
      last = null;
      return;
    }
    let rest = t;
    let dateRaw: string | undefined;
    const b = DATE_BRACKET.exec(rest);
    const d = b ? null : DATE_ISO.exec(rest);
    if (b) {
      dateRaw = b[1];
      rest = rest.slice(b[0].length);
    } else if (d) {
      dateRaw = d[1];
      rest = rest.slice(d[0].length);
    }
    rest = rest.replace(BULLET, "").trim();
    if (!rest || (!b && !d && rest.endsWith(":"))) {
      last = null; // a lead-in like "Here is everything:" is not a memory
      return;
    }
    const entry: TransferEntry = { text: rest, line, ...(section ? { section } : {}), ...(dateRaw ? { dateRaw } : {}) };
    out.push(entry);
    last = entry;
  });
  // Collapse exact duplicates after continuations are joined (first occurrence wins).
  return out.filter((e) => {
    if (seen.has(e.text)) return false;
    seen.add(e.text);
    return true;
  });
}
