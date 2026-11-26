/**
 * Canonical JSON as defined by the Portable Memory spec v1.1 §1.1 (checked against its official vectors in
 * test/canonical.test.ts): keys sorted by Unicode code point, recursively; no insignificant whitespace; `/` not
 * escaped; non-ASCII emitted raw; only `"`, `\` and U+0000-U+001F escaped; numbers in shortest round-trip form
 * (ECMAScript Number-to-string), -0 as 0; absent (undefined) fields omitted. Pure.
 *
 * `parseJson` is a strict JSON parser that keeps integers beyond 2^53 exact as BigInt (JSON.parse rounds them).
 */

const byCodePoint = (a: string, b: string): number => {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = (x[i].codePointAt(0) ?? 0) - (y[i].codePointAt(0) ?? 0);
    if (d) return d;
  }
  return x.length - y.length;
};

export function canonicalize(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "bigint":
      return value.toString();
    case "number":
      if (!Number.isFinite(value)) throw new Error(`Canonical JSON cannot carry ${value}`);
      return Object.is(value, -0) ? "0" : String(value);
    case "string":
      // JSON.stringify matches the spec for strings: short escapes for \b \f \n \r \t " \, lowercase \u00xx
      // for other controls, `/` and non-ASCII left raw.
      return JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) return `[${value.map((v) => canonicalize(v === undefined ? null : v)).join(",")}]`;
      const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => byCodePoint(a, b));
      return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`).join(",")}}`;
    }
    default:
      throw new Error(`Canonical JSON cannot carry a ${typeof value}`);
  }
}

/** Strict JSON parse; integers outside the safe range become BigInt so they survive exactly. */
export function parseJson(text: string): unknown {
  let i = 0;
  const ws = () => {
    while (i < text.length && " \t\n\r".includes(text[i])) i++;
  };
  const fail = (what: string): never => {
    throw new SyntaxError(`Invalid JSON at ${i}: ${what}`);
  };
  const value = (): unknown => {
    ws();
    const c = text[i];
    if (c === "{") {
      i++;
      const o: Record<string, unknown> = {};
      ws();
      if (text[i] === "}") {
        i++;
        return o;
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail("expected a key");
        const k = str();
        ws();
        if (text[i++] !== ":") fail("expected ':'");
        o[k] = value();
        ws();
        if (text[i] === ",") i++;
        else if (text[i] === "}") {
          i++;
          return o;
        } else fail("expected ',' or '}'");
      }
    }
    if (c === "[") {
      i++;
      const a: unknown[] = [];
      ws();
      if (text[i] === "]") {
        i++;
        return a;
      }
      for (;;) {
        a.push(value());
        ws();
        if (text[i] === ",") i++;
        else if (text[i] === "]") {
          i++;
          return a;
        } else fail("expected ',' or ']'");
      }
    }
    if (c === '"') return str();
    for (const [lit, v] of [
      ["true", true],
      ["false", false],
      ["null", null],
    ] as const)
      if (text.startsWith(lit, i)) {
        i += lit.length;
        return v;
      }
    const m = /^-?(?:0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i));
    if (!m) return fail("unexpected token");
    i += m[0].length;
    const n = Number(m[0]);
    return !m[1] && !m[2] && !Number.isSafeInteger(n) ? BigInt(m[0]) : n;
  };
  const str = (): string => {
    // Find the closing quote (skipping escapes); JSON.parse then validates the literal, rejecting raw control
    // characters and bad escapes.
    let j = i + 1;
    while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
    if (j >= text.length) return fail("unterminated string");
    const lit = text.slice(i, j + 1);
    i = j + 1;
    try {
      return JSON.parse(lit) as string;
    } catch {
      return fail("bad string");
    }
  };
  const v = value();
  ws();
  if (i !== text.length) fail("trailing data");
  return v;
}
