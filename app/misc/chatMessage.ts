/**
 * Shared message type for LLM API calls (OpenAI/DeepSeek-style chat format).
 * Single source of truth - previously ai.ts and ai_staged.ts each defined
 * their own copy of this same shape.
 */
import type { ReasoningDetail } from "./structs";

/** A tool call as it sits in a message (OpenAI/DeepSeek format). */
export interface MessageToolCall {
  id: string;
  // "function" from every provider; absent on some recovered calls.
  type?: string;
  function: { name: string; arguments: string | Record<string, unknown> };
  // Google thinking models require thought_signature in tool calls
  extra_content?: { google?: { thought_signature?: string } };
}

export type ChatMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  reasoning?: string; // AI reasoning/thinking
  reasoning_details?: ReasoningDetail[]; // Structured reasoning tokens
  tool_calls?: MessageToolCall[]; // OpenAI/DeepSeek format tool calls
  tool_call_id?: string; // For tool role messages
  // End of a prefix the caller keeps byte-identical across requests - a
  // prompt-cache breakpoint for Claude (providerCall.ts buildRequestMessages).
  // "prefix" ends history, "turn" ends the player's action, "round" ends the
  // latest message of a round (providerCall.ts's ChatMessage documents each).
  cacheBreakpoint?: "prefix" | "turn" | "round";
};
