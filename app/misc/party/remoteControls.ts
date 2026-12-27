export const playback = ["Read aloud", "Pause", "Resume", "Resume playback", "Replay",
  "Previous sentence", "Next sentence", "Stop reading aloud"] as const;

export function createControls(cursor: HTMLElement, navigate: (path: string) => void) {
  let x = innerWidth / 2, y = innerHeight / 2;
  const point = () => document.elementFromPoint(x, y);
  const position = () => {
    cursor.style.transform = "translate(" + x + "px," + y + "px)";
  };
  position();
  const recent = () => Array.from(document.querySelectorAll<HTMLButtonElement>("[data-remote-story]"));
  const go = () => document.querySelector<HTMLButtonElement>("[data-remote-party-go]");
  const choices = () => Array.from(document.querySelectorAll<HTMLButtonElement>("[data-remote-choice]"));
  const field = () => {
    const active = document.activeElement;
    if (active instanceof HTMLTextAreaElement ||
        (active instanceof HTMLInputElement && ["text","search","number","email","url","tel"].includes(active.type))) return active;
    return document.querySelector<HTMLTextAreaElement>("[data-remote-composer]");
  };
  const media = (title: string) => Array.from(document.querySelectorAll<HTMLButtonElement>("button[title]"))
    .find(el => el.title === title && el.getClientRects().length && !el.disabled);
  const select = () => document.activeElement instanceof HTMLSelectElement ? document.activeElement : null;
  const key = (name: string) => (document.activeElement ?? document.body)
    .dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
  return {
    snapshot() {
      const menu = select();
      return JSON.stringify({ type: "screen", page: location.pathname,
        title: document.querySelector<HTMLElement>("[data-remote-title]")?.dataset.remoteTitle ?? "",
        busy: !!document.querySelector("[data-remote-busy]"),
        players: Array.from(document.querySelectorAll<HTMLElement>("[data-remote-player]"), el => el.dataset.remotePlayer),
        volume: Number(localStorage.getItem("ttsVolume") ?? 1),
        recent: recent().map(el => el.dataset.remoteStory), party: !!go(), ready: go()?.disabled === false,
        composer: !!field()?.hasAttribute("data-remote-composer"), choices: choices().map(el => el.title), options: menu && Array.from(menu.options, opt => opt.label),
        playing: playback.slice(0, 5).find(title => media(title)) ?? "",
        stoppable: !!media("Stop reading aloud"),
        field: field()?.placeholder || (field() ? "Selected field" : "") });
    },
    run(json: string) {
      let cmd;
      try { cmd = JSON.parse(json); } catch { return; }
      if (!cmd || typeof cmd !== "object") return;
      const { action, value } = cmd;
      switch (action) {
        case "move":
          if (!Number.isFinite(cmd.x) || !Number.isFinite(cmd.y)) return;
          x = Math.max(0, Math.min(innerWidth - 1, x + cmd.x));
          y = Math.max(0, Math.min(innerHeight - 1, y + cmd.y));
          position();
          break;
        case "scroll": {
          if (!Number.isFinite(value)) return;
          let node = point();
          while (node && !(node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY))) node = node.parentElement;
          (node || window).scrollBy(0, value);
          break;
        }
        case "tap": {
          const el = point()?.closest<HTMLElement>("button,a,input,select,textarea,label,[role=button],[tabindex],summary");
          const target = el ?? point();
          if (!(target instanceof HTMLElement) || target.closest("[data-pairing]")) return;
          if (target instanceof HTMLAnchorElement && target.origin !== location.origin) return;
          target.focus({ preventScroll: true });
          if (target instanceof HTMLInputElement && target.type === "range") {
            const rect = target.getBoundingClientRect();
            const min = Number(target.min || 0), max = Number(target.max || 100);
            const n = min + (max - min) * (x - rect.left) / rect.width;
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(target, String(n));
            target.dispatchEvent(new Event("input", { bubbles: true }));
          } else if (!(target instanceof HTMLSelectElement)) target.click();
          break;
        }
        case "select": {
          const menu = select();
          if (menu && Number.isInteger(value) && menu.options[value] && !menu.options[value].disabled) {
            menu.selectedIndex = value;
            menu.dispatchEvent(new Event("change", { bubbles: true }));
            menu.blur();
          }
          break;
        }
        case "type": {
          const input = field();
          if (!input || input.disabled || input.readOnly || typeof value !== "string" || value.length > 10000) return;
          input.focus();
          const proto = input instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
          Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(input, input.maxLength < 0 ? value : value.slice(0, input.maxLength));
          input.dispatchEvent(new Event("input", { bubbles: true }));
          break;
        }
        case "submit":
          document.querySelector<HTMLButtonElement>("[data-remote-send]")?.click();
          break;
        case "enter":
          if (key("Enter") && document.activeElement instanceof HTMLInputElement) document.activeElement.form?.requestSubmit();
          break;
        case "dismiss": key("Escape"); break;
        case "back": history.back(); break;
        case "go": if (value === "/" || value === "/library") navigate(value); break;
        case "party": window.dispatchEvent(new Event("ea-party")); break;
        case "partyGo": go()?.click(); break;
        case "recent": recent().find(el => el.dataset.remoteStory === value)?.click(); break;
        case "choice": choices().find(el => el.title === value)?.click(); break;
        case "play":
          if (value === "Read aloud") window.dispatchEvent(new Event("ea-read-aloud"));
          else if (playback.some(title => title === value)) media(value)?.click();
          break;
        case "volume":
          if (!Number.isFinite(value) || value < 0 || value > 1) return;
          localStorage.setItem("ttsVolume", String(value));
          window.dispatchEvent(new Event("ea-volume"));
          break;
      }
    },
  };
}
