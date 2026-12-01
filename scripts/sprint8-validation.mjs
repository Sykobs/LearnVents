import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'vite';

const mode = process.argv[2] ?? 'vcv';
const thoracic = process.argv[3] === 'thoracic';
if (!['vcv', 'pcv', 'legacy', 'refinement'].includes(mode)) throw Error('Choose vcv, pcv, legacy, or refinement.');
const baseline = JSON.parse(await readFile(new URL('../docs/sprint-8-baseline.json', import.meta.url)));
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
try {
  const { severeAsthmaScenario, sprint7SevereAsthmaScenario } = await server.ssrLoadModule('/src/scenarios/severeAsthma.ts');
  const { sprint8SevereAsthmaScenario } = await server.ssrLoadModule('/src/scenarios/archive/sprint8SevereAsthma.ts');
  const { SimulationEngine } = await server.ssrLoadModule('/src/engine/simulationEngine.ts');
  const { RegionalLungModel } = await server.ssrLoadModule('/src/engine/regionalLungModel.ts');
  const { predictRegionalMechanics } = await server.ssrLoadModule('/src/engine/parallelMechanics.ts');
  const { predictRegionalGas } = await server.ssrLoadModule('/src/engine/parallelGas.ts');
  const scenario = mode === 'legacy' ? sprint7SevereAsthmaScenario : thoracic ? severeAsthmaScenario : sprint8SevereAsthmaScenario;
  const model = new RegionalLungModel(scenario);
  const initial = scenario.initialSettings;
  const { compartments } = scenario;
  if (mode === 'refinement') {
    const cases = [
      ['default VCV', initial, scenario.ventilatorEquipment],
      ['qualifying PCV', { ...initial, respiratoryRateBpm: 9, ventilation: {
        mode: 'PCV', pressureAbovePeepCmH2O: 24, inspiratoryTimeSeconds: 0.85, pressureRiseTimeSeconds: 0.15,
      } }, scenario.ventilatorEquipment],
      ['VCV with cutoff', { ...initial, highPressureAlarmCmH2O: 20, inspiratoryPressureCutoffCmH2O: 24 }, scenario.ventilatorEquipment],
    ];
    const table = [];
    for (const [name, settings, equipment] of cases) {
      for (const stepSeconds of [0.02, 0.01, 0.005]) {
        const mechanics = predictRegionalMechanics(compartments, model.initialVolumes, settings, {
          stepSeconds, thoracicMechanics: scenario.thoracicMechanics, circuitResistanceCmH2OPerLps: scenario.expiratoryCircuitResistanceCmH2OPerLps,
          circuitComplianceLPerCmH2O: scenario.circuitComplianceLPerCmH2O, initialState: model.mechanics.dynamics.state(), equipment,
        });
        const gas = predictRegionalGas(model.gas, model.initialVolumes, settings, mechanics, { stepSeconds });
        table.push({ name, stepSeconds, patientVtMl: 1000 * mechanics.patientTidalVolumeL, pip: mechanics.pipCmH2O,
          autoPeep: mechanics.autoPeepCmH2O, cutoff: mechanics.pressureLimited,
          peakCo2: gas.converged ? gas.maxSystemicCo2MmHg : gas.unavailableReason });
      }
    }
    console.table(table);
    const convergence = [];
    const candidates = [
      [8, 9, 10, 11].map((respiratoryRateBpm) =>
        ({ respiratoryRateBpm, tidalVolumeL: 0.36, inspiratoryFlowLps: 1, flowPattern: 'square' })),
      [8, 9, 10, 11].flatMap((respiratoryRateBpm) => [18, 21, 24].flatMap((pressureAbovePeepCmH2O) =>
        [0.65, 0.85, 1.05, 1.25].map((inspiratoryTimeSeconds) => ({ respiratoryRateBpm, ventilation: {
          mode: 'PCV', pressureAbovePeepCmH2O, inspiratoryTimeSeconds, pressureRiseTimeSeconds: 0.15,
        } })))),
    ];
    for (const group of candidates) {
      for (const change of group) {
        const settings = { ...initial, ...change };
        const mechanics = model.forecastMechanics(settings);
        if (!mechanics.converged || mechanics.autoPeepCmH2O > 5 ||
            mechanics.plateauCmH2O >= 30 || mechanics.patientTidalVolumeL < 0.24 || mechanics.patientTidalVolumeL > 0.48 ||
            (scenario.autoPeepSafetyRules.enforceRegionalDistension !== false &&
              (model.regionalWorsening(mechanics.endExpiratoryVolumesL) > scenario.autoPeepSafetyRules.measurementToleranceCmH2O ||
                model.regionalOverdistension(mechanics.endInspiratoryVolumesL) > scenario.autoPeepSafetyRules.measurementToleranceCmH2O))) continue;
        const gas = predictRegionalGas(model.gas, model.initialVolumes, settings, mechanics);
        if (gas.unavailableReason !== 'not-yet-converged') continue;
        const extended = predictRegionalGas(model.gas, model.initialVolumes, settings, mechanics, { maximumSeconds: 10_800 });
        const describe = (forecast) => ({ seconds: forecast.simulatedSeconds, converged: forecast.converged,
          lastPeakMmHg: forecast.maxSystemicCo2MmHg, residuals: forecast.convergenceResiduals });
        convergence.push({ settings, standard: describe(gas), extended: describe(extended) });
        break;
      }
    }
    console.log(JSON.stringify(convergence));
    const report = { refinement: table, extendedConvergence: convergence };
    await writeFile(new URL(`../docs/sprint-${thoracic ? '9.1' : 8}-refinement.json`, import.meta.url), JSON.stringify(report, null, 2) + '\n');
  } else {
    const rules = scenario.autoPeepSafetyRules;
    const limit = scenario.gasExchange.completion;
    const cases = mode === 'pcv' ? [9, 12, 15, 18, 21, 24].flatMap((pressureAbovePeepCmH2O) =>
      [0.45, 0.65, 0.85, 1.05, 1.25].flatMap((inspiratoryTimeSeconds) =>
        [0.05, 0.15, 0.25, 0.4].map((pressureRiseTimeSeconds) =>
          ({ ventilation: { mode: 'PCV', pressureAbovePeepCmH2O, inspiratoryTimeSeconds, pressureRiseTimeSeconds } }))))
      : baseline.sweep.tidalVolumes.flatMap((tidalVolumeL) =>
        baseline.sweep.peakFlowsLpm.flatMap((flow) => baseline.sweep.patterns.map((flowPattern) =>
          ({ tidalVolumeL, inspiratoryFlowLps: flow / 60, flowPattern }))));
    const counts = { tested: 0, mechanicsConverged: 0, mechanicallyEligible: 0, gasConverged: 0, eligible: 0,
      cutoff: 0, unavailable: {}, byPattern: {} };
    const eligible = [];
    const unavailable = (cause) => { counts.unavailable[cause] = (counts.unavailable[cause] ?? 0) + 1; };
    for (const respiratoryRateBpm of baseline.sweep.rates) {
      for (const change of cases) {
        const settings = { ...initial, ...change, respiratoryRateBpm };
        counts.tested++;
        const p = predictRegionalMechanics(compartments, model.initialVolumes, settings, {
          stepSeconds: 0.02, thoracicMechanics: scenario.thoracicMechanics, circuitResistanceCmH2OPerLps: scenario.expiratoryCircuitResistanceCmH2OPerLps,
          circuitComplianceLPerCmH2O: scenario.circuitComplianceLPerCmH2O,
          equipment: scenario.ventilatorEquipment, initialState: model.mechanics.dynamics.state(),
        });
        if (!p.converged) {
          unavailable(p.numericalFailure ? 'mechanics-numerical-failure' : 'mechanics-budget');
          continue;
        }
        counts.mechanicsConverged++;
        if (p.pressureLimited) counts.cutoff++;
        if (p.autoPeepCmH2O > rules.successAutoPeepThresholdCmH2O || p.plateauCmH2O >= rules.terminalPplatCmH2O ||
            (rules.enforceRegionalDistension !== false &&
              (model.regionalWorsening(p.endExpiratoryVolumesL, p.dynamicState?.aeration,
              p.regionalAutoPeepCmH2O.map((value) => value + settings.peepCmH2O), p.totalPeepCmH2O) > rules.measurementToleranceCmH2O ||
            model.regionalOverdistension(p.endInspiratoryVolumesL, p.inspiratoryAeration,
              p.regionalEndInspiratoryTranspulmonaryCmH2O) > rules.measurementToleranceCmH2O)) ||
            p.patientTidalVolumeL < limit.minimumTidalVolumeL || p.patientTidalVolumeL > limit.maximumTidalVolumeL) continue;
        counts.mechanicallyEligible++;
        const g = predictRegionalGas(model.gas, model.initialVolumes, settings, p);
        if (!g.converged) {
          unavailable(g.unavailableReason);
          continue;
        }
        counts.gasConverged++;
        if (g.maxSystemicCo2MmHg > limit.maximumCo2MmHg || g.effectiveVentilationLpm < limit.minimumAlveolarVentilationLpm) continue;
        counts.eligible++;
        const key = mode === 'pcv' ? 'PCV' : settings.flowPattern;
        counts.byPattern[key] = (counts.byPattern[key] ?? 0) + 1;
        eligible.push({ change: { ...change, respiratoryRateBpm }, key, autoPeep: p.autoPeepCmH2O,
          patientVt: p.patientTidalVolumeL, predictedCo2: g.maxSystemicCo2MmHg, pressureLimited: p.pressureLimited });
      }
      console.log(mode, respiratoryRateBpm, JSON.stringify(counts));
    }
    const live = [];
    for (const key of Object.keys(counts.byPattern)) {
      const candidates = eligible.filter((item) => item.key === key).sort((a, b) => a.predictedCo2 - b.predictedCo2);
      for (const item of candidates.slice(0, 18)) {
        const engine = new SimulationEngine(scenario);
        engine.start();
        engine.updateSettings(item.change);
        engine.advance(120);
        const result = engine.getSnapshot(false);
        if (result.status !== 'completed') continue;
        live.push({ ...item, timeSeconds: result.simulationTimeSeconds, actualAutoPeep: result.success.autoPeepCmH2O,
          actualVt: result.measurements.deliveredTidalVolumeL?.value });
        if (mode !== 'pcv' || live.length >= 3) break;
      }
    }
    const result = { mode, counts, live };
    console.log(JSON.stringify(result));
    if (mode === 'legacy' && (counts.eligible !== baseline.sweep.eligible || counts.mechanicallyEligible !== baseline.sweep.mechanicallyEligible)) {
      throw Error('The zero-feature sweep no longer matches the recorded baseline.');
    }
    if (mode !== 'legacy') await writeFile(new URL(`../docs/sprint-${thoracic ? '9.1' : 8}-${mode}-validation.json`, import.meta.url), JSON.stringify(result, null, 2) + '\n');
  }
} finally {
  await server.close();
}
