import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
const rounded = (value) => Number(value.toFixed(3));
try {
  const { SimulationEngine } = await server.ssrLoadModule('/src/engine/simulationEngine.ts');
  const { cardiacAutoTriggerScenario } = await server.ssrLoadModule('/src/scenarios/cardiacAutoTrigger.ts');
  const scenario = { ...cardiacAutoTriggerScenario, equipmentFaults: { initial: {} } };
  for (const step of [0.01, 0.005]) {
    const engine = new SimulationEngine(scenario, true, step);
    const dynamics = engine.regional.mechanics.dynamics;
    let trials = 0;
    let rejectedTrials = 0;
    const solve = dynamics.solve.bind(dynamics);
    dynamics.solve = (...args) => {
      trials += 1;
      const result = solve(...args);
      if (!result) rejectedTrials += 1;
      return result;
    };

    // Follow the dashboard's publish cadence and include snapshots in frame times.
    engine.start();
    engine.advance(5);
    trials = rejectedTrials = 0;
    const frameTimes = [];
    const maxTries = [];
    let autoTriggers = 0;
    const seen = new Set();
    for (let frame = 0; frame < 1200; frame += 1) {
      const start = performance.now();
      const before = trials;
      engine.advance(1 / 60);
      const snapshot = frame % 6 === 0 ? engine.getSnapshot(false, false)
        : frame % 2 === 0 ? engine.getMonitorSnapshot() : undefined;
      frameTimes.push(performance.now() - start);
      maxTries.push(trials - before);
      for (const event of snapshot?.spontaneousBreathing?.events ?? []) {
        if (event.kind === 'auto-trigger' && event.timeSeconds >= 5 && !seen.has(event.timeSeconds)) {
          autoTriggers += 1;
          seen.add(event.timeSeconds);
        }
      }
    }
    const sorted = frameTimes.toSorted((a, b) => a - b);
    console.log(JSON.stringify({
      stepMs: step * 1000, frames: frameTimes.length, autoTriggers,
      solverTrials: trials, rejectedTrials, maxTrialsPerFrame: Math.max(...maxTries),
      frameMsP95: rounded(sorted[Math.floor(sorted.length * 0.95)]),
      maxFrameMs: rounded(sorted.at(-1)), framesOver16_7Ms: frameTimes.filter((ms) => ms > 1000 / 60).length,
    }));
  }
} finally {
  await server.close();
}
