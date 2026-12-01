import type { ArdsAssessmentRules, ArdsAssessmentState, ArdsCaseMeasurements, ArdsFailureCause,
  ArdsObjective, ArterialBloodGas, MeasurementRecord, SimulationError } from '../domain';

export const ardsFailureLabels: Record<ArdsFailureCause, { title: string; measurement: string; unit: string }> = {
  hypoxaemia: { title: 'Severe hypoxaemia', measurement: 'Arterial saturation', unit: '%' },
  hypotension: { title: 'Severe hypotension', measurement: 'MAP', unit: 'mmHg' },
  acidaemia: { title: 'Severe acidaemia', measurement: 'Arterial pH', unit: '' },
  'driving-pressure': { title: 'Sustained high driving pressure', measurement: 'Driving pressure', unit: 'cmH₂O' },
  'plateau-pressure': { title: 'Sustained high plateau pressure', measurement: 'Plateau pressure', unit: 'cmH₂O' },
};

export class ArdsAssessment {
  private confirmation: ArterialBloodGas | null = null;
  private heldPlateau: MeasurementRecord | null = null;
  private volume: number | null = null;
  private breathPlateau: number | null = null;
  private breathDrivingPressure: number | null = null;
  private cutoff = false;
  private breathSeconds = 0;
  private stableSeconds = 0;
  private current: ArdsCaseMeasurements;
  private readonly unsafe: Record<ArdsFailureCause, number> = {
    hypoxaemia: 0, hypotension: 0, acidaemia: 0, 'driving-pressure': 0, 'plateau-pressure': 0,
  };

  constructor(readonly rules: ArdsAssessmentRules, readonly baseline: ArdsCaseMeasurements, private readonly pbwKg: number) {
    this.current = baseline;
    this.volume = baseline.deliveredVolumeL;
    this.breathPlateau = baseline.plateauCmH2O;
  }

  get plateau(): number | null { return this.heldPlateau?.value ?? null; }

  recordAbg(result: ArterialBloodGas): void { this.confirmation = result; }

  recordHold(result: MeasurementRecord | null): void {
    this.heldPlateau = result?.incompleteEquilibration ? null : result;
    if (this.heldPlateau && this.heldPlateau.value > this.rules.plateauLimitCmH2O) this.clearStability();
  }

  recordBreathPressures(plateau: number | null, totalPeep: number | null): void {
    this.breathPlateau = plateau;
    this.breathDrivingPressure = plateau === null || totalPeep === null ? null : plateau - totalPeep;
    if (plateau === null || plateau <= this.rules.plateauLimitCmH2O) this.unsafe['plateau-pressure'] = 0;
    if (this.breathDrivingPressure === null || this.breathDrivingPressure <= this.rules.drivingPressureLimitCmH2O) {
      this.unsafe['driving-pressure'] = 0;
    }
  }

  settingsApplied(): void {
    this.confirmation = null;
    this.heldPlateau = null;
    this.volume = null;
    // Pressure exposure follows actual breaths and survives a setting edit until a new sample.
    this.cutoff = false;
    this.clearStability();
  }

  private clearStability(): void {
    this.stableSeconds = 0;
    this.breathSeconds = 0;
  }

  private signalObjectives(): ArdsObjective[] {
    const objectives: ArdsObjective[] = [];
    const { spO2Percent, meanArterialPressureMmHg, arterial } = this.current;
    if (spO2Percent === null || spO2Percent < this.rules.minimumSpO2Percent) objectives.push('oxygenation');
    if (meanArterialPressureMmHg < this.rules.minimumMapMmHg) objectives.push('perfusion');
    if (!arterial || arterial.pH < this.rules.minimumPH) objectives.push('ph');
    return objectives;
  }

  private protectiveVolume(): boolean {
    const [low, high] = this.rules.tidalVolumeMlPerKg;
    return this.volume !== null && this.volume * 1000 / this.pbwKg >= low && this.volume * 1000 / this.pbwKg <= high;
  }

  snapshot(pending: boolean): ArdsAssessmentState {
    const objectives = this.signalObjectives();
    if (!this.protectiveVolume()) objectives.push('volume');
    if ((this.breathPlateau ?? 0) > this.rules.plateauLimitCmH2O ||
        (this.heldPlateau?.value ?? 0) > this.rules.plateauLimitCmH2O) objectives.push('plateau');
    if ((this.breathDrivingPressure ?? 0) > this.rules.drivingPressureLimitCmH2O) objectives.push('driving-pressure');
    if (!this.heldPlateau) objectives.push('hold');
    if (!this.confirmation || this.confirmation.pH < this.rules.minimumPH) objectives.push('abg');
    if (this.cutoff) objectives.push('cutoff');
    if (pending) objectives.push('pending');
    return { objectives, stabilitySeconds: this.stableSeconds, unsafeSeconds: { ...this.unsafe } };
  }

  observe(measurements: ArdsCaseMeasurements, time: number, seconds: number, hold: boolean): SimulationError | null {
    this.current = measurements;
    if (!hold) {
      if (this.signalObjectives().length) this.clearStability();
      else this.breathSeconds += seconds;
    }
    const eligibleSeconds = Math.max(0, Math.min(seconds, time - this.rules.assessmentSeconds));
    const cases = [
      ['hypoxaemia', measurements.arterial?.saO2Percent, this.rules.failureSaO2Percent, 'below'],
      ['hypotension', measurements.meanArterialPressureMmHg, this.rules.failureMapMmHg, 'below'],
      ['acidaemia', measurements.arterial?.pH, this.rules.failurePH, 'below'],
      ['driving-pressure', this.breathDrivingPressure, this.rules.drivingPressureLimitCmH2O, 'above'],
      ['plateau-pressure', this.breathPlateau, this.rules.plateauLimitCmH2O, 'above'],
    ] as const;
    for (const [cause, value, limit, direction] of cases) {
      if (value == null || (direction === 'above' ? value <= limit : value >= limit)) this.unsafe[cause] = 0;
      else {
        this.unsafe[cause] += eligibleSeconds;
        if (this.unsafe[cause] >= this.rules.unsafeSeconds - 1e-8) {
          return { type: 'ards', cause, value, limit, durationSeconds: this.unsafe[cause], timeSeconds: time };
        }
      }
    }
    return null;
  }

  finishBreath(volume: number | null, cutoff: boolean, pending: boolean): boolean {
    this.volume = volume;
    this.cutoff = cutoff;
    if (!this.protectiveVolume() || this.breathPlateau === null || this.breathPlateau > this.rules.plateauLimitCmH2O ||
        this.breathDrivingPressure === null || this.breathDrivingPressure > this.rules.drivingPressureLimitCmH2O ||
        (this.heldPlateau?.value ?? 0) > this.rules.plateauLimitCmH2O || cutoff || pending) {
      this.clearStability();
    } else {
      this.stableSeconds = Math.min(this.rules.stabilitySeconds, this.stableSeconds + this.breathSeconds);
      this.breathSeconds = 0;
    }
    return this.stableSeconds >= this.rules.stabilitySeconds - 1e-8 && this.snapshot(pending).objectives.length === 0;
  }
}
