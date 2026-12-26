/**
 * Whether a turn failed only because the player pressed Stop: the abort
 * itself, or the engine's own message for it. Neither is worth an error toast.
 */
export function isStoppedTurnError(error: unknown): boolean {
  const failed = error as { name?: unknown; message?: unknown } | null | undefined;
  return failed?.name === "AbortError" || failed?.message === "Generation cancelled by user";
}
