import type { LungCompartment, ThoracicMechanics } from '../domain';
import { elasticPressure, increasingRoot, instantaneousCompliance, volumeAtPressure } from './elasticMechanics';

export interface AerationState {
  fraction: number;
  closed: boolean;
  openingExposure: number;
  closingExposure: number;
  recruited: number;
  derecruited: number;
}

export const minimumAnatomicalGasL = 1e-9;

export function hasThoracicMechanics(regions: readonly LungCompartment[], thorax?: ThoracicMechanics): boolean {
  return Boolean(thorax?.enabled || regions.some((r) => r.recruitment?.enabled || r.airwayClosure?.enabled ||
    r.referenceLungRecoilCmH2O || r.recruitment && r.recruitment.openReferenceGasVolumeL !== r.baselineGasVolumeL));
}

export function validateThorax(regions: readonly LungCompartment[], thorax?: ThoracicMechanics): void {
  const positive = (n: number) => Number.isFinite(n) && n > 0;
  if (thorax?.enabled && (!positive(thorax.chestWallComplianceLPerCmH2O) ||
      ![thorax.referencePleuralPressureCmH2O, thorax.referenceTotalDistendingVolumeL,
        ...Object.values(thorax.regionalPleuralOffsetsCmH2O ?? {})].every(Number.isFinite) ||
      Object.keys(thorax.regionalPleuralOffsetsCmH2O ?? {}).some((id) => !regions.some((r) => r.id === id)))) {
    throw new RangeError('Thoracic reference values and regional offsets must be finite, with positive chest wall compliance and valid region IDs.');
  }
  for (const region of regions) {
    const { recruitment: r, airwayClosure: a } = region;
    const thresholds = (open: number, close: number) => Number.isFinite(open) && Number.isFinite(close) && open > close;
    if (!Number.isFinite(region.referenceLungRecoilCmH2O ?? 0) || (r && !positive(r.openReferenceGasVolumeL)) ||
        (r?.enabled && (!positive(r.minimumFraction) || !positive(r.initialFraction) || r.initialFraction < r.minimumFraction ||
          r.initialFraction > 1 || !thresholds(r.openingPressureCmH2O, r.closingPressureCmH2O) ||
          ![r.openReferenceGasVolumeL, r.closedReferenceGasVolumeL, r.openingTimeSeconds, r.closingTimeSeconds].every(positive) ||
          r.openReferenceGasVolumeL < r.closedReferenceGasVolumeL)) ||
        (a?.enabled && (!thresholds(a.openingPressureCmH2O, a.closingPressureCmH2O) ||
          !positive(a.openingExposureSeconds) || !positive(a.closingExposureSeconds)))) {
      throw new RangeError('Invalid regional recoil, recruitment or airway closure parameters.');
    }
  }
}

export function initialAeration(region: LungCompartment): AerationState {
  return { fraction: region.recruitment?.enabled ? region.recruitment.initialFraction : 1,
    closed: !!region.airwayClosure?.enabled && !!(region.airwayClosure.fixedClosed || region.airwayClosure.initiallyClosed),
    openingExposure: 0, closingExposure: 0,
    recruited: 0, derecruited: 0 };
}

export const sharedPleural = (totalL: number, thorax?: ThoracicMechanics): number => thorax?.enabled
  ? thorax.referencePleuralPressureCmH2O + (totalL - thorax.referenceTotalDistendingVolumeL) / thorax.chestWallComplianceLPerCmH2O : 0;

export const pleuralOffset = (region: LungCompartment, thorax?: ThoracicMechanics): number => thorax?.enabled
  ? thorax.regionalPleuralOffsetsCmH2O?.[region.id] ?? 0 : 0;

function referenceVolume(region: LungCompartment, fraction: number): number {
  const model = region.recruitment;
  return model?.enabled ? model.closedReferenceGasVolumeL + fraction *
    (model.openReferenceGasVolumeL - model.closedReferenceGasVolumeL) : model?.openReferenceGasVolumeL ?? region.baselineGasVolumeL;
}

const inflationCoordinate = (volume: number, region: LungCompartment, fraction: number) =>
  (region.baselineGasVolumeL + volume - referenceVolume(region, fraction)) / fraction;

export function lungRecoil(volume: number, region: LungCompartment, fraction: number): number {
  const u = inflationCoordinate(volume, region, fraction);
  return (region.referenceLungRecoilCmH2O ?? 0) + (u < 0 ? u / region.complianceLPerCmH2O : elasticPressure(u, region));
}

export function lungCompliance(volume: number, region: LungCompartment, fraction: number): number {
  return fraction * instantaneousCompliance(Math.max(0, inflationCoordinate(volume, region, fraction)), region);
}

export function lungVolumeAtRecoil(pressure: number, region: LungCompartment, fraction: number): number {
  const recoil = pressure - (region.referenceLungRecoilCmH2O ?? 0);
  const coordinate = recoil < 0 ? recoil * region.complianceLPerCmH2O : volumeAtPressure(recoil, region);
  return referenceVolume(region, fraction) - region.baselineGasVolumeL + fraction * coordinate;
}

export const approachRecruitment = (fraction: number, target: number, seconds: number, tau: number) =>
  fraction + (target - fraction) * -Math.expm1(-seconds / tau);

export function pleuralRoot(reference: number, compliance: number, evaluate: (p: number) => { deltaL: number; compliance: number },
  audit?: (pressure: number, residual: (p: number) => readonly [number, number]) => void) {
  const bound = reference + evaluate(reference).deltaL / compliance;
  const residual = (p: number): readonly [number, number] => {
    const trial = evaluate(p);
    return [p - reference - trial.deltaL / compliance, 1 + trial.compliance / compliance];
  };
  const pressure = increasingRoot(Math.min(reference, bound), Math.max(reference, bound), residual, 1e-11);
  audit?.(pressure, residual);
  return pressure;
}
