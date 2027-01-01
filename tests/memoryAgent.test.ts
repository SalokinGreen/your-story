/**
 * Layer 4 hardening: runMemoryAgent decides what from a completed turn is
 * worth persisting to storyData.memory - taking that judgment off the GM's
 * own tool-calling loop (add_memory is no longer in its live tool set, see
 * ai_staged.ts's stateToolNames). Same fetch("/api/generate") pattern as
 * reflection.test.ts mocks callReflectionApi's fetch call.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { runMemoryAgent } from "../app/misc/memoryAgent";
import { StoryData, NPC, MemoryEntry } from "../app/misc/structs";

function createMockStoryData(overrides: Partial<StoryData> = {}): StoryData {
  return {
    story_name: "Test Story",
    player_name: "Hero",
    premise: "A test adventure",
    scene: { parts: [] },
    stats: [],
    resources: [],
    inventory: [],
    abilities: [],
    achievements: [],
    lore: [],
    memory: [],
    npcs: [],
    ...overrides,
  } as StoryData;
}

function npc(overrides: Partial<NPC> = {}): NPC {
  return {
    id: "npc-1",
    name: "Marcus",
    description: "A merchant",
    role: "Merchant",
    status: "alive",
    relationship: "Stranger",
    attitude: "neutral",
    createdAt: Date.now(),
    ...overrides,
  };
}

describe("runMemoryAgent", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("is a no-op for empty narration without calling the API", async () => {
    const storyData = createMockStoryData();
    const fetchMock = vi.fn();
    global.fetch = fetchMock as unknown as typeof fetch;

    const result = await runMemoryAgent(storyData, "", "I look around", {
      model: "test-model",
      token: "tok",
    });

    expect(result.ran).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(storyData.memory).toHaveLength(0);
  });

  it("appends candidate memories with clamped importance", async () => {
    const storyData = createMockStoryData();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        content: JSON.stringify([
          { content: "Owes the blacksmith 50 gold", importance: 7 },
          { content: "Vault password: MOONRISE", importance: 15 }, // out of range
        ]),
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const result = await runMemoryAgent(
      storyData,
      "The blacksmith agrees to the loan, and whispers the vault code.",
      "Ask the blacksmith for a loan",
      { model: "test-model", token: "tok" },
    );

    expect(result.ran).toBe(true);
    expect(result.entriesAdded).toBe(2);
    expect(storyData.memory).toHaveLength(2);
    const entries = storyData.memory as MemoryEntry[];
    expect(entries[0].content).toBe("Owes the blacksmith 50 gold");
    expect(entries[0].importance).toBe(7);
    expect(entries[1].importance).toBe(10); // clamped from 15
    expect(entries[0].embedded).toBe(false);
  });

  it("caps entries at MAX_ENTRIES_PER_TURN even if the model returns more", async () => {
    const storyData = createMockStoryData();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        content: JSON.stringify([
          { content: "Fact one" },
          { content: "Fact two" },
          { content: "Fact three" },
          { content: "Fact four - should be dropped" },
        ]),
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const result = await runMemoryAgent(storyData, "A busy turn.", "Do a lot", {
      model: "test-model",
      token: "tok",
    });

    expect(result.entriesAdded).toBe(3);
    expect(storyData.memory).toHaveLength(3);
  });

  it("returns ran: true with zero entries when nothing is worth remembering", async () => {
    const storyData = createMockStoryData();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ content: "[]" }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const result = await runMemoryAgent(
      storyData,
      "You walk down the corridor. Nothing happens.",
      "Walk down the corridor",
      { model: "test-model", token: "tok" },
    );

    expect(result.ran).toBe(true);
    expect(result.entriesAdded).toBe(0);
    expect(storyData.memory).toHaveLength(0);
  });

  it("tags entityIds by matching tracked NPC names, same as the old add_memory handler", async () => {
    const storyData = createMockStoryData({ npcs: [npc({ name: "Marcus" })] });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        content: JSON.stringify([
          { content: "Marcus is secretly working for the thieves' guild", importance: 8 },
        ]),
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    await runMemoryAgent(storyData, "...", "...", {
      model: "test-model",
      token: "tok",
    });

    const entry = storyData.memory[0] as MemoryEntry;
    expect(entry.entityIds).toEqual(["Marcus"]);
  });

  it("parses a response wrapped in a markdown code fence", async () => {
    const storyData = createMockStoryData();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        content: '```json\n[{"content": "Deadline: reach the temple by dawn", "importance": 8}]\n```',
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const result = await runMemoryAgent(storyData, "...", "...", {
      model: "test-model",
      token: "tok",
    });

    expect(result.entriesAdded).toBe(1);
    expect(storyData.memory[0]).toMatchObject({
      content: "Deadline: reach the temple by dawn",
    });
  });

  it("fails open (no entries, ran: false) when the API call errors", async () => {
    const storyData = createMockStoryData();
    const fetchMock = vi.fn().mockRejectedValue(new Error("network down"));
    global.fetch = fetchMock as unknown as typeof fetch;

    const result = await runMemoryAgent(storyData, "Something happens.", "Do it", {
      model: "test-model",
      token: "tok",
    });

    expect(result.ran).toBe(false);
    expect(storyData.memory).toHaveLength(0);
  });

  it("fails open when the API response isn't ok", async () => {
    const storyData = createMockStoryData();
    const fetchMock = vi.fn().mockResolvedValue({ ok: false });
    global.fetch = fetchMock as unknown as typeof fetch;

    const result = await runMemoryAgent(storyData, "Something happens.", "Do it", {
      model: "test-model",
      token: "tok",
    });

    expect(result.ran).toBe(false);
  });

  it("skips a candidate with an empty content string", async () => {
    const storyData = createMockStoryData();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        content: JSON.stringify([{ content: "   " }, { content: "A real fact" }]),
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const result = await runMemoryAgent(storyData, "...", "...", {
      model: "test-model",
      token: "tok",
    });

    expect(result.entriesAdded).toBe(1);
    expect(storyData.memory[0]).toMatchObject({ content: "A real fact" });
  });
});

describe("runMemoryAgent: what people remember", () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  const marta = npc({ id: "m", name: "Marta" });
  const osk = npc({ id: "o", name: "Osk" });
  const pell = npc({ id: "p", name: "Pell" });
  const api = { model: "test-model", token: "tok" };
  const entry = { who: "Marta", about: "Ilse", memory: "Ilse took the toll money.", importance: 7 };
  const held = { text: "Ilse paid for Pell's drink.", about: "solo", importance: 9 };

  function quay(extra: Partial<StoryData> = {}): StoryData {
    return createMockStoryData({
      player_name: "Ilse",
      npcs: [marta, osk, pell],
      scene: { parts: [] } as unknown as StoryData["scene"],
      sceneState: {
        present: [{ npcId: "m" }],
        hidden: [{ npcId: "p" }],
        inPlay: [],
        startedAtPart: 0,
        rev: 2,
        time: { day: 3, part: "evening" },
      },
      npcMemory: {
        m: {
          memories: [
            held,
            { text: "Ilse tipped her hat.", about: "solo", importance: 4 },
            { text: "Ilse mended my net.", about: "solo", importance: 6 },
            { text: "Ilse sang off key.", about: "solo", importance: 5 },
          ],
          views: { solo: "Likes her." },
        },
      },
      ...extra,
    });
  }

  function keeper(content: string) {
    const bodies: { messages: { content: string }[] }[] = [];
    global.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return { ok: true, json: async () => ({ content }) } as unknown as Response;
    }) as unknown as typeof fetch;
    return bodies;
  }

  const reply = (extra: Record<string, unknown>) => JSON.stringify({ memories: [], scene: {}, ...extra });

  it("asks nothing about remembering without a scene record", async () => {
    const bodies = keeper("[]");
    await runMemoryAgent(createMockStoryData(), "Rain.", "I wait", api);
    const sent = bodies[0].messages.map((m) => m.content).join("\n");
    expect(sent).not.toMatch(/remembers|Could have seen/);
  });

  it("lists the witnesses with their two strongest memories, and no hidden name", async () => {
    const bodies = keeper(reply({}));
    const before = { present: [{ npcId: "o" }], hidden: [], inPlay: [], startedAtPart: 0, rev: 1 };
    await runMemoryAgent(quay(), "Rain.", "I wait", api, undefined, before);
    const user = bodies[0].messages[1].content;
    // The memory naming Pell is left out while Pell is hidden.
    expect(user).toContain(
      "Could have seen it:\n- Marta | thinks of Ilse: Likes her. | remembers: Ilse mended my net. / Ilse sang off key.\n- Osk",
    );
    expect(bodies[0].messages.map((m) => m.content).join("\n")).not.toContain("Pell");
  });

  it("returns what is remembered when there are no story memories, and writes nothing", async () => {
    keeper(reply({ remembers: [entry] }));
    const s = quay();
    const out = await runMemoryAgent(s, "Ilse takes the money.", "I take it", api);
    expect(out.remembers).toEqual([
      { npcId: "m", memory: { text: entry.memory, about: "solo", importance: 7, day: 3 } },
    ]);
    expect(out.entriesAdded).toBe(0);
    expect(s.npcMemory!.m.memories).toHaveLength(4);
  });

  it("counts someone who arrived this turn, and someone who left during it", async () => {
    keeper(reply({ scene: { arrived: ["Osk"] }, remembers: [{ ...entry, who: "Osk" }] }));
    const arrived = await runMemoryAgent(quay(), "Osk walks in.", "I take it", api);
    expect(arrived.remembers?.[0].npcId).toBe("o");

    keeper(reply({ remembers: [{ ...entry, who: "Osk" }] }));
    const before = { present: [{ npcId: "o" }], hidden: [], inPlay: [], startedAtPart: 0, rev: 1 };
    const left = await runMemoryAgent(quay(), "Osk leaves.", "I take it", api, undefined, before);
    expect(left.remembers?.[0].npcId).toBe("o");
  });

  const good = JSON.stringify(entry);
  const memories = '[{"content": "Owes Marta a crown", "importance": 6}]';
  it.each([
    ["a remembers of the wrong type", `{"memories": ${memories}, "scene": {"arrived": ["Osk"]}, "remembers": "Marta"}`, true, false],
    ["no remembers", `{"memories": ${memories}, "scene": {"arrived": ["Osk"]}}`, true, false],
    ["a broken remembers", `{"memories": ${memories}, "scene": {"arrived": ["Osk"]}, "remembers": [{who}]}`, true, false],
    ["a broken scene", `{"memories": ${memories}, "scene": {"arrived": [Osk]}, "remembers": [${good}]}`, false, true],
    ["a reply cut off", `{"memories": ${memories}, "scene": {"arrived": ["Osk"]}, "remembers": [{"who"`, true, false],
  ])("keeps the other parts from %s", async (_name, content, hasScene, hasRemembers) => {
    keeper(content);
    const s = quay();
    const out = await runMemoryAgent(s, "Osk walks in.", "I take it", api);
    expect(s.memory).toHaveLength(1);
    expect(Boolean(out.scene)).toBe(hasScene);
    expect(Boolean(out.remembers)).toBe(hasRemembers);
  });

  it("remembers nothing in session zero", async () => {
    keeper(reply({ remembers: [entry] }));
    const out = await runMemoryAgent(quay({ sessionZeroActive: true }), "Rain.", "I wait", api);
    expect(out.remembers).toBeUndefined();
  });
});
