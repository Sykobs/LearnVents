import type { MeasurementRecord, SimulationMeasurements } from '../domain';

export function createEmptyMeasurements(): SimulationMeasurements {
  return {
    expiratoryTimeConstantSeconds: null,
    inspiratoryExpiratoryRatio: null,
    autoPeepCmH2O: null,
    deliveredMinusExpiredTidalVolumeL: null,
    deliveredTidalVolumeL: null,
    peakInspiratoryPressureCmH2O: null,
    peakInspiratoryFlowLps: null,
    plateauPressureCmH2O: null,
    totalPeepCmH2O: null,
    exhaledTidalVolumeL: null,
    airwayResistanceCmH2OPerLps: null,
    staticComplianceLPerCmH2O: null,
    dynamicComplianceLPerCmH2O: null,
    drivingPressureCmH2O: null,
    endTidalCo2MmHg: null,
  };
}

export function createMeasurementRecord(value: number, breathNumber: number, timestampSeconds: number): MeasurementRecord {
  return { value, breathNumber, timestampSeconds };
}

export function calculateAirwayResistance(
  peakPressureCmH2O: number,
  plateauPressureCmH2O: number,
  inspiratoryFlowLps: number,
): number | null {
  if (inspiratoryFlowLps <= 0) return null;
  return (peakPressureCmH2O - plateauPressureCmH2O) / inspiratoryFlowLps;
}

export function calculateStaticCompliance(
  heldVolumeDifferenceL: number,
  plateauPressureCmH2O: number,
  totalPeepCmH2O: number,
): number | null {
  const drivingPressure = plateauPressureCmH2O - totalPeepCmH2O;
  if (drivingPressure <= 0 || heldVolumeDifferenceL < 0) return null;
  return heldVolumeDifferenceL / drivingPressure;
}

export function calculateDynamicCompliance(
  expiredVolumeL: number,
  peakPressureCmH2O: number,
  setPeepCmH2O: number,
): number | null {
  const drivingPressure = peakPressureCmH2O - setPeepCmH2O;
  if (drivingPressure <= 0 || expiredVolumeL < 0) return null;
  return expiredVolumeL / drivingPressure;
}

export function calculateDrivingPressure(plateauPressureCmH2O: number, totalPeepCmH2O: number): number {
  return plateauPressureCmH2O - totalPeepCmH2O;
}
