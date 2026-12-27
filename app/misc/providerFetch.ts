/**
 * Drop-in replacement for `fetch("/api/generate"...)` / `fetch("/api/generate-stream"...)`
 * that works the same in both build targets:
 *
 *  - Web (Vercel): forwards to our own Next.js route exactly as before -
 *    nothing changes here, the route still proxies to the provider server-side.
 *  - Standalone (Tauri/Capacitor, output: 'export'): those routes don't
 *    exist in the build, so this runs the same request-building/parsing
 *    logic (providerCall.ts) locally and wraps the result in a Response
 *    object shaped exactly like what the route would have returned, so
 *    every caller in generation.ts keeps working unmodified (.ok, .json(),
 *    .body.getReader() for the stream, etc).
 */

import { isStandalone } from "./standalone";
import { claudeCliFetch } from "./claudeCli";
import { isClaudeCliAvailablePlatform, isClaudeCliModel } from "./claudeCliModels";
import { agyFetch } from "./agy";
import { isAgyModel, isAgyPlatform } from "./agyModels";
import { chatgptPlanFetch } from "./chatgptPlan";
import { isChatGptPlanModel, isChatGptPlanPlatform } from "./chatgptPlanModels";
import {
  generateNonStreaming,
  generateStream,
  GenerateRequestBody,
} from "./providerCall";

const SSE_HEADERS = {
  "Content-Type": "text/event-stream",
  "Cache-Control": "no-cache, no-store, must-revalidate",
  Connection: "keep-alive",
};

export async function providerFetch(
  path: "/api/generate" | "/api/generate-stream",
  body: GenerateRequestBody,
  signal?: AbortSignal,
): Promise<Response> {
  // A Claude subscription model runs through the player's own `claude` CLI
  // (claudeCli.ts), on the desktop only. Checked before isStandalone(),
  // because `tauri dev` is the desktop app without a standalone build. Off
  // the desktop the request falls through to providerCall, which answers
  // with a clear "desktop only" error.
  // Antigravity runs its own loop; agy.ts hands the GM loop one step of it
  // at a time, on the desktop only.
  if (isAgyPlatform() && isAgyModel(body.model)) {
    return agyFetch(path, body, signal);
  }
  // The player's ChatGPT plan, the same way: the desktop shell makes the
  // request (chatgptPlan.ts). Checked first, for the same reason.
  if (isChatGptPlanPlatform() && isChatGptPlanModel(body.model)) {
    return chatgptPlanFetch(path, body, signal);
  }
  if (isClaudeCliAvailablePlatform() && isClaudeCliModel(body.model)) {
    return claudeCliFetch(path, body, signal);
  }

  if (!isStandalone()) {
    return fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  }

  // An abort rejects with an AbortError, as the web branch's fetch does - for
  // the stream, out of the body's reader.
  if (path === "/api/generate-stream") {
    const stream = generateStream(body, signal);
    return new Response(stream, { headers: SSE_HEADERS });
  }

  const result = await generateNonStreaming(body, signal);
  if ("error" in result) {
    return new Response(JSON.stringify(result), {
      status: result.status,
      headers: { "Content-Type": "application/json" },
    });
  }
  return new Response(JSON.stringify(result), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
