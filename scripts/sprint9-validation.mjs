import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'vite';

const stage = process.argv[2] ?? 'current';
if (!['baseline', 'current', 'strategies', 'fixtures'].includes(stage)) throw Error('Choose baseline, current, strategies, or fixtures.');
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
try {
  const { severeAsthmaScenario } = await server.ssrLoadModule('/src/scenarios/severeAsthma.ts');
  const { sprint8SevereAsthmaScenario } = await server.ssrLoadModule('/src/scenarios/archive/sprint8SevereAsthma.ts');
  const scenario = stage === 'baseline' ? sprint8SevereAsthmaScenario : severeAsthmaScenario;
  const { SimulationEngine } = await server.ssrLoadModule('/src/engine/simulationEngine.ts');
  if (stage === 'fixtures') {
    const { thoracicFixtures } = await server.ssrLoadModule('/src/scenarios/thoracicFixtures.ts');
    const { RegionalLungModel } = await server.ssrLoadModule('/src/engine/regionalLungModel.ts');
    const report = [];
    for (const fixture of Object.values(thoracicFixtures)) {
      const model = new RegionalLungModel(fixture);
      const settings = fixture.initialSettings;
      const mechanics = model.forecastMechanics(settings);
      const engine = new SimulationEngine(fixture, true);
      engine.start();
      engine.advance(10);
      const live = engine.getSnapshot(false);
      report.push({
        fixture: fixture.id, referenceCrsLPerCmH2O: model.mechanics.referenceComplianceLPerCmH2O,
        initialCommunicatingHoldCmH2O: model.mechanics.circuitPatientEquilibriumCmH2O(),
        initialHypotheticalAllPatentCmH2O: model.mechanics.equilibratedPressure(model.initialVolumes, true),
        forecast: { converged: mechanics.converged, simulatedSeconds: mechanics.simulatedSeconds,
          numericalFailure: mechanics.numericalFailure, aeration: mechanics.dynamicState?.aeration?.map(({ fraction, closed }) => ({ fraction, closed })) },
        live: live.regions?.map(({ id, elasticPressureCmH2O, alveolarPressureCmH2O, flowLps, aeration }) =>
          ({ id, elasticPressureCmH2O, alveolarPressureCmH2O, flowLps, aeration })),
      });
    }
    await writeFile(new URL('../docs/sprint-9.1-fixtures.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');
    console.log(report.map(({ fixture, forecast, ...summary }) => ({ fixture, forecast, ...summary })));
  } else if (stage === 'strategies') {
    const { RegionalLungModel } = await server.ssrLoadModule('/src/engine/regionalLungModel.ts');
    const model = new RegionalLungModel(scenario);
    const validations = [];
    const archived = JSON.parse(await readFile(new URL('../docs/sprint-9-strategies.json', import.meta.url)));
    for (const mode of ['vcv', 'pcv']) {
      const sprint9 = JSON.parse(await readFile(new URL(`../docs/sprint-9-${mode}-validation.json`, import.meta.url)));
      const changes = new Map(archived.filter((item) => item.mode === mode).map(({ change, status }) =>
        [JSON.stringify(change), { change, previousStatus: status }]));
      for (const { change } of sprint9.live) changes.set(JSON.stringify(change), { change, previousStatus: 'completed' });
      for (const { change, previousStatus } of changes.values()) {
        const settings = { ...scenario.initialSettings, ...change };
        const forecast = model.forecastMechanics(settings);
        const gas = model.forecastVentilation(settings);
        const engine = new SimulationEngine(scenario);
        engine.start();
        engine.updateSettings(change);
        engine.advance(120);
        const result = engine.getSnapshot(false);
        const validation = { mode, change, previousStatus, status: result.status, timeSeconds: result.simulationTimeSeconds,
          forecastAutoPeep: forecast.autoPeepCmH2O, plateau: forecast.plateauCmH2O, forecastVt: forecast.patientTidalVolumeL,
          gas: gas?.converged ? gas.maxSystemicCo2MmHg : gas?.unavailableReason, actualAutoPeep: result.autoPeepSafety.lastEndExpiratoryAutoPeepCmH2O,
          blockers: result.completionBlockers, error: result.error,
          regionalOverdistension: result.autoPeepSafety.regionalOverdistensionCmH2O };
        console.log(validation);
        validations.push(validation);
      }
    }
    await writeFile(new URL('../docs/sprint-9.1-strategies.json', import.meta.url), JSON.stringify(validations, null, 2) + '\n');
  } else {
    const cases = [
      ['VCV', scenario.initialSettings],
      ['PCV', { ...scenario.initialSettings, respiratoryRateBpm: 9, ventilation: {
        mode: 'PCV', pressureAbovePeepCmH2O: 24, inspiratoryTimeSeconds: 0.85, pressureRiseTimeSeconds: 0.15,
      } }],
    ];
    const report = cases.map(([mode, initialSettings]) => {
      const engine = new SimulationEngine({ ...scenario, initialSettings }, true);
      const initial = engine.getSnapshot(false);
      engine.start();
      engine.advance(10);
      const live = engine.getSnapshot(false);
      const waveforms = Object.fromEntries(Object.entries(live.waveforms).map(([name, points]) => [name,
        points.filter((_, index) => index % 10 === 0 || index === points.length - 1)
          .map(({ timeSeconds, value }) => [Number(timeSeconds.toFixed(4)), value === null ? null : Number(value.toFixed(4))])]));
      return { mode, initialSettings, initialAutoPeep: initial.autoPeepSafety.autoPeepCmH2O,
        initialRegions: initial.regions, measurements: live.measurements, waveforms };
    });
    await writeFile(new URL(`../docs/sprint-9.1-${stage}.json`, import.meta.url), JSON.stringify(report, null, 2) + '\n');
    console.log(report.map(({ mode, initialAutoPeep, measurements }) => ({
      mode, initialAutoPeep, pip: measurements.peakInspiratoryPressureCmH2O,
      etCo2: measurements.endTidalCo2MmHg,
    })));
  }
} finally {
  await server.close();
}
