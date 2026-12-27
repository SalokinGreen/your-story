"use client";

import { useSyncExternalStore } from "react";
import { DEFAULT_THEME_ID, THEME_PRESETS, applyThemeVars, findThemePreset } from "../story/themeTokens";
import { label } from "./phoneStyles";

// This phone's own colour theme (decision 140): the same key and presets as
// the app's Settings, written to this device's localStorage only. A phone
// opened from the QR code is its own origin, so it does not share the
// desktop's choice.
const THEME_KEY = "storyTheme";
const themeListeners = new Set<() => void>();

function subscribeTheme(cb: () => void): () => void {
  themeListeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    themeListeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}

function readThemeId(): string {
  try {
    return findThemePreset(localStorage.getItem(THEME_KEY)).id;
  } catch {
    return DEFAULT_THEME_ID;
  }
}

export default function PhoneTheme() {
  const themeId = useSyncExternalStore(subscribeTheme, readThemeId, () => DEFAULT_THEME_ID);
  const pick = (id: string) => {
    try {
      localStorage.setItem(THEME_KEY, id);
    } catch {
      // Private mode: the theme applies for this visit only.
    }
    applyThemeVars(findThemePreset(id));
    themeListeners.forEach((cb) => cb());
  };
  return (
    <section className="space-y-2">
      <h2 className={label}>Theme on this phone</h2>
      <div className="grid grid-cols-4 gap-2">
        {THEME_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => pick(preset.id)}
            aria-pressed={themeId === preset.id}
            aria-label={preset.name}
            className={`rounded-xl p-1.5 ${themeId === preset.id ? "ring-2 ring-ys-accent" : ""}`}
          >
            <span
              className="flex h-12 items-center justify-center rounded-lg border border-ys-border text-sm font-medium"
              style={{ backgroundColor: preset.background, color: preset.text }}
            >
              Aa
            </span>
            <span className="mt-1 block truncate text-center text-xs text-ys-muted">{preset.name}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
