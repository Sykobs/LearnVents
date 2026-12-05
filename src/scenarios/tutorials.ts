import type { HoldMode, SimulationMeasurements, SimulationScenario, SimulationState, VentilatorSettings } from '../domain';
import { equipmentFaultPresets, syntheticTube } from '../engine/equipmentFaults';
import { SimulationEngine } from '../engine/simulationEngine';
import { defaultVentilatorEquipment } from '../engine/ventilatorController';
import { calculateBreathTiming } from '../engine/volumeControl';
import { thoracicFixtures } from './thoracicFixtures';
import { capnographyTutorial } from './capnographyTutorial';

type EvidenceState = Pick<SimulationState, 'simulationTimeSeconds' | 'activeSettings' | 'measurements' | 'waveforms' | 'autoPeepSafety'>;

export interface TutorialEvidence extends EvidenceState {
  label: string;
  fromSeconds?: number;
  trappedVolumeL?: number;
  timing?: ReturnType<typeof calculateBreathTiming>;
  capnogram?: { markers: readonly { label: string; timeSeconds: number }[] };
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
  recording?: number;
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

function capture(session: TutorialSession, label: string, {
  fromSeconds, measurementBreath, showTiming = false, showTrappedVolume = false,
}: { fromSeconds?: number; measurementBreath?: number; showTiming?: boolean; showTrappedVolume?: boolean } = {}) {
  const { simulationTimeSeconds, activeSettings, measurements, waveforms, autoPeepSafety, totalTrappedVolumeL } =
    session.engine.getSnapshot(false, false, false, false, false);
  if (measurementBreath !== undefined) {
    for (const metric of Object.keys(measurements) as (keyof SimulationMeasurements)[]) {
      if (measurements[metric]?.breathNumber !== measurementBreath) measurements[metric] = null;
    }
  }
  session.evidence.push({ label, fromSeconds, simulationTimeSeconds, activeSettings, measurements, autoPeepSafety,
    timing: showTiming ? calculateBreathTiming(activeSettings) : undefined,
    trappedVolumeL: showTrappedVolume ? totalTrappedVolumeL : undefined,
    waveforms: fromSeconds === undefined ? waveforms : session.engine.captureWaveforms(fromSeconds, simulationTimeSeconds) });
}

function measureHold(engine: SimulationEngine, mode: HoldMode, duration = 2) {
  const state = engine.getSnapshot(false, false);
  const cycle = calculateBreathTiming(state.activeSettings).cycleTimeSeconds;
  const request = () => mode === 'inspiratory' ? engine.requestInspiratoryHold() : engine.requestExpiratoryHold();
  request();
  for (let time = 0; time < cycle + 0.1 && !engine.activeHold; time += 0.01) {
    engine.advance(0.01);
  }
  if (engine.activeHold !== mode) return null;
  engine.advance(duration);
  request();
  const { measurements, maneuverEvents } = engine.getSnapshot(false, false);
  const record = mode === 'inspiratory' ? measurements.plateauPressureCmH2O : measurements.totalPeepCmH2O;
  const maneuver = maneuverEvents.at(-1);
  return record && !record.incompleteEquilibration && maneuver?.mode === mode &&
    record.timestampSeconds === maneuver.endedAtSeconds && maneuver.durationSeconds >= 0.5 ? record : null;
}

function hold(session: TutorialSession, choice: string, label: string) {
  const fromSeconds = session.engine.getSnapshot(false, false).simulationTimeSeconds;
  const record = measureHold(session.engine, 'inspiratory', choice === 'brief' ? 0.03 : 2);
  if (!record) {
    return retry('The hold ended before a settled plateau could be confirmed for this exercise. Let pressure settle on the next breath.');
  }
  capture(session, label, { fromSeconds, measurementBreath: record.breathNumber });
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
      choices: [{ id: 'peak', label: 'Peak rises and plateau stays about the same' }, { id: 'both', label: 'Peak and plateau rise by the same amount' },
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
    { id: 'rationale', title: 'Explain the pressure change', prompt: 'Why did increasing inspiratory flow raise PIP while leaving Pplat close to baseline?',
      hint: 'Compare the pressures just before the hold and after flow stops. Tidal volume and PEEP were held constant.',
      choices: [
        { id: 'elastic', label: 'Faster flow increased elastic recoil at the same tidal volume.' },
        { id: 'resistance', label: 'Faster flow required more pressure to overcome airway resistance. That pressure drops away when flow stops.' },
        { id: 'peep', label: 'Increasing flow raised the set PEEP, which raised PIP.' },
      ],
      run: (_session, choice) => choice === 'resistance' ? complete('That explains the larger gap between PIP and Pplat on the higher-flow breath.')
        : retry('Check which part of the pressure depends on flow through the airway and which part remains during the hold.') },
  ],
  takeaway: 'Pplat is measured during a no-flow inspiratory hold. It reflects total PEEP plus the elastic recoil of the inflated lungs and chest wall. During square-flow inspiration, PIP also includes the pressure that drives gas through the airway. At the same tidal volume and total PEEP, faster flow raises PIP and leaves Pplat essentially unchanged.',
};

const equipmentTutorial: TutorialDefinition = {
  version: 1,
  variants: [{ id: 'leak', label: 'Patient A' }, { id: 'obstruction', label: 'Patient B' }],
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
    { id: 'intervene', title: 'Correct the fault and reassess',
      prompt: 'Choose the intervention that addresses the cause suggested by the waveform and bedside findings. Record two complete breaths after the intervention takes effect.',
      hint: 'Use the intervention indicated by the cuff or ETT finding.',
      choices: [{ id: 'seal-cuff', label: 'Reinflate cuff' }, { id: 'suction', label: 'Suction the ETT' }],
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
    { id: 'rationale', title: 'Link the evidence to the intervention',
      prompt: 'Which explanation connects the waveform evidence in step 2 to the intervention in step 4 and the change in your follow-up recording?',
      hint: 'Compare the before and after recordings. Ask where gas was escaping or what was resisting flow before you intervened.',
      choices: [
        { id: 'leak', label: 'Gas escaped around the cuff, so less volume returned to the ventilator. Reinflating the cuff reduced that loss.' },
        { id: 'obstruction', label: 'Secretions narrowed the ETT. Suction reduced the resistance to flow, so peak pressure fell.' },
        { id: 'volume', label: 'The intervention lowered the set tidal volume, so both readings improved.' },
      ],
      run: (_session, choice) => choice === variant
        ? complete(variant === 'leak'
          ? 'The cuff inspection confirmed the leak. The smaller inspired–expired volume gap after reinflation supports that explanation.'
          : 'The ETT inspection identified secretions. Lower peak pressure after suction at the same settings supports a reduction in resistance.')
        : retry('Use the evidence you selected in step 2 and the bedside finding that led you to the intervention.') },
  ],
  takeaway: 'Use waveform and volume changes to guide bedside checks. After the targeted intervention, look for a smaller inspired–expired gap after correcting a leak, or lower peak pressure after relieving an obstruction.',
};

function startLesson(model: SimulationScenario): TutorialSession {
  const engine = new SimulationEngine(model, true);
  engine.start();
  engine.advance(20);
  return { engine, evidence: [] };
}

function recordTrapping(session: TutorialSession, label: string) {
  const record = measureHold(session.engine, 'expiratory');
  if (!record) return retry('The hold did not produce a settled total PEEP. Repeat the measurement on another breath.');
  capture(session, label, { measurementBreath: record.breathNumber, showTiming: true, showTrappedVolume: true });
  return complete('The recording includes an expiratory hold. Compare total PEEP with set PEEP, and look at the flow and volume traces on the breaths before the hold.');
}

const autoPeep: TutorialDefinition = {
  version: 1,
  variants: [{ id: 'obstructive', label: 'Passive lung with high expiratory resistance' }],
  start: () => startLesson({
    ...patient,
    compartments: patient.compartments!.map((region) => ({ ...region, expiratoryResistanceCmH2OPerLps: 65 })),
    initialSettings: { ...patient.initialSettings, respiratoryRateBpm: 10 },
  }),
  steps: () => [
    { id: 'baseline', title: 'Measure total PEEP at baseline',
      prompt: 'This passive patient has elevated expiratory resistance. With the ventilator at 10 breaths/min, record an end-expiratory hold.',
      hint: 'The hold stops airflow so airway pressure can equilibrate with alveolar pressure.',
      choices: [{ id: 'hold', label: 'Perform end-expiratory hold' }],
      run: (session) => recordTrapping(session, 'Baseline · RR 10') },
    { id: 'predict', title: 'Predict the effect of a faster rate',
      prompt: 'What will happen if the rate rises to 24 breaths/min while tidal volume, inspiratory flow and set PEEP stay fixed?',
      hint: 'At the same inspiratory time, a faster rate leaves less time for passive exhalation.',
      choices: [
        { id: 'lower', label: 'Less gas will remain at end-expiration, lowering auto-PEEP.' },
        { id: 'higher', label: 'More gas will remain at end-expiration, raising auto-PEEP.' },
        { id: 'same', label: 'Auto-PEEP will stay the same because set PEEP is unchanged.' },
      ],
      run: (_session, choice) => choice === 'higher' ? complete('Test your prediction at the higher rate.')
        : retry('Compare the time available for the lungs to empty at the two rates.') },
    { id: 'increase-rate', title: 'Shorten expiration and remeasure',
      prompt: 'Raise the rate and let several breaths pass before repeating the end-expiratory hold.',
      hint: 'At the higher rate, check whether expiratory flow reaches zero before the next breath begins.',
      choices: [{ id: 'increase', label: 'Set RR 24/min and repeat the hold' }],
      run: (session) => {
        session.engine.updateSettings({ respiratoryRateBpm: 24 });
        session.engine.advance(20);
        return recordTrapping(session, 'Higher rate · RR 24');
      } },
    { id: 'recover', title: 'Restore expiratory time',
      prompt: 'Return to 10 breaths/min. Compare expiratory flow, trapped volume and total PEEP after the lungs have had time to empty.',
      hint: 'Look at the breaths before the hold. The hold itself brings flow to zero by closing the airway.',
      choices: [{ id: 'restore', label: 'Set RR 10/min and repeat the hold' }],
      run: (session) => {
        session.engine.updateSettings({ respiratoryRateBpm: 10 });
        session.engine.advance(20);
        return recordTrapping(session, 'Longer expiration · RR 10');
      } },
    { id: 'interpret', title: 'Distinguish the pressure from the volume',
      prompt: 'Which explanation links the higher-rate trace and the measurements from the hold?',
      hint: 'The ventilator’s set PEEP stayed the same. Compare it with measured total PEEP.',
      choices: [
        { id: 'pressure', label: 'The ventilator raised set PEEP to keep the lungs inflated.' },
        { id: 'trapping', label: 'Expiration was interrupted while gas was still leaving. The retained gas increased end-expiratory volume and pressure.' },
        { id: 'flow', label: 'Auto-PEEP was the pressure needed to overcome resistance during inspiration.' },
      ],
      run: (_session, choice) => choice === 'trapping'
        ? complete('Dynamic hyperinflation is the rise in end-expiratory lung volume. Auto-PEEP is the extra pressure from incomplete emptying, measured here as total PEEP minus set PEEP.')
        : retry('Follow the end of expiration. The expiratory hold measures the pressure that remains when flow has stopped.') },
  ],
  takeaway: 'In this passive lung, shortening expiration left more gas trapped. The expiratory hold revealed auto-PEEP, the difference between total and set PEEP. Restoring expiratory time reduced both trapped volume and auto-PEEP.',
};

function recordDrivingPressure(session: TutorialSession, label: string) {
  const fromSeconds = session.engine.getSnapshot(false, false).simulationTimeSeconds;
  const plateau = measureHold(session.engine, 'inspiratory');
  const totalPeep = plateau && measureHold(session.engine, 'expiratory');
  if (!plateau || !totalPeep || totalPeep.breathNumber !== plateau.breathNumber) {
    return retry('Repeat the paired holds to obtain settled readings from the same breath.');
  }
  capture(session, label, { fromSeconds, measurementBreath: plateau.breathNumber });
  return complete('The paired holds recorded Pplat and total PEEP on the same breath. Compare their difference between recordings.');
}

const drivingPressure: TutorialDefinition = {
  version: 1,
  variants: peakAndPlateau.variants,
  start: () => startLesson(patient),
  steps: () => [
    { id: 'baseline', title: 'Measure both static pressures',
      prompt: 'Use an end-inspiratory hold and an end-expiratory hold on the same passive breath at 400 mL.',
      hint: 'Allow pressure to settle with no flow at both ends of the tidal breath.',
      choices: [{ id: 'hold', label: 'Perform paired holds at 400 mL' }],
      run: (session) => recordDrivingPressure(session, 'Baseline · 400 mL') },
    { id: 'formula', title: 'Identify driving pressure',
      prompt: 'Which calculation measures the pressure added above the end-expiratory baseline to deliver the tidal breath?',
      hint: 'Use the settled pressure at each end of the breath.',
      choices: [
        { id: 'peak', label: 'PIP minus Pplat' },
        { id: 'set', label: 'PIP minus set PEEP' },
        { id: 'total', label: 'Pplat minus total PEEP' },
      ],
      run: (_session, choice) => choice === 'total' ? complete('Use total PEEP so the calculation accounts for any auto-PEEP.')
        : retry('Peak pressure includes the pressure needed to move gas through the airway. Use the two hold measurements.') },
    { id: 'predict', title: 'Predict the effect of a smaller breath',
      prompt: 'Tidal volume will drop from 400 to 300 mL. Compliance and set PEEP stay fixed in this model. What will happen to driving pressure?',
      hint: 'For the same compliance, a smaller volume change requires a smaller elastic pressure change.',
      choices: [{ id: 'same', label: 'Stay the same' }, { id: 'rise', label: 'Rise' }, { id: 'fall', label: 'Fall' }],
      run: (_session, choice) => choice === 'fall' ? complete('Test the effect using another pair of holds.')
        : retry('Think about how much pressure it takes to stretch the same respiratory system by a smaller volume.') },
    { id: 'compare', title: 'Change tidal volume and remeasure',
      prompt: 'Compare the driving pressures and measured tidal volumes in the two recordings.',
      hint: 'Look at what changed in the gap between Pplat and total PEEP.',
      choices: [{ id: 'reduce', label: 'Set 300 mL and repeat the paired holds' }],
      run: (session) => {
        session.engine.updateSettings({ tidalVolumeL: 0.3 });
        session.engine.advance(15);
        return recordDrivingPressure(session, 'Lower volume · 300 mL');
      } },
    { id: 'interpret', title: 'Explain why driving pressure changed',
      prompt: 'What explains the change in Pplat minus total PEEP?',
      hint: 'The lung and chest wall mechanics in this model stayed the same.',
      choices: [
        { id: 'recoil', label: 'A smaller tidal volume produced a smaller change in elastic recoil at the same compliance.' },
        { id: 'resistance', label: 'The airway became less resistive, so the driving pressure measured at zero flow fell.' },
        { id: 'peep', label: 'A higher set PEEP made the difference between the hold pressures smaller.' },
      ],
      run: (_session, choice) => choice === 'recoil'
        ? complete('For passive ventilation, driving pressure equals tidal volume divided by static respiratory-system compliance.')
        : retry('Review the volume change and what the two no-flow measurements represent.') },
  ],
  takeaway: 'Driving pressure is Pplat minus total PEEP. In this passive model, a smaller tidal volume required a smaller elastic pressure change at the same compliance.',
};

const timingMode = { mode: 'PCV', pressureAbovePeepCmH2O: 10, inspiratoryTimeSeconds: 1, pressureRiseTimeSeconds: 0.1 } as const;

function recordTiming(session: TutorialSession, label: string, changes?: Partial<VentilatorSettings>) {
  if (changes) {
    session.engine.updateSettings(changes);
    session.engine.advance(15);
  }
  capture(session, label, { showTiming: true });
  return complete('Compare the set timing in the table with the spacing and widths of the breaths on the waveform.');
}

const breathTiming: TutorialDefinition = {
  version: 1,
  variants: peakAndPlateau.variants,
  start: () => startLesson({ ...patient, ventilatorEquipment: defaultVentilatorEquipment,
    initialSettings: { ...patient.initialSettings, ventilation: timingMode } }),
  steps: () => [
    { id: 'baseline', title: 'Record baseline timing',
      prompt: 'In pressure control at RR 12/min and inspiratory time 1 s, record the pressure and flow waveforms.',
      hint: 'At RR 12/min, a breath starts every 5 seconds.',
      choices: [{ id: 'record', label: 'Record RR 12/min and inspiratory time 1 s' }],
      run: (session) => recordTiming(session, 'Baseline · 12/min, 1 s') },
    { id: 'predict-rate', title: 'Predict the effect of a faster rate',
      prompt: 'If RR increases to 20/min and inspiratory time stays at 1 s, what happens to the I:E ratio?',
      hint: 'Divide 60 seconds by 20 breaths. How much of each cycle is left after inspiration?',
      choices: [{ id: '1:2', label: 'Changes to 1:2' }, { id: '1:4', label: 'Stays at 1:4' }, { id: '1:5', label: 'Changes to 1:5' }],
      run: (_session, choice) => choice === '1:2' ? complete('Each cycle now lasts 3 s. One second is inspiration, leaving 2 s for expiration.')
        : retry('At 20/min each cycle is 3 s. Subtract the 1 s inspiratory time.') },
    { id: 'change-rate', title: 'Change the rate and compare',
      prompt: 'Keep inspiratory time at 1 s and check which part of the waveform has shortened.',
      hint: 'The gap between inspirations shows the time left for expiration.',
      choices: [{ id: 'increase', label: 'Set RR 20/min' }],
      run: (session) => recordTiming(session, 'Faster rate · 20/min, 1 s', { respiratoryRateBpm: 20 }) },
    { id: 'predict-inspiration', title: 'Predict the effect of a longer inspiration',
      prompt: 'At RR 20/min, what happens to I:E if inspiratory time increases to 1.5 s?',
      hint: 'Each cycle still lasts 3 s. Recalculate the time left for expiration.',
      choices: [{ id: '1:3', label: 'Changes to 1:3' }, { id: '1:2', label: 'Stays at 1:2' }, { id: '1:1', label: 'Changes to 1:1' }],
      run: (_session, choice) => choice === '1:1' ? complete('Inspiration and expiration will each take 1.5 s.')
        : retry('Subtract 1.5 s from the 3 s cycle, then compare the two durations.') },
    { id: 'change-inspiration', title: 'Change inspiratory time and compare',
      prompt: 'Keep RR at 20/min. Compare the duration of inspiration and expiration after extending inspiratory time.',
      hint: 'The cycle length is fixed by RR, so lengthening inspiration takes time away from expiration.',
      choices: [{ id: 'lengthen', label: 'Set inspiratory time to 1.5 s' }],
      run: (session) => recordTiming(session, 'Longer inspiration · 20/min, 1.5 s',
        { ventilation: { ...timingMode, inspiratoryTimeSeconds: 1.5 } }) },
    { id: 'interpret', title: 'Connect rate, inspiratory time and I:E',
      prompt: 'How could you lengthen expiration while keeping RR at 20/min in this mode?',
      hint: 'At a fixed rate, inspiration and expiration must share the same cycle time.',
      choices: [
        { id: 'longer', label: 'Lengthen inspiratory time to leave more time for expiration.' },
        { id: 'shorter', label: 'Shorten inspiratory time to leave more time for expiration.' },
        { id: 'pressure', label: 'Increase set PEEP while leaving inspiratory time unchanged.' },
      ],
      run: (_session, choice) => choice === 'shorter'
        ? complete('At a fixed RR, shortening inspiration leaves more of the same cycle for expiration.')
        : retry('Calculate the time left after inspiration in a fixed 3-second cycle.') },
  ],
  takeaway: 'Cycle time in seconds is 60 divided by RR. Expiratory time is cycle time minus inspiratory time. I:E compares those two durations, with inspiration written first.',
};

export const tutorials = {
  'peak-and-plateau': peakAndPlateau,
  'cuff-leak-or-obstruction': equipmentTutorial,
  'auto-peep': autoPeep,
  'driving-pressure': drivingPressure,
  'breath-timing': breathTiming,
  'capnography-phases': capnographyTutorial,
};
