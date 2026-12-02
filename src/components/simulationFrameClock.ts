const maximumBacklogMs = 250;
const maximumAdvanceMs = 30;

/** Pace the fixed-step engine from visible browser frames. */
export class SimulationFrameClock {
  private previousMs: number | null = null;
  private backlogMs = 0;

  reset(): void {
    this.previousMs = null;
    this.backlogMs = 0;
  }

  takeElapsedSeconds(timestampMs: number): number {
    const elapsed = this.previousMs === null ? 0 : Math.max(0, timestampMs - this.previousMs);
    this.previousMs = timestampMs;
    this.backlogMs = Math.min(maximumBacklogMs, this.backlogMs + elapsed);
    const advanceMs = Math.min(maximumAdvanceMs, this.backlogMs);
    this.backlogMs -= advanceMs;
    return advanceMs / 1000;
  }
}
