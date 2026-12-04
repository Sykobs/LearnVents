import { expect, it } from 'vitest';
import { tutorials } from './tutorials';

it('compares valid holds at two flow rates on matched passive VCV breaths', () => {
  const tutorial = tutorials['peak-and-plateau'];
  const session = tutorial.start('linear');
  const [baseline, predict, increase, compare] = tutorial.steps('linear');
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
});

it.each([['leak', 'seal-cuff'], ['obstruction', 'suction']])('verifies the targeted correction for %s', (variant, action) => {
  const tutorial = tutorials['cuff-leak-or-obstruction'];
  const session = tutorial.start(variant);
  const [observe, evidence, inspect, diagnose, intervene] = tutorial.steps(variant);
  expect(observe.run(session, 'record').complete).toBe(true);
  expect(evidence.run(session, variant).complete).toBe(true);
  expect(inspect.run(session, 'inspect').feedback).toContain(variant === 'leak' ? 'Gas escapes' : 'Secretions');
  expect(diagnose.run(session, variant).complete).toBe(true);
  expect(intervene.run(session, action === 'suction' ? 'seal-cuff' : 'suction').complete).toBe(false);
  expect(intervene.run(session, action).complete).toBe(true);
  expect(session.evidence).toHaveLength(2);
  if (variant === 'leak') {
    const { measurements } = session.evidence[0];
    expect(measurements.deliveredMinusExpiredTidalVolumeL!.value).toBeGreaterThan(0.15);
    expect(Math.abs(measurements.endExpiratoryVolumeChangeL!.value)).toBeLessThan(0.01);
  }
});
