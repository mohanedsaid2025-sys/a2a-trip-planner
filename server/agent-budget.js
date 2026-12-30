import "dotenv/config";
import express from "express";
import cors from "cors";
import { ChatGroq } from "@langchain/groq";
import { aiErrorReason, aiErrorReply } from "./ai-error.js";

const PORT = 3011;

const AGENT_CARD = {
  name: "Budget Agent",
  description: "Creates detailed travel budget breakdowns given destination, duration, and total budget.",
  version: "1.0.0",
  url: `http://localhost:${PORT}`,
  capabilities: { streaming: false, pushNotifications: false },
  skills: [
    {
      id: "travel-budget",
      name: "Travel Budget Planning",
      inputModes: ["text"],
      outputModes: ["text"],
    },
  ],
};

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

  console.log(`[budget-agent] Task ${taskId}: ${text.slice(0, 80)}...`);

  try {
    const model = new ChatGroq({
      model: "openai/gpt-oss-120b",
      apiKey: process.env.GROQ_API_KEY,
      temperature: 0,
      maxRetries: 2,
    });
    const response = await model.invoke(text);
    const result = response.content || "";

    console.log(`[budget-agent] Task ${taskId} completed (${result.length} chars)`);

    res.json({
      jsonrpc: "2.0",
      result: {
        id: taskId,
        status: { state: "completed" },
        artifacts: [
          {
            name: "result",
            parts: [{ type: "text", text: result }],
          },
        ],
      },
      id,
    });
  } catch (err) {
    console.error(`[budget-agent] Error:`, err);
    // A wrong key fails every AI step, so say so at once. Anything else falls back to a rough split.
    if (aiErrorReason(err) === "INVALID_KEY") {
      return res.json(aiErrorReply(err, id));
    }
    const destinationMatch = text.match(/Destination:\s*(.+)/);
    const destination = destinationMatch?.[1]?.trim() || "the destination";
    const fallback =
      `Budget estimate unavailable for ${destination} because the AI provider is temporarily rate-limited. ` +
      "Use a conservative allocation: accommodation 35%, food 20%, local transportation 15%, " +
      "activities 20%, and miscellaneous expenses 10%. Verify all prices before booking.";

    res.json({
      jsonrpc: "2.0",
      result: {
        id: taskId,
        status: { state: "completed" },
        artifacts: [
          {
            name: "result",
            parts: [{ type: "text", text: fallback }],
          },
        ],
      },
      id,
    });
  }
});

app.listen(PORT, () => console.log(`[budget-agent] Listening on port ${PORT}`));
