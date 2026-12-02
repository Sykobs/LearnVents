import type { SimulationScenario } from '../domain';
import { defaultPressureSupport } from '../engine/pressureSupport';
import { cardiacAutoTriggerScenario } from './cardiacAutoTrigger';

const base: SimulationScenario = {
  ...cardiacAutoTriggerScenario,
  id: 'ventilator-dyssynchrony',
  title: 'Ventilator Dyssynchrony',
  subtitle: 'Patient–ventilator interaction · assisted modes',
  dyssynchronyTraining: true,
  learningObjectives: [
    'Compare a flow mismatch, extra breaths, missed efforts and breaths triggered by cardiac oscillations.',
    'Adjust flow delivery, cycling or trigger sensitivity and compare the resulting waveforms.',
  ],
};

const support = { ...defaultPressureSupport(base.initialSettings), trigger: { kind: 'flow', thresholdLps: 0.75 / 60 } } as const;
const patient = cardiacAutoTriggerScenario.spontaneousBreathing!;
const volumeAssist = {
  ...base.initialSettings,
  ventilation: { mode: 'VCV' },
  assistControlTrigger: { kind: 'flow', thresholdLps: 2 / 60 },
} as const;
const pressureTrigger = { kind: 'pressure', dropCmH2O: 1.5 } as const;

export type DyssynchronyPresetPattern = 'flow-starvation' | 'double-trigger' | 'ineffective-trigger' | 'auto-trigger';

export interface DyssynchronyPreset {
  label: string;
  patterns: readonly DyssynchronyPresetPattern[];
  exploration: string;
  scenario: SimulationScenario;
}

export function findDyssynchronyPreset(presets: readonly DyssynchronyPreset[], selection: readonly DyssynchronyPresetPattern[]) {
  return presets.find(({ patterns }) => patterns.length === selection.length && patterns.every((pattern) => selection.includes(pattern)));
}

export const dyssynchronyPresets = [
  {
    label: 'Flow starvation',
    patterns: ['flow-starvation'],
    exploration: 'Look for a dip in airway pressure during inspiration. Increase peak inspiratory flow from 24 to 60 L/min and compare the pressure trace and inspiratory time at the same tidal volume.',
    scenario: {
      ...base, id: 'ventilator-dyssynchrony-flow',
      initialSettings: { ...volumeAssist, inspiratoryFlowLps: 0.4 },
      spontaneousBreathing: { ...patient, cardiacAmplitudeCmH2O: 0, inspiratoryEffortCmH2O: 18, effortDurationSeconds: 1.15 },
    },
  },
  {
    label: 'Double triggering',
    patterns: ['double-trigger'],
    exploration: 'Look for two assisted breaths during one effort. Lower ETS from 85% to 25% and compare how many breaths each effort triggers.',
    scenario: {
      ...base, id: 'ventilator-dyssynchrony-double',
      initialSettings: { ...base.initialSettings, ventilation: {
        ...support,
        expiratoryTriggerPercent: 85,
      } },
      spontaneousBreathing: { ...patient, cardiacAmplitudeCmH2O: 0, inspiratoryEffortCmH2O: 8, effortDurationSeconds: 2 },
    },
  },
  {
    label: 'Ineffective triggering',
    patterns: ['ineffective-trigger'],
    exploration: 'Look for a pressure dip during expiration with no assisted breath. Reduce the trigger sensitivity setting from 2 to 1 cmH₂O and see whether the same effort can trigger support.',
    scenario: {
      ...base, id: 'ventilator-dyssynchrony-ineffective',
      initialSettings: { ...base.initialSettings, ventilation: {
        ...support,
        trigger: { kind: 'pressure', dropCmH2O: 2 },
      } },
      spontaneousBreathing: { ...patient, cardiacAmplitudeCmH2O: 0, inspiratoryEffortCmH2O: 6 },
    },
  },
  {
    label: 'Cardiac auto-triggering',
    patterns: ['auto-trigger'],
    exploration: 'Look for supported breaths despite zero patient effort. Make the flow trigger less sensitive and watch for apnoea backup. Then increase patient effort to see whether pressure support resumes.',
    scenario: {
      ...base,
      id: 'ventilator-dyssynchrony-cardiac',
      learningObjectives: cardiacAutoTriggerScenario.learningObjectives,
    },
  },
  {
    label: 'Flow starvation and double triggering',
    patterns: ['flow-starvation', 'double-trigger'],
    exploration: 'In volume assist–control, compare the pressure dip during inspiration with the brief expiration between two inflations during the same prolonged effort.',
    scenario: {
      ...base, id: 'ventilator-dyssynchrony-flow-double',
      initialSettings: { ...volumeAssist, tidalVolumeL: 0.25, inspiratoryFlowLps: 38 / 60, assistControlTrigger: pressureTrigger },
      spontaneousBreathing: { ...patient, cardiacAmplitudeCmH2O: 0, inspiratoryEffortCmH2O: 18, effortDurationSeconds: 2.4 },
    },
  },
  {
    label: 'Flow starvation and ineffective triggering',
    patterns: ['flow-starvation', 'ineffective-trigger'],
    exploration: 'This patient breathes quickly and empties slowly. Compare the pressure dip during a delivered breath with efforts that interrupt expiration without starting a breath.',
    scenario: {
      ...base, id: 'ventilator-dyssynchrony-flow-missed',
      initialSettings: { ...volumeAssist, tidalVolumeL: 0.25, inspiratoryFlowLps: 30 / 60, assistControlTrigger: pressureTrigger },
      spontaneousBreathing: { ...patient, cardiacAmplitudeCmH2O: 0, respiratoryRateBpm: 32, inspiratoryEffortCmH2O: 18, effortDurationSeconds: 1.3 },
      compartments: base.compartments!.map((region) => ({ ...region, expiratoryResistanceCmH2OPerLps: 85 })),
    },
  },
  {
    label: 'Flow starvation and cardiac auto-triggering',
    patterns: ['flow-starvation', 'auto-trigger'],
    exploration: 'Compare assisted breaths that show an inspiratory pressure dip with breaths started by cardiac oscillations between patient efforts.',
    scenario: {
      ...base, id: 'ventilator-dyssynchrony-flow-cardiac',
      initialSettings: { ...volumeAssist, tidalVolumeL: 0.25, inspiratoryFlowLps: 25 / 60, assistControlTrigger: support.trigger },
      spontaneousBreathing: { ...patient, inspiratoryEffortCmH2O: 13, effortDurationSeconds: 1.15 },
    },
  },
  {
    label: 'Double triggering and cardiac auto-triggering',
    patterns: ['double-trigger', 'auto-trigger'],
    exploration: 'Compare two closely spaced inflations during one long effort with an inflation started by cardiac oscillations between efforts.',
    scenario: {
      ...base, id: 'ventilator-dyssynchrony-double-cardiac',
      initialSettings: { ...base.initialSettings, ventilation: { ...support, expiratoryTriggerPercent: 85 } },
      spontaneousBreathing: { ...patient, inspiratoryEffortCmH2O: 6, effortDurationSeconds: 2 },
    },
  },
  {
    label: 'Ineffective triggering and cardiac auto-triggering',
    patterns: ['ineffective-trigger', 'auto-trigger'],
    exploration: 'Watch for both unassisted efforts and breaths triggered by cardiac oscillations. Compare the patient-effort and heartbeat markers against the ventilator triggers.',
    scenario: {
      ...base, id: 'ventilator-dyssynchrony-missed-cardiac',
      initialSettings: { ...base.initialSettings, ventilation: { ...support, trigger: volumeAssist.assistControlTrigger } },
      spontaneousBreathing: { ...patient, inspiratoryEffortCmH2O: 7 },
    },
  },
  {
    label: 'Flow starvation, ineffective triggering and cardiac auto-triggering',
    patterns: ['flow-starvation', 'ineffective-trigger', 'auto-trigger'],
    exploration: 'Compare three events across several breaths. Look for a pressure dip after the ventilator starts inspiration, an effort without a breath, and a breath between patient efforts.',
    scenario: {
      ...base, id: 'ventilator-dyssynchrony-flow-missed-cardiac',
      initialSettings: { ...volumeAssist, tidalVolumeL: 0.35, inspiratoryFlowLps: 25 / 60 },
      spontaneousBreathing: { ...patient, inspiratoryEffortCmH2O: 13, effortDurationSeconds: 1.15 },
    },
  },
] as const satisfies readonly DyssynchronyPreset[];
