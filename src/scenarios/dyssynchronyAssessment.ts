import type { SimulationScenario } from '../domain';
import { cardiacAutoTriggerScenario } from './cardiacAutoTrigger';
import { dyssynchronyPresets } from './dyssynchrony';

export type DyssynchronyPattern = 'flow-starvation' | 'double-trigger' | 'ineffective-trigger' | 'auto-trigger';
export type WaveformClue = 'inspiratory-dip' | 'paired-inflations' | 'missed-deflection' | 'pulse-linked';

export const patternLabels: Record<DyssynchronyPattern, string> = {
  'flow-starvation': 'Flow starvation',
  'double-trigger': 'Double triggering',
  'ineffective-trigger': 'Ineffective triggering',
  'auto-trigger': 'Auto-triggering',
};

export const waveformClues: Record<WaveformClue, string> = {
  'inspiratory-dip': 'Airway pressure dips during inspiration while set flow continues.',
  'paired-inflations': 'Two inspirations follow close together with little exhalation between them.',
  'missed-deflection': 'A pressure or flow deflection during expiration does not trigger an inspiratory cycle.',
  'pulse-linked': 'Small, regularly spaced deflections precede extra breaths and match the pulse interval.',
};

export function shuffleAssessmentChoices<T extends string>(labels: Readonly<Record<T, string>>): T[] {
  const keys = Object.keys(labels) as T[];
  for (let index = keys.length - 1; index > 0; index--) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [keys[index], keys[swapIndex]] = [keys[swapIndex], keys[index]];
  }
  return keys;
}

export interface DyssynchronyEncounter {
  label: string;
  handover: string;
  scenario: SimulationScenario;
  patterns: readonly DyssynchronyPattern[];
  clues: readonly WaveformClue[];
  explanation: string;
  recordInitialObservation?: boolean;
}

const title = 'Troubleshooting Ventilator Dyssynchrony';

function forAssessment(scenario: SimulationScenario, id: string): SimulationScenario {
  return {
    ...scenario,
    id,
    title,
    level: 'Intermediate',
    durationLabel: '10–15 min',
    learningObjectives: [
      'Identify a waveform problem, adjust the ventilator, and verify the response.',
      'Distinguish patient efforts from timed, backup, and falsely triggered breaths.',
    ],
    equipmentFaults: undefined,
    dyssynchronyTraining: false,
    dyssynchronyAssessment: { requiredEfforts: 3, deliveredTidalVolumeL: [0.24, 0.48], minimumInspiredMinuteVentilationLpm: 3 },
  };
}

const [flow, double, missed] = dyssynchronyPresets.map(({ scenario }) => scenario);
const mixedMode = cardiacAutoTriggerScenario.initialSettings.ventilation;
if (mixedMode?.mode !== 'PSV') throw new Error('The cardiac fixture requires pressure support.');

export const dyssynchronyEncounters: readonly DyssynchronyEncounter[] = [
  {
    label: 'Bed 1',
    handover: 'An intubated patient is making strong inspiratory efforts on volume assist–control. Review the pressure, flow and volume traces.',
    scenario: forAssessment({
      ...flow,
      initialSettings: { ...flow.initialSettings, inspiratoryFlowLps: 25 / 60 },
    }, 'dyssynchrony-assessment'),
    patterns: ['flow-starvation'],
    clues: ['inspiratory-dip'],
    explanation: 'Set flow was too low for the patient’s inspiratory demand. A change to flow delivery can relieve the pressure dip. Check whether shortening inspiration creates a second trigger.',
  },
  {
    label: 'Bed 2',
    handover: 'An intubated patient was switched to pressure support. You have noticed closely spaced inspirations.',
    scenario: forAssessment(double, 'dyssynchrony-assessment-bed-2'),
    patterns: ['double-trigger'],
    clues: ['paired-inflations'],
    explanation: 'Pressure support cycled to expiration while the same inspiratory effort was still active. The continuing effort triggered another inspiration. The first breath had only partly emptied.',
  },
  {
    label: 'Bed 3',
    handover: 'A patient on pressure support is visibly trying to breathe. The ventilator sometimes enters apnoea backup.',
    scenario: forAssessment(missed, 'dyssynchrony-assessment-bed-3'),
    patterns: ['ineffective-trigger'],
    clues: ['missed-deflection'],
    explanation: 'The patient generated an inspiratory effort that was too small to cross the selected pressure-trigger threshold. Timed backup provided ventilation while genuine efforts went unassisted.',
  },
  {
    label: 'Bed 4',
    recordInitialObservation: true,
    handover: 'A post-operative patient on pressure support has intermittent visible inspiratory efforts. The pulse is regular at 75/min. Compare the timing of the small waveform deflections with the pulse and with the delivered breaths.',
    scenario: forAssessment({
      ...cardiacAutoTriggerScenario,
      initialSettings: { ...cardiacAutoTriggerScenario.initialSettings,
        ventilation: { ...mixedMode, expiratoryTriggerPercent: 24, trigger: { kind: 'flow', thresholdLps: 2.15 / 60 } } },
      spontaneousBreathing: { ...cardiacAutoTriggerScenario.spontaneousBreathing!, respiratoryRateBpm: 12, inspiratoryEffortCmH2O: 7 },
    }, 'dyssynchrony-assessment-mixed'),
    patterns: ['auto-trigger', 'ineffective-trigger'],
    clues: ['pulse-linked', 'missed-deflection'],
    explanation: 'In the opening recording, some breaths follow cardiac oscillations without patient effort. A separate expiratory deflection occurs during a patient effort without starting inspiration. A suitable trigger discriminates between these signals while maintaining ventilation.',
  },
];
