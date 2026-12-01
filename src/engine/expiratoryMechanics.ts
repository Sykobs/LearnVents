import type { LungCompartment } from '../domain';

export function validateNonlinearExpiration(region: LungCompartment): void {
  const model = region.nonlinearExpiration;
  if (!model) return;
  const positive = [model.referenceGasVolumeL, model.referenceMaxFlowLps];
  const nonnegative = [model.quadraticResistanceCmH2OPerLpsSquared, model.resistanceVolumeExponent, model.flowLimitVolumeExponent];
  if (positive.some((value) => !Number.isFinite(value) || value <= 0) ||
      nonnegative.some((value) => !Number.isFinite(value) || value < 0) ||
      typeof model.flowLimitationEnabled !== 'boolean') {
    throw new RangeError('Nonlinear expiration requires positive reference volume and flow, nonnegative coefficients and exponents, and a flow limitation flag.');
  }
}

export function gasVolumeRatio(region: LungCompartment, volumeL: number): number {
  const gasVolumeL = region.baselineGasVolumeL + volumeL;
  if (!Number.isFinite(gasVolumeL) || gasVolumeL <= 0) {
    throw new RangeError('Anatomical gas volume must be finite and positive.');
  }
  const ratio = gasVolumeL / (region.nonlinearExpiration?.referenceGasVolumeL ?? region.baselineGasVolumeL);
  if (!Number.isFinite(ratio) || ratio <= 0) throw new RangeError('Anatomical gas volume ratio must be finite and positive.');
  return ratio;
}

export function effectiveExpiratoryResistance(region: LungCompartment, ratio: number): number {
  const model = region.nonlinearExpiration;
  const multiplier = model ? Math.min(4, Math.max(0.4, ratio ** -model.resistanceVolumeExponent)) : 1;
  return region.expiratoryResistanceCmH2OPerLps * multiplier;
}

export function maximumExpiratoryFlow(region: LungCompartment, ratio: number): number | null {
  const model = region.nonlinearExpiration;
  return model?.flowLimitationEnabled ? model.referenceMaxFlowLps * ratio ** model.flowLimitVolumeExponent : null;
}

/** A positive gradient (airway minus alveolar pressure) drives gas into the compartment. */
export function rohrerFlow(gradient: number, linear: number, quadratic: number): number {
  if (gradient === 0) return 0;
  if (quadratic === 0) return gradient / linear;
  const magnitude = Math.abs(gradient);
  const root = Math.hypot(linear, 2 * Math.sqrt(quadratic) * Math.sqrt(magnitude));
  return gradient / (linear / 2 + root / 2);
}

export function limitExpiratoryFlow(unrestricted: number, outwardCeiling: number | null): number {
  return outwardCeiling === null ? unrestricted : Math.max(unrestricted, -outwardCeiling);
}

export function hasNonlinearExpiration(region: LungCompartment): boolean {
  const model = region.nonlinearExpiration;
  return !!model && (model.resistanceVolumeExponent !== 0 || model.quadraticResistanceCmH2OPerLpsSquared !== 0 || model.flowLimitationEnabled);
}
