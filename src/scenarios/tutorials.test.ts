import { expect, it } from 'vitest';
import { calculateInspiratoryExpiratoryRatio } from '../engine/volumeControl';
import { tutorials } from './tutorials';

it('compares valid holds at two flow rates on matched passive VCV breaths', () => {
  const tutorial = tutorials['peak-and-plateau'];
  const session = tutorial.start('linear');
  const [baseline, predict, increase, compare, rationale] = tutorial.steps('linear');
  expect(baseline.run(session, 'brief').complete).toBe(false);
  expect(baseline.run(session, 'settle').complete).toBe(true);
  expect(predict.run(session, 'both').complete).toBe(false);
  expect(predict.run(session, 'peak').complete).toBe(true);
  expect(increase.run(session, 'increase').complete).toBe(true);
  expect(compare.run(session, 'settle').complete).toBe(true);
  const [first, second] = session.evidence;
  expect(first.activeSettings.tidalVolumeL).toBe(second.activeSettings.tidalVolumeL);
  for (const { measurements } of session.evidence) {
    expect(measurements.plateauPressureCmH2O?.breathNumber).toBe(measurements.peakInspiratoryPressureCmH2O?.breathNumber);
  }
  const peakChange = second.measurements.peakInspiratoryPressureCmH2O!.value - first.measurements.peakInspiratoryPressureCmH2O!.value;
  const plateauChange = second.measurements.plateauPressureCmH2O!.value - first.measurements.plateauPressureCmH2O!.value;
  expect(peakChange).toBeGreaterThan(3);
  expect(Math.abs(plateauChange)).toBeLessThan(1);
  expect(rationale.run(session, 'elastic').complete).toBe(false);
  expect(rationale.run(session, 'resistance').complete).toBe(true);
});

it.each([['leak', 'seal-cuff'], ['obstruction', 'suction']])('verifies the targeted correction for %s', (variant, action) => {
  const tutorial = tutorials['cuff-leak-or-obstruction'];
  const session = tutorial.start(variant);
  const [observe, evidence, inspect, intervene, rationale] = tutorial.steps(variant);
  expect(observe.run(session, 'record').complete).toBe(true);
  expect(evidence.run(session, variant).complete).toBe(true);
  expect(inspect.run(session, 'inspect').feedback).toContain(variant === 'leak' ? 'Gas escapes' : 'Secretions');
  expect(intervene.choices).toContainEqual({ id: 'seal-cuff', label: 'Reinflate cuff' });
  expect(intervene.run(session, action === 'suction' ? 'seal-cuff' : 'suction').complete).toBe(false);
  expect(intervene.run(session, action).complete).toBe(true);
  expect(session.evidence).toHaveLength(2);
  if (variant === 'leak') {
    const { measurements } = session.evidence[0];
    expect(measurements.deliveredMinusExpiredTidalVolumeL!.value).toBeGreaterThan(0.15);
    expect(Math.abs(measurements.endExpiratoryVolumeChangeL!.value)).toBeLessThan(0.01);
  }
  expect(rationale.run(session, variant === 'leak' ? 'obstruction' : 'leak').complete).toBe(false);
  expect(rationale.run(session, variant).complete).toBe(true);
});

it('shows auto-PEEP and trapped volume rise with a shorter expiration and fall after recovery', () => {
  const tutorial = tutorials['auto-peep'];
  const session = tutorial.start('obstructive');
  const [baseline, predict, increase, recover, interpret] = tutorial.steps('obstructive');
  expect(baseline.run(session, 'hold').complete).toBe(true);
  expect(predict.run(session, 'same').complete).toBe(false);
  expect(predict.run(session, 'higher').complete).toBe(true);
  expect(increase.run(session, 'increase').complete).toBe(true);
  expect(recover.run(session, 'restore').complete).toBe(true);
  const [before, faster, recovered] = session.evidence;
  for (const sample of session.evidence) {
    expect(sample.measurements.totalPeepCmH2O?.incompleteEquilibration).toBeFalsy();
    expect(sample.measurements.autoPeepCmH2O!.value).toBeCloseTo(
      sample.measurements.totalPeepCmH2O!.value - sample.activeSettings.peepCmH2O, 6);
  }
  expect(faster.timing!.expiratoryTimeSeconds).toBeLessThan(before.timing!.expiratoryTimeSeconds);
  expect(faster.measurements.autoPeepCmH2O!.value).toBeGreaterThan(before.measurements.autoPeepCmH2O!.value + 1);
  expect(recovered.measurements.autoPeepCmH2O!.value).toBeLessThan(faster.measurements.autoPeepCmH2O!.value - 1);
  expect(faster.trappedVolumeL).toBeGreaterThan(before.trappedVolumeL!);
  expect(recovered.trappedVolumeL).toBeLessThan(faster.trappedVolumeL!);
  const breaths = faster.waveforms.flowLps;
  const starts = breaths.flatMap((point, index) => point.value > 0 && breaths[index - 1]?.value <= 0
    ? [breaths.slice(Math.max(0, index - 4), index + 1)] : []);
  expect(starts.some((samples) => samples.some(({ value }) => value < -0.03)), JSON.stringify(starts)).toBe(true);
  expect(interpret.run(session, 'pressure').complete).toBe(false);
  expect(interpret.run(session, 'trapping').complete).toBe(true);
});

it('derives driving pressure from paired holds and shows its fall with smaller tidal volume', () => {
  const tutorial = tutorials['driving-pressure'];
  const session = tutorial.start('linear');
  const [baseline, formula, predict, compare, interpret] = tutorial.steps('linear');
  expect(baseline.run(session, 'hold').complete).toBe(true);
  expect(formula.run(session, 'peak').complete).toBe(false);
  expect(formula.run(session, 'total').complete).toBe(true);
  expect(predict.run(session, 'fall').complete).toBe(true);
  expect(compare.run(session, 'reduce').complete).toBe(true);
  const [before, after] = session.evidence.map(({ measurements }) => {
    const { plateauPressureCmH2O, totalPeepCmH2O, drivingPressureCmH2O } = measurements;
    expect(plateauPressureCmH2O!.breathNumber).toBe(totalPeepCmH2O!.breathNumber);
    expect(drivingPressureCmH2O!.value).toBeCloseTo(plateauPressureCmH2O!.value - totalPeepCmH2O!.value, 8);
    return drivingPressureCmH2O!.value;
  });
  expect(after).toBeGreaterThan(0);
  expect(after).toBeLessThan(before - 1);
  expect(interpret.run(session, 'resistance').complete).toBe(false);
  expect(interpret.run(session, 'recoil').complete).toBe(true);
});

it('records the predicted timing changes at fixed inspiratory time and at fixed rate', () => {
  const tutorial = tutorials['breath-timing'];
  const session = tutorial.start('linear');
  const [baseline, predictRate, changeRate, predictInspiration, changeInspiration, interpret] = tutorial.steps('linear');
  expect(baseline.run(session, 'record').complete).toBe(true);
  expect(predictRate.run(session, '1:4').complete).toBe(false);
  expect(predictRate.run(session, '1:2').complete).toBe(true);
  expect(changeRate.run(session, 'increase').complete).toBe(true);
  expect(predictInspiration.run(session, '1:1').complete).toBe(true);
  expect(changeInspiration.run(session, 'lengthen').complete).toBe(true);
  expect(session.evidence.map(({ timing }) => timing?.expiratoryTimeSeconds)).toEqual([4, 2, 1.5]);
  expect(session.evidence.map(({ activeSettings }) => calculateInspiratoryExpiratoryRatio(activeSettings))).toEqual([4, 2, 1]);
  expect(interpret.run(session, 'pressure').complete).toBe(false);
  expect(interpret.run(session, 'shorter').complete).toBe(true);
});
