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
const portraitKey = (story: string, npc: string) => JSON.stringify(["portrait", story, npc]);

// Hold through prompt writing and settlement. Manual work remains available
// on older webviews without Web Locks, automatic work fails closed.
export async function withPortraitLock(
  story: string,
  npc: string,
  automatic: boolean,
  work: () => Promise<void>
) {
  const key = portraitKey(story, npc);
  if (pending.has(key)) return;
  pending.add(key);
  try {
    if (navigator.locks) {
      await navigator.locks.request(key, { ifAvailable: true }, (lock) =>
        lock ? work() : undefined
      );
    } else if (!automatic) await work();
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

function eligible(sd: StoryData | null, part: ScenePart, id: string, name: string) {
  const npc = sd?.npcs?.find((n) => n.id === id);
  return (
    !!sd &&
    !sd.multiplayer?.enabled &&
    !sd.multiplayer?.couchPlayers?.length &&
    !!npc &&
    !npc.portraitImageId &&
    !npc.custom_symbol_url &&
    npc.name.trim().toLowerCase() === name.toLowerCase() &&
    sd.scene.parts.some((p) => p.id === part.id && p.content === part.content)
  );
}

// The device journal survives undo, stale tabs and a crash before the next
// story save. The story copy also travels with the save.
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
    sd.multiplayer?.enabled ||
    sd.multiplayer?.couchPlayers?.length
  )
    return;
  const size = readWindow();
  const turns = visibleTurns(sd.scene.parts, size);
  if (turns.at(-1)?.partId !== part.id) return;
  const faces = collectRecentFaces(turns, size);
  const scene = computeSceneKey(sd);
  const key = JSON.stringify(["cast", story, scene]);
  const trigger = { ...part };
  const jobs: Promise<void>[] = [];
  await navigator.locks.request(key, { ifAvailable: true }, async (lock) => {
    if (!lock) return;
    const prior = sd.imageState?.portraits;
    const journal = JSON.parse(localStorage.getItem(key) ?? '{"attempted":[],"parts":[]}');
    const attempted = new Set<string>(journal.attempted);
    const parts = new Set<string>(journal.parts);
    if (prior?.scene === scene) {
      prior.attempted.forEach((id) => attempted.add(id));
      prior.parts.forEach((id) => parts.add(id));
    }
    if (parts.has(part.id!)) return;
    parts.add(part.id!);
    const ids = selectPortraitCandidates(
      faces.filter(
        (f) =>
          f.npcId &&
          !attempted.has(f.npcId) &&
          !pending.has(portraitKey(story, f.npcId)) &&
          eligible(sd, trigger, f.npcId, f.label)
      ),
      Math.min(2, settings.portraitCap ?? 2) - attempted.size
    );
    ids.forEach((id) => attempted.add(id));
    const portraits = { scene, attempted: [...attempted], parts: [...parts] };
    localStorage.setItem(key, JSON.stringify(portraits));
    sd.imageState = { gmImagesInScene: 0, ...sd.imageState, portraits };
    if (!ids.length) return;
    if (!(await save())) return;
    for (const id of ids) {
      const face = faces.find((f) => f.npcId === id)!;
      jobs.push(
        withPortraitLock(story, id, true, async () => {
          if (!eligible(deps.getStoryData(), trigger, id, face.label)) return;
          const description =
            "Head and shoulders portrait of a person with " + face.appearance + ".";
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
              skipInitialAttach: true,
              costTurnId,
            },
            {
              ...deps,
              getStoryData: () => {
                const live = deps.getStoryData();
                return eligible(live, trigger, id, face.label) ? live : null;
              },
              patchStoryData: (patch) =>
                deps.patchStoryData((live) => {
                  if (!eligible(live, trigger, id, face.label)) return live;
                  const next = patch(live);
                  if (next === live) return live;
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
