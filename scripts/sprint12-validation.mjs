import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
try {
  const { SimulationEngine } = await server.ssrLoadModule('/src/engine/simulationEngine.ts');
  const { ardsScenario } = await server.ssrLoadModule('/src/scenarios/ards.ts');
  const vcv = { tidalVolumeL: 0.34, peepCmH2O: 10, fio2Percent: 70 };
  const pcv = { peepCmH2O: 12, fio2Percent: 55, ventilation: {
    mode: 'PCV', pressureAbovePeepCmH2O: 14, inspiratoryTimeSeconds: 0.8, pressureRiseTimeSeconds: 0.12,
  } };
  const live = (engine) => engine.getSnapshot(false, false);
  function summary(state) {
    const gas = state.oxygenation.arterial;
    return {
      seconds: state.simulationTimeSeconds, vtMl: 1000 * state.measurements.deliveredTidalVolumeL.value,
      plateau: state.measurements.plateauPressureCmH2O?.value,
      pip: state.measurements.peakInspiratoryPressureCmH2O?.value, paO2: gas.paO2MmHg, paCo2: gas.paCo2MmHg,
      pf: gas.paO2MmHg / (state.activeSettings.fio2Percent / 100), pH: gas.pH, spo2: state.oxygenation.spO2Percent,
      map: state.cardiovascular.meanArterialPressureMmHg, output: state.cardiovascular.cardiacOutputLpm,
      delivery: state.oxygenation.oxygenDeliveryMlPerMinute, recruitment: state.cardiovascular.regions[1].recruitedFraction,
    };
  }
  const round = (entry) => Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== undefined)
    .map(([key, value]) => [key, Math.round(value * 1000) / 1000]));
  const report = (label, data) => console.log(label, JSON.stringify(round(data)));
  const ready = new SimulationEngine(ardsScenario);
  const baseline = summary(live(ready));
  report('Baseline', baseline);
  assert.ok(baseline.pf >= 100 && baseline.pf <= 120 && baseline.vtMl < 530 && baseline.map >= 75 && baseline.map <= 90);

  ready.start();
  ready.advance(60);
  const assessed = live(ready);
  assert.equal(assessed.status, 'running');
  assert.ok(assessed.equipmentAlarms.filter(({ kind }) => kind === 'pressure-limit').length > 3);
  assert.equal(assessed.ardsAssessment.unsafeSeconds['driving-pressure'], 0);
  assert.equal(assessed.ardsAssessment.unsafeSeconds['plateau-pressure'], 0);
  ready.advance(29.99);
  const counting = live(ready);
  assert.equal(counting.status, 'running');
  assert.ok(counting.ardsAssessment.unsafeSeconds['driving-pressure'] > 29.98);
  assert.ok(counting.ardsAssessment.unsafeSeconds['plateau-pressure'] > 29.98);
  ready.advance(0.01);
  const sustained = live(ready);
  assert.equal(sustained.status, 'failed');
  assert.equal(sustained.error.cause, 'driving-pressure');
  assert.ok(Math.abs(sustained.error.timeSeconds - 90) < 1e-5);
  report('Unchanged starting VCV', { firstCutoff: assessed.equipmentAlarms.find(({ kind }) => kind === 'pressure-limit').timeSeconds,
    peak: assessed.measurements.peakInspiratoryPressureCmH2O.value, failureAt: sustained.error.timeSeconds, driving: sustained.error.value });

  for (const [name, changes] of [['VCV', vcv], ['PCV', pcv]]) {
    const results = [];
    for (const step of [0.01, 0.005]) {
      const engine = new SimulationEngine(ardsScenario, false, step);
      const original = engine.gasConservation();
      const volume = live(engine).cardiovascular.totalBloodVolumeL;
      engine.updateSettings(changes);
      engine.start();
      engine.advance(82);
      const arterial = engine.drawArterialBloodGas();
      assert.ok(arterial.result.pH >= 7.25);
      engine.requestInspiratoryHold();
      engine.advance(75);
      const final = live(engine);
      assert.equal(final.status, 'completed', JSON.stringify({ name, step, final: summary(final), objectives: final.ardsAssessment }));
      assert.ok(Math.abs(final.cardiovascular.totalBloodVolumeL - volume) < 1e-10);
      const remainder = engine.gasConservation();
      for (const tracer of ['oxygen', 'carbon']) assert.ok(Math.abs(remainder[tracer] - original[tracer]) < 1e-6);
      report(name + ' confirming ABG ' + step * 1000 + ' ms', arterial.result);
      const row = summary(final);
      report(name + ' ' + step * 1000 + ' ms', row);
      results.push(row);
    }
    for (const [field, tolerance] of Object.entries({ seconds: 5.5, vtMl: 15, plateau: 2, paO2: 4, pH: 0.025, map: 4, output: 0.45, delivery: 70 })) {
      assert.ok(Math.abs(results[0][field] - results[1][field]) <= tolerance, name + ' ' + field + ' refinement');
    }
  }

  const comparisons = [];
  for (const [name, peepCmH2O, fio2Percent] of [['Low PEEP', 6, 50], ['FiO₂ only', 6, 75], ['Moderate PEEP', 10, 50], ['Higher PEEP', 17, 50]]) {
    const engine = new SimulationEngine(ardsScenario, true);
    engine.updateSettings({ tidalVolumeL: 0.34, peepCmH2O, fio2Percent });
    engine.start();
    engine.advance(120);
    const snapshot = live(engine);
    assert.equal(snapshot.status, 'running');
    const values = summary(snapshot);
    report(name, values);
    comparisons.push(values);
  }
  const [low, oxygen, moderate, high] = comparisons;
  assert.ok(oxygen.paO2 > low.paO2 && Math.abs(oxygen.recruitment - low.recruitment) < 1e-8);
  assert.ok(moderate.paO2 > low.paO2 && moderate.recruitment > low.recruitment + 0.25);
  assert.ok(high.paO2 > moderate.paO2 && high.output < moderate.output && high.delivery < moderate.delivery);
  assert.ok(Math.abs(high.vtMl - moderate.vtMl) / moderate.vtMl < 0.05);
} finally {
  await server.close();
}
