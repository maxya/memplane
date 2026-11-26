import { appendFileSync, existsSync, readFileSync } from "node:fs";

export type Trust = "user-stated" | "user-confirmed" | "agent-inferred" | "external";
export type Op = "add" | "update" | "confirm" | "demote" | "forget" | "project";
export type Priority = "pin" | "high" | "normal" | "low";

export interface LedgerEvent {
  v: 0;
  id: string;
  op: Op;
  at: string; // ISO time
  by: string; // "user" | "agent:hermes" | ...
  via: string; // "cli" | "harvest" | "mcp" | "import"
  trust?: Trust;
  scope?: string;
  priority?: Priority;
  target?: string; // for demote/project
  source?: { kind: string; path?: string; sha?: string; ref?: string }; // ref: the record's id in the source system
  hash?: string; // sha256 of fact text at the time of the event
}

export interface FactState {
  id: string;
  trust: Trust;
  scope: string;
  priority: Priority;
  createdAt: string;
  confirmedAt: string;
  forgotten: boolean;
  demotedFor: Set<string>;
  events: LedgerEvent[];
}

export function appendEvent(path: string, e: LedgerEvent): void {
  appendFileSync(path, `${JSON.stringify(e)}\n`, { encoding: "utf8", mode: 0o600 });
}

export function readLedger(path: string): LedgerEvent[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as LedgerEvent)
    .sort((a, b) => a.at.localeCompare(b.at)); // union merges can interleave
}

// Current state = fold over events, oldest first.
export function fold(events: LedgerEvent[]): Map<string, FactState> {
  const facts = new Map<string, FactState>();
  for (const e of events) {
    let s = facts.get(e.id);
    if (!s) {
      if (e.op !== "add") continue; // orphan event: ignore
      s = {
        id: e.id,
        trust: e.trust ?? "agent-inferred",
        scope: e.scope ?? "global",
        priority: e.priority ?? "normal",
        createdAt: e.at,
        confirmedAt: e.at,
        forgotten: false,
        demotedFor: new Set(),
        events: [],
      };
      facts.set(e.id, s);
    }
    s.events.push(e);
    switch (e.op) {
      case "update":
        if (e.trust) s.trust = e.trust;
        if (e.scope) s.scope = e.scope;
        if (e.priority) s.priority = e.priority;
        break;
      case "confirm":
        s.trust = e.trust ?? "user-confirmed";
        s.confirmedAt = e.at;
        break;
      case "demote":
        if (e.target) s.demotedFor.add(e.target);
        break;
      case "forget":
        s.forgotten = true; // terminal: a later "add" with the same id is ignored
        break;
    }
  }
  return facts;
}
