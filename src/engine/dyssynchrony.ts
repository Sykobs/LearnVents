import type { DyssynchronyEvent, DyssynchronyState, RespiratoryPhase } from '../domain';
import type { TriggerObservation } from './pressureSupport';
import { WAVEFORM_WINDOW_SECONDS } from './waveformGenerator';

type Effort = DyssynchronyState['efforts'][number];
type Breath = DyssynchronyState['breaths'][number];
type PairEvent = Extract<DyssynchronyEvent, { kind: 'double-trigger' }>;
type FlowEvent = Extract<DyssynchronyEvent, { kind: 'flow-starvation' }>;
const briefExpirationSeconds = 0.5;
const flowShortfallLps = 5 / 60;
const sustainedFlowShortfallSeconds = 0.1;
const epsilon = 1e-9;

/** Annotates accepted mechanics and sensor observations without controlling breath delivery. */
export class DyssynchronyMonitor {
  private readonly efforts: Effort[] = [];
  private readonly breaths: Breath[] = [];
  private readonly events: DyssynchronyEvent[] = [];
  private readonly flowDemand: DyssynchronyState['flowDemandLps'][number][] = [];
  private effortNumber = 0;
  private attempt?: { effort: Effort; observed: boolean; confirming: boolean; rearming: boolean; assisted: boolean; held: boolean };
  private breath?: { record: Breath; startVolume: number; peakVolume: number; expirationTime?: number; paired: boolean };
  private pair?: { event: PairEvent; baseline: number };
  private flowEvent?: FlowEvent;
  private shortfallSeconds = 0;
  private peakShortfall = 0;

  constructor(private readonly historySeconds = WAVEFORM_WINDOW_SECONDS) {}

  observeEffort(time: number, active: boolean, phase: RespiratoryPhase): void {
    const cutoff = time - this.historySeconds;
    while (this.events.length && this.events[0].timeSeconds < cutoff) this.events.shift();
    while (this.efforts[0]?.endSeconds != null && this.efforts[0].endSeconds < cutoff) this.efforts.shift();
    while (this.breaths.length && this.breaths[0].timeSeconds < cutoff) this.breaths.shift();
    while (this.flowDemand.length && this.flowDemand[0].timeSeconds < time - WAVEFORM_WINDOW_SECONDS) this.flowDemand.shift();

    if (active && !this.attempt) {
      const effort = { id: ++this.effortNumber, startSeconds: time, endSeconds: null };
      this.efforts.push(effort);
      const existing = phase === 'inspiration' ? this.breath?.record : undefined;
      if (existing && existing.origin !== 'trigger' && existing.effortId === null) existing.effortId = effort.id;
      this.attempt = { effort, observed: false, confirming: false, rearming: false, assisted: false, held: false };
    } else if (!active && this.attempt) {
      const { effort, observed, confirming, rearming, assisted, held } = this.attempt;
      effort.endSeconds = time;
      if (observed && !assisted && !held) this.events.push({
        timeSeconds: time, effortId: effort.id, kind: 'ineffective-trigger',
        reason: confirming ? 'too-brief' : rearming ? 'rearming' : 'below-threshold',
      });
      this.attempt = undefined;
    }
    if (phase === 'inspiratory-hold' || phase === 'expiratory-hold') this.markHold();
    if (phase !== 'inspiration' && this.flowDemand.at(-1)?.value != null) {
      this.flowDemand.push({ timeSeconds: time, value: null });
      this.resetFlowShortfall();
    }
  }

  markHold(): void {
    if (this.attempt) this.attempt.held = true;
  }

  observeTrigger(observation: TriggerObservation): void {
    const attempt = this.attempt;
    if (!attempt || observation === 'unavailable') return;
    attempt.observed = true;
    attempt.confirming ||= observation === 'confirming' || observation === 'accepted';
    attempt.rearming ||= observation === 'rearming';
  }

  beginBreath(number: number, time: number, origin: Breath['origin'], volume: number): void {
    const attempt = this.attempt;
    const effortId = attempt?.effort.id ?? null;
    if (attempt) attempt.assisted = true;
    const previous = this.breath;
    const record = { number, timeSeconds: time, effortId, origin };
    this.breaths.push(record);
    this.breath = { record, startVolume: volume, peakVolume: volume, paired: false };
    this.resetFlowShortfall();
    if (origin !== 'trigger' || effortId === null || previous?.record.origin !== 'trigger' ||
        previous.record.effortId !== effortId || previous.expirationTime === undefined || previous.paired || attempt?.held) return;
    const gap = time - previous.expirationTime;
    if (gap <= 0 || gap > briefExpirationSeconds + epsilon) return;
    const event: PairEvent = {
      kind: 'double-trigger', timeSeconds: time, effortId, firstBreath: previous.record.number, secondBreath: number,
      expiratoryGapSeconds: gap, retainedVolumeL: volume - previous.startVolume,
      maximumExcursionL: Math.max(previous.peakVolume, volume) - previous.startVolume,
    };
    this.breath.paired = true;
    this.pair = { event, baseline: previous.startVolume };
    this.events.push(event);
  }

  observeVolume(volume: number): void {
    if (this.breath) this.breath.peakVolume = Math.max(this.breath.peakVolume, volume);
    if (this.pair) this.pair.event.maximumExcursionL = Math.max(this.pair.event.maximumExcursionL, volume - this.pair.baseline);
  }

  beginExpiration(time: number): void {
    if (this.breath) this.breath.expirationTime = time;
    this.pair = undefined;
  }

  observeFlow(time: number, seconds: number, demand: number | null, actual: number): void {
    if (demand === null && this.flowDemand.at(-1)?.value == null) return;
    this.flowDemand.push({ timeSeconds: time, value: demand });
    const deficit = demand === null ? 0 : demand - actual;
    if (!this.attempt || deficit + epsilon < flowShortfallLps) {
      this.resetFlowShortfall();
      return;
    }
    this.shortfallSeconds += seconds;
    this.peakShortfall = Math.max(this.peakShortfall, deficit);
    if (!this.flowEvent && this.shortfallSeconds + epsilon >= sustainedFlowShortfallSeconds) {
      this.flowEvent = { kind: 'flow-starvation', timeSeconds: time, effortId: this.attempt.effort.id, peakShortfallLps: this.peakShortfall };
      this.events.push(this.flowEvent);
    }
    if (this.flowEvent) this.flowEvent.peakShortfallLps = this.peakShortfall;
  }

  private resetFlowShortfall(): void {
    this.shortfallSeconds = this.peakShortfall = 0;
    this.flowEvent = undefined;
  }

  snapshot(): DyssynchronyState {
    return {
      efforts: this.efforts.map((effort) => ({ ...effort })),
      breaths: this.breaths.map((breath) => ({ ...breath })),
      events: this.events.map((event) => ({ ...event })),
      flowDemandLps: this.flowDemand.slice(),
    };
  }
}
