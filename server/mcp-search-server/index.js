// Standalone MCP server — runs persistently on port 3002 over Streamable HTTP transport.
// Start with: node mcp-search-server.js  (or: npm run mcp)

import "dotenv/config";
import express from "express";
import { z } from "zod";
import {
  search,
  searchImages,
  SafeSearchType,
} from "duck-duck-scrape";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { travelGuide } from "./travel-guide.js";

function createServer() {
  const server = new McpServer({ name: "serp-search-mcp", version: "1.0.0" });

  server.tool(
    "travel_guide",
    "Real sights, activities, restaurants and hotels of a destination, from Wikivoyage. Returns JSON.",
    { destination: z.string().describe("City or region, in English or Arabic") },
    async ({ destination }) => {
      console.log(`[MCP] travel_guide: ${destination}`);
      const guide = await travelGuide(destination);
      return { content: [{ type: "text", text: JSON.stringify(guide) }] };
    },
  );

  server.tool(
  "web_search",
  "Search the web using DuckDuckGo.",
  { query: z.string().describe("The search query") },
  async ({ query }) => {
    console.log(`[MCP] web_search: ${query}`);

    const data = await search(query, {
      safeSearch: SafeSearchType.MODERATE,
    });

    const results = (data.results ?? [])
      .slice(0, 5)
      .map(
        (r) =>
          `**${r.title}**\n${r.url}\n${r.description ?? ""}`
      )
      .join("\n\n---\n\n");

    return {
      content: [
        {
          type: "text",
          text: results || "No results found.",
        },
      ],
    };
  },
);

server.tool(
  "image_search",
  "Search images using DuckDuckGo.",
  { query: z.string().describe("The image search query") },
  async ({ query }) => {
    console.log(`[MCP] image_search: ${query}`);

    const data = await searchImages(query, {
      safeSearch: SafeSearchType.MODERATE,
    });

    const results = (data.results ?? [])
      .slice(0, 5)
      .map(
        (img) =>
          `**${img.title}**\nImage: ${img.image}\nSource: ${img.url}`
      )
      .join("\n\n---\n\n");

    return {
      content: [
        {
          type: "text",
          text: results || "No image results found.",
        },
      ],
    };
  },
);

  return server;
}

const app = express();
app.use(express.json());

// Per-request stateless handler: each POST creates a fresh Server + Transport.
app.post("/mcp", async (req, res) => {
  const server = createServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });
  await server.connect(transport);

  await transport.handleRequest(req, res, req.body);
  res.on("close", () => {
    server.close().catch(() => undefined);
  });
});

app.get("/mcp", (_req, res) =>
  res.status(405).json({ error: "Method not allowed" }),
);
app.delete("/mcp", (_req, res) =>
  res.status(405).json({ error: "Method not allowed" }),
);

const PORT = 3002;
app.listen(PORT, () => {
  console.log(
    `[MCP server] serp-search-mcp listening on http://localhost:${PORT}/mcp`,
  );
});
