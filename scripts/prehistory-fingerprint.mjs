import { createHash } from 'node:crypto';

const modelInputs = [
  'initialSettings', 'initialRegionalDistendingVolumesL', 'compartments', 'thoracicMechanics',
  'cardiovascular', 'bloodGas', 'gasExchange', 'regionalExchangeConductanceLpm',
  'expiratoryCircuitResistanceCmH2OPerLps', 'circuitComplianceLPerCmH2O', 'complianceCompensationMaxFlowLps',
  'ventilatorEquipment', 'endotrachealTube', 'equipmentFaults',
];

export function prehistoryFingerprint(scenario, breaths = scenario.ardsAssessment?.prehistoryBreaths ?? 40, step = 0.01) {
  const inputs = Object.fromEntries(modelInputs.map((key) => [key, scenario[key]]));
  const serialized = JSON.stringify({ version: 1, breaths, step, inputs }, (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map((name) => [name, value[name]])) : value);
  return createHash('sha256').update(serialized).digest('hex');
}
