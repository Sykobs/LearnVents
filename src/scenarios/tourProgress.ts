import type { Chapter, TourEvent } from './simulatorTour';

// Preserve independent discoveries while enforcing comparisons that need a baseline.
const requires: Partial<Record<TourEvent, TourEvent>> = {
  pause: 'start', resume: 'pause', reset: 'resume',
  'region-edit': 'preset', apply: 'region-edit',
  'abg-two': 'oxygen', history: 'abg-two', clear: 'peep',
  'brief-resume': 'brief-paused', recheck: 'repair',
};

export function credit(chapter: Chapter, events: string[], event: TourEvent): string[] {
  if (!chapter.tasks.some(task => task[0] === event)) return events;
  if (event === 'preset' && events.includes('region-edit') && !events.includes('apply')) {
    return events.filter(e => e !== 'region-edit');
  }
  const prerequisite = requires[event];
  if ((prerequisite && !events.includes(prerequisite)) || events.includes(event)) return events;
  return [...events, event];
}

export const explore: Partial<Record<string, string>> = {
  patient: 'Open Patient profile and chest wall to try a different height or predicted body weight reference. In a lung region, explore stiffening, tissue relaxation, expiratory flow limitation, recruitment, closure and shunt. Apply one change at a time and compare the regional cards.',
  delivery: 'In VCV, vary rate, peak flow, P-ramp or inspiratory pause. Compare I:E and mean flow in Measurements. In PCV, vary pressure above PEEP and check the delivered volume.',
  interaction: 'Enable cardiac oscillation in Patient effort and compare heartbeat, effort and trigger markers. In PSV, try changing support level, ramp or maximum inspiratory time. Watch the last cycle indicator.',
  traces: 'Compare the current readout with the breath reference above each scalar. With circuit and tissue traces enabled, expand model details to see circuit mechanics.',
  holds: 'Try releasing a hold early, then repeat it for longer. Look for the incomplete equilibration indicator. In the effort chapter, try a hold in PSV and read the feedback.',
  loops: 'Enable Show previous breath. In absolute view, inspect regional alveolar and transpulmonary loops. In the regional cards, follow the moving dot and the last tidal range on each elastic curve.',
  monitor: 'Under Patient settings → Gas exchange and circulation, explore dead space, CO₂ production, heart rate, baseline cardiac output, haemoglobin and oxygen demand. Applying a new setup clears your ABG history.',
  fault: 'Under Patient settings → Circuit, tube and equipment faults, try a cuff leak, a kink or secretions. Apply the patient, inspect the cuff or ETT and compare the available interventions.',
  windows: 'On a second display, pop out the waveforms and monitor together. Try the transport controls in the waveform window, then use Focus window or Return here in the launcher.',
};
