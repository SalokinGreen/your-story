"use client";

import { useState } from "react";
import { DynamicIcon } from "./DynamicIcon";
import { DEFAULT_VOICE_ID, isElevenLabsVoiceId } from "@/app/misc/ttsVoices";

interface CustomVoiceManagerProps {
  onVoicesChange?: (voices: string[]) => void;
  addNotification: (
    message: string,
    type: "success" | "failure" | "warning"
  ) => void;
}

export function readCustomVoices(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem("ttsCustomVoices") || "[]");
    return Array.isArray(saved) ? saved.filter((value): value is string => typeof value === "string" && isElevenLabsVoiceId(value)) : [];
  } catch {
    return [];
  }
}

export default function CustomVoiceManager({
  onVoicesChange,
  addNotification,
}: CustomVoiceManagerProps) {
  const [customVoices, setCustomVoices] = useState(readCustomVoices);
  const [newVoiceInput, setNewVoiceInput] = useState("");

  const saveCustomVoices = (voices: string[]) => {
    if (typeof window !== "undefined") {
      localStorage.setItem("ttsCustomVoices", JSON.stringify(voices));
      setCustomVoices(voices);
      onVoicesChange?.(voices);
    }
  };

  const addCustomVoice = () => {
    const voiceId = newVoiceInput.trim();
    if (voiceId && !isElevenLabsVoiceId(voiceId)) {
      addNotification("That isn't an ElevenLabs voice ID", "warning");
    } else if (voiceId && !customVoices.includes(voiceId)) {
      const updated = [...customVoices, voiceId];
      saveCustomVoices(updated);
      setNewVoiceInput("");
      addNotification(`Added voice: ${voiceId}`, "success");
    } else if (customVoices.includes(voiceId)) {
      addNotification("Voice already exists", "warning");
    }
  };

  const removeCustomVoice = (voiceId: string) => {
    const updated = customVoices.filter((v) => v !== voiceId);
    saveCustomVoices(updated);
    addNotification(`Removed voice: ${voiceId}`, "success");
  };

  return (
    <div>
      <label className="block text-sm font-semibold text-ys-muted mb-2">
        Custom Voices
      </label>
      <div className="space-y-2">
        <div className="flex gap-2">
          <input
            type="text"
            placeholder={`Enter voice ID (e.g. ${DEFAULT_VOICE_ID})`}
            value={newVoiceInput}
            onChange={(e) => setNewVoiceInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addCustomVoice()}
            className="flex-1 px-4 py-2 ys-input"
          />
          <button
            onClick={addCustomVoice}
            className="ys-button ys-button--primary px-4 py-2 rounded-lg font-medium"
          >
            Add
          </button>
        </div>
        {customVoices.length > 0 && (
          <div className="space-y-2 mt-3">
            {customVoices.map((voiceId) => (
              <div
                key={voiceId}
                className="flex items-center justify-between p-3 bg-ys-surface rounded-lg"
              >
                <span className="font-mono text-sm text-ys-text">
                  {voiceId}
                </span>
                <button
                  onClick={() => removeCustomVoice(voiceId)}
                  className="text-ys-danger hover:text-ys-danger font-medium text-sm"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
        <p className="text-xs text-ys-muted mt-2 flex items-center gap-1">
          <DynamicIcon name="Lightbulb" className="w-3 h-3" /> Add custom voice
          IDs, about 20 characters each, from your ElevenLabs voice library
        </p>
      </div>
    </div>
  );
}
