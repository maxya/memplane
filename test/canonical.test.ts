import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalize, parseJson } from "../src/core/canonical.js";

const raw = readFileSync(join(import.meta.dirname, "fixtures", "portable-memory", "canonical-json.json"), "utf8");
const { vectors } = parseJson(raw) as {
  vectors: { name: string; input: unknown; canonical: string; sha256: string }[];
};

describe("Canonical JSON (Portable Memory spec §1.1)", () => {
  it("loads all official vectors", () => {
    expect(vectors.length).toBeGreaterThanOrEqual(26);
  });

  for (const v of vectors)
    it(`vector: ${v.name}`, () => {
      const c = canonicalize(v.input);
      expect(c).toBe(v.canonical);
      expect(createHash("sha256").update(c, "utf8").digest("hex")).toBe(v.sha256);
    });

  it("parses integers beyond 2^53 exactly (bigint-aware) and everything else like JSON.parse", () => {
    expect(parseJson('{"a":18446744073709551615}')).toEqual({ a: 18446744073709551615n });
    const doc = '{"x":[1,2.5,-0,true,null,"s\\u00e9\\n"],"y":{"z":{}}}';
    expect(parseJson(doc)).toEqual(JSON.parse(doc));
    expect(() => parseJson("{bad}")).toThrow();
    expect(() => parseJson('{"a":1} x')).toThrow();
  });

  it("omits undefined fields and rejects values JSON cannot carry", () => {
    expect(canonicalize({ b: undefined, a: 1 })).toBe('{"a":1}');
    expect(() => canonicalize({ a: Number.NaN })).toThrow();
    expect(() => canonicalize({ a: () => 1 })).toThrow();
  });
});

describe("parseJson strings", () => {
  it("rejects raw control characters and bad escapes, accepts escaped quotes", () => {
    expect(() => parseJson('"a\u0001b"')).toThrow();
    expect(() => parseJson('"\\x"')).toThrow();
    expect(() => parseJson('"abc')).toThrow();
    expect(parseJson('"say \\"hi\\" \\\\"')).toBe('say "hi" \\');
  });
});
