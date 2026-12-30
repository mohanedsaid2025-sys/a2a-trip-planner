// Turns an AI provider error into a short reason the website can explain to the user.
export function aiErrorReason(err) {
  const status = err?.status ?? err?.response?.status;
  const message = String(err?.message ?? "");
  if (status === 401 || status === 403 || /api key/i.test(message)) return "INVALID_KEY";
  if (status === 429 || /rate.?limit/i.test(message)) return "RATE_LIMIT";
  return "GENERIC";
}

export function aiErrorReply(err, id) {
  return {
    jsonrpc: "2.0",
    error: {
      code: -32001,
      message: "The AI provider did not answer",
      data: { reason: aiErrorReason(err) },
    },
    id,
  };
}
