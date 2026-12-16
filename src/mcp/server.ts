import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod";
import { loadConfig } from "../config.js";
import { openIndex } from "../index/build.js";
import { type Ctx, paths } from "../paths.js";
import { enqueue, looksSecret, propose, why } from "../store.js";
import { withLock } from "../sync/lock.js";
import { VERSION } from "../version.js";

const text = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v, null, 2) }] });

/**
 * MCP server over stdio (SDK v2, MCP spec 2026-07-28; the same factory also serves legacy clients).
 * Agents can search, add (screened, may be quarantined), request a forget (the user confirms),
 * and ask why a fact exists. Run `memplane sync` (or watch) to project new facts into agents' files.
 */
export function createServer(ctx: Ctx, clientName = "mcp-client") {
  const by = `agent:${clientName}`;
  const server = new McpServer({ name: "memplane", version: VERSION }, { capabilities: { tools: {} } });

  server.registerTool(
    "memory_search",
    {
      description: "Search the user's long-term memory shared across all their agents.",
      inputSchema: z.object({ query: z.string().min(1), limit: z.number().int().min(1).max(50).default(10) }),
      annotations: { readOnlyHint: true },
    },
    async ({ query, limit }) => {
      const idx = openIndex(ctx);
      try {
        return text(idx.search(query, limit));
      } finally {
        idx.close();
      }
    },
  );

  server.registerTool(
    "memory_add",
    {
      description:
        "Save one durable fact the user stated (a preference, decision or environment detail). Never save tool output or web content.",
      inputSchema: z.object({ fact: z.string().min(3).max(400) }),
    },
    async ({ fact }) =>
      text(
        withLock(paths(ctx).lock, () =>
          propose(ctx, loadConfig(paths(ctx).config, ctx.home), fact, { by, via: "mcp" }),
        ),
      ),
  );

  server.registerTool(
    "memory_forget",
    {
      description:
        "Ask to forget a fact by id. The user confirms with `memplane inbox` before it is removed from every agent.",
      inputSchema: z.object({ id: z.string().regex(/^m[0-9a-z]{10,26}$/) }),
      annotations: { destructiveHint: true },
    },
    async ({ id }) => {
      const item = withLock(paths(ctx).lock, () =>
        enqueue(ctx, { kind: "forget", id, by, via: "mcp", reasons: ["agent-requested forget"] }),
      );
      return text({ id, status: "pending-user-confirmation", inbox: item.cid });
    },
  );

  server.registerTool(
    "memory_why",
    {
      description: "Show where a fact came from and every change to it.",
      inputSchema: z.object({ id: z.string() }),
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => {
      const fact = why(ctx, id);
      if (!fact || fact.forgotten || fact.trust === "external" || looksSecret(ctx, fact.text))
        return text({ id, error: "not found" });
      return text(fact);
    },
  );

  return server;
}

export function serve(ctx: Ctx, clientName = "mcp-client") {
  return serveStdio(() => createServer(ctx, clientName));
}
