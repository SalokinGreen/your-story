/**
 * What an online guest is sent of the scene record. Like guestCampaignRecord,
 * it is rebuilt from the public projection, never by deleting fields, so a
 * field added to the record later is hidden by default.
 */
import type { NPC } from "../structs";
import { publicScene, type SceneState } from "./state";

export function withGuestScene<T extends { sceneState?: SceneState; npcs?: NPC[] }>(story: T): T {
  const record = story.sceneState;
  if (!record) return story;
  const view = publicScene(story);
  const guest: SceneState = {
    ...(view?.place ? { place: view.place } : {}),
    ...(record.time ? { time: { day: record.time.day, part: record.time.part } } : {}),
    present: (view?.present ?? []).map((label) => ({ label })),
    hidden: [],
    inPlay: [],
    startedAtPart: record.startedAtPart,
    rev: 0,
  };
  return { ...story, sceneState: guest };
}
