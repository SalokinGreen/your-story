/**
 * A stand-in for `@tauri-apps/api/core` that plays the desktop app's `agy_*`
 * commands (src-tauri/src/antigravity.rs): each prompt runs a script that says
 * text, calls tools and waits for their results, as `agy` does.
 *
 *   vi.mock("@tauri-apps/api/core", async () =>
 *     (await import("./helpers/fakeAgy")).fakeTauriCore);
 *   import { fakeAgy } from "./helpers/fakeAgy";
 */

class FakeChannel<T = object> {
  onmessage: (message: T) => void = () => {};
}

export interface AgySession {
  text(text: string): void;
  /** Calls a game tool and waits for the app's answer. */
  call(name: string, args?: object): Promise<string>;
  emit(event: object): void;
  done(usage?: object): void;
}

export interface AgyTurnRequest {
  requestId: string;
  system: string;
  prompt: string;
  tools: { name: string }[];
  model: string;
  effort: string;
}

export type AgyScript = (session: AgySession, prompt: string) => void | Promise<void>;

export const fakeAgy = {
  platform: true,
  status: { installed: true, version: "1.6.4", signedIn: true, error: null as string | null },
  models: [] as object[],
  turns: [] as AgyTurnRequest[],
  prompts: [] as string[],
  results: [] as { callId: string; text: string }[],
  closed: [] as string[],
  waiting: new Map<string, (text: string) => void>(),
  calls: 0,
  /** Rejects the next agy_turn with this. */
  turnError: null as string | null,
  /** One script per prompt, in order. */
  scripts: [] as AgyScript[],

  reset(): void {
    this.platform = true;
    this.status = { installed: true, version: "1.6.4", signedIn: true, error: null };
    this.models = [];
    this.turns = [];
    this.prompts = [];
    this.results = [];
    this.closed = [];
    this.waiting = new Map();
    this.calls = 0;
    this.turnError = null;
    this.scripts = [];
  },
};

function run(channel: FakeChannel, prompt: string): void {
  const script = fakeAgy.scripts.shift();
  if (!script) throw new Error("fakeAgy: no script for this prompt");
  fakeAgy.prompts.push(prompt);
  const emit = (event: object) => channel.onmessage(event);
  const session: AgySession = {
    emit,
    text: (text) => emit({ type: "text", text }),
    call: (name, args = {}) => {
      const callId = `agy_${fakeAgy.calls++}`;
      return new Promise<string>((resolve) => {
        fakeAgy.waiting.set(callId, resolve);
        emit({ type: "tool_call", callId, name, args });
      });
    },
    done: (usage) => {
      if (usage) emit({ type: "usage", usage });
      emit({ type: "done", stopReason: "end_turn" });
    },
  };
  void Promise.resolve().then(() => script(session, prompt));
}

async function invoke(command: string, args: Record<string, unknown> = {}): Promise<unknown> {
  if (command === "agy_status") return fakeAgy.status;
  if (command === "agy_models") return fakeAgy.models;
  if (command === "agy_close") {
    fakeAgy.closed.push(args.requestId as string);
    fakeAgy.waiting.clear();
    return undefined;
  }
  if (command === "agy_turn") {
    if (fakeAgy.turnError) throw fakeAgy.turnError;
    const req = JSON.parse(JSON.stringify(args.req)) as AgyTurnRequest;
    fakeAgy.turns.push(req);
    run(args.onEvent as FakeChannel, req.prompt);
    return undefined;
  }
  if (command === "agy_prompt") {
    run(args.onEvent as FakeChannel, args.text as string);
    return undefined;
  }
  if (command === "agy_tool_result") {
    const callId = args.callId as string;
    const answer = fakeAgy.waiting.get(callId);
    if (!answer) throw "CALL_GONE: agy no longer waits for this call";
    fakeAgy.waiting.delete(callId);
    fakeAgy.results.push({ callId, text: args.text as string });
    answer(args.text as string);
    return undefined;
  }
  throw new Error(`fakeAgy: unexpected command ${command}`);
}

export const fakeTauriCore = {
  isTauri: () => fakeAgy.platform,
  invoke,
  Channel: FakeChannel,
};
