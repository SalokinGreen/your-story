"use client";

// Settings -> Images (docs/image-generation-design.md §6, decisions 54-57, 61):
// the switch for the GM's pictures, the per-scene cap, the provider, and the
// model for each kind of picture. The fal key is on the API Keys tab and is
// never synced (decision 58); the per-story art style, the space used and
// "Clear this story's pictures" are in the Story Editor's Pictures section.

import { useState } from "react";
import { DynamicIcon } from "./DynamicIcon";
import { SettingsColumn, SettingsColumns } from "./SettingsColumns";
import { useAPIKeys } from "@/app/misc/APIKeysContext";
import {
  DEEPINFRA_IMAGE_MODELS,
  FAL_IMAGE_MODELS,
  OPENROUTER_IMAGE_MODELS,
} from "@/app/misc/ai_prices";
import {
  MAX_GM_IMAGES_PER_SCENE,
  getImageSettings,
  setImageSettings,
  type ImageProviderChoice,
  type ImageSettings,
} from "@/app/misc/imageSettings";
import { pickImageProvider } from "@/app/misc/imageProvider";

const SELECT_CLASS =
  "ys-input text-sm";

const PROVIDER_LABELS: Record<ImageProviderChoice, string> = {
  auto: "Automatic (fal.ai, then DeepInfra, then OpenRouter)",
  fal: "fal.ai",
  deepinfra: "DeepInfra",
  openrouter: "OpenRouter",
};

function priceLabel(price: number): string {
  return price === 0 ? "free" : `~$${price.toFixed(price < 0.01 ? 4 : 3)}`;
}

function ModelPicker({
  label,
  help,
  value,
  catalog,
  onChange,
}: {
  label: string;
  help?: string;
  value: string;
  catalog: Record<string, { name: string; pricePerImage: number }>;
  onChange: (key: string) => void;
}) {
  return (
    <div>
      <label className="block text-sm font-medium text-ys-muted mb-1">
        {label}
      </label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={SELECT_CLASS}
      >
        {Object.entries(catalog).map(([key, cfg]) => (
          <option key={key} value={key}>
            {cfg.name} ({priceLabel(cfg.pricePerImage)} per picture)
          </option>
        ))}
      </select>
      {help && <p className="text-xs text-ys-muted mt-1">{help}</p>}
    </div>
  );
}

export default function ImageSettingsTab() {
  const { keys } = useAPIKeys();
  const [settings, setSettings] = useState<ImageSettings>(() => getImageSettings());

  const update = (patch: Partial<ImageSettings>) => {
    setImageSettings(patch);
    setSettings(getImageSettings());
  };

  const provider = pickImageProvider(settings, {
    falKey: keys.falKey,
    deepInfraKey: keys.deepinfraKey,
    openRouterKey: keys.openRouterKey,
  });

  return (
    <SettingsColumns>
      <SettingsColumn>
      <div className="p-4 ys-card rounded-xl">
        <p className="text-sm text-ys-muted">
          The Game Master can paint a picture at a moment that matters, and the
          Illustrate this button paints any turn. Pictures stay on this device
          and are not synced.
        </p>
        <p
          className={`text-xs mt-2 flex items-center gap-1.5 ${
            provider ? "text-ys-success" : "text-ys-warning"
          }`}
        >
          <DynamicIcon
            name={provider ? "CheckCircle" : "AlertTriangle"}
            className="w-3.5 h-3.5"
          />
          {provider
            ? `Pictures will be painted by ${PROVIDER_LABELS[provider]}.`
            : "No picture provider yet: add a fal.ai, DeepInfra or OpenRouter key under API Keys."}
        </p>
      </div>

      <fieldset className="space-y-2 text-sm text-ys-text">
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" checked={!!settings.automaticPortraits}
            disabled={!provider && !settings.automaticPortraits}
            onChange={e => update({ automaticPortraits: e.target.checked })} />
          Automatically make missing portraits
        </label>
        <p className="text-xs text-ys-muted">
          In solo play, new turns can send visible appearance details to your image
          provider without asking again. Charges may apply. Failed attempts count
          toward the limit, which does not cap total cost.
        </p>
        <label>Attempts per scene{" "}
          <select className="bg-ys-bg p-2" value={settings.portraitCap}
            onChange={e => update({ portraitCap: Number(e.target.value) })}>
            <option>1</option><option>2</option>
          </select>
        </label>
      </fieldset>

      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-ys-muted">
            Let the Game Master paint pictures
          </p>
          <p className="text-xs text-ys-muted">
            Off: the button still works, the GM is simply not offered the tool.
          </p>
        </div>
        <label className="relative inline-flex items-center cursor-pointer shrink-0">
          <input
            type="checkbox"
            checked={settings.gmImagesEnabled}
            onChange={(e) => update({ gmImagesEnabled: e.target.checked })}
            className="sr-only peer"
          />
          <div className="w-14 h-7 bg-ys-border peer-focus:ring-4 peer-focus:ring-ys-accent/30 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-ys-border after:content-[''] after:absolute after:top-0.5 after:left-1 after:bg-ys-bg after:border-ys-border after:border after:rounded-full after:h-6 after:w-6 after:transition-all peer-checked:bg-ys-accent"></div>
        </label>
      </div>

      <div>
        <label className="block text-sm font-medium text-ys-muted mb-1">
          Game Master pictures per scene: {settings.gmImagesPerScene}
        </label>
        <input
          type="range"
          min={0}
          max={MAX_GM_IMAGES_PER_SCENE}
          step={1}
          value={settings.gmImagesPerScene}
          onChange={(e) => update({ gmImagesPerScene: Number(e.target.value) })}
          className="w-full"
          disabled={!settings.gmImagesEnabled}
        />
        <p className="text-xs text-ys-muted mt-1">
          The engine refuses any more in the same scene. Your own Illustrate
          this button does not count against it. 0 turns the GM&apos;s pictures
          off.
        </p>
      </div>

      </SettingsColumn>
      <SettingsColumn>
      <div>
        <label className="block text-sm font-medium text-ys-muted mb-1">
          Provider
        </label>
        <select
          value={settings.provider}
          onChange={(e) =>
            update({ provider: e.target.value as ImageProviderChoice })
          }
          className={SELECT_CLASS}
        >
          {(Object.keys(PROVIDER_LABELS) as ImageProviderChoice[]).map((p) => (
            <option key={p} value={p}>
              {PROVIDER_LABELS[p]}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-4 p-4 ys-card rounded-xl">
        <h4 className="text-sm font-semibold text-ys-accent">fal.ai models</h4>
        <ModelPicker
          label="Scenes and places"
          value={settings.sceneModel}
          catalog={FAL_IMAGE_MODELS}
          onChange={(sceneModel) => update({ sceneModel })}
        />
        <ModelPicker
          label="Portraits"
          value={settings.portraitModel}
          catalog={FAL_IMAGE_MODELS}
          onChange={(portraitModel) => update({ portraitModel })}
        />
        <ModelPicker
          label="Scenes with a known face"
          help="Uses the portraits as reference pictures, to keep faces the same. Not available in this version yet: scenes use the scene model, and each character is described in the prompt."
          value={settings.referenceModel}
          catalog={FAL_IMAGE_MODELS}
          onChange={(referenceModel) => update({ referenceModel })}
        />
      </div>

      <div className="space-y-4 p-4 ys-card rounded-xl">
        <h4 className="text-sm font-semibold text-ys-accent">
          DeepInfra and OpenRouter
        </h4>
        <ModelPicker
          label="DeepInfra model"
          value={settings.deepinfraModel}
          catalog={DEEPINFRA_IMAGE_MODELS}
          onChange={(deepinfraModel) => update({ deepinfraModel })}
        />
        <ModelPicker
          label="OpenRouter model"
          value={settings.openrouterModel}
          catalog={OPENROUTER_IMAGE_MODELS}
          onChange={(openrouterModel) => update({ openrouterModel })}
        />
        <p className="text-xs text-ys-warning">
          Neither takes reference pictures, so a character&apos;s face can
          drift between scenes. fal.ai is recommended for pictures in play.
        </p>
      </div>

      <div>
        <label className="block text-sm font-medium text-ys-muted mb-1">
          Default art style
        </label>
        <input
          type="text"
          defaultValue={settings.defaultStyle}
          onBlur={(e) => update({ defaultStyle: e.target.value })}
          className={SELECT_CLASS}
        />
        <p className="text-xs text-ys-muted mt-1">
          The line that ends every picture&apos;s prompt, so a story&apos;s
          pictures look like one book. A story can set its own in the Story
          Editor, under Pictures.
        </p>
      </div>
      </SettingsColumn>
    </SettingsColumns>
  );
}
