import type { SimulationMeasurements, SimulationState } from '../domain';
import { equipmentFaultPresets, syntheticTube } from '../engine/equipmentFaults';
import { SimulationEngine } from '../engine/simulationEngine';
import { calculateBreathTiming } from '../engine/volumeControl';
import { thoracicFixtures } from './thoracicFixtures';

type EvidenceState = Pick<SimulationState, 'simulationTimeSeconds' | 'activeSettings' | 'measurements' | 'waveforms' | 'autoPeepSafety'>;

export interface TutorialEvidence extends EvidenceState {
  label: string;
  fromSeconds?: number;
}

export interface TutorialSession {
  engine: SimulationEngine;
  evidence: TutorialEvidence[];
}

interface TutorialStep {
  id: string;
  title: string;
  prompt: string;
  hint: string;
  choices: readonly { id: string; label: string }[];
  run: (session: TutorialSession, choice: string) => { complete: boolean; feedback: string };
}

export interface TutorialDefinition {
  version: number;
  variants: readonly { id: string; label: string }[];
  start: (variant: string) => TutorialSession;
  steps: (variant: string) => readonly TutorialStep[];
  takeaway: string;
}

const linear = thoracicFixtures.linear;
const patient = {
  ...linear,
  initialSettings: { ...linear.initialSettings, tidalVolumeL: 0.4, respiratoryRateBpm: 12,
    peepCmH2O: 5, flowPattern: 'square' as const, inspiratoryFlowLps: 0.5 },
};

const complete = (feedback: string) => ({ complete: true, feedback });
const retry = (feedback: string) => ({ complete: false, feedback });

function capture(session: TutorialSession, label: string, fromSeconds?: number) {
  const { simulationTimeSeconds, activeSettings, measurements, waveforms, autoPeepSafety } =
    session.engine.getSnapshot(false, false, false, false, false);
  if (fromSeconds !== undefined) {
    const breath = measurements.plateauPressureCmH2O?.breathNumber;
    for (const metric of Object.keys(measurements) as (keyof SimulationMeasurements)[]) {
      if (measurements[metric]?.breathNumber !== breath) measurements[metric] = null;
    }
  }
  session.evidence.push({ label, fromSeconds, simulationTimeSeconds, activeSettings, measurements, autoPeepSafety,
    waveforms: fromSeconds === undefined ? waveforms : session.engine.captureWaveforms(fromSeconds, simulationTimeSeconds) });
}

function hold(session: TutorialSession, choice: string, label: string) {
  const { engine } = session;
  const state = engine.getSnapshot(false, false);
  const cycle = calculateBreathTiming(state.activeSettings).cycleTimeSeconds;
  const from = state.simulationTimeSeconds;
  engine.requestInspiratoryHold();
  for (let time = 0; time < cycle + 0.1 && !engine.activeHold; time += 0.01) {
    engine.advance(0.01);
  }
  if (!engine.activeHold) return retry('The hold did not begin. Try another breath.');
  // A brief occlusion shows the trace before a plateau reading has been confirmed.
  engine.advance(choice === 'brief' ? 0.03 : 2);
  engine.requestInspiratoryHold();
  const { measurements, maneuverEvents } = engine.getSnapshot(false, false);
  const record = measurements.plateauPressureCmH2O;
  const maneuver = maneuverEvents.at(-1);
  if (!record || record.incompleteEquilibration || !maneuver || record.timestampSeconds !== maneuver.endedAtSeconds ||
      maneuver.durationSeconds < 0.5) {
    return retry('The hold ended before a settled plateau could be confirmed for this exercise. Let pressure settle on the next breath.');
  }
  capture(session, label, from);
  return complete('Plateau captured on breath ' + record.breathNumber + ' after the pressure settled during the hold.');
}

const holdChoices = [
  { id: 'settle', label: 'Hold until pressure settles' },
  { id: 'brief', label: 'Release the hold immediately' },
] as const;

const peakAndPlateau: TutorialDefinition = {
  version: 1,
  variants: [{ id: 'linear', label: 'Passive linear lung' }],
  start() {
    const engine = new SimulationEngine(patient, true);
    engine.start();
    engine.advance(15);
    return { engine, evidence: [] };
  },
  steps: () => [
    { id: 'baseline', title: 'Measure the baseline', prompt: 'Volume control is set to 400 mL and 30 L/min with square flow. Perform an inspiratory hold to measure peak and plateau on the same breath.',
      hint: 'Peak is measured while flow is present. Look for the lower, settled pressure after flow stops.',
      choices: holdChoices, run: (session, choice) => hold(session, choice, 'Baseline · 30 L/min') },
    { id: 'predict', title: 'Make a prediction', prompt: 'You will raise square inspiratory flow to 60 L/min with the same set tidal volume and PEEP. What do you expect?',
      hint: 'Consider how faster flow changes the resistive pressure during inspiration. During the hold, flow falls to zero.',
      choices: [{ id: 'peak', label: 'Peak rises more than plateau' }, { id: 'both', label: 'Peak and plateau rise by the same amount' },
        { id: 'plateau', label: 'Plateau rises more than peak' }],
      run: (_session, choice) => choice === 'peak' ? complete('Now test the effect on this patient.')
        : retry('Think about which measurement includes resistive pressure from inspiratory flow.') },
    { id: 'flow', title: 'Increase inspiratory flow', prompt: 'Change only peak inspiratory flow. Let the new setting take effect before measuring again.',
      hint: 'The next comparison uses the same set volume, respiratory rate and PEEP.',
      choices: [{ id: 'increase', label: 'Set 60 L/min' }],
      run: ({ engine }) => {
        engine.updateSettings({ inspiratoryFlowLps: 1 });
        engine.advance(10);
        return complete('The new flow is active. The second hold will capture the pressure under these settings.');
      } },
    { id: 'compare', title: 'Repeat the hold and compare', prompt: 'Measure plateau at the higher flow. Compare the waveforms, PIP, plateau and measured tidal volume.',
      hint: 'Read the PIP and plateau from each recorded breath. The set volume was fixed, and measured volume can vary slightly with circuit compression.',
      choices: holdChoices, run: (session, choice) => hold(session, choice, 'Higher flow · 60 L/min') },
  ],
  takeaway: 'At higher square flow this patient needs more pressure during gas delivery. The plateau during the hold reflects the elastic load at the achieved volume. Compare both pressures, the flow trace and the measured Vt before attributing a change to resistance.',
};

const faultChoices = [
  { id: 'leak', label: 'Cuff leak' },
  { id: 'obstruction', label: 'ETT obstruction' },
] as const;

const equipmentTutorial: TutorialDefinition = {
  version: 1,
  variants: faultChoices.map(({ id }, index) => ({ id, label: 'Patient ' + (index === 0 ? 'A' : 'B') })),
  start(variant) {
    const engine = new SimulationEngine({ ...patient, endotrachealTube: syntheticTube,
      initialSettings: { ...patient.initialSettings, highPressureAlarmCmH2O: 25 },
      equipmentFaults: { initial: variant === 'leak' ? equipmentFaultPresets['cuff leak'] : equipmentFaultPresets.secretions } }, true);
    engine.start();
    return { engine, evidence: [] };
  },
  steps: (variant) => [
    { id: 'observe', title: 'Observe the alarm and waveforms',
      prompt: 'The ventilator alarmed. Record two breaths and compare airway pressure with inspired and expired tidal volume.',
      hint: 'Read inspired and expired volumes together. A difference at the sensor can reflect lost gas.',
      choices: [{ id: 'record', label: 'Record two breaths' }],
      run: (session) => {
        session.engine.advance(10);
        capture(session, 'Before intervention');
        return complete('The traces and measurements are ready. Look at them before examining the airway.');
      } },
    { id: 'evidence', title: 'Interpret the ventilator evidence',
      prompt: 'Which finding is more prominent in this recording?',
      hint: 'Use the measured inspired minus expired volume and the peak pressure together.',
      choices: [{ id: 'leak', label: 'A large gap between inspired and expired volume' },
        { id: 'obstruction', label: 'High peak pressure with relatively similar inspired and expired volumes' }],
      run: (_session, choice) => choice === variant ? complete('Now compare that pattern with the bedside findings.')
        : retry('Compare the pressure peak with the volume difference in the captured breaths.') },
    { id: 'inspect', title: 'Inspect the airway and circuit',
      prompt: 'Check the circuit, cuff and ETT for evidence that supports or changes your interpretation.',
      hint: 'Pressure and volume can suggest a cause. Bedside findings help distinguish the equipment faults.',
      choices: [{ id: 'inspect', label: 'Inspect the circuit, cuff and ETT' }],
      run: ({ engine }) => complete((['circuit', 'cuff', 'tube'] as const)
        .map((kind) => engine.assessEquipment(kind)?.finding).filter(Boolean).join(' ')) },
    { id: 'diagnose', title: 'Identify the cause', prompt: 'Choose the cause that best fits the waveform and bedside evidence.',
      hint: 'Review the cuff and ETT findings above before you choose.',
      choices: faultChoices,
      run: (_session, choice) => choice === variant ? complete('Choose an intervention that addresses that cause.')
        : retry('Use the finding that directly identifies a fault at the tube or cuff.') },
    { id: 'intervene', title: 'Correct the fault and reassess',
      prompt: 'Treat the cause you identified and record two complete breaths after the intervention has taken effect.',
      hint: 'Use the intervention indicated by the cuff or ETT finding.',
      choices: [{ id: 'seal-cuff', label: 'Address the cuff seal' }, { id: 'suction', label: 'Suction the ETT' }],
      run: (session, choice) => {
        if (choice !== (variant === 'leak' ? 'seal-cuff' : 'suction')) return retry('That action addresses a different finding. Revisit your airway inspection.');
        const { engine } = session;
        engine.interveneOnEquipment(choice === 'suction' ? 'suction' : 'seal-cuff');
        if (choice === 'suction') engine.advance(5);
        const before = session.evidence[0].measurements;
        for (let breath = 0; breath < 2; breath++) {
          engine.advance(5);
          const { measurements } = engine.getSnapshot(false, false, false, false, false);
          const improved = variant === 'leak'
            ? Math.abs(measurements.deliveredMinusExpiredTidalVolumeL?.value ?? Infinity) < 0.03
            : (before.peakInspiratoryPressureCmH2O?.value ?? 0) - (measurements.peakInspiratoryPressureCmH2O?.value ?? Infinity) > 3;
          if (!improved) return retry('The follow-up breath has yet to show the expected improvement. Reassess after the intervention.');
        }
        capture(session, 'After intervention');
        return complete('Compare the new peak pressure and returned volume with the original recording.');
      } },
  ],
  takeaway: 'Use waveform and volume changes to guide bedside checks. After the targeted intervention, look for a smaller inspired–expired gap after correcting a leak, or lower peak pressure after relieving an obstruction.',
};

export const tutorials = {
  'peak-and-plateau': peakAndPlateau,
  'cuff-leak-or-obstruction': equipmentTutorial,
};
