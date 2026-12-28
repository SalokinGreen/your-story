"use client";

import { useState } from "react";
import { DynamicIcon } from "./DynamicIcon";
import { isPartyAvailable } from "../misc/party/partyBridge";
import { loadAutoOpen, saveAutoOpen } from "../misc/party/partySettings";

// Settings, Game: whether every story opens its party table (decision 281).
// Nothing outside the desktop app, which is the only place with a table.
export default function PartySettingsSection() {
  const [on, setOn] = useState(loadAutoOpen);
  if (!isPartyAvailable()) return null;
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium text-ys-text flex items-center gap-2">
        <DynamicIcon name="Smartphone" className="w-4 h-4" />
        Party mode
      </h3>
      <label className="flex items-start gap-3 text-sm text-ys-text">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => {
            saveAutoOpen(e.target.checked);
            setOn(e.target.checked);
          }}
          className="mt-0.5 h-4 w-4"
        />
        <span>
          Open a party table with every story
          <span className="block text-xs text-ys-muted">
            Players join from the phone button at the top of the story, on your home network. Solo
            play stays the same until someone joins. A change applies to the next story you open on
            this PC.
          </span>
        </span>
      </label>
    </div>
  );
}
