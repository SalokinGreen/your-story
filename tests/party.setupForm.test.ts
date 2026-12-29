/**
 * Session zero's forms on party phones (docs/session-zero-fast-design.md 3.2):
 * PartyRuntime splits a form by player, sends each phone only its own
 * questions, keeps the rest for the PC and answers the GM once every part is
 * in, in the order it asked. The phone side is exercised as the JSON text Rust
 * relays.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { PartyRuntime, type PartyPending, type PartyTable } from "@/app/misc/party/partyRuntime";
import type { PartyBridge, PartyServerEvent, PartyTarget } from "@/app/misc/party/partyBridge";
import type { PartySetupForm } from "@/app/misc/party/setupSplit";
import { phoneQuestions } from "@/app/misc/party/setupSplit";
import { parsePhoneMessage, type DesktopMessage, type PlayerView } from "@/app/misc/party/protocol";
import type { AskQuestionAnswer, AskQuestionRequest } from "@/app/misc/gmExecutor";
import type { AskQuestionItem } from "@/app/misc/gmTools";
import type { StoryData } from "@/app/misc/structs";

const TOKEN = "t";

function story(couchPlayers = [
  { id: "ada", name: "Ada", color: "#ec4899" },
  { id: "tom", name: "Tom", color: "#3b82f6" },
]): StoryData {
  return {
    story_name: "s",
    premise: "",
    memory: [],
    npcs: [],
    lore: [],
    scene: { parts: [] },
    sessionZeroActive: true,
    multiplayer: { enabled: true, couchPlayers },
  } as unknown as StoryData;
}

class FakeBridge implements PartyBridge {
  onEvent: (e: PartyServerEvent) => void = () => {};
  sent: { to: PartyTarget; json: string }[] = [];
  async start(_opts: unknown, onEvent: (e: PartyServerEvent) => void) {
    this.onEvent = onEvent;
    return { url: "", ip: "", port: 1, token: TOKEN, interfaces: [] };
  }
  async send(to: PartyTarget, json: string) {
    this.sent.push({ to, json });
  }
  async kick() {}
  async stop() {}
  wireTo(clientId: string): string {
    return this.sent
      .filter((s) => s.to.kind === "client" && s.to.id === clientId)
      .map((s) => s.json)
      .join("\n");
  }
  view(clientId: string): PlayerView {
    const views = this.sent
      .filter((s) => s.to.kind === "client" && s.to.id === clientId)
      .map((s) => JSON.parse(s.json) as DesktopMessage)
      .filter((m) => m.type === "view" || m.type === "welcome");
    return (views[views.length - 1] as Extract<DesktopMessage, { type: "view" }>).view;
  }
  toasts(clientId: string): string[] {
    return this.sent
      .filter((s) => s.to.kind === "client" && s.to.id === clientId)
      .map((s) => JSON.parse(s.json) as DesktopMessage)
      .flatMap((m) => (m.type === "toast" ? [m.text] : []));
  }
  phone(clientId: string, msg: object) {
    this.onEvent({ kind: "message", clientId, json: JSON.stringify(msg) });
  }
}

interface Rig {
  bridge: FakeBridge;
  runtime: PartyRuntime;
  story: StoryData;
  form: PartySetupForm | null;
  table: PartyTable | null;
  returned: PartyPending[];
  answers: (AskQuestionAnswer | null)[];
  ask: (request: AskQuestionRequest) => string | null;
}

function rig(data = story()): Rig {
  const bridge = new FakeBridge();
  let n = 0;
  const r: Rig = {
    bridge,
    story: data,
    form: null,
    table: null,
    returned: [],
    answers: [],
    runtime: null as unknown as PartyRuntime,
    ask: (request) => r.runtime.offerQuestion(request, (a) => r.answers.push(a)),
  };
  r.runtime = new PartyRuntime({
    bridge,
    getStory: () => r.story,
    applyRoster: () => {},
    submitTurn: async () => {},
    transcribe: async () => "",
    onTable: (t) => (r.table = t),
    onSetupForm: (f) => (r.form = f),
    onReturnRequest: (p) => r.returned.push(p),
    cooldownMs: 15000,
    now: () => 1000,
    newId: () => `id${++n}`,
    setTimer: () => 0,
    clearTimer: () => {},
  });
  return r;
}

// Claims a seat of the story's roster, and returns its key for a reconnect.
function claim(r: Rig, clientId: string, seatId: string): string {
  r.bridge.onEvent({ kind: "connected", clientId, userAgent: "x" });
  r.bridge.phone(clientId, { type: "hello", token: TOKEN });
  r.bridge.phone(clientId, { type: "join", name: "x", color: "#000000", seatId });
  return r.bridge.view(clientId).me!.seatKey;
}

const q = (question: string, extra: Partial<AskQuestionItem> = {}): AskQuestionItem => ({
  question,
  options: [{ label: "A" }, { label: "B" }],
  ...extra,
});

// Shared, Ada, Tom, shared lines and veils, Ada: interleaved on purpose.
const FORM: AskQuestionRequest = {
  setup: true,
  questions: [
    q("SHARED_setting", { setup_step: "setting" }),
    q("ADA_kind", { target_player_name: "Ada" }),
    q("TOM_kind", { target_player_name: "tom " }),
    q("SHARED_lines", { setup_step: "tone_safety", no_delegate: true }),
    q("ADA_name", { target_player_name: "Ada" }),
  ],
};

const pick = (label: string) => ({ selectedLabel: label, skipped: false });
const DELEGATED = { delegated: true, skipped: false };

/** What the PC's form sends: every item it did not show comes back skipped. */
function pcAnswer(items: Record<number, object>, finish?: true): AskQuestionAnswer {
  return {
    answers: FORM.questions.map((_, i) => (items[i] as never) ?? { skipped: true }),
    ...(finish ? { finish } : {}),
  };
}

function send(r: Rig, clientId: string, answers: object[]) {
  const request = r.bridge.view(clientId).requests[0];
  r.bridge.phone(clientId, { type: "answer", requestId: request.requestId, answers });
}

function questionsOn(r: Rig, clientId: string): string[] {
  return r.bridge
    .view(clientId)
    .requests.flatMap((req) => (req.kind === "question" ? req.questions.map((x) => x.question) : []));
}

describe("a setup form on party phones", () => {
  let r: Rig;
  let tomKey = "";
  beforeEach(async () => {
    r = rig();
    await r.runtime.start({}, r.story.multiplayer!.couchPlayers!);
    claim(r, "c1", "ada");
    tomKey = claim(r, "c2", "tom");
  });

  it("sends each phone only its own questions, and keeps the shared ones for the PC", () => {
    const id = r.ask(FORM);
    expect(id).not.toBeNull();
    expect(questionsOn(r, "c1")).toEqual(["ADA_kind", "ADA_name"]);
    expect(questionsOn(r, "c2")).toEqual(["TOM_kind"]);
    expect(r.bridge.view("c1").requests[0]).toMatchObject({ kind: "question", setup: true });
    expect(r.form).toMatchObject({ id, answered: [], onPhone: [1, 4, 2] });
    expect(r.form!.phones.map((p) => [p.name, p.count, p.status])).toEqual([
      ["Ada", 2, "answering"],
      ["Tom", 1, "answering"],
    ]);
  });

  it("answers the GM once every part is in, in the order it asked", () => {
    r.ask(FORM);
    send(r, "c2", [pick("B")]);
    expect(r.form!.phones.map((p) => p.status)).toEqual(["answering", "done"]);
    r.runtime.answerSetupForm(r.form!.id, pcAnswer({ 0: pick("A"), 3: { customText: "None", skipped: false } }));
    expect(r.answers).toEqual([]);
    expect(r.form!.answered).toEqual([0, 2, 3]);
    send(r, "c1", [DELEGATED, pick("A")]);
    expect(r.answers).toEqual([
      {
        answers: [pick("A"), DELEGATED, pick("B"), { customText: "None", skipped: false }, pick("A")],
      },
    ]);
    expect(r.form).toBeNull();
    expect(questionsOn(r, "c1")).toEqual([]);
  });

  it("never sends a phone another player's questions or answers", () => {
    r.ask(FORM);
    send(r, "c2", [{ customText: "TOM_SECRET_ANSWER", skipped: false }]);
    r.runtime.refreshViews();
    for (const hidden of ["TOM_kind", "TOM_SECRET_ANSWER", "SHARED_"]) {
      expect(r.bridge.wireTo("c1")).not.toContain(hidden);
    }
    expect(r.bridge.wireTo("c2")).not.toContain("ADA_");
    expect(r.bridge.wireTo("c2")).not.toContain("SHARED_");
  });

  it("keeps a phone's part open until it is complete, and refuses 'You decide' where it can't be", () => {
    r.ask({
      setup: true,
      questions: [q("lines", { target_player_name: "Ada", no_delegate: true })],
    });
    expect(r.bridge.view("c1").requests[0]).toMatchObject({ questions: [{ noDelegate: true }] });
    send(r, "c1", [DELEGATED]);
    send(r, "c1", [{ skipped: true }]);
    expect(r.answers).toEqual([]);
    expect(r.bridge.toasts("c1")).toEqual(["Answer every question first.", "Answer every question first."]);
    send(r, "c1", [{ customText: "None", skipped: false }]);
    expect(r.answers).toEqual([{ answers: [{ customText: "None", skipped: false }] }]);
  });

  it("asks a player with no connected phone on the PC", () => {
    r.bridge.onEvent({ kind: "disconnected", clientId: "c2" });
    r.ask(FORM);
    expect(r.form!.onPhone).toEqual([1, 4]);
    r.runtime.answerSetupForm(r.form!.id, pcAnswer({ 0: pick("A"), 2: pick("B"), 3: pick("B") }));
    send(r, "c1", [pick("A"), pick("B")]);
    expect(r.answers[0]!.answers).toEqual([pick("A"), pick("A"), pick("B"), pick("B"), pick("B")]);
  });

  it("leaves the whole form to the PC when nothing is for a phone", () => {
    expect(r.ask({ setup: true, questions: [q("SHARED", { setup_step: "setting" })] })).toBeNull();
    r.bridge.onEvent({ kind: "disconnected", clientId: "c1" });
    r.bridge.onEvent({ kind: "disconnected", clientId: "c2" });
    expect(r.ask(FORM)).toBeNull();
    expect(r.form).toBeNull();
  });

  it("does not let an untargeted shared form go to the spotlight holder", () => {
    r.bridge.phone("c1", { type: "spotlight_take" });
    expect(r.ask({ setup: true, questions: [q("SHARED", { setup_step: "setting" })] })).toBeNull();
    expect(questionsOn(r, "c1")).toEqual([]);
  });

  it("keeps a dropped phone's part waiting, and gives it back on reconnect", () => {
    r.ask(FORM);
    r.bridge.onEvent({ kind: "disconnected", clientId: "c2" });
    expect(r.form!.phones[1]).toMatchObject({ name: "Tom", status: "offline" });
    expect(r.form!.onPhone).toContain(2);
    r.bridge.onEvent({ kind: "connected", clientId: "c3", userAgent: "x" });
    r.bridge.phone("c3", { type: "hello", token: TOKEN, playerId: "tom", seatKey: tomKey });
    expect(questionsOn(r, "c3")).toEqual(["TOM_kind"]);
    expect(r.form!.phones[1].status).toBe("answering");
  });

  it("moves a part to the PC on 'Answer here'", () => {
    r.ask(FORM);
    const tom = r.form!.phones[1].requestId;
    r.bridge.onEvent({ kind: "disconnected", clientId: "c2" });
    r.runtime.takeSetupPart(tom);
    expect(r.form!.onPhone).toEqual([1, 4]);
    expect(r.form!.phones.map((p) => p.name)).toEqual(["Ada"]);
    send(r, "c1", [pick("A"), pick("A")]);
    r.runtime.answerSetupForm(r.form!.id, pcAnswer({ 0: pick("A"), 2: pick("B"), 3: pick("B") }));
    expect(r.answers[0]!.answers[2]).toEqual(pick("B"));
  });

  it("leaves a part's questions to the GM on 'Decide for them', and takes them off the phone", () => {
    r.ask(FORM);
    r.runtime.decideSetupPart(r.form!.phones[1].requestId);
    expect(questionsOn(r, "c2")).toEqual([]);
    expect(r.form!.answered).toEqual([2]);
    send(r, "c1", [pick("A"), pick("A")]);
    r.runtime.answerSetupForm(r.form!.id, pcAnswer({ 0: pick("A"), 3: pick("B") }));
    expect(r.answers[0]!.answers[2]).toEqual(DELEGATED);
  });

  it("moves what may not be delegated to the PC on 'Decide for them'", () => {
    r.ask({
      setup: true,
      questions: [
        q("kind", { target_player_name: "Ada" }),
        q("lines", { target_player_name: "Ada", no_delegate: true }),
      ],
    });
    r.runtime.decideSetupPart(r.form!.phones[0].requestId);
    expect(r.answers).toEqual([]);
    expect(r.form).toMatchObject({ answered: [0], onPhone: [], phones: [] });
  });

  it("'Finish it for me' on the PC delegates the phones' questions too", () => {
    r.ask(FORM);
    send(r, "c2", [pick("B")]);
    r.runtime.answerSetupForm(r.form!.id, pcAnswer({ 0: DELEGATED, 3: pick("B") }, true));
    expect(r.answers).toEqual([
      { answers: [DELEGATED, DELEGATED, pick("B"), pick("B"), DELEGATED], finish: true },
    ]);
    expect(questionsOn(r, "c1")).toEqual([]);
  });

  it("cancels every open part on Stop, and ignores a late answer", () => {
    const id = r.ask(FORM)!;
    const ada = r.bridge.view("c1").requests[0].requestId;
    r.runtime.cancelRequest(id);
    expect(questionsOn(r, "c1")).toEqual([]);
    expect(questionsOn(r, "c2")).toEqual([]);
    expect(r.form).toBeNull();
    r.bridge.phone("c1", { type: "answer", requestId: ada, answers: [pick("A"), pick("A")] });
    expect(r.answers).toEqual([]);
    expect(r.table!.pending).toEqual([]);
  });

  it("leaves the rest of the form to the PC when the table closes, keeping what was answered", async () => {
    r.ask(FORM);
    send(r, "c2", [pick("B")]);
    await r.runtime.stop();
    expect(r.returned).toEqual([]);
    expect(r.form).toMatchObject({ answered: [2], onPhone: [], phones: [] });
    r.runtime.answerSetupForm(
      r.form!.id,
      pcAnswer({ 0: pick("A"), 1: pick("A"), 3: pick("B"), 4: pick("A") }),
    );
    expect(r.answers[0]!.answers[2]).toEqual(pick("B"));
  });

  it("answers as skipped when the page is going away", async () => {
    r.ask(FORM);
    await r.runtime.stop({ returnToDesktop: false });
    expect(r.answers).toEqual([null]);
    expect(r.form).toBeNull();
  });

  it("moves a removed player's part to the PC", () => {
    r.ask(FORM);
    r.runtime.removePlayer("tom");
    expect(r.form!.onPhone).toEqual([1, 4]);
    expect(r.returned).toEqual([]);
  });
});

describe("which questions go to a phone", () => {
  const ada = { id: "ada", name: "Ada" };
  it("gives a lone character's own untargeted steps to their phone", () => {
    const solo = story([{ id: "ada", name: "Ada", color: "#ec4899" }]);
    const request: AskQuestionRequest = {
      setup: true,
      questions: [q("world", { setup_step: "setting" }), q("me", { setup_step: "name_look" })],
    };
    expect(phoneQuestions(request, [ada], solo)).toEqual([{ playerId: "ada", indexes: [1] }]);
    // Named by the character rather than the seat, it is still theirs.
    const named = { setup: true as const, questions: [q("me", { setup_step: "name_look", target_player_name: "Kael" })] };
    expect(phoneQuestions(named, [ada], solo)).toEqual([{ playerId: "ada", indexes: [0] }]);
    // With two characters an untargeted step is nobody's.
    expect(phoneQuestions(request, [ada], story())).toEqual([]);
  });
});

describe("the protocol's answer limit", () => {
  const answer = (n: number) =>
    parsePhoneMessage(
      JSON.stringify({ type: "answer", requestId: "r", answers: Array(n).fill(DELEGATED) }),
    );
  it("takes a whole form of 12, with 'You decide'", () => {
    expect(answer(12)).toMatchObject({ answers: Array(12).fill(DELEGATED) });
    expect(answer(13)).toBeNull();
  });
});
