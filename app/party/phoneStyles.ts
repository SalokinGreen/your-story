// The class names the phone's screens share: the remote and the player's
// screen are one design (docs/party-default-design.md §3).

export const primaryButton =
  "flex w-full min-h-[52px] items-center justify-center gap-2 rounded-2xl bg-ys-accent px-5 py-3 text-base font-semibold text-ys-on-accent active:opacity-85 disabled:opacity-40";
export const secondaryButton =
  "flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-2xl border border-ys-border px-4 py-2 text-base text-ys-text active:bg-ys-surface-2 disabled:opacity-40";
export const choiceButton =
  "w-full min-h-14 rounded-2xl bg-ys-surface px-4 py-3.5 text-left text-base leading-snug text-ys-text active:bg-ys-surface-2 disabled:opacity-40";
export const pill = "min-h-11 flex-1 rounded-2xl px-4 text-base";
export const tile = "rounded-2xl bg-ys-surface px-4 py-3.5";
export const label = "text-sm text-ys-muted";
export const roundButton =
  "grid size-12 shrink-0 place-items-center rounded-full active:opacity-80 disabled:opacity-40";
