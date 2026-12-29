/**
 * Advanced RPG Tools Tool Definitions
 *
 * Tool schemas for AI-driven AGMT Game Master Emulator operations.
 * Enables AI to manage chaos factor and scene tracking.
 * NOTE: Thread management has been deprecated - use StoryThread tools instead.
 */

import { DAY_PARTS } from "@/app/misc/scene/time";
import { ToolSchema } from "./toolSchemas";

export const MYTHIC_TOOLS: ToolSchema[] = [
  {
    type: "function",
    function: {
      name: "increment_scene",
      description:
        "Start a new scene (new place or a time skip): rolls the scene check and moves chaos; obey an Altered or Interrupted result. same_scene: true only updates the current scene, no roll. Say where, when and who.",
      parameters: {
        type: "object",
        properties: {
          same_scene: { type: "boolean" },
          place: { type: "string" },
          until: {
            type: "string",
            enum: [...DAY_PARTS],
            description: "Time passes to the next such part of day",
          },
          days: { type: "number", description: "Days that pass" },
          present: {
            type: "array",
            items: { type: "string" },
            description: "NPC names, or e.g. 'two guards', as the player sees them",
          },
          hidden: {
            type: "array",
            items: { type: "string" },
            description: "There, but unnoticed by the player",
          },
          in_play: {
            type: "array",
            items: { type: "string" },
            description: "Up to 5 short facts",
          },
          question: { type: "string", description: "What this scene will settle" },
        },
        required: [],
      },
    },
  },
] as const;
