import type { ArterialBloodGas, BloodGasConfiguration, GasExchangeConfiguration, LungCompartment, OxygenationState } from '../domain';
import type { AcceptedBloodTransfer } from './cardiovascular';
import type { CircuitTransfer } from './coupledDynamics';
import { CO2_CONVERSION } from './gasExchange';
import { ParallelGas } from './parallelGas';
import type { RegionalPhase } from './parallelMechanics';
import type { AerationState } from './thoracicMechanics';

export const DRY_PRESSURE_MMHG = 713;
const MOLAR_VOLUME_ML_PER_MMOL = 22.414;
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

export function oxygenSaturation(p: number): number {
  const shape = p ** 3 + 150 * p;
  return shape / (shape + 23400);
}

function acidBase(p: number) {
  const dissolved = 0.03 * p;
  if (dissolved === 0) return { pH: 9, bicarbonate: 0 };
  let low = 0;
  let high = 100;
  for (let i = 0; i < 24; i++) {
    const middle = (low + high) / 2;
    const pH = 6.1 + Math.log10(middle / dissolved);
    if (middle + 15 * (pH - 7.4) < 24) low = middle;
    else high = middle;
  }
  const bicarbonate = (low + high) / 2;
  return { pH: 6.1 + Math.log10(bicarbonate / dissolved), bicarbonate };
}

const carbon = Array.from({ length: DRY_PRESSURE_MMHG + 1 }, (_, p) =>
  MOLAR_VOLUME_ML_PER_MMOL * (acidBase(p).bicarbonate + 0.03 * p));

function interpolate(table: readonly number[], pressure: number): number {
  const p = Math.max(0, Math.min(table.length - 1, pressure));
  const low = Math.floor(p);
  return table[low] + (p - low) * ((table[low + 1] ?? table[low]) - table[low]);
}

function pressureFor(table: readonly number[], content: number): number {
  let low = 0;
  let high = table.length - 1;
  if (content >= table[high]) return high;
  if (content <= 0) return 0;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (table[mid] <= content) low = mid;
    else high = mid;
  }
  return low + (content - table[low]) / (table[high] - table[low]);
}

// Gas gains the exact opposite of the blood transfer. Solve at the post-exchange gas pressure.
function capillaryTransfer(table: readonly number[], entering: number, bloodL: number,
  gasContent: number, gasVolume: number, freeGasCapacity: number): number {
  const pressure = gasContent / gasVolume;
  const ideal = bloodL * (interpolate(table, pressure) - entering);
  let low = Math.max(-freeGasCapacity / CO2_CONVERSION, Math.min(0, ideal));
  let high = Math.min(gasContent / CO2_CONVERSION, Math.max(0, ideal));
  for (let i = 0; i < 14 && high - low > 1e-10; i++) {
    const middle = (low + high) / 2;
    const target = bloodL * (interpolate(table, pressure - middle * CO2_CONVERSION / gasVolume) - entering);
    if (middle < target) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

export class BloodGasModel {
  private readonly oxygen: number[];
  private readonly oxygenTransport: ParallelGas;
  private readonly o2Blood: number[];
  private readonly co2Blood: number[];
  private readonly gasVolumeL: number[];
  private readonly inspired: number[];
  private readonly perfused: number[];
  private readonly bypassed: number[];
  private regional: OxygenationState['regions'];
  private arterialVolume: number;
  private tissueCarbon = 0;
  private usedOxygen = 0;
  private suppliedOxygen = 0;
  private producedCarbon = 0;
  private duration = 0;
  private pulseOx: number | null = null;

  get spO2Percent(): number | null { return this.pulseOx; }
  private readonly trend: OxygenationState['trend'][number][] = [];

  constructor(private readonly config: BloodGasConfiguration, private readonly gasConfig: GasExchangeConfiguration,
    private readonly compartments: readonly LungCompartment[], private readonly carbonTransport: ParallelGas,
    distendingVolumes: readonly number[], initialBloodVolumes: readonly number[], storageL: number, fio2Percent: number) {
    if (![config.hemoglobinGdl, config.oxygenDemandMlPerMinute].every((n) => Number.isFinite(n) && n > 0) ||
        Object.entries(config.shuntByRegion).some(([id, fractions]) => !compartments.some((r) => r.id === id) ||
          !Object.values(fractions).every((f) => Number.isFinite(f) && f >= 0) ||
          fractions.fixedFraction + fractions.recruitmentSensitiveFraction > 1)) {
      throw new RangeError('Blood gas calibration requires positive haemoglobin and oxygen demand and valid shunt fractions.');
    }
    this.oxygen = Array.from({ length: DRY_PRESSURE_MMHG + 1 }, (_, p) =>
      13.4 * config.hemoglobinGdl * oxygenSaturation(p) + 0.031 * p);
    this.arterialVolume = initialBloodVolumes[0];
    this.o2Blood = initialBloodVolumes.map((v, i) => v * this.oxygen[i === 0 || i === 4 ? 80 : 40]);
    this.co2Blood = initialBloodVolumes.map((v, i) => v * carbon[i === 0 || i === 4 ? 40 : 46]);
    this.gasVolumeL = compartments.map((r, i) => r.baselineGasVolumeL + distendingVolumes[i]);
    // Initial alveolar wash-in starts from an explicitly seeded value below inspired oxygen.
    const oxygenSeed = Math.max(0, Math.min(DRY_PRESSURE_MMHG - gasConfig.initialAlveolarCo2MmHg, fio2Percent * DRY_PRESSURE_MMHG / 100 - 55));
    this.oxygenTransport = new ParallelGas(compartments, gasConfig, 1, distendingVolumes,
      oxygenSeed, compartments.map(() => oxygenSeed), storageL);
    this.inspired = compartments.map(() => 0);
    this.perfused = compartments.map(() => 0);
    this.bypassed = compartments.map(() => 0);
    this.regional = compartments.map(({ id }) => ({ id, ventilationLpm: 0, perfusionLpm: 0, shuntLpm: 0 }));
    this.pulseOx = 100 * oxygenSaturation(80);
    this.record(0);
  }

  transport(phase: RegionalPhase, seconds: number, before: readonly number[], changes: readonly number[],
    circuit: CircuitTransfer, fio2Percent: number) {
    const freshPressureMmHg = fio2Percent * DRY_PRESSURE_MMHG / 100;
    this.suppliedOxygen += freshPressureMmHg * (circuit.sourceL + (circuit.makeupL ?? 0) + Math.max(0, -circuit.valveL)) / CO2_CONVERSION;
    this.oxygenTransport.step(phase, seconds, before, changes, circuit, { freshPressureMmHg });
    const result = this.carbonTransport.step(phase, seconds, before, changes, circuit, { freshPressureMmHg: 0 });
    for (let i = 0; i < this.compartments.length; i++) {
      this.gasVolumeL[i] = this.compartments[i].baselineGasVolumeL + before[i] + changes[i];
      this.inspired[i] += Math.max(0, changes[i]);
    }
    return result;
  }

  exchange(seconds: number, transfer: AcceptedBloodTransfer, aeration: readonly AerationState[]): void {
    const { volumesBeforeL: volumes, outgoingL: out } = transfer;
    const oxygenOut = this.o2Blood.map((content, i) => volumes[i] > 0 ? content * out[i] / volumes[i] : 0);
    const carbonOut = this.co2Blood.map((content, i) => volumes[i] > 0 ? content * out[i] / volumes[i] : 0);
    const enteringO2 = volumes[3] > 0 ? this.o2Blood[3] / volumes[3] : 0;
    const enteringCarbon = volumes[3] > 0 ? this.co2Blood[3] / volumes[3] : 0;
    let netOxygen = 0;
    let netCarbon = 0;
    for (let i = 0; i < this.compartments.length; i++) {
      const settings = this.config.shuntByRegion[this.compartments[i].id];
      const shunt = settings ? settings.fixedFraction + settings.recruitmentSensitiveFraction * (1 - aeration[i].fraction) : 0;
      const perfusion = transfer.pulmonaryByRegionL[i];
      const exchangeL = perfusion * (1 - shunt);
      this.perfused[i] += perfusion;
      this.bypassed[i] += perfusion * shunt;
      if (exchangeL <= 0) continue;
      const volume = this.gasVolumeL[i];
      const oxygen = this.oxygenTransport.regionalContentAt(i);
      const co2 = this.carbonTransport.regionalContentAt(i);
      const available = Math.max(0, DRY_PRESSURE_MMHG * volume - oxygen - co2);
      const gainO2 = capillaryTransfer(this.oxygen, enteringO2, exchangeL, oxygen, volume, available);
      const gainCo2 = capillaryTransfer(carbon, enteringCarbon, exchangeL, co2, volume,
        Math.max(0, available + gainO2 * CO2_CONVERSION));
      this.oxygenTransport.addRegionalContent(i, -gainO2 * CO2_CONVERSION);
      this.carbonTransport.addRegionalContent(i, -gainCo2 * CO2_CONVERSION);
      netOxygen += gainO2;
      netCarbon += gainCo2;
    }
    const consumed = Math.min(oxygenOut[0], this.config.oxygenDemandMlPerMinute * seconds / 60);
    const produced = this.gasConfig.co2ProductionMlPerMin * seconds / 60;
    this.usedOxygen += consumed;
    this.producedCarbon += produced;
    this.tissueCarbon += produced;
    const venousCapacity = Math.max(0, out[0] * carbon.at(-1)! - carbonOut[0]);
    const carbonReturned = Math.min(this.tissueCarbon, venousCapacity);
    this.tissueCarbon -= carbonReturned;

    for (let i = 0; i < 5; i++) {
      const upstream = (i + 4) % 5;
      this.o2Blood[i] += oxygenOut[upstream] - oxygenOut[i];
      this.co2Blood[i] += carbonOut[upstream] - carbonOut[i];
    }
    this.o2Blood[1] -= consumed;
    this.co2Blood[1] += carbonReturned;
    this.o2Blood[4] += netOxygen;
    this.co2Blood[4] += netCarbon;
    this.arterialVolume = volumes[0] + out[4] - out[0];
    this.duration += seconds;
    const output = 60 * out[4] / seconds;
    if (this.arterialVolume <= 0 || output < 0.1) this.pulseOx = null;
    else {
      const saturation = 100 * oxygenSaturation(pressureFor(this.oxygen, this.o2Blood[0] / this.arterialVolume));
      this.pulseOx = this.pulseOx === null ? saturation
        : this.pulseOx + (saturation - this.pulseOx) * -Math.expm1(-seconds / 2);
    }
  }

  finishBreath(): void {
    if (this.duration <= 0) return;
    const inspired = sum(this.inspired);
    const freshFraction = inspired > 0 ? Math.max(0, 1 - this.gasConfig.deadSpaceL / inspired) : 0;
    this.regional = this.compartments.map(({ id }, i) => ({
      id, ventilationLpm: 60 * freshFraction * this.inspired[i] / this.duration,
      perfusionLpm: 60 * this.perfused[i] / this.duration, shuntLpm: 60 * this.bypassed[i] / this.duration,
    }));
    this.inspired.fill(0);
    this.perfused.fill(0);
    this.bypassed.fill(0);
    this.duration = 0;
  }

  arterial(): ArterialBloodGas | null {
    if (this.arterialVolume <= 0) return null;
    const paO2MmHg = pressureFor(this.oxygen, this.o2Blood[0] / this.arterialVolume);
    const paCo2MmHg = pressureFor(carbon, this.co2Blood[0] / this.arterialVolume);
    const { pH, bicarbonate } = acidBase(paCo2MmHg);
    return { paO2MmHg, paCo2MmHg, pH, bicarbonateMmolPerL: bicarbonate, saO2Percent: 100 * oxygenSaturation(paO2MmHg) };
  }

  get arterialCo2MmHg(): number {
    return this.arterialVolume > 0 ? pressureFor(carbon, this.co2Blood[0] / this.arterialVolume) : 0;
  }

  record(timeSeconds: number): void {
    if (timeSeconds - (this.trend.at(-1)?.timeSeconds ?? -Infinity) < 1 - 1e-8) return;
    this.trend.push({ timeSeconds, value: this.pulseOx });
    if (this.trend.length > 181) this.trend.shift();
  }

  prehistoryState() {
    return { oxygen: [...this.o2Blood], carbon: [...this.co2Blood], airwayOxygen: this.oxygenTransport.transportState(),
      tissueCarbon: this.tissueCarbon, pulseOx: this.pulseOx, regions: this.regional.map((region) => ({ ...region })) };
  }

  restorePrehistory(state: ReturnType<BloodGasModel['prehistoryState']>): void {
    this.o2Blood.splice(0, this.o2Blood.length, ...state.oxygen);
    this.co2Blood.splice(0, this.co2Blood.length, ...state.carbon);
    this.oxygenTransport.restoreTransport(state.airwayOxygen);
    this.tissueCarbon = state.tissueCarbon;
    this.pulseOx = state.pulseOx;
    this.regional = state.regions.map((region) => ({ ...region }));
    this.restartTrend();
  }

  restartTrend(): void {
    this.trend.length = 0;
    this.record(0);
  }

  readings(cardiacOutputLpm: number) {
    return {
      arterial: this.arterial(),
      spO2Percent: this.pulseOx,
      oxygenDeliveryMlPerMinute: this.arterialVolume > 0 ? cardiacOutputLpm * this.o2Blood[0] / this.arterialVolume : 0,
    };
  }

  snapshot(cardiacOutputLpm: number): OxygenationState {
    return { ...this.readings(cardiacOutputLpm), trend: this.trend.slice(), regions: this.regional.map((region) => ({ ...region })) };
  }

  conservation() {
    const inventory = (gas: ParallelGas) => {
      const state = gas.inventory();
      return (sum(state.regional) + state.deadSpace + state.circuit + state.eliminated) / CO2_CONVERSION;
    };
    return {
      oxygen: sum(this.o2Blood) + inventory(this.oxygenTransport) + this.usedOxygen - this.suppliedOxygen,
      carbon: sum(this.co2Blood) + inventory(this.carbonTransport) + this.tissueCarbon - this.producedCarbon,
    };
  }
}
