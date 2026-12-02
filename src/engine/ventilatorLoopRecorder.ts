import type { VentilatorLoopBreath, VentilatorLoopHistory, VentilatorLoopPosition, VentilatorLoopSample } from '../domain';

/** Display coordinates only. All stored volumes use their original fixed physiological reference. */
export function displayLoopVolume(position: VentilatorLoopPosition, startVolumeL: number, absolute: boolean): number {
  return position.volumeL - (absolute ? 0 : startVolumeL);
}

export class VentilatorLoopRecorder {
  private current: (Omit<VentilatorLoopBreath, 'samples'> & { samples: VentilatorLoopSample[] }) | null = null;
  private previous: VentilatorLoopBreath | null = null;
  private reference: VentilatorLoopBreath | null = null;
  private sequence = 0;

  begin(breath: Omit<VentilatorLoopBreath, 'samples' | 'entry'>): void {
    this.current = { ...breath, samples: [] };
  }

  record(sample: Omit<VentilatorLoopSample, 'sequence'>): void {
    if (!this.current) return;
    if (this.current.samples.length === 0) {
      const outgoing = this.previous?.samples.at(-1);
      if (outgoing && outgoing.sequence + 1 === this.sequence &&
          outgoing.timeSeconds === sample.timeSeconds && outgoing.volumeL === sample.volumeL) {
        this.current.entry = outgoing;
      }
    }
    this.current.samples.push({ ...sample, sequence: this.sequence++ });
  }

  complete(): void {
    if (this.current?.samples.length) {
      // Completed and reference breaths share immutable samples across snapshots.
      for (const sample of this.current.samples) {
        sample.regions.forEach(Object.freeze);
        Object.freeze(sample.regions);
        Object.freeze(sample);
      }
      Object.freeze(this.current.samples);
      this.previous = Object.freeze(this.current);
    }
    this.current = null;
  }

  freeze(): void {
    if (this.previous) this.reference = this.previous;
  }

  clear(): void {
    this.reference = null;
  }

  snapshot(): VentilatorLoopHistory {
    const cloneSample = (sample: VentilatorLoopSample) =>
      ({ ...sample, regions: sample.regions.map((region) => ({ ...region })) });
    const clone = (breath: VentilatorLoopBreath | null): VentilatorLoopBreath | null => breath && {
      ...breath,
      entry: breath.entry && cloneSample(breath.entry),
      samples: breath.samples.map(cloneSample),
    };
    return { current: clone(this.current), previous: this.previous, reference: this.reference };
  }
}
