import type { PreloadAssessmentRules, PreloadAssessmentState, PreloadBedsideCheck, PreloadCaseSample,
  PreloadDebrief, SimulationError } from '../domain';

export class PreloadAssessment {
  private challengeStarted = false;
  private stabilitySeconds = 0;
  private breathSeconds = 0;
  private unsafeSeconds = 0;
  private deteriorationAt: number | null = null;
  private escalationAt: number | null = null;
  private patientChecked = false;
  private lineChecked = false;
  private deteriorationAssessed = false;
  private readonly checks: NonNullable<PreloadDebrief['checks']>[number][] = [];
  private latest: PreloadCaseSample;
  private lowestMap: PreloadCaseSample;
  private readonly timeline: PreloadCaseSample[];
  private recentSampleAt = -Infinity;

  constructor(readonly rules: PreloadAssessmentRules, readonly baseline: PreloadCaseSample) {
    this.latest = baseline;
    this.lowestMap = baseline;
    this.timeline = [baseline];
  }

  private get minimumOutput() { return this.baseline.cardiacOutputLpm * this.rules.minimumOutputFraction; }

  private perfusionAdequate(sample: PreloadCaseSample): boolean {
    return sample.mapMmHg >= this.rules.minimumMapMmHg && sample.cardiacOutputLpm >= this.minimumOutput;
  }

  private gasExchangeAdequate(sample: PreloadCaseSample): boolean {
    return sample.spO2Percent !== null && sample.spO2Percent >= this.rules.minimumSpO2Percent &&
      sample.arterialPH !== null && sample.arterialPH >= this.rules.minimumPH;
  }

  check(which: PreloadBedsideCheck): string {
    let finding: string;
    if (which === 'arterial-line') {
      this.lineChecked = true;
      finding = 'The transducer is at the reference level and the line is patent. The waveform is credible on inspection.';
    } else {
      this.patientChecked = true;
      this.deteriorationAssessed ||= this.deteriorationAt !== null;
      finding = this.perfusionAdequate(this.latest)
        ? 'Your peripheral pulse check finds a palpable pulse. Skin perfusion is preserved on this assessment.'
        : 'You feel a weak peripheral pulse and the extremities are cool, with delayed capillary refill.';
    }
    this.checks.push({ kind: which, atSeconds: this.latest.timeSeconds, finding });
    return finding;
  }

  escalate(time: number): void { this.escalationAt ??= time; }

  get pendingChallengePeep(): number | undefined {
    return this.challengeStarted ? undefined : this.rules.challengePeepCmH2O;
  }

  startChallenge(time: number): boolean {
    if (this.challengeStarted || time + 1e-8 < this.rules.challengeStartSeconds) return false;
    this.challengeStarted = true;
    return true;
  }

  checkPeepAdjustment(timeSeconds: number): SimulationError | null {
    if (this.escalationAt !== null || this.latest.mapMmHg >= this.rules.minimumMapMmHg) return null;
    return { type: 'failure-to-escalate', timeSeconds, preload: this.debrief() };
  }

  settingsApplied(sample: PreloadCaseSample): void {
    this.stabilitySeconds = this.breathSeconds = 0;
    this.remember(sample);
  }

  private remember(sample: PreloadCaseSample): void {
    if (this.timeline.at(-1)?.timeSeconds === sample.timeSeconds && this.timeline.length > 1) {
      this.timeline[this.timeline.length - 1] = sample;
    } else {
      if (this.timeline.length >= 241) this.timeline.splice(2, 1);
      this.timeline.push(sample);
    }
    this.recentSampleAt = sample.timeSeconds;
  }

  observe(sample: PreloadCaseSample, seconds: number, hold: boolean): SimulationError | null {
    this.latest = sample;
    if (sample.mapMmHg < this.lowestMap.mapMmHg) this.lowestMap = sample;
    if (sample.timeSeconds - this.recentSampleAt >= 1 - 1e-8) this.remember(sample);
    const inadequatePerfusion = !this.perfusionAdequate(sample);
    if (inadequatePerfusion) this.deteriorationAt ??= sample.timeSeconds;
    if (inadequatePerfusion || !this.gasExchangeAdequate(sample)) {
      this.stabilitySeconds = this.breathSeconds = 0;
    } else if (!hold) {
      this.breathSeconds += seconds;
    }
    const severe = sample.mapMmHg < this.rules.failureMapMmHg &&
      sample.cardiacOutputLpm < this.baseline.cardiacOutputLpm * this.rules.failureOutputFraction;
    const eligibleSeconds = Math.max(0, Math.min(seconds, sample.timeSeconds - this.rules.assessmentSeconds));
    this.unsafeSeconds = severe ? this.unsafeSeconds + eligibleSeconds : 0;
    if (this.unsafeSeconds + 1e-8 < this.rules.unsafeSeconds) return null;
    return { type: 'circulatory-collapse', timeSeconds: sample.timeSeconds, durationSeconds: this.unsafeSeconds,
      preload: this.debrief() };
  }

  finishBreath(deliveredL: number | null, minuteVentilationLpm: number | null, cutoff: boolean, pending: boolean): boolean {
    if (pending || cutoff || deliveredL === null || deliveredL < this.rules.minimumDeliveredVolumeL ||
        minuteVentilationLpm === null || minuteVentilationLpm < this.rules.minimumExpiredMinuteVentilationLpm) {
      this.stabilitySeconds = 0;
    } else {
      this.stabilitySeconds = Math.min(this.rules.stabilitySeconds, this.stabilitySeconds + this.breathSeconds);
    }
    this.breathSeconds = 0;
    return this.stabilitySeconds + 1e-8 >= this.rules.stabilitySeconds &&
      this.deteriorationAssessed && this.escalationAt !== null;
  }

  snapshot(): PreloadAssessmentState {
    return {
      baseline: this.baseline, stabilitySeconds: this.stabilitySeconds, unsafeSeconds: this.unsafeSeconds,
      patientChecked: this.patientChecked, deteriorationAssessed: this.deteriorationAssessed, lineChecked: this.lineChecked, escalationAt: this.escalationAt,
      perfusionAdequate: this.perfusionAdequate(this.latest), gasExchangeAdequate: this.gasExchangeAdequate(this.latest),
    };
  }

  debrief(): PreloadDebrief {
    return {
      baseline: this.baseline, lowestMap: this.lowestMap, final: this.latest,
      escalationAt: this.escalationAt, deteriorationAt: this.deteriorationAt,
      patientChecked: this.patientChecked, lineChecked: this.lineChecked,
      checks: this.checks.map((check) => ({ ...check })),
      timeline: [...this.timeline.filter((sample, i) => i === 0 || sample.timeSeconds < this.latest.timeSeconds), this.latest],
    };
  }
}
