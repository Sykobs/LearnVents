import type { CardiovascularConfiguration, CardiovascularState, LungCompartment, WaveformPoint } from '../domain';
import type { AerationState } from './thoracicMechanics';
import { WAVEFORM_WINDOW_SECONDS } from './waveformGenerator';

const MMHG_PER_CMH2O = 0.73556;
// Reservoir order follows blood flow: systemic arteries, veins, right atrium, pulmonary arteries, left atrium.
const compliance = [0.0016, 0.075, 0.024, 0.006, 0.014];
const unstressedVolume = [0.8, 2.8, 0.075, 0.15, 0.25];
const pulseSamples = 128;
const dicroticLobe = (phase: number, center: number) => {
  const distance = Math.abs(phase - center) / 0.065;
  return distance < 1 ? (1 + Math.cos(Math.PI * distance)) / 2 : 0;
};
const beat = Array.from({ length: pulseSamples }, (_, i) => {
  const phase = i / pulseSamples;
  if (phase < 0.15) return Math.sin(Math.PI * phase / 0.30) ** 2;
  const elapsed = (phase - 0.15) / 0.85;
  const decay = (Math.exp(-4 * elapsed) - Math.exp(-4)) / (1 - Math.exp(-4));
  // The dip and rebound have equal area so their contributions to the pulse average cancel.
  return decay + 0.13 * (dicroticLobe(phase, 0.44) - dicroticLobe(phase, 0.365));
});
const pulseMean = beat.reduce((total, value) => total + value, 0) / beat.length;
const pulsePeak = Math.max(...beat);
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

function plethPulse(phase: number): number {
  if (phase < 0.2) return Math.sin(Math.PI * phase / 0.4) ** 2;
  const decay = (1 - (phase - 0.2) / 0.8) ** 3;
  return decay + 0.1 * dicroticLobe(phase, 0.49);
}

export interface AcceptedBloodTransfer {
  volumesBeforeL: readonly number[];
  outgoingL: readonly number[];
  pulmonaryByRegionL: readonly number[];
}

/** Beat-averaged closed circulation. The arterial pulse is a display reconstruction. */
export class CardiovascularModel {
  private readonly volume: number[];
  private readonly pressure = [0, 0, 0, 0, 0];
  private readonly regionalConductance: number[];
  private readonly referenceConductance: number[];
  private readonly referenceRightLoad: number;
  private readonly referenceRightFilling: number;
  private readonly referenceLeftFilling: number;
  private readonly ventilation: number[];
  private readonly recruitment: number[];
  private pleuralMmHg: number;
  private pulmonaryConductance = 0;
  private cardiacOutput = 0;
  private venousReturn = 0;
  private pulmonaryFlow = 0;
  private readonly arterial: WaveformPoint[] = [];
  private readonly pleth: WaveformPoint[] = [];
  private readonly trend: CardiovascularState['trend'][number][] = [];

  constructor(private readonly configuration: CardiovascularConfiguration,
    private readonly compartments: readonly LungCompartment[], pleuralCmH2O: number,
    distendingVolumes: readonly number[], aeration: readonly AerationState[]) {
    const { initialVenousVolumeDeficitL = 0, ...circulation } = configuration;
    if (Object.values(circulation).some((value) => !Number.isFinite(value) || value <= 0)) {
      throw new RangeError('Circulation requires positive finite heart rate, resting output and pulmonary resistance.');
    }
    this.pleuralMmHg = MMHG_PER_CMH2O * pleuralCmH2O;
    const totalWeight = sum(compartments.map((region) => region.perfusionWeight));
    this.referenceConductance = compartments.map((region) => region.perfusionWeight /
      (totalWeight * configuration.pulmonaryResistanceMmHgPerLpm));
    this.regionalConductance = new Array(compartments.length).fill(0);
    this.ventilation = new Array(compartments.length).fill(0);
    this.recruitment = new Array(compartments.length).fill(1);
    this.updateLungs(distendingVolumes, aeration);
    const restingFlow = configuration.restingCardiacOutputLpm;
    const initialPressure = [8 + restingFlow * 16.4, 8, 8 - restingFlow, 8 + restingFlow / this.pulmonaryConductance, 8];
    this.referenceRightLoad = initialPressure[3] - initialPressure[2];
    this.referenceRightFilling = initialPressure[2] - this.pleuralMmHg;
    this.referenceLeftFilling = initialPressure[4] - this.pleuralMmHg;
    this.volume = initialPressure.map((p, i) => unstressedVolume[i] + compliance[i] * (p - (i >= 2 ? this.pleuralMmHg : 0)));
    if (!Number.isFinite(initialVenousVolumeDeficitL) || initialVenousVolumeDeficitL < 0 || initialVenousVolumeDeficitL >= this.volume[1]) {
      throw new RangeError('The initial venous volume deficit must leave a positive systemic venous inventory.');
    }
    this.volume[1] -= initialVenousVolumeDeficitL;
    this.readPressuresAndFlows();
    this.record(0);
  }

  private updateLungs(distendingVolumes: readonly number[], aeration: readonly AerationState[]) {
    this.pulmonaryConductance = 0;
    for (let i = 0; i < this.compartments.length; i++) {
      const region = this.compartments[i];
      const fraction = aeration[i].fraction;
      const model = region.recruitment;
      const reference = model?.enabled
        ? model.closedReferenceGasVolumeL + fraction * (model.openReferenceGasVolumeL - model.closedReferenceGasVolumeL)
        : region.baselineGasVolumeL;
      const gas = distendingVolumes[i] + region.baselineGasVolumeL;
      const recruitmentPenalty = 2.2 * (1 - fraction) ** 2;
      const stretch = Math.max(0, (gas - reference) / (region.baselineGasVolumeL * fraction) - 0.20) / 0.30;
      const inflationPenalty = 3 * Math.min(2, stretch) ** 2;
      this.recruitment[i] = fraction;
      this.regionalConductance[i] = this.referenceConductance[i] / (1 + recruitmentPenalty + inflationPenalty);
      this.pulmonaryConductance += this.regionalConductance[i];
    }
  }

  private readPressuresAndFlows(): void {
    const p = this.pressure;
    for (let i = 0; i < 5; i++) {
      p[i] = (this.volume[i] - unstressedVolume[i]) / compliance[i] + (i >= 2 ? this.pleuralMmHg : 0);
    }
    const [systemicArterial, systemicVenous, rightAtrial, pulmonaryArterial, leftAtrial] = p;
    const resting = this.configuration.restingCardiacOutputLpm;
    this.venousReturn = Math.max(0, systemicVenous - rightAtrial);
    this.pulmonaryFlow = Math.max(0, pulmonaryArterial - leftAtrial) * this.pulmonaryConductance;
    this.cardiacOutput = Math.max(0, resting + 0.72 * (leftAtrial - this.pleuralMmHg - this.referenceLeftFilling) -
      0.045 * ((systemicArterial - leftAtrial) - 16.4 * resting));
  }

  advance(seconds: number, pleuralCmH2O: number, volumes: readonly number[], aeration: readonly AerationState[],
    regionalVolumeChanges: readonly number[], onTransfer?: (transfer: AcceptedBloodTransfer) => void): void {
    this.pleuralMmHg = MMHG_PER_CMH2O * pleuralCmH2O;
    this.updateLungs(volumes, aeration);
    for (let i = 0; i < this.ventilation.length; i++) this.ventilation[i] = regionalVolumeChanges[i] / seconds;
    this.readPressuresAndFlows();
    const [systemicArterial, systemicVenous, rightAtrial, pulmonaryArterial] = this.pressure;
    const rightOutput = Math.max(0, this.configuration.restingCardiacOutputLpm +
      0.82 * (rightAtrial - this.pleuralMmHg - this.referenceRightFilling) -
      0.20 * ((pulmonaryArterial - rightAtrial) - this.referenceRightLoad));
    const transfers = [Math.max(0, systemicArterial - systemicVenous) / 16.4, this.venousReturn, rightOutput, this.pulmonaryFlow, this.cardiacOutput];
    for (let i = 0; i < 5; i++) transfers[i] = Math.min(this.volume[i], transfers[i] * seconds / 60);
    if (onTransfer) onTransfer({
      volumesBeforeL: this.volume,
      outgoingL: transfers,
      pulmonaryByRegionL: this.regionalConductance.map((conductance) => transfers[3] * conductance / this.pulmonaryConductance),
    });
    for (let i = 0; i < 5; i++) this.volume[i] += transfers[(i + 4) % 5] - transfers[i];
    this.readPressuresAndFlows();
  }

  get meanArterialPressureMmHg(): number { return this.pressure[0]; }

  get cardiacOutputLpm(): number { return this.cardiacOutput; }
  get venousReturnLpm(): number { return this.venousReturn; }
  bloodVolumesL(): readonly number[] { return this.volume.slice(); }

  restorePrehistory(bloodVolumes: readonly number[], pleuralCmH2O: number, volumes: readonly number[],
    aeration: readonly AerationState[]): void {
    this.volume.splice(0, this.volume.length, ...bloodVolumes);
    this.pleuralMmHg = MMHG_PER_CMH2O * pleuralCmH2O;
    this.updateLungs(volumes, aeration);
    this.readPressuresAndFlows();
    this.arterial.length = 0;
    this.pleth.length = 0;
    this.trend.length = 0;
    this.record(0);
  }

  private get pulseScale(): number {
    return this.cardiacOutput / this.configuration.heartRateBpm / compliance[0];
  }

  record(timeSeconds: number): void {
    if (timeSeconds - (this.arterial.at(-1)?.timeSeconds ?? -Infinity) >= 0.02 - 1e-9) {
      const phase = (timeSeconds * this.configuration.heartRateBpm / 60) % 1;
      const index = phase * pulseSamples;
      const low = Math.floor(index);
      const wave = beat[low] + (index - low) * (beat[(low + 1) % pulseSamples] - beat[low]);
      this.arterial.push({ timeSeconds, value: Math.max(0, this.pressure[0] + this.pulseScale * (wave - pulseMean)) });
      // Reconstruct a peripheral pulse with a fixed transit delay and relative pulsatile amplitude.
      const pulseTime = Math.max(0, timeSeconds - 0.12);
      const peripheralPhase = (pulseTime * this.configuration.heartRateBpm / 60) % 1;
      const amplitude = Math.min(1.25, this.cardiacOutput / this.configuration.restingCardiacOutputLpm);
      this.pleth.push({ timeSeconds, value: amplitude * plethPulse(peripheralPhase) });
      if (timeSeconds - this.arterial[0].timeSeconds > WAVEFORM_WINDOW_SECONDS + 1e-9) {
        this.arterial.shift();
        this.pleth.shift();
      }
    }
    if (timeSeconds - (this.trend.at(-1)?.timeSeconds ?? -Infinity) >= 1 - 1e-9) {
      this.trend.push({ timeSeconds, cardiacOutputLpm: this.cardiacOutput, meanArterialPressureMmHg: this.pressure[0] });
      if (this.trend.length > 181) this.trend.shift();
    }
  }

  snapshot(): CardiovascularState {
    const pressureGradient = Math.max(0, this.pressure[3] - this.pressure[4]);
    return {
      cardiacOutputLpm: this.cardiacOutput,
      meanArterialPressureMmHg: this.pressure[0],
      systolicPressureMmHg: Math.max(0, this.pressure[0] + this.pulseScale * (pulsePeak - pulseMean)),
      diastolicPressureMmHg: Math.max(0, this.pressure[0] - this.pulseScale * pulseMean),
      venousReturnLpm: this.venousReturn,
      pulmonaryBloodFlowLpm: this.pulmonaryFlow,
      pulmonaryResistanceMmHgPerLpm: 1 / this.pulmonaryConductance,
      totalBloodVolumeL: sum(this.volume),
      regions: this.compartments.map((region, i) => ({
        id: region.id, bloodFlowLpm: pressureGradient * this.regionalConductance[i],
        ventilationFlowLps: this.ventilation[i], recruitedFraction: this.recruitment[i],
      })),
      arterialPressure: this.arterial.slice(), pleth: this.pleth.slice(), trend: this.trend.slice(),
    };
  }
}
