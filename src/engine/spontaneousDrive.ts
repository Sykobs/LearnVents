import type { BreathingEvent, PressureSupportCycle, SpontaneousBreathingSettings } from '../domain';
import { WAVEFORM_WINDOW_SECONDS } from './waveformGenerator';

export const spontaneousBounds = {
  respiratoryRateBpm: [4, 60], inspiratoryEffortCmH2O: [0, 25], effortDurationSeconds: [0.1, 3],
  cardiacAmplitudeCmH2O: [0, 2], heartRateBpm: [35, 180],
} as const satisfies Record<keyof SpontaneousBreathingSettings, readonly [number, number]>;

export class SpontaneousDrive {
  settings: SpontaneousBreathingSettings;
  readonly events: BreathingEvent[] = [];
  lastCycle: PressureSupportCycle | undefined;
  private anchorTime = 0;
  private effortAtAnchor = 0;
  private heartAtAnchor = 0;
  private effortActive = false;
  private heartbeat = -1;

  constructor(settings: SpontaneousBreathingSettings, readonly circulationHeartRate?: number,
    private readonly eventHistorySeconds = WAVEFORM_WINDOW_SECONDS) {
    this.settings = this.validate({ ...settings, heartRateBpm: circulationHeartRate ?? settings.heartRateBpm });
  }

  private validate(settings: SpontaneousBreathingSettings): SpontaneousBreathingSettings {
    for (const key of Object.keys(spontaneousBounds) as (keyof SpontaneousBreathingSettings)[]) {
      const [min, max] = spontaneousBounds[key];
      if (!Number.isFinite(settings[key]) || settings[key] < min || settings[key] > max) {
        throw new RangeError('Enter a patient effort or cardiac setting within the supported range.');
      }
    }
    if (settings.effortDurationSeconds >= 60 / settings.respiratoryRateBpm) {
      throw new RangeError('Set an effort duration shorter than the patient breathing cycle.');
    }
    return settings;
  }

  update(changes: Partial<SpontaneousBreathingSettings>, time: number): void {
    const settings = this.validate({ ...this.settings, ...changes,
      heartRateBpm: this.circulationHeartRate ?? changes.heartRateBpm ?? this.settings.heartRateBpm });
    this.effortAtAnchor = this.effortCycles(time);
    this.heartAtAnchor = this.heartCycles(time);
    this.anchorTime = time;
    this.settings = settings;
  }

  private effortCycles(time: number): number {
    return this.effortAtAnchor + (time - this.anchorTime) * this.settings.respiratoryRateBpm / 60;
  }

  private heartCycles(time: number): number {
    return this.heartAtAnchor + (time - this.anchorTime) * this.settings.heartRateBpm / 60;
  }

  private effortElapsed(time: number): number {
    const cycle = this.effortCycles(time);
    return (cycle - Math.floor(cycle)) * 60 / this.settings.respiratoryRateBpm;
  }

  isEffortActive(time: number): boolean {
    return this.settings.inspiratoryEffortCmH2O > 0 && this.effortElapsed(time) < this.settings.effortDurationSeconds;
  }

  musclePressure(time: number): number {
    const elapsed = this.effortElapsed(time);
    return elapsed < this.settings.effortDurationSeconds
      ? -this.settings.inspiratoryEffortCmH2O * Math.sin(Math.PI * elapsed / this.settings.effortDurationSeconds) ** 2 : 0;
  }

  cardiacPressure(time: number): number {
    const phase = this.heartCycles(time);
    return -this.settings.cardiacAmplitudeCmH2O * Math.sin(2 * Math.PI * (phase - Math.floor(phase)));
  }

  pleuralPressure = (time: number) => this.musclePressure(time) + this.cardiacPressure(time);

  record(event: BreathingEvent): void {
    if (event.kind === 'cycle') this.lastCycle = event.cycle;
    this.events.push(event);
  }

  sample(time: number): void {
    const effort = this.isEffortActive(time);
    if (effort && !this.effortActive) this.record({ timeSeconds: time, kind: 'effort' });
    this.effortActive = effort;
    const heartbeat = Math.floor(this.heartCycles(time) + 1e-9);
    if (heartbeat !== this.heartbeat && this.settings.cardiacAmplitudeCmH2O > 0) this.record({ timeSeconds: time, kind: 'heartbeat' });
    this.heartbeat = heartbeat;
    while (this.events.length && this.events[0].timeSeconds < time - this.eventHistorySeconds) this.events.shift();
  }
}
