import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as Lucide from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DynamicIcon } from "@/app/components/DynamicIcon";
import { isGameIcon } from "@/app/misc/gameIcons";

const current = Lucide.icons as Record<string, unknown>;
const exported = Lucide as unknown as Record<string, unknown>;

/** Ordinary words in app code that also happen to be old lucide names. */
const NOT_ICONS = new Set(["Icon", "Inspect"]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const sources = sourceFiles("app").map((f) => readFileSync(f, "utf8"));
const isCircle = (name: string) =>
  renderToStaticMarkup(<DynamicIcon name={name} />).includes("lucide-circle\"") ||
  renderToStaticMarkup(<DynamicIcon name={name} />).includes("lucide-circle ");

describe("DynamicIcon", () => {
  it("draws the fallback circle for a name nothing knows", () => {
    expect(isCircle("NoSuchIconAnywhere")).toBe(true);
    expect(isCircle("Settings")).toBe(false);
  });

  it("draws every renamed lucide icon the app still uses by its old name", () => {
    const renamed = new Set<string>();
    for (const text of sources) {
      for (const [, name] of text.matchAll(/["'`]([A-Z][A-Za-z0-9]+)["'`]/g)) {
        if (!current[name] && exported[name] && !NOT_ICONS.has(name)) {
          renamed.add(name);
        }
      }
    }
    expect(renamed.has("Loader2")).toBe(true);
    expect([...renamed].filter(isCircle)).toEqual([]);
  });

  it("resolves every icon name written directly on a DynamicIcon", () => {
    const names = new Set<string>();
    for (const text of sources) {
      for (const [, name] of text.matchAll(/<DynamicIcon\s+name="([^"]+)"/g)) {
        names.add(name);
      }
    }
    expect(names.size).toBeGreaterThan(50);
    expect(
      [...names].filter((n) => n !== "Circle" && !isGameIcon(n) && isCircle(n)),
    ).toEqual([]);
  });
});
