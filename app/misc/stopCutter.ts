/**
 * Cuts streamed text at the first stop sequence, for the routes that cannot
 * send one to the model: the `claude` CLI (claudeCli.ts) and the ChatGPT plan
 * (chatgptPlan.ts).
 */
export class StopCutter {
  private held = "";
  private stopped = false;
  private readonly keep: number;

  constructor(private readonly stops: string[]) {
    this.keep = stops.reduce((max, s) => Math.max(max, s.length), 0) - 1;
  }

  get isStopped(): boolean {
    return this.stopped;
  }

  /** Text safe to emit now. Holds back what could be the start of a stop sequence. */
  push(text: string): string {
    if (this.stopped) return "";
    this.held += text;
    let cut = -1;
    for (const stop of this.stops) {
      if (!stop) continue;
      const at = this.held.indexOf(stop);
      if (at >= 0 && (cut < 0 || at < cut)) cut = at;
    }
    if (cut >= 0) {
      this.stopped = true;
      const out = this.held.slice(0, cut);
      this.held = "";
      return out;
    }
    if (this.keep <= 0) {
      const out = this.held;
      this.held = "";
      return out;
    }
    const safe = Math.max(0, this.held.length - this.keep);
    const out = this.held.slice(0, safe);
    this.held = this.held.slice(safe);
    return out;
  }

  /** Whatever is still held once the text has ended. */
  flush(): string {
    const out = this.stopped ? "" : this.held;
    this.held = "";
    return out;
  }
}
