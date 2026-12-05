import type { SimulationScenario } from '../domain';
import { equipmentFaultPresets, syntheticTube } from '../engine/equipmentFaults';
import { SimulationEngine } from '../engine/simulationEngine';
import { calculateBreathTiming } from '../engine/volumeControl';
import { severeAsthmaScenario } from './severeAsthma';
import { thoracicFixtures } from './thoracicFixtures';
import type { TutorialDefinition, TutorialEvidence, TutorialSession } from './tutorials';

const initialSettings = { ...thoracicFixtures.linear.initialSettings, tidalVolumeL: 0.42,
  respiratoryRateBpm: 12, inspiratoryFlowLps: 0.7, flowPattern: 'square' as const, peepCmH2O: 3,
  inspiratoryPauseSeconds: 0 };
const baseline: SimulationScenario = {
  ...thoracicFixtures.linear, initialSettings, endotrachealTube: syntheticTube,
  gasExchange: { ...thoracicFixtures.linear.gasExchange!,
    airwayTransport: { regionalDeadSpaceFraction: 0, mixingFraction: 0.2 } },
};
const timing = calculateBreathTiming(initialSettings);
const endExpiration = 4 * timing.cycleTimeSeconds;
const startExpiration = endExpiration - timing.expiratoryTimeSeconds;
const windowStart = startExpiration - 0.12;
const windowEnd = endExpiration + 0.55;

const cases = [
  baseline,
  { ...severeAsthmaScenario, initialSettings },
  { ...baseline, equipmentFaults: { initial: equipmentFaultPresets.kink } },
  { ...baseline, equipmentFaults: { initial: { cuffLeakCoefficient: 0.04 } } },
  { ...baseline, equipmentFaults: { events: [{ atSeconds: 17, changes: equipmentFaultPresets.disconnection }] } },
] satisfies readonly SimulationScenario[];

function record(engine: SimulationEngine, index: number): TutorialEvidence {
  engine.start();
  engine.advance(windowEnd);
  const { simulationTimeSeconds, activeSettings, measurements, autoPeepSafety } = engine.getSnapshot(false, false, false, false, false);
  const waveforms = engine.captureWaveforms(windowStart, simulationTimeSeconds);
  const markers = index === 0 ? phaseMarkers(waveforms.capnographyMmHg, measurements.endTidalCo2MmHg!.value) : [];
  return { label: index === 0 ? 'Reference breath' : 'Recording ' + index, simulationTimeSeconds,
    activeSettings, measurements, autoPeepSafety, waveforms, fromSeconds: windowStart, capnogram: { markers } };
}

function phaseMarkers(points: TutorialEvidence['waveforms']['capnographyMmHg'], etCo2: number) {
  const atFraction = (fraction: number) => points.find(
    ({ timeSeconds, value }) => timeSeconds >= startExpiration && (value ?? 0) >= fraction * etCo2,
  )!.timeSeconds;
  return [
    { label: 'A', timeSeconds: (startExpiration + atFraction(0.05)) / 2 },
    { label: 'B', timeSeconds: atFraction(0.5) },
    { label: 'C', timeSeconds: (atFraction(0.95) + endExpiration) / 2 },
    { label: 'D', timeSeconds: endExpiration },
  ];
}

function question(id: string, title: string, recording: number, prompt: string, hint: string,
  choices: readonly (readonly [id: string, label: string, feedback: string])[],
  correct: string, nextRecording?: number): ReturnType<TutorialDefinition['steps']>[number] {
  return {
    id, title, recording, prompt, hint,
    choices: choices.map(([id, label]) => ({ id, label })),
    run(session: TutorialSession, choice: string) {
      const complete = choice === correct;
      if (complete && nextRecording !== undefined && !session.evidence[nextRecording]) {
        session.evidence.push(record(new SimulationEngine(cases[nextRecording], true), nextRecording));
      }
      return { complete, feedback: choices.find(([id]) => id === choice)?.[2] ?? 'Choose an answer to continue.' };
    },
  };
}

export const capnographyTutorial: TutorialDefinition = {
  version: 1,
  variants: [{ id: 'recordings', label: 'Capnography recordings' }],
  start() {
    const engine = new SimulationEngine(baseline, true);
    return { engine, evidence: [record(engine, 0)] };
  },
  steps: () => [
    question('phase-i', 'Identify segment A', 0,
      'Expiration has begun, but the CO₂ trace is still near zero. Which phase is A, and which gas reaches the sensor?',
      'Think about the gas that filled the conducting airways on the preceding inspiration.', [
        ['plateau', 'Phase III. The sensor is sampling mainly alveolar gas.', 'Alveolar gas contains CO₂. Look at when the trace starts rising.'],
        ['dead-space', 'Phase I. CO₂-poor gas in the conducting airways is exhaled first.', 'Phase I is early expiration. The fresh gas left in the conducting airways has undergone little gas exchange.'],
        ['inspiration', 'The inspiratory downstroke. Fresh gas is moving into the lungs.', 'The flow reference shows gas leaving the patient at A. Locate the point where flow reverses into the lungs.'],
      ], 'dead-space'),
    question('phase-ii', 'Explain the rise at B', 0,
      'Which phase is B, and why does the measured CO₂ rise?',
      'Consider what happens as the sensor starts to receive gas that has reached the alveoli.', [
        ['metabolism', 'Phase II. CO₂ production suddenly increases during this part of the breath.', 'This rise occurs as the composition of gas passing the sensor changes within a breath.'],
        ['plateau', 'Phase III. The sensor is already sampling predominantly alveolar gas.', 'The predominantly alveolar portion follows the steep rise.'],
        ['mixing', 'Phase II. Increasing amounts of CO₂-rich alveolar gas mix with CO₂-poor dead-space gas.', 'Phase II is the transition between dead-space washout and mainly alveolar gas.'],
      ], 'mixing'),
    question('phase-iii', 'Explain the plateau at C', 0,
      'Which phase is C, and what can give it a slight upward slope in a real breath?',
      'Consider whether every lung region empties at the same time or delivers exactly the same CO₂ concentration.', [
        ['alveolar', 'Phase III. Predominantly alveolar gas reaches the sensor, with successive regions contributing gas of different CO₂ concentrations.', 'Phase III is the alveolar plateau. Differences in the timing and composition of regional outflow can give it a slight upward slope.'],
        ['dead-space', 'Phase I. Gas from the conducting airways contains about as much CO₂ as alveolar gas.', 'The conducting-airway gas that comes out first is mostly fresh inspired gas and is relatively low in CO₂.'],
        ['no-flow', 'Phase III. Expiratory flow has stopped, so the sensor holds its last reading.', 'Flow is still expiratory through much of C. The plateau describes CO₂ concentration during outflow.'],
      ], 'alveolar'),
    question('phase-zero', 'Explain the fall at D', 0,
      'The capnogram falls sharply at D. What happened at this transition?',
      'Line up D with the direction of flow at the same time.', [
        ['last-alveoli', 'The last alveoli emptied and CO₂ production stopped.', 'Look at the positive flow right after D. The direction of gas movement has changed.'],
        ['leak', 'The sensor stopped receiving a signal because the circuit disconnected.', 'The pattern follows the start of inspiration, and the sensor keeps recording a near-zero value.'],
        ['fresh-gas', 'Inspiration began. Fresh gas with little CO₂ washed past the sensor.', 'D marks the inspiratory downstroke, also called phase 0. During normal inspiration the CO₂ reading returns close to zero.'],
      ], 'fresh-gas'),
    question('etco2', 'Place the EtCO₂ reading', 0,
      'Where on this breath would you place a marker to read EtCO₂?',
      'End-tidal means at the end of exhalation. Hover over the trace to inspect the timing.', [
        ['end', 'At the end of C, just before the inspiratory downstroke at D.', 'EtCO₂ is the CO₂ at the end of expiration, just before the trace falls with inspiration.'],
        ['upstroke', 'Halfway up B, when alveolar gas first reaches the sensor.', 'Gas is still transitioning from dead-space to predominantly alveolar gas at B.'],
        ['mean', 'Halfway across C, where the value approximates the average for the breath.', 'An average across the breath describes a different measurement. EtCO₂ refers to a specific point in time.'],
      ], 'end', 1),
    question('bronchospasm', 'Explain the shark fin', 1,
      'Compare Recording 1 with the reference breath. This simulated patient has severe asthma. What causes the longer upstroke and more steeply rising plateau?',
      'Follow expiratory flow. Think about when gas from different lung regions arrives at the sensor.', [
        ['production', 'The lungs produce more CO₂, which explains both changes in slope.', 'Higher CO₂ can raise the trace. The shape here reflects the changing mix of gas reaching the sensor during expiration.'],
        ['obstruction', 'Expiratory obstruction slows unevenly emptying lung regions. Alveolar gas arrives over a longer interval and its composition keeps changing.', 'Uneven emptying prolongs phase II and contributes to a rising phase III. In this pair of recordings, the end-tidal readings can look similar even though the shapes differ.'],
        ['inspiration', 'Fresh inspiratory gas takes longer to reach the sensor, stretching the plateau.', 'The prolonged rise happens during outward flow, before fresh inspiratory gas reaches the sensor.'],
      ], 'obstruction', 2),
    question('kink', 'Distinguish bronchospasm from a tube problem', 2,
      'Recording 2 also has a delayed expiratory rise. Inspection shows a sharp bend in the endotracheal tube (ETT). What does this add to your interpretation?',
      'A capnogram can show how gas reaches the sensor. Use the inspection to locate the obstruction.', [
        ['asthma', 'The sloping rise confirms bronchospasm, regardless of the visible bend.', 'An obstructed ETT can also delay CO₂ delivery. The waveform alone cannot locate the obstruction.'],
        ['leak', 'The bend indicates a cuff leak, so the slowed upstroke is caused by dilution.', 'A bend narrows the tube. A cuff leak instead gives gas another path out.'],
        ['tube', 'The kink can restrict flow through the tube and delay expired gas reaching the sensor. The airway inspection identifies a likely cause.', 'A sloped upstroke can occur with either bronchospasm or partial ETT obstruction. Use the airway exam, pressure and flow to help distinguish them.'],
      ], 'tube', 3),
    question('cuff-leak', 'Explain the truncated plateau', 3,
      'Recording 3 falls to baseline during expiration. Returned tidal volume is much lower than inspired volume, and gas is heard escaping around the ETT cuff. Why does the plateau end early?',
      'Follow where exhaled gas can go when the cuff does not seal.', [
        ['bypass', 'Some expired gas exits around the cuff and bypasses the sensor. In this example, late expiratory flow through the tube is lost.', 'The leak explains both the lower returned volume and the truncated plateau. The shape and effect on EtCO₂ vary with the size and location of a leak.'],
        ['rapid-emptying', 'The lungs emptied early and returned all the gas through the sensor.', 'Compare inspired and returned volume. A large difference with an audible cuff leak points to gas leaving by another path.'],
        ['inspiratory', 'The fall proves the next inspiration began, even though expiratory flow preceded the loss of CO₂.', 'Compare the fall with the later start of the next inspiration. CO₂ disappeared from the sensor before that breath began.'],
      ], 'bypass', 4),
    question('signal-loss', 'Interpret a missing waveform', 4,
      'Recording 4 ends abruptly partway through expiration. What can you conclude from the missing signal, and what would help explain it?',
      'Compare the gap with the recorded near-zero baseline in the reference breath.', [
        ['zero', 'The patient’s alveolar CO₂ is zero because the trace has no reading.', 'A gap means there is no valid sampled value. It gives no direct measurement of alveolar CO₂.'],
        ['signal', 'There is no valid CO₂ signal. Check the patient, airway, circuit and sensor to find out why.', 'This recording is from a circuit disconnection. Abrupt loss can also occur with tube displacement or obstruction, sensor problems, or a major drop in pulmonary blood flow.'],
        ['phase-i', 'The gap is a long phase I, with CO₂-poor gas still passing the connected sensor.', 'Phase I is a measured near-zero segment during expiration. Here the monitor stopped receiving a valid sample altogether.'],
      ], 'signal'),
  ],
  takeaway: 'Phase I is conducting-airway gas, phase II is the transition to alveolar gas, and phase III is predominantly alveolar gas. Read EtCO₂ at the end of phase III, just before the inspiratory downstroke. Obstruction can prolong the upstroke and steepen the plateau. Leaks can truncate the signal. Use the CO₂ trace together with flow, returned volume and airway findings to explain the change.',
};
