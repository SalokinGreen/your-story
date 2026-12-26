import type { StoryData, ScenePart } from "./structs";
import { computeSceneKey } from "./reasoningTiers";
import { enqueueImageJob, type ImageJobDeps, type ImageJobRequest } from "./imageJobs";
import { pickImageProvider } from "./imageProvider";
import {
  collectRecentFaces,
  readWindow,
  selectPortraitCandidates,
  visibleTurns,
} from "./recentFaces";

const pending = new Set<string>();
/** Turn ids the journal keeps, enough to refuse a replayed commit. */
const JOURNAL_PARTS = 200;

/** A manual or automatic portrait of this person is being written or painted. */
export function isPortraitBeingPainted(npcId: string): boolean {
  return [...pending].some((k) => JSON.parse(k)[2] === npcId);
}
const portraitKey = (story: string, npc: string) => JSON.stringify(["portrait", story, npc]);

// Hold through prompt writing and settlement. Manual work remains available
// on older webviews without Web Locks, automatic work fails closed. Resolves
// false when someone else already holds this person, so nothing ran.
export async function withPortraitLock(
  story: string,
  npc: string,
  automatic: boolean,
  work: () => Promise<void>
) {
  const key = portraitKey(story, npc);
  if (pending.has(key)) return false;
  pending.add(key);
  try {
    if (navigator.locks) {
      return await navigator.locks.request(key, { ifAvailable: true }, async (lock) => {
        if (!lock) return false;
        await work();
        return true;
      });
    }
    if (!automatic) await work();
    return !automatic;
  } finally {
    pending.delete(key);
  }
}

export function paintPortrait(req: ImageJobRequest, deps: ImageJobDeps) {
  return new Promise<void>((resolve) => {
    enqueueImageJob(req, {
      ...deps,
      onSettled(...args) {
        resolve();
        deps.onSettled?.(...args);
      },
    });
  });
}

/** Restart: the new playthrough starts with no attempts behind it. */
export function forgetPortraitAttempts(story: string) {
  try {
    localStorage.removeItem(JSON.stringify(["cast", story]));
  } catch {
    // Storage is off; there is no journal to forget.
  }
}

// `jobId` is the picture on its way: the person holding it is still eligible.
function eligible(
  sd: StoryData | null,
  part: ScenePart,
  id: string,
  name: string,
  jobId?: string
) {
  const npc = sd?.npcs?.find((n) => n.id === id);
  return (
    !!sd &&
    !sd.multiplayer?.enabled &&
    !sd.multiplayer?.couchPlayers?.length &&
    !!npc &&
    (!npc.portraitImageId || npc.portraitImageId === jobId) &&
    !npc.custom_symbol_url &&
    npc.name.trim().toLowerCase() === name.toLowerCase() &&
    sd.scene.parts.some((p) => p.id === part.id && p.content === part.content)
  );
}

interface PortraitJournal {
  /** Everyone ever tried automatically in this story: never tried again. */
  attempted: string[];
  /** Attempts made in each scene, against the cap. */
  scenes: Record<string, number>;
  parts: string[];
}

// The device journal survives undo, stale tabs and a crash before the next
// story save. The story copy also travels with the save. A failed or cancelled
// attempt stays in `attempted`: retrying is the player's own button.
export async function schedulePortraits(
  story: string,
  sd: StoryData,
  part: ScenePart,
  costTurnId: string,
  deps: ImageJobDeps,
  save: () => Promise<boolean>
) {
  const settings = deps.getSettings();
  if (
    !part.id ||
    !settings.automaticPortraits ||
    !pickImageProvider(settings, deps.keys) ||
    !navigator.locks ||
    // Setup chat is not narration: no paid work before the game starts.
    sd.sessionZeroActive ||
    sd.multiplayer?.enabled ||
    sd.multiplayer?.couchPlayers?.length
  )
    return;
  const size = readWindow();
  const turns = visibleTurns(sd.scene.parts, size);
  if (turns.at(-1)?.partId !== part.id) return;
  const faces = collectRecentFaces(turns, size);
  const scene = computeSceneKey(sd);
  const key = JSON.stringify(["cast", story]);
  const trigger = { ...part };
  const jobs: Promise<unknown>[] = [];
  await navigator.locks.request(key, { ifAvailable: true }, async (lock) => {
    if (!lock) return;
    const prior = sd.imageState?.portraits;
    const journal: PortraitJournal = {
      attempted: [],
      scenes: {},
      parts: [],
      ...JSON.parse(localStorage.getItem(key) ?? "{}"),
    };
    const attempted = new Set(journal.attempted);
    const parts = new Set(journal.parts);
    let count = journal.scenes[scene] ?? 0;
    prior?.attempted.forEach((id) => attempted.add(id));
    prior?.parts.forEach((id) => parts.add(id));
    if (prior?.scene === scene) count = Math.max(count, prior.count);
    if (parts.has(part.id!)) return;
    parts.add(part.id!);
    const ids = selectPortraitCandidates(
      faces.filter(
        (f) =>
          f.npcId &&
          !attempted.has(f.npcId) &&
          !isPortraitBeingPainted(f.npcId) &&
          eligible(sd, trigger, f.npcId, f.label)
      ),
      Math.min(2, settings.portraitCap ?? 2) - count
    );
    ids.forEach((id) => attempted.add(id));
    count += ids.length;
    const portraits = {
      scene,
      count,
      attempted: [...attempted],
      parts: [...parts].slice(-JOURNAL_PARTS),
    };
    localStorage.setItem(
      key,
      JSON.stringify({
        attempted: portraits.attempted,
        parts: portraits.parts,
        scenes: { ...journal.scenes, [scene]: count },
      } satisfies PortraitJournal)
    );
    sd.imageState = { gmImagesInScene: 0, ...sd.imageState, portraits };
    // The page's state is a copy of the turn's object: it needs this too, or
    // its next save drops the reservation.
    deps.patchStoryData((live) => ({
      ...live,
      imageState: { gmImagesInScene: 0, ...live.imageState, portraits },
    }));
    if (!ids.length) return;
    if (!(await save())) return;
    for (const id of ids) {
      const face = faces.find((f) => f.npcId === id)!;
      jobs.push(
        withPortraitLock(story, id, true, async () => {
          if (!eligible(deps.getStoryData(), trigger, id, face.label)) return;
          const description =
            "Head and shoulders portrait of a person with " + face.appearance + ".";
          // The id goes on the NPC at once, like every other picture's, so an
          // undo snapshot, a reopened page and the GM all see it coming.
          const jobId = deps.io?.newId?.() ?? crypto.randomUUID();
          const holds = (s: StoryData) =>
            s.npcs?.find((n) => n.id === id)?.portraitImageId === jobId;
          await paintPortrait(
            {
              storyId: story,
              subject: "npc",
              description,
              finalPrompt: description,
              featuring: [],
              target: { kind: "npc", npcId: id },
              requestedBy: "player",
              automaticPartId: part.id,
              reuseId: jobId,
              costTurnId,
            },
            {
              ...deps,
              getStoryData: () => {
                const live = deps.getStoryData();
                return eligible(live, trigger, id, face.label, jobId) ? live : null;
              },
              patchStoryData: (patch) =>
                deps.patchStoryData((live) => {
                  const next = patch(live);
                  // Taking back a picture that never came is always safe.
                  if (holds(live) && !holds(next)) return dropSnapshots(next, jobId);
                  if (!eligible(live, trigger, id, face.label, jobId)) return live;
                  return updateSnapshots(next, trigger, id);
                }),
            }
          );
        })
      );
    }
  });
  return { done: Promise.all(jobs) };
}

function dropSnapshots(next: StoryData, imageId: string): StoryData {
  const parts = next.scene.parts.map((p) =>
    p.publicMentions?.some((m) => m.portrait === imageId)
      ? {
          ...p,
          publicMentions: p.publicMentions.map((m) =>
            m.portrait === imageId ? { ...m, portrait: undefined } : m
          ),
        }
      : p
  );
  return { ...next, scene: { ...next.scene, parts } };
}

function updateSnapshots(next: StoryData, trigger: ScenePart, id: string): StoryData {
  const portrait = next.npcs.find(n => n.id === id)?.portraitImageId;
  const start = next.scene.parts.findIndex(p => p.id === trigger.id);
  if (!portrait || start < 0) return next;
  const parts = next.scene.parts.map((p, index) => {
    if (index < start || !p.publicMentions) return p;
    const publicMentions = p.publicMentions.map(m =>
      m.npcId === id && !m.portrait && !m.custom ? { ...m, portrait } : m
    );
    return { ...p, publicMentions };
  });
  return { ...next, scene: { ...next.scene, parts } };
}
