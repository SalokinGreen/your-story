/**
 * The scene's one line, "Salt Quay · Day 3, evening" (living world slice W3),
 * for the story header, the Campaign panel and the party phone. No runtime
 * imports: the phone page bundles this file. It takes the public projection
 * (publicScene in state.ts), never the record.
 */
import type { PublicScene } from "./state";

/** Place and time, either alone, or "" with neither. */
export function formatSceneLine(view: PublicScene | null | undefined): string {
  return [view?.place, view?.time].filter(Boolean).join(" · ");
}
