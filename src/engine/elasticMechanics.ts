import type { LungCompartment } from '../domain';

export type ElasticMechanics = Pick<LungCompartment, 'complianceLPerCmH2O' | 'nonlinearCompliance'>;

export function validateElasticMechanics(mechanics: ElasticMechanics): void {
  const reference = mechanics.complianceLPerCmH2O;
  const model = mechanics.nonlinearCompliance;
  if (!Number.isFinite(reference) || reference <= 0 || !Number.isFinite(1 / reference)) {
    throw new RangeError('Reference compliance must be finite and positive.');
  }
  if (model && (typeof model.enabled !== 'boolean' || !Number.isFinite(model.stiffeningThresholdL) ||
      model.stiffeningThresholdL < 0 || !Number.isFinite(model.stiffeningScaleL) || model.stiffeningScaleL <= 0)) {
    throw new RangeError('Stiffening requires a nonnegative threshold and a positive finite volume scale.');
  }
}

function stiffeningCoordinate(volumeL: number, mechanics: ElasticMechanics): number {
  if (!Number.isFinite(volumeL) || volumeL < 0) throw new RangeError('Distending volume must be finite and nonnegative.');
  const model = mechanics.nonlinearCompliance;
  return model?.enabled ? Math.max(0, (volumeL - model.stiffeningThresholdL) / model.stiffeningScaleL) : 0;
}

export function stiffnessRatio(volumeL: number, mechanics: ElasticMechanics): number {
  return 1 + stiffeningCoordinate(volumeL, mechanics) ** 2;
}

export function instantaneousCompliance(volumeL: number, mechanics: ElasticMechanics): number {
  return mechanics.complianceLPerCmH2O / stiffnessRatio(volumeL, mechanics);
}

export function elasticPressure(volumeL: number, mechanics: ElasticMechanics): number {
  const z = stiffeningCoordinate(volumeL, mechanics);
  const addedVolume = z > 0 ? (volumeL - mechanics.nonlinearCompliance!.stiffeningThresholdL) * (z * z / 3) : 0;
  const pressure = (volumeL + addedVolume) / mechanics.complianceLPerCmH2O;
  if (!Number.isFinite(pressure)) throw new RangeError('Distending volume exceeds the numerical range of the elastic model.');
  return pressure;
}

/** Equivalent to P(a) − P(b), with a factored cubic to retain small gradients. */
export function elasticPressureDifference(a: number, b: number, mechanics: ElasticMechanics): number {
  const za = stiffeningCoordinate(a, mechanics);
  const zb = stiffeningCoordinate(b, mechanics);
  const scale = mechanics.nonlinearCompliance?.stiffeningScaleL ?? 0;
  const extra = za === zb ? 0 : scale * (za - zb) * (za * za + za * zb + zb * zb) / 3;
  return (a - b + extra) / mechanics.complianceLPerCmH2O;
}

export function volumeAtPressure(pressureCmH2O: number, mechanics: ElasticMechanics): number {
  if (!Number.isFinite(pressureCmH2O) || pressureCmH2O < 0) throw new RangeError('Elastic pressure must be finite and nonnegative.');
  const linearVolume = pressureCmH2O * mechanics.complianceLPerCmH2O;
  if (!Number.isFinite(linearVolume)) throw new RangeError('Pressure exceeds the numerical range of the elastic model.');
  const model = mechanics.nonlinearCompliance;
  if (!model?.enabled || linearVolume <= model.stiffeningThresholdL) return linearVolume;
  const excess = (linearVolume - model.stiffeningThresholdL) / model.stiffeningScaleL;
  if (!Number.isFinite(excess)) throw new RangeError('Pressure exceeds the numerical range of the elastic model.');
  const upper = Math.min(excess, Math.cbrt(excess) * Math.cbrt(3));
  const z = increasingRoot(0, upper, (value) => [value * (1 + value * value / 3) - excess, 1 + value * value]);
  return model.stiffeningThresholdL + model.stiffeningScaleL * z;
}

/** Bracketed Newton iteration. Bisect whenever the proposed step leaves the bracket. */
export function increasingRoot(low: number, high: number, evaluate: (value: number) => readonly [number, number], tolerance = 0): number {
  let value = high;
  for (let i = 0; i < 64 && high > low; i++) {
    const [residual, derivative] = evaluate(value);
    if (Math.abs(residual) <= tolerance) return value;
    if (residual > 0) high = value;
    else low = value;
    const next = value - residual / derivative;
    if (next === value) return value;
    value = next > low && next < high ? next : low + (high - low) / 2;
    if (value === low || value === high) break;
  }
  return value;
}
