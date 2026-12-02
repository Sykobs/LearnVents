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
    'Distinguish an inspiratory flow mismatch, two ventilator breaths for one effort, and an effort without assistance.',
    'Adjust flow delivery, cycling or trigger sensitivity and compare the resulting waveforms.',
  ],
};

const support = { ...defaultPressureSupport(base.initialSettings), trigger: { kind: 'flow', thresholdLps: 0.75 / 60 } } as const;

type Preset = { label: string; exploration: string; scenario: SimulationScenario };

export const dyssynchronyPresets = [
  {
    label: 'Flow starvation',
    exploration: 'Look for a dip in airway pressure during inspiration. Increase peak inspiratory flow from 24 to 60 L/min and compare the pressure trace and inspiratory time at the same tidal volume.',
    scenario: {
      ...base, id: 'ventilator-dyssynchrony-flow',
      initialSettings: { ...base.initialSettings, ventilation: { mode: 'VCV' }, inspiratoryFlowLps: 0.4,
        assistControlTrigger: { kind: 'flow', thresholdLps: 2 / 60 } },
      spontaneousBreathing: { ...base.spontaneousBreathing!, cardiacAmplitudeCmH2O: 0, inspiratoryEffortCmH2O: 18, effortDurationSeconds: 1.15 },
    },
  },
  {
    label: 'Double triggering',
    exploration: 'Look for two assisted breaths during one effort. Lower ETS from 85% to 25% and compare how many breaths each effort triggers.',
    scenario: {
      ...base, id: 'ventilator-dyssynchrony-double',
      initialSettings: { ...base.initialSettings, ventilation: {
        ...support,
        expiratoryTriggerPercent: 85,
      } },
      spontaneousBreathing: { ...base.spontaneousBreathing!, cardiacAmplitudeCmH2O: 0, inspiratoryEffortCmH2O: 8, effortDurationSeconds: 2 },
    },
  },
  {
    label: 'Ineffective triggering',
    exploration: 'Look for a pressure dip during expiration with no assisted breath. Reduce the pressure drop from 2 to 1 cmH₂O and see whether the same effort can trigger support.',
    scenario: {
      ...base, id: 'ventilator-dyssynchrony-ineffective',
      initialSettings: { ...base.initialSettings, ventilation: {
        ...support,
        trigger: { kind: 'pressure', dropCmH2O: 2 },
      } },
      spontaneousBreathing: { ...base.spontaneousBreathing!, cardiacAmplitudeCmH2O: 0, inspiratoryEffortCmH2O: 6 },
    },
  },
] as const satisfies readonly Preset[];
