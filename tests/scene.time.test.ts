/** The calendar (living world slice W1): it only goes forward, and one turn's skip counts once. */
import { describe, expect, it } from "vitest";
import {
  advance,
  applyTime,
  DAY_PARTS,
  formatTime,
  newTurnTime,
  stepsOf,
  type SceneTime,
  type TimeRequest,
  type TimeSource,
  type TurnTime,
} from "@/app/misc/scene/time";
import { BUILTIN_SYSTEMS } from "@/app/misc/systems";

const d3evening: SceneTime = { day: 3, part: "evening" };

function play(calls: [TimeSource, TimeRequest][], from: SceneTime | undefined = d3evening) {
  let now = from;
  let turn: TurnTime = newTurnTime();
  for (const [source, req] of calls) {
    const moved = applyTime(now, req, source, turn);
    if (!moved) continue;
    now = moved.time;
    turn = moved.turn;
  }
  return { now, turn };
}

const untilMorning: TimeRequest = { until: "morning" };

describe("advance", () => {
  it("goes forward to the next such part, and nowhere when already there", () => {
    expect(advance(d3evening, untilMorning)).toEqual({ day: 4, part: "morning" });
    expect(advance(d3evening, { until: "evening" })).toEqual(d3evening);
    expect(advance(d3evening, { until: "night" })).toEqual({ day: 3, part: "night" });
  });
  it("keeps the part with days, and days with until is that part that many days on", () => {
    expect(advance(d3evening, { days: 3 })).toEqual({ day: 6, part: "evening" });
    expect(advance(d3evening, { days: 1, until: "morning" })).toEqual({ day: 4, part: "morning" });
    expect(advance(d3evening, { days: 1.9 })).toEqual({ day: 4, part: "evening" });
    expect(advance(d3evening, { days: -4 })).toEqual(d3evening);
    expect(advance(d3evening, { days: 99999 })).toEqual({ day: 3653, part: "evening" });
  });
  it("steps parts across the dawn", () => {
    expect(advance(d3evening, { parts: 1 })).toEqual({ day: 3, part: "night" });
    expect(advance({ day: 3, part: "small hours" }, { parts: 2 })).toEqual({ day: 4, part: "morning" });
  });
  it("honours onlyFrom", () => {
    const end: TimeRequest = { until: "dawn", onlyFrom: ["evening", "night", "small hours"] };
    expect(advance({ day: 3, part: "morning" }, end)).toEqual({ day: 3, part: "morning" });
    expect(advance({ day: 3, part: "small hours" }, end)).toEqual({ day: 4, part: "dawn" });
  });
  it("moves forward or stays for every pair of parts", () => {
    for (const from of DAY_PARTS) {
      for (const until of DAY_PARTS) {
        const start: SceneTime = { day: 2, part: from };
        const end = advance(start, { until });
        expect(end.part).toBe(until);
        expect(stepsOf(end)).toBeGreaterThanOrEqual(stepsOf(start));
        expect(stepsOf(end) - stepsOf(start)).toBeLessThan(DAY_PARTS.length);
      }
    }
  });
});

describe("a rest and a scene change count once (the plan's table)", () => {
  it("rest until morning, then scene until morning", () => {
    expect(play([["rest", untilMorning], ["scene", untilMorning]]).now).toEqual({ day: 4, part: "morning" });
  });
  it("scene until morning, then rest until morning", () => {
    expect(play([["scene", untilMorning], ["rest", untilMorning]]).now).toEqual({ day: 4, part: "morning" });
  });
  it("21-day rest, then scene days 21", () => {
    const out = play([["rest", { days: 21 }], ["scene", { days: 21 }]]);
    expect(out.now).toEqual({ day: 24, part: "evening" });
    expect(out.turn.daysCrossed).toBe(21);
  });
  it("rest until morning, then scene until evening", () => {
    expect(play([["rest", untilMorning], ["scene", { until: "evening" }]]).now).toEqual({ day: 4, part: "evening" });
  });
  it("adds up two scene calls in one turn", () => {
    expect(play([["scene", { days: 2 }], ["scene", { days: 2 }]]).now).toEqual({ day: 7, part: "evening" });
  });
});

describe("with no calendar yet", () => {
  it("sets the day and part from a scene without passing time; a rest does nothing", () => {
    const first = applyTime(undefined, { days: 200, until: "night" }, "scene", newTurnTime())!;
    expect(first.time).toEqual({ day: 200, part: "night" });
    expect(first.dawns).toBe(0);
    expect(applyTime(undefined, { days: 0 }, "scene", newTurnTime())!.time).toEqual({ day: 1, part: "morning" });
    expect(applyTime(undefined, { days: 3 }, "rest", newTurnTime())).toBeNull();
  });
});

describe("time never goes backwards", () => {
  it("holds over 2,000 seeded call sequences", () => {
    let seed = 7;
    const next = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    for (let i = 0; i < 2000; i++) {
      let now: SceneTime = { day: 1 + next(5), part: DAY_PARTS[next(6)] };
      let turn = newTurnTime();
      for (let c = 0; c < 1 + next(5); c++) {
        const req: TimeRequest = {};
        if (next(2)) req.until = DAY_PARTS[next(6)];
        if (next(3) === 0) req.days = next(30) - 5;
        if (next(4) === 0) req.parts = next(4);
        if (next(5) === 0) req.onlyFrom = [DAY_PARTS[next(6)]];
        const moved = applyTime(now, req, next(2) ? "rest" : "scene", turn)!;
        expect(stepsOf(moved.time)).toBeGreaterThanOrEqual(stepsOf(now));
        expect(moved.dawns).toBe(moved.time.day - now.day);
        now = moved.time;
        turn = moved.turn;
      }
    }
  });
});

describe("the systems' lengths", () => {
  it("has a length for every Fantastic Realms rest, and Blood & Bone's session", () => {
    const realms = BUILTIN_SYSTEMS.find((s) => s.id === "fantastic-realms")!;
    expect(Object.keys(realms.restTimes!).sort()).toEqual(Object.keys(realms.rests!).sort());
    const bb = BUILTIN_SYSTEMS.find((s) => s.id === "blood-and-bone")!;
    expect(bb.sessionEndTime).toEqual({ until: "dawn", onlyFrom: ["evening", "night", "small hours"] });
  });
  it("formats", () => {
    expect(formatTime(d3evening)).toBe("Day 3, evening");
  });
});
