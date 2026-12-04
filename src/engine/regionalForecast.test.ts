import { expect, it } from 'vitest';
import { severeAsthmaScenario } from '../scenarios/severeAsthma';
import { predictRegionalMechanics } from './parallelMechanics';
import { runRegionalForecast, type RegionalForecastExecutor } from './regionalForecast';
import { initialMechanicsInput } from './regionalLungModel';
import { SimulationEngine } from './simulationEngine';

it('reproduces the Severe Asthma checkpoint with the current solver', () => {
  const { regions, equilibrium, settings, options, key } = initialMechanicsInput(severeAsthmaScenario);
  expect(severeAsthmaScenario.periodicMechanicsCheckpoint).toEqual({
    key, prediction: predictRegionalMechanics(regions, equilibrium, settings, options),
  });
});

it('keeps simulating during a forecast, rejects superseded results and scores the current settings', async () => {
  const engine = new SimulationEngine(severeAsthmaScenario);
  const jobs: Array<{
    request: Parameters<RegionalForecastExecutor>[0];
    signal: AbortSignal;
    finish: (result: ReturnType<typeof runRegionalForecast>) => void;
  }> = [];
  engine.setForecastExecutor((request, signal) => new Promise((finish) => {
    jobs.push({ request: structuredClone(request), signal, finish });
  }));
  const strategy = {
    tidalVolumeL: 0.48, respiratoryRateBpm: 10, inspiratoryFlowLps: 4 / 3, flowPattern: 'full-ramp' as const,
  };
  engine.start();
  expect(jobs).toHaveLength(1);
  engine.updateSettings(strategy);
  engine.advance(11);
  const waiting = engine.getSnapshot(false);
  expect(waiting.simulationTimeSeconds).toBe(11);
  expect(waiting.completionBlockers).toContain('forecast-pending');
  expect(waiting.autoPeepSafety.successConditionActive).toBe(false);
  expect(jobs).toHaveLength(2);
  expect(jobs[0].signal.aborted).toBe(true);
  expect(jobs[1].request.settings).toMatchObject(strategy);

  const forecast = runRegionalForecast(jobs[1].request);
  expect(forecast.mechanics.converged).toBe(true);
  expect(forecast.gas?.converged).toBe(true);
  jobs[0].finish(forecast);
  await Promise.resolve();
  engine.advance(6);
  expect(engine.getSnapshot(false).completionBlockers).toContain('forecast-pending');

  jobs[1].finish(forecast);
  await Promise.resolve();
  engine.advance(35);
  const result = engine.getSnapshot(false);
  expect(result.status).toBe('completed');
  expect(result.success?.settingsAtSuccess).toMatchObject(strategy);
}, 15_000);

it('shares the shipped checkpoint with a sandbox that explicitly disables compensation', () => {
  const sandbox = { ...severeAsthmaScenario, complianceCompensationMaxFlowLps: 0 };
  expect(initialMechanicsInput(sandbox).key).toBe(severeAsthmaScenario.periodicMechanicsCheckpoint?.key);
});

it('aborts an in-flight forecast on retry and starts a fresh job', () => {
  const engine = new SimulationEngine(severeAsthmaScenario);
  const signals: AbortSignal[] = [];
  engine.setForecastExecutor((_request, signal) => new Promise(() => { signals.push(signal); }));
  engine.start();
  engine.reset();
  expect(signals[0].aborted).toBe(true);
  expect(engine.status).toBe('ready');
  engine.start();
  expect(signals[1].aborted).toBe(false);
  engine.setForecastExecutor();
  expect(signals[1].aborted).toBe(true);
});
