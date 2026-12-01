import type { EndotrachealTube } from '../domain';

export interface EquipmentFaultState {
  secretions: number;
  kink: number;
  circuitLeakCoefficient: number;
  cuffLeakCoefficient: number;
  connected: boolean;
  outletResistance: number;
}

export interface EquipmentFaultEvent {
  atSeconds: number;
  rampSeconds?: number;
  changes: Partial<EquipmentFaultState>;
}

export interface EquipmentFaultConfiguration {
  initial?: Partial<EquipmentFaultState>;
  events?: readonly EquipmentFaultEvent[];
}

export type EquipmentIntervention = 'suction' | 'correct-kink' | 'reconnect' | 'seal-cuff' | 'seal-circuit';
export type EquipmentAssessmentKind = 'auscultation' | 'circuit' | 'tube' | 'cuff';
export interface EquipmentAssessmentResult {
  finding: string;
  interventions?: EquipmentIntervention[];
}

export const normalEquipment: EquipmentFaultState = {
  secretions: 0, kink: 0, circuitLeakCoefficient: 0, cuffLeakCoefficient: 0,
  connected: true, outletResistance: 2,
};
export const syntheticTube: EndotrachealTube = { linearCmH2OPerLps: 2, quadraticCmH2OPerLpsSquared: 4 };
export const equipmentFaultPresets = {
  secretions: { secretions: 0.55 },
  kink: { kink: 0.65 },
  'circuit leak': { circuitLeakCoefficient: 0.035 },
  'cuff leak': { cuffLeakCoefficient: 0.03 },
  disconnection: { connected: false },
} satisfies Record<string, Partial<EquipmentFaultState>>;

export function validateFaultState(fault: EquipmentFaultState): void {
  const validObstruction = (value: number) => Number.isFinite(value) && value >= 0 && (value <= 0.99 || value === 1);
  if (!validObstruction(fault.secretions) || !validObstruction(fault.kink) ||
      [fault.circuitLeakCoefficient, fault.cuffLeakCoefficient].some((x) => !Number.isFinite(x) || x < 0) ||
      !Number.isFinite(fault.outletResistance) || fault.outletResistance <= 0 || typeof fault.connected !== 'boolean') {
    throw new RangeError('Faults require finite leak coefficients, a positive outlet resistance, and obstruction fractions up to 0.99 or exactly 1.');
  }
}

export const tubeClosed = (fault?: EquipmentFaultState): boolean => fault?.secretions === 1 || fault?.kink === 1;
export const isFaulted = (fault?: EquipmentFaultState): boolean =>
  !!fault && (!fault.connected || fault.secretions > 0 || fault.kink > 0 ||
    fault.circuitLeakCoefficient > 0 || fault.cuffLeakCoefficient > 0);
export function obstructionMultiplier(fault: EquipmentFaultState): number {
  if (tubeClosed(fault)) throw new RangeError('A fully obstructed ETT is a closed pathway.');
  return 1 / ((1 - fault.secretions) * (1 - fault.kink)) ** 2;
}

// A C¹ continuation inside ±0.01 cmH₂O gives the root solver a finite slope at atmosphere.
const smoothingPressure = 0.01;
export function atmosphereLeak(pressure: number, coefficient: number): number {
  const x = pressure / smoothingPressure;
  return Math.abs(x) >= 1 ? coefficient * Math.sign(pressure) * Math.sqrt(Math.abs(pressure))
    : coefficient * Math.sqrt(smoothingPressure) * x * (1.25 - 0.25 * x * x);
}

export function leakSlope(pressure: number, coefficient: number): number {
  const x = pressure / smoothingPressure;
  return Math.abs(x) >= 1 ? coefficient / (2 * Math.sqrt(Math.abs(pressure)))
    : coefficient / Math.sqrt(smoothingPressure) * (1.25 - 0.75 * x * x);
}

type RampKey = Exclude<keyof EquipmentFaultState, 'connected'>;
type Ramp = { key: RampKey; from: number; to: number; start: number; end: number };

/** Deterministic simulation-time transitions. Forecasts receive a frozen copy of current(). */
export class EquipmentFaultTimeline {
  private state: EquipmentFaultState;
  private readonly events: EquipmentFaultEvent[];
  private ramps: Ramp[] = [];
  private index = 0;
  time = 0;

  constructor(configuration: EquipmentFaultConfiguration = {}) {
    this.state = { ...normalEquipment, ...configuration.initial };
    validateFaultState(this.state);
    this.events = (configuration.events ?? []).map((event) => ({ ...event, changes: { ...event.changes } }))
      .sort((a, b) => a.atSeconds - b.atSeconds);
    for (const event of this.events) {
      if (!Number.isFinite(event.atSeconds) || event.atSeconds < 0 || !Number.isFinite(event.rampSeconds ?? 0) ||
          (event.rampSeconds ?? 0) < 0) throw new RangeError('Fault events require finite nonnegative times.');
      validateFaultState({ ...normalEquipment, ...event.changes });
    }
    this.advance(0);
  }

  current(time = this.time): EquipmentFaultState {
    const state = { ...this.state };
    for (const { key, from, to, start, end } of this.ramps) {
      const fraction = Math.min(1, Math.max(0, (time - start) / (end - start)));
      const value = fraction === 1 ? to : from + fraction * (to - from);
      state[key] = key === 'secretions' || key === 'kink' ? value === 1 ? 1 : Math.min(0.99, value) : value;
    }
    return state;
  }

  get nextEventTime(): number { return this.events[this.index]?.atSeconds ?? Infinity; }

  advance(time: number): void {
    while (this.nextEventTime <= time + 1e-12) {
      const event = this.events[this.index++];
      this.time = event.atSeconds;
      this.change(event.changes, event.rampSeconds ?? 0);
    }
    this.time = time;
    this.state = this.current();
    this.ramps = this.ramps.filter(({ end }) => end > time);
  }

  intervene(intervention: EquipmentIntervention): void {
    switch (intervention) {
      case 'suction': this.change({ secretions: 0 }, 4); break;
      case 'correct-kink': this.change({ kink: 0 }); break;
      case 'reconnect': this.change({ connected: true }); break;
      case 'seal-cuff': this.change({ cuffLeakCoefficient: 0 }); break;
      case 'seal-circuit': this.change({ circuitLeakCoefficient: 0 }); break;
    }
  }

  private change(changes: Partial<EquipmentFaultState>, seconds = 0): void {
    this.state = this.current();
    this.ramps = this.ramps.filter(({ key }) => !(key in changes));
    for (const key of Object.keys(changes) as (keyof EquipmentFaultState)[]) {
      if (key === 'connected') this.state.connected = changes.connected!;
      else if (seconds > 0) this.ramps.push({ key, from: this.state[key], to: changes[key]!, start: this.time, end: this.time + seconds });
      else this.state[key] = changes[key]!;
    }
  }
}
