import type {
  BloodGasConfiguration, CardiovascularConfiguration, EndotrachealTube, GasExchangeConfiguration,
  LungCompartment, PatientProfile, SimulationScenario, SpontaneousBreathingSettings, ThoracicMechanics, VentilatorSettings,
} from '../domain';
import { normalEquipment, syntheticTube, type EquipmentFaultState } from '../engine/equipmentFaults';
import { initialMechanicsInput } from '../engine/regionalLungModel';
import { SimulationEngine } from '../engine/simulationEngine';
import { calculatePredictedBodyWeightKg } from '../engine/tidalVolumeSafety';
import { defaultVentilatorEquipment } from '../engine/ventilatorController';
import { demonstratorCard } from '../suiteCatalog';
import { oxygenationFixtures } from './oxygenationFixtures';
import { severeAsthmaScenario } from './severeAsthma';
import { thoracicFixtures } from './thoracicFixtures';

type RegionalShunt = BloodGasConfiguration['shuntByRegion'][string];
type CarbonDioxide = Pick<GasExchangeConfiguration,
  'deadSpaceL' | 'co2ProductionMlPerMin' | 'co2DistributionVolumeL' | 'initialAlveolarCo2MmHg'>;
type Thorax = Omit<ThoracicMechanics, 'enabled' | 'regionalPleuralOffsetsCmH2O'>;

export interface DemonstratorRegion extends LungCompartment {
  referenceLungRecoilCmH2O: number;
  nonlinearCompliance: NonNullable<LungCompartment['nonlinearCompliance']>;
  nonlinearExpiration: NonNullable<LungCompartment['nonlinearExpiration']>;
  viscoelasticity: NonNullable<LungCompartment['viscoelasticity']>;
  recruitment: NonNullable<LungCompartment['recruitment']>;
  airwayClosure: NonNullable<LungCompartment['airwayClosure']>;
  nonlinearExpirationEnabled: boolean;
  pleuralOffsetCmH2O: number;
  shunt: RegionalShunt;
  initialDistendingVolumeL: number | null;
}

export interface DemonstratorConfiguration {
  patient: PatientProfile;
  thorax: Thorax;
  regions: DemonstratorRegion[];
  circuit: { expiratoryResistance: number; complianceMl: number; compensationLpm: number; tubeEnabled: boolean; tube: EndotrachealTube };
  carbonDioxide: CarbonDioxide & { exchangeConductanceLpm: number };
  circulationEnabled: boolean;
  circulation: CardiovascularConfiguration & { initialVenousVolumeDeficitL: number };
  oxygenationEnabled: boolean;
  oxygenation: Omit<BloodGasConfiguration, 'shuntByRegion'>;
  faultsEnabled: boolean;
  faults: EquipmentFaultState;
}

export const demonstratorPresets = [
  { id: 'linear', label: 'Linear lung' },
  { id: 'stiff', label: 'Stiff chest wall' },
  { id: 'obstructive', label: 'Obstructive lung' },
  { id: 'recruitable', label: 'Recruitable shunt' },
] as const;

type Preset = typeof demonstratorPresets[number]['id'];
const presetModels = {
  linear: thoracicFixtures.linear,
  stiff: thoracicFixtures.stiff,
  obstructive: severeAsthmaScenario,
  recruitable: oxygenationFixtures.recruitableShunt,
} satisfies Record<Preset, SimulationScenario>;

export const demonstratorInitialSettings: VentilatorSettings = {
  ventilation: { mode: 'VCV' }, tidalVolumeL: 0.4, inspiratoryFlowLps: 0.75, flowPattern: 'square',
  inspiratoryRiseTimeSeconds: 0.05, inspiratoryPauseSeconds: 0, respiratoryRateBpm: 12, peepCmH2O: 5, fio2Percent: 35,
  highPressureAlarmCmH2O: 40,
};

export const demonstratorInitialEffort: SpontaneousBreathingSettings = {
  respiratoryRateBpm: 14, inspiratoryEffortCmH2O: 0, effortDurationSeconds: 0.9, cardiacAmplitudeCmH2O: 0, heartRateBpm: 75,
};

function editableRegion(region: LungCompartment): DemonstratorRegion {
  const gasVolume = region.baselineGasVolumeL;
  return {
    ...region,
    referenceLungRecoilCmH2O: region.referenceLungRecoilCmH2O ?? 5,
    nonlinearCompliance: region.nonlinearCompliance ?? { enabled: false, stiffeningThresholdL: 0.25, stiffeningScaleL: 0.15 },
    viscoelasticity: region.viscoelasticity ?? { enabled: false, stiffnessCmH2OPerL: 10, relaxationTimeSeconds: 0.75 },
    recruitment: region.recruitment ?? { enabled: false, initialFraction: 0.6, minimumFraction: 0.1,
      openingPressureCmH2O: 14, closingPressureCmH2O: 5, openingTimeSeconds: 2, closingTimeSeconds: 4,
      openReferenceGasVolumeL: gasVolume, closedReferenceGasVolumeL: gasVolume * 0.8 },
    airwayClosure: region.airwayClosure ?? { enabled: false, initiallyClosed: false, openingPressureCmH2O: 15,
      closingPressureCmH2O: 5, openingExposureSeconds: 0.2, closingExposureSeconds: 0.2 },
    nonlinearExpirationEnabled: Boolean(region.nonlinearExpiration),
    nonlinearExpiration: region.nonlinearExpiration ?? { quadraticResistanceCmH2OPerLpsSquared: 40, referenceGasVolumeL: gasVolume,
      resistanceVolumeExponent: 1, flowLimitationEnabled: false, referenceMaxFlowLps: 0.4, flowLimitVolumeExponent: 1 },
    pleuralOffsetCmH2O: 0,
    shunt: { fixedFraction: 0, recruitmentSensitiveFraction: 0 },
    initialDistendingVolumeL: null,
  };
}

export function newDemonstratorRegion(regions: readonly DemonstratorRegion[]): DemonstratorRegion {
  let index = 1;
  while (regions.some(({ id }) => id === 'region-' + index)) index++;
  return editableRegion({ id: 'region-' + index, name: 'Region ' + index, complianceLPerCmH2O: 0.03,
    inspiratoryResistanceCmH2OPerLps: 10, expiratoryResistanceCmH2OPerLps: 12, baselineGasVolumeL: 1.2, perfusionWeight: 1 });
}

export function demonstratorPreset(preset: Preset = 'linear'): DemonstratorConfiguration {
  const model: SimulationScenario = presetModels[preset];
  const thorax = model.thoracicMechanics!;
  const gas = model.gasExchange!;
  return structuredClone({
    patient: model.patientProfile,
    thorax: { chestWallComplianceLPerCmH2O: thorax.chestWallComplianceLPerCmH2O,
      referencePleuralPressureCmH2O: thorax.referencePleuralPressureCmH2O,
      referenceTotalDistendingVolumeL: thorax.referenceTotalDistendingVolumeL },
    regions: model.compartments!.map((region) => ({
      ...editableRegion(region),
      pleuralOffsetCmH2O: thorax.regionalPleuralOffsetsCmH2O?.[region.id] ?? 0,
      shunt: model.bloodGas?.shuntByRegion[region.id] ?? { fixedFraction: 0, recruitmentSensitiveFraction: 0 },
    })),
    circuit: { expiratoryResistance: model.expiratoryCircuitResistanceCmH2OPerLps ?? 3,
      complianceMl: (model.circuitComplianceLPerCmH2O ?? 0.002) * 1000, compensationLpm: 0,
      tubeEnabled: true, tube: syntheticTube },
    carbonDioxide: { co2ProductionMlPerMin: preset === 'obstructive' ? gas.co2ProductionMlPerMin : 200,
      deadSpaceL: gas.deadSpaceL, co2DistributionVolumeL: gas.co2DistributionVolumeL,
      initialAlveolarCo2MmHg: preset === 'obstructive' ? gas.initialAlveolarCo2MmHg : 40,
      exchangeConductanceLpm: model.regionalExchangeConductanceLpm ?? 24 },
    circulationEnabled: true,
    circulation: { heartRateBpm: 75, restingCardiacOutputLpm: 5, pulmonaryResistanceMmHgPerLpm: 1.8,
      ...model.cardiovascular, initialVenousVolumeDeficitL: model.cardiovascular?.initialVenousVolumeDeficitL ?? (preset === 'linear' ? 0.35 : 0) },
    oxygenationEnabled: true,
    oxygenation: { hemoglobinGdl: model.bloodGas?.hemoglobinGdl ?? 13,
      oxygenDemandMlPerMinute: model.bloodGas?.oxygenDemandMlPerMinute ?? 230 },
    faultsEnabled: false,
    faults: normalEquipment,
  });
}

export function demonstratorOxygenationAvailable(configuration: DemonstratorConfiguration) {
  return configuration.circulationEnabled && !configuration.faultsEnabled;
}

export function createDemonstrator(configuration: DemonstratorConfiguration,
  settings = demonstratorInitialSettings, effort = demonstratorInitialEffort) {
  const { patient, regions, thorax, carbonDioxide, circulation, circuit, faultsEnabled, oxygenation } = configuration;
  calculatePredictedBodyWeightKg(patient);
  if (!(regions.reduce((sum, region) => sum + region.perfusionWeight, 0) > 0)) {
    throw new RangeError('Give at least one lung region a positive perfusion weight.');
  }
  const compartments = regions.map(({ initialDistendingVolumeL: _initial, nonlinearExpirationEnabled, nonlinearExpiration,
    pleuralOffsetCmH2O: _offset, shunt: _shunt, ...region }) => ({
    ...region, nonlinearExpiration: nonlinearExpirationEnabled ? nonlinearExpiration : undefined,
  }));
  const bloodGasEnabled = configuration.oxygenationEnabled && demonstratorOxygenationAvailable(configuration);
  const faults = faultsEnabled ? { initial: configuration.faults } : undefined;
  const needsTube = faults && (faults.initial.secretions > 0 || faults.initial.kink > 0);
  const initialSettings = { ...settings };
  const scenario: SimulationScenario = {
    id: demonstratorCard.id,
    title: demonstratorCard.title,
    subtitle: 'Custom patient model',
    level: 'Educator',
    durationLabel: '',
    mode: 'VC-CMV',
    initialSettings,
    patientMechanics: {
      complianceLPerCmH2O: compartments.reduce((total, region) => total + region.complianceLPerCmH2O, 0),
      airwayResistanceCmH2OPerLps: 1 / compartments.reduce((total, region) => total + 1 / region.inspiratoryResistanceCmH2OPerLps, 0),
      notes: 'The regional model uses the individual lung and chest wall settings.',
    },
    patientProfile: patient,
    compartments,
    thoracicMechanics: { ...thorax, enabled: true,
      regionalPleuralOffsetsCmH2O: Object.fromEntries(regions.map(({ id, pleuralOffsetCmH2O }) => [id, pleuralOffsetCmH2O])) },
    spontaneousBreathing: effort,
    dyssynchronyTraining: true,
    cardiovascular: configuration.circulationEnabled ? circulation : undefined,
    bloodGas: bloodGasEnabled ? { ...oxygenation, shuntByRegion: Object.fromEntries(regions.map(({ id, shunt }) => [id, shunt])) } : undefined,
    gasExchange: { ...severeAsthmaScenario.gasExchange!, deadSpaceL: carbonDioxide.deadSpaceL,
      co2ProductionMlPerMin: carbonDioxide.co2ProductionMlPerMin, co2DistributionVolumeL: carbonDioxide.co2DistributionVolumeL,
      initialAlveolarCo2MmHg: carbonDioxide.initialAlveolarCo2MmHg },
    regionalExchangeConductanceLpm: carbonDioxide.exchangeConductanceLpm,
    expiratoryCircuitResistanceCmH2OPerLps: circuit.expiratoryResistance,
    circuitComplianceLPerCmH2O: circuit.complianceMl / 1000,
    complianceCompensationMaxFlowLps: circuit.compensationLpm / 60,
    endotrachealTube: circuit.tubeEnabled || needsTube ? circuit.tube : undefined,
    ventilatorEquipment: defaultVentilatorEquipment,
    equipmentFaults: faults,
    autoPeepSafetyRules: severeAsthmaScenario.autoPeepSafetyRules,
    scriptedObservations: [],
    learningObjectives: [],
  };
  if (regions.some(({ initialDistendingVolumeL }) => initialDistendingVolumeL !== null)) {
    const { equilibrium } = initialMechanicsInput(scenario);
    scenario.initialRegionalDistendingVolumesL = regions.map((region, index) => region.initialDistendingVolumeL ?? equilibrium[index]);
  }
  return { scenario, engine: new SimulationEngine(scenario, true) };
}
