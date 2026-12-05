import type { ScenarioSuite } from './siteRoutes';

export const difficulties = ['Beginner', 'Foundational', 'Intermediate', 'Advanced'] as const;
export type Difficulty = typeof difficulties[number];

export interface CatalogueCard {
  id: string;
  title: string;
  description: string;
  graphic: string;
  difficulty?: Difficulty;
}

export const demonstratorCard = {
  id: 'demonstrator',
  title: 'Demonstrator Model',
  graphic: 'demonstrator',
  description: 'Build a patient model and demonstrate how ventilator changes affect physiology.',
} satisfies CatalogueCard;

export const tutorialCards = [
  { id: 'breath-timing', title: 'Respiratory rate, inspiratory time and I:E', graphic: 'breath-timing', difficulty: 'Beginner',
    description: 'Change respiratory rate and inspiratory time to predict the I:E ratio.' },
  { id: 'peak-and-plateau', title: 'Peak and plateau pressure', graphic: 'peak-and-plateau', difficulty: 'Foundational',
    description: 'Change inspiratory flow and compare peak and plateau pressures using holds.' },
  { id: 'cuff-leak-or-obstruction', title: 'Cuff leak or ETT obstruction?', graphic: 'cuff-leak-or-obstruction', difficulty: 'Intermediate',
    description: 'Read pressure and volume, inspect the airway, and verify your intervention.' },
  { id: 'driving-pressure', title: 'Driving pressure', graphic: 'driving-pressure', difficulty: 'Intermediate',
    description: 'Measure driving pressure with paired holds and compare two tidal volumes.' },
  { id: 'capnography-phases', title: 'Capnography phases and airway pathology', graphic: 'capnography-phases', difficulty: 'Intermediate',
    description: 'Identify capnogram phases and explain how obstruction and leaks change the trace.' },
  { id: 'auto-peep', title: 'Auto-PEEP and dynamic hyperinflation', graphic: 'auto-peep', difficulty: 'Advanced',
    description: 'Shorten expiration and use an expiratory hold to reveal trapped gas.' },
] as const satisfies readonly CatalogueCard[];

export const assessedCards = [
  { id: 'dyssynchrony-assessment', title: 'Troubleshooting Ventilator Dyssynchrony', graphic: 'dyssynchrony-assessment', difficulty: 'Intermediate',
    description: 'Read waveform clues across four beds and verify each ventilator adjustment.' },
  { id: 'haemodynamic-deterioration', title: 'Haemodynamic Deterioration', graphic: 'haemodynamic-deterioration', difficulty: 'Advanced',
    description: 'Recognise falling perfusion, assess the patient, and restore circulation after deterioration.' },
  { id: 'ards', title: 'ARDS Following Pneumonia', graphic: 'ards', difficulty: 'Advanced',
    description: 'Balance lung protection, oxygenation and circulation. Confirm settings with an ABG.' },
  { id: 'severe-asthma', title: 'Severe Asthma', graphic: 'severe-asthma', difficulty: 'Advanced',
    description: 'Reduce dynamic hyperinflation while maintaining effective alveolar ventilation in severe obstruction.' },
] as const satisfies readonly CatalogueCard[];

export const sandboxCards = [
  { id: 'linear', title: 'Linear lung and chest wall', graphic: 'linear-thorax',
    description: 'Explore how lung and chest wall recoil shape airway pressure during inflation.' },
  { id: 'stiff', title: 'Stiff chest wall', graphic: 'stiff-chest-wall',
    description: 'Compare plateau and transpulmonary pressures as the chest wall becomes stiffer.' },
  { id: 'recruitable', title: 'Heterogeneous recruitment', graphic: 'recruitable-lung',
    description: 'Adjust PEEP and track which of three lung regions open or close.' },
  { id: 'closure', title: 'Regional airway closure', graphic: 'airway-closure-asthma',
    description: 'Use an expiratory hold and compare the gas trapped behind airway closure.' },
  { id: 'circulationRecruitable', title: 'PEEP and circulation · more recruitable', graphic: 'circulation-recruitable',
    description: 'Trace how recruitment and pulmonary vascular resistance affect circulation as PEEP rises.' },
  { id: 'circulationLimited', title: 'PEEP and circulation · less recruitable', graphic: 'circulation-limited',
    description: 'Raise PEEP and observe circulation when little additional lung is recruited.' },
  { id: 'lowVq', title: 'Low V/Q', graphic: 'low-vq',
    description: 'Change FiO₂ and compare blood gases in a lung with uneven ventilation.' },
  { id: 'recruitableShunt', title: 'Recruitable shunt', graphic: 'recruitable-shunt',
    description: 'Recruit lung units and observe changes in shunt, oxygen delivery and cardiac output.' },
  { id: 'dyssynchrony', title: 'Ventilator dyssynchrony', graphic: 'sandbox-dyssynchrony',
    description: 'Explore patient–ventilator dyssynchrony one waveform pattern at a time or in combination.' },
  { id: 'ards', title: 'ARDS Following Pneumonia', graphic: 'ards',
    description: 'Experiment with PEEP, FiO₂ and lung-protective settings in a recruitable lung.' },
  { id: 'asthma', title: 'Severe Asthma', graphic: 'severe-asthma',
    description: 'Vary expiratory time and use holds to compare fast and slow lung regions.' },
] as const satisfies readonly CatalogueCard[];

export const catalogueSections: readonly { suite: ScenarioSuite; title: string; subtitle: string; cards: readonly CatalogueCard[] }[] = [
  { suite: 'assessed', title: 'Simulations', subtitle: 'Manage a case and review your decisions.', cards: assessedCards },
  { suite: 'tutorial', title: 'Quizzes', subtitle: 'Practise with guided waveform exercises.', cards: tutorialCards },
  { suite: 'sandbox', title: 'Sandbox', subtitle: 'Explore focused simulations or build your own patient model.', cards: sandboxCards },
];
