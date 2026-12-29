import type { PlayerView } from "../misc/party/protocol";
import CampaignBody, { campaignViewHasContent } from "../story/CampaignBody";
import { PhonePanel } from "./PhoneFrame";
import PhoneTheme from "./PhoneTheme";
import { label, tile } from "./phoneStyles";

// The Table tab: who is here, what the players know of the campaign, and this
// phone's theme.
export default function PlayerTable({
  view,
  me,
  active,
}: {
  view: PlayerView;
  me: NonNullable<PlayerView["me"]>;
  active: boolean;
}) {
  return (
    <PhonePanel id="table" active={active}>
      <h2 className={label}>{view.storyName ? `Playing ${view.storyName}` : "At the table"}</h2>
      <ul className="space-y-2">
        {view.seats.map((seat) => {
          const notes = [
            seat.id === me.id && "you",
            seat.id === view.spotlightHolderId && "spotlight",
            !seat.connected && "phone asleep",
          ].filter(Boolean);
          return (
            <li key={seat.id} className={`${tile} flex items-center gap-3`}>
              <span className="size-3.5 shrink-0 rounded-full" style={{ backgroundColor: seat.color }} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{seat.name}</span>
              {notes.length > 0 && <span className="shrink-0 text-sm text-ys-muted">{notes.join(", ")}</span>}
            </li>
          );
        })}
      </ul>
      {view.campaign && (campaignViewHasContent(view.campaign) || !!view.scene?.present?.length) && (
        <section className="mt-3 space-y-2">
          <h2 className={label}>
            The campaign{view.campaign.styleLabel ? `: ${view.campaign.styleLabel}` : ""}
          </h2>
          <div className={tile}>
            <CampaignBody view={view.campaign} here={view.scene} />
          </div>
        </section>
      )}
      <div className="mt-3">
        <PhoneTheme />
      </div>
    </PhonePanel>
  );
}
