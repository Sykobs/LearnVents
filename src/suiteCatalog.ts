import type { ScenarioSuite } from './siteRoutes';

export interface CatalogueCard {
  id: string;
  title: string;
  description: string;
  graphic: string;
  difficulty?: 'Intermediate' | 'Advanced';
}

export const demonstratorCard = {
  id: 'demonstrator',
  title: 'Sandbox',
  graphic: 'demonstrator',
  description: 'Build a patient model for a teaching session and show how ventilator changes affect waveforms, gas exchange and circulation.',
} satisfies CatalogueCard;

export const tutorialCards = [
  { id: 'peak-and-plateau', title: 'Peak and plateau pressure', graphic: 'peak-and-plateau',
    description: 'Predict what happens when inspiratory flow rises, then use a hold to compare peak and plateau pressure.' },
  { id: 'cuff-leak-or-obstruction', title: 'Cuff leak or ETT obstruction?', graphic: 'cuff-leak-or-obstruction',
    description: 'Read pressure and volume, inspect the airway and use the next breaths to verify your intervention.' },
  { id: 'auto-peep', title: 'Auto-PEEP and dynamic hyperinflation', graphic: 'auto-peep',
    description: 'Shorten expiration in a passive obstructive lung and use an expiratory hold to measure auto-PEEP.' },
  { id: 'driving-pressure', title: 'Driving pressure', graphic: 'driving-pressure',
    description: 'Use paired holds to measure driving pressure, then compare two tidal volumes.' },
  { id: 'breath-timing', title: 'Respiratory rate, inspiratory time and I:E', graphic: 'breath-timing',
    description: 'Change respiratory rate and inspiratory time in pressure control. Predict what happens to the I:E ratio.' },
] as const satisfies readonly CatalogueCard[];

export const assessedCards = [
  { id: 'dyssynchrony-assessment', title: 'Troubleshooting Ventilator Dyssynchrony', graphic: 'dyssynchrony-assessment', difficulty: 'Intermediate',
    description: 'Identify waveform clues across four beds, adjust the ventilator and verify each correction.' },
  { id: 'haemodynamic-deterioration', title: 'Haemodynamic Deterioration', graphic: 'haemodynamic-deterioration', difficulty: 'Advanced',
    description: 'Recognise falling perfusion after a ventilator change, assess at the bedside and restore circulation.' },
  { id: 'ards', title: 'ARDS Following Pneumonia', graphic: 'ards', difficulty: 'Advanced',
    description: 'Balance lung protection, oxygenation and circulation, then confirm your settings with a hold and an ABG.' },
  { id: 'severe-asthma', title: 'Severe Asthma', graphic: 'severe-asthma', difficulty: 'Advanced',
    description: 'Reduce dynamic hyperinflation while maintaining effective alveolar ventilation.' },
] as const satisfies readonly CatalogueCard[];

export const sandboxCards = [
  { id: 'linear', title: 'Linear lung and chest wall', graphic: 'linear-thorax',
    description: 'Explore how lung and chest wall recoil contribute to airway pressure during inflation.' },
  { id: 'stiff', title: 'Stiff chest wall', graphic: 'stiff-chest-wall',
    description: 'Compare plateau and transpulmonary pressures as chest wall stiffness changes.' },
  { id: 'recruitable', title: 'Heterogeneous recruitment', graphic: 'recruitable-lung',
    description: 'Follow recruitment and derecruitment in three lung regions as you adjust PEEP.' },
  { id: 'closure', title: 'Regional airway closure', graphic: 'airway-closure-asthma',
    description: 'Compare an expiratory hold with the gas trapped behind a closed regional airway.' },
  { id: 'circulationRecruitable', title: 'PEEP and circulation · more recruitable', graphic: 'circulation-recruitable',
    description: 'Explore how recruitment, pulmonary vascular resistance and circulation respond to PEEP.' },
  { id: 'circulationLimited', title: 'PEEP and circulation · less recruitable', graphic: 'circulation-limited',
    description: 'Observe the circulation when an increase in PEEP recruits less lung.' },
  { id: 'lowVq', title: 'Low V/Q', graphic: 'low-vq',
    description: 'Compare blood gases before and after an FiO₂ change in a lung with uneven ventilation.' },
  { id: 'recruitableShunt', title: 'Recruitable shunt', graphic: 'recruitable-shunt',
    description: 'See how recruitment changes shunt, oxygen delivery and cardiac output.' },
  { id: 'dyssynchrony', title: 'Ventilator dyssynchrony', graphic: 'sandbox-dyssynchrony',
    description: 'Explore patient–ventilator dyssynchrony one pattern at a time or in combinations.' },
  { id: 'ards', title: 'ARDS Following Pneumonia', graphic: 'ards',
    description: 'Experiment with PEEP, FiO₂ and lung-protective settings in a recruitable model.' },
  { id: 'asthma', title: 'Severe Asthma', graphic: 'severe-asthma',
    description: 'Watch fast and slow regions empty as you vary expiratory time and perform holds.' },
] as const satisfies readonly CatalogueCard[];

export const catalogueTracks = [
  { suite: 'tutorial', title: 'Interactive Tutorials', cards: tutorialCards },
  { suite: 'assessed', title: 'Assessed Simulations', cards: assessedCards },
  { suite: 'sandbox', title: 'Focused Simulations', cards: sandboxCards },
] as const satisfies readonly { suite: ScenarioSuite; title: string; cards: readonly CatalogueCard[] }[];
