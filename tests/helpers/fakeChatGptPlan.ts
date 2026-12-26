/**
 * A stand-in for `@tauri-apps/api/core` that plays the desktop app's
 * `chatgpt_*` commands (src-tauri/src/chatgpt_plan.rs) from a script.
 *
 * Use it with:
 *   vi.mock("@tauri-apps/api/core", async () =>
 *     (await import("./helpers/fakeChatGptPlan")).fakeTauriCore);
 *   import { fakePlan } from "./helpers/fakeChatGptPlan";
 */

export interface PlanScript {
  /** The stream's `data:` payloads, as objects. */
  events?: object[];
  /** The HTTP status of a refused request (with `error` as its body). */
  status?: number;
  error?: string | null;
  /** Rejects the invoke itself ("CODE: detail"). */
  invokeError?: string;
  /** Delivers the events, then waits for chatgpt_cancel. */
  hang?: boolean;
}

type Message =
  | { type: "line"; json: string }
  | { type: "exit"; status: number; error: string | null };

class FakeChannel<T = Message> {
  onmessage: (message: T) => void = () => {};
}

export const fakePlan = {
  platform: true,
  status: { signedIn: true, planUsageGranted: true },
  models: { models: [] as unknown[] },
  requests: [] as Record<string, unknown>[],
  cancels: [] as string[],
  releases: new Map<string, () => void>(),
  respond: ((): PlanScript => {
    throw new Error("fakePlan.respond is not set for this test");
  }) as (body: Record<string, unknown>) => PlanScript,

  reset(): void {
    this.platform = true;
    this.status = { signedIn: true, planUsageGranted: true };
    this.models = { models: [] };
    this.requests = [];
    this.cancels = [];
    this.releases = new Map();
    this.respond = () => {
      throw new Error("fakePlan.respond is not set for this test");
    };
  },

  /** A finished reply's events. */
  reply(options: {
    text?: string[];
    calls?: { id: string; name: string; args: object }[];
    reasoning?: boolean;
    incomplete?: boolean;
  }): object[] {
    return [
      ...(options.reasoning
        ? [{ type: "response.output_item.done", item: { type: "reasoning", id: "rs_1", encrypted_content: "sealed" } }]
        : []),
      ...(options.text ?? []).map((delta) => ({ type: "response.output_text.delta", delta })),
      ...(options.calls ?? []).map((c) => ({
        type: "response.output_item.done",
        item: { type: "function_call", call_id: c.id, namespace: "game", name: c.name, arguments: JSON.stringify(c.args) },
      })),
      {
        type: options.incomplete ? "response.incomplete" : "response.completed",
        response: { usage: { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 40 } } },
      },
    ];
  },
};

async function invoke(command: string, args: Record<string, unknown> = {}): Promise<unknown> {
  if (command === "chatgpt_status") return fakePlan.status;
  if (command === "chatgpt_models") return fakePlan.models;
  if (command === "chatgpt_cancel") {
    const requestId = args.requestId as string;
    fakePlan.cancels.push(requestId);
    fakePlan.releases.get(requestId)?.();
    return undefined;
  }
  if (command !== "chatgpt_request") {
    throw new Error(`fakeChatGptPlan: unexpected command ${command}`);
  }
  const body = JSON.parse(JSON.stringify(args.body)) as Record<string, unknown>;
  const channel = args.onEvent as FakeChannel;
  fakePlan.requests.push(body);
  const script = fakePlan.respond(body);
  if (script.invokeError) throw script.invokeError;
  await Promise.resolve();
  for (const event of script.events ?? []) {
    channel.onmessage({ type: "line", json: JSON.stringify(event) });
  }
  if (script.hang) {
    await new Promise<void>((resolve) => fakePlan.releases.set(args.requestId as string, resolve));
  }
  channel.onmessage({ type: "exit", status: script.status ?? 200, error: script.error ?? null });
  return undefined;
}

export const fakeTauriCore = {
  isTauri: () => fakePlan.platform,
  invoke,
  Channel: FakeChannel,
};
