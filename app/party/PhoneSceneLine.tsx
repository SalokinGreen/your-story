import type { PlayerView } from "../misc/party/protocol";
import { formatSceneLine } from "../misc/scene/line";

/** "Salt Quay · Day 3, evening", or nothing. It gives way to the keyboard. */
export default function PhoneSceneLine({ scene }: { scene: PlayerView["scene"] }) {
  const line = formatSceneLine(scene);
  if (!line) return null;
  return (
    <p className="break-words px-1 text-sm text-ys-muted group-data-[keyboard=true]/frame:hidden">
      <span className="sr-only">Scene: </span>
      {line}
    </p>
  );
}
