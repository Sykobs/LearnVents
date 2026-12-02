import type { SimulationScenario } from '../domain';
import { ardsScenario } from './ards';
import { cardiacAutoTriggerScenario } from './cardiacAutoTrigger';
import { dyssynchronyPresets } from './dyssynchrony';
import { circulationFixtures } from './circulationFixtures';
import { oxygenationFixtures } from './oxygenationFixtures';
import { severeAsthmaScenario } from './severeAsthma';
import { thoracicFixtures } from './thoracicFixtures';

const models = { cardiacTrigger: cardiacAutoTriggerScenario, dyssynchrony: dyssynchronyPresets[0].scenario, asthma: severeAsthmaScenario,
  ...thoracicFixtures, ...circulationFixtures, ...oxygenationFixtures, ards: ardsScenario };
type PatientModel = keyof typeof models;

export interface SandboxModel {
  id: PatientModel;
  scenario: SimulationScenario;
  description: string;
  exploration: string;
  presets?: readonly { label: string; exploration: string; scenario: SimulationScenario }[];
}

const modelNotes = {
  dyssynchrony: {
    description: 'Compare three ways patient effort can fall out of sync with the ventilator.',
    exploration: 'Select a preset and inspect the waveforms. Turn on breathing event markers to check your interpretation.',
    presets: dyssynchronyPresets,
  },
  cardiacTrigger: {
    description: 'Cardiac motion produces small airway pressure and flow changes in a patient whose respiratory muscles are inactive.',
    exploration: 'Start in pressure support and look for supported breaths despite zero patient effort. Raise the flow trigger threshold or switch to pressure triggering, then watch for apnoea backup. Increase patient effort to return to pressure support. Use the optional waveform markers to check what triggered each breath.',
  },
  ards: {
    description: ardsScenario.scriptedObservations[0].text,
    exploration: 'Compare a FiO₂ increase with a PEEP change. Use an inspiratory hold and repeat ABGs to compare lung protection, gas exchange and circulation.',
  },
  asthma: {
    description: 'Two lung regions empty at different rates. The slower region retains more gas when the next breath starts before expiration is complete.',
    exploration: 'Change the respiratory rate and watch how much expiratory flow remains at the next breath. Use an expiratory hold to compare total PEEP with set PEEP.',
  },
  linear: {
    description: 'One lung compartment and a compliant chest wall respond linearly to changes in volume. Each adds its own share of the pressure needed to inflate the respiratory system.',
    exploration: 'Change tidal volume and use an inspiratory hold. Use the pressure breakdown to see how the elastic pressure changes with volume.',
  },
  stiff: {
    description: 'This model pairs the same linear lung with a chest wall that is five times stiffer. Greater chest wall recoil raises the pressure needed for a given inflation.',
    exploration: 'Compare plateau, pleural and transpulmonary pressures with the linear chest wall model at similar delivered volumes.',
  },
  recruitable: {
    description: 'Three regions start at different levels of recruitment. Each gains or loses aerated tissue at different transpulmonary pressures, which changes its compliance.',
    exploration: 'Adjust PEEP and follow the recruited fraction and regional volume over several breaths. Compare how quickly the regions recruit and derecruit.',
  },
  closure: {
    description: 'The slow asthma compartment starts with its airway closed. It retains gas and can reopen after enough exposure to a higher airway-opening pressure.',
    exploration: 'Watch the airway status and trapped gas in each region. Compare the global expiratory hold reading with what is happening in the isolated compartment.',
  },
  circulationRecruitable: {
    description: 'A recruitable lung coupled to a model of the circulation. Better aeration can offset some of the increase in pulmonary vascular resistance that comes with inflation.',
    exploration: 'Let the initial readings settle, then raise PEEP from 5 to 10 cmH₂O. Compare recruitment, cardiac output and the arterial pressure trend with the less recruitable model.',
  },
  circulationLimited: {
    description: 'The same starting circulation paired with a lung that needs more pressure to recruit.',
    exploration: 'Repeat the change from PEEP 5 to 10 cmH₂O. Compare how much the lung recruits, how pulmonary vascular resistance changes, and what happens to cardiac output.',
  },
  lowVq: {
    description: 'The dependent region receives less ventilation for its blood flow. Gas exchange still occurs in that region.',
    exploration: 'Run for two simulated minutes, then draw an ABG. Raise FiO₂ from 30% to 60% and draw again after two more minutes. Compare with the Recruitable shunt model.',
  },
  recruitableShunt: {
    description: 'Some blood bypasses alveolar gas exchange. Recruitment can reduce the share of blood taking that path.',
    exploration: 'Draw an ABG after two simulated minutes, then raise PEEP from 5 to 10 cmH₂O. Draw again after two more minutes and compare cardiac output, oxygen delivery and SpO₂.',
  },
} satisfies Record<PatientModel, Omit<SandboxModel, 'id' | 'scenario'>>;

export const sandboxModels: readonly SandboxModel[] = (Object.keys(models) as PatientModel[]).map((id) =>
  ({ id, scenario: models[id], ...modelNotes[id] }));
