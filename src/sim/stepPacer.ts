// Decides how many simulation steps fit between two screen refreshes.

/** Part of a refresh that the steps and the picture may take. macOS ends the 3D view if it keeps the GPU busy for too long. */
const SHARE = 0.7;

export class StepPacer {
  /** Steps to do in the next frame. */
  steps = 1;
  private lastEnd = 0;

  constructor(private refreshMs = 1000 / 60) {}

  /** For cloth whose steps may take longer: starts at one step again. Frames of the old cloth still report to the old pacer. */
  restarted(): StepPacer {
    return new StepPacer(this.refreshMs);
  }

  /** Time between two frames without simulation: these keep up with the screen, frames with it may not. */
  idleFrame(ms: number): void {
    this.refreshMs += (Math.min(1000 / 60, Math.max(4, ms)) - this.refreshMs) * 0.1;
  }

  /** A frame with this many steps began at `start`, and the GPU finished it at `end` (ms). */
  frameDone(steps: number, start: number, end: number): void {
    // The GPU does one frame after the other, so waiting for the one before does not count.
    const took = Math.max(0.1, end - Math.max(start, this.lastEnd));
    this.lastEnd = end;
    const fit = Math.floor((SHARE * this.refreshMs * steps) / took);
    this.steps = Math.max(1, Math.min(fit, steps + 1));
  }
}
