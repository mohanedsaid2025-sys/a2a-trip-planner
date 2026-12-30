import "dotenv/config";
import express from "express";
import cors from "cors";
import { MultiServerMCPClient } from "@langchain/mcp-adapters";

const PORT = 3010;

const AGENT_CARD = {
  name: "Search Agent",
  description:
    "Searches the web for travel information including attractions, hotels, and flight options using real-time data.",
  version: "1.0.0",
  url: `http://localhost:${PORT}`,
  capabilities: { streaming: false, pushNotifications: false },
  skills: [
    {
      id: "travel-search",
      name: "Travel Research",
      inputModes: ["text"],
      outputModes: ["text"],
    },
  ],
};

const NO_RESEARCH =
  "No search source answered. Provide a balanced itinerary using well-known attractions, " +
  "popular hotel areas, and estimated ranges, and clearly note that live prices may vary.";

function toolText(response) {
  if (typeof response === "string") return response;
  const items = Array.isArray(response) ? response : (response?.content ?? []);
  return items
    .map((item) => item.text)
    .filter(Boolean)
    .join("\n\n");
}

/** The pages a web search found, from its "**title**\nurl" lines. */
function webSources(webText) {
  return [...webText.matchAll(/\*\*(.+?)\*\*\n(https?:\/\/\S+)/g)].map(
    ([, title, url]) => ({
      title: title.replace(/<[^>]+>/g, ""),
      url,
    }),
  );
}

/**
 * Asks the travel guide and the live web search together; either one is enough.
 * mode: "live" (the web search answered), "guide" (only the travel guide did) or "none".
 */
async function research(destination) {
  const client = new MultiServerMCPClient({
    mcpServers: {
      "serp-search": { transport: "http", url: "http://localhost:3002/mcp" },
    },
  });

  try {
    const tools = await client.getTools();
    const call = async (name, args) => {
      const tool = tools.find((t) => t.name === name);
      if (!tool) throw new Error(`MCP ${name} tool is unavailable`);
      return toolText(await tool.invoke(args));
    };

    const [guideCall, webCall] = await Promise.allSettled([
      call("travel_guide", { destination }).then((json) => JSON.parse(json)),
      call("web_search", {
        query: `${destination} tourist attractions hotels flight options travel guide prices`,
      }),
    ]);
    for (const [name, outcome] of [
      ["Travel guide", guideCall],
      ["Live search", webCall],
    ]) {
      if (outcome.status === "rejected") {
        console.warn(
          `[search-agent] ${name} unavailable: ${outcome.reason?.message}`,
        );
      }
    }

    const guide = guideCall.value ?? null;
    const web =
      webSources(webCall.value ?? "").length > 0 ? webCall.value : null;
    const warning = guide?.warning ?? null;
    const mode = web ? "live" : guide?.text ? "guide" : "none";

    return {
      mode,
      warning,
      result: [
        warning && `TRAVEL WARNING: ${warning.text}`,
        mode === "none" && NO_RESEARCH,
        guide?.text,
        web &&
          `Web search results for ${destination}:\n\n${web.slice(0, 1800)}`,
      ]
        .filter(Boolean)
        .join("\n\n---\n\n"),
      sources: [...(guide?.sources ?? []), ...(web ? webSources(web) : [])],
    };
  } catch (err) {
    console.warn(`[search-agent] Search tools unavailable: ${err.message}`);
    return { mode: "none", result: NO_RESEARCH, sources: [] };
  } finally {
    await client.close().catch(() => undefined);
  }
}

const app = express();
app.use(cors());
app.use(express.json());

app.get("/.well-known/agent.json", (_req, res) => {
  res.json(AGENT_CARD);
});

app.post("/", async (req, res) => {
  const { jsonrpc, method, params, id } = req.body;

  if (jsonrpc !== "2.0" || method !== "tasks/send") {
    return res.status(400).json({
      jsonrpc: "2.0",
      error: { code: -32600, message: "Invalid Request" },
      id: id ?? null,
    });
  }

  const taskId = params?.id ?? `task-${Date.now()}`;
  const text = params?.message?.parts?.[0]?.text ?? "";

  console.log(`[search-agent] Task ${taskId}: ${text.slice(0, 80)}...`);

  const destinationMatch = text.match(
    /^Find top tourist attractions, recommended hotels, and flight options for (.+?)\.\s+Include estimated prices\./,
  );
  const destination = destinationMatch?.[1]?.trim() || text;
  const { mode, result, sources, warning } = await research(destination);

  console.log(
    `[search-agent] Task ${taskId} completed (${mode}, ${result.length} chars)`,
  );

  res.json({
    jsonrpc: "2.0",
    result: {
      id: taskId,
      status: { state: "completed" },
      artifacts: [
        {
          name: "result",
          parts: [{ type: "text", text: result }],
          metadata: { mode, sources, warning },
        },
      ],
    },
    id,
  });
});

app.listen(PORT, () => console.log(`[search-agent] Listening on port ${PORT}`));
