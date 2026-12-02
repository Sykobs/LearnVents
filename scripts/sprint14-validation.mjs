import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
const round = (value) => Number(value.toFixed(3));
try {
  const { SimulationEngine } = await server.ssrLoadModule('/src/engine/simulationEngine.ts');
  const { dyssynchronyPresets } = await server.ssrLoadModule('/src/scenarios/dyssynchrony.ts');
  for (const { label, scenario } of dyssynchronyPresets) {
    for (const step of [0.01, 0.005]) {
      const engine = new SimulationEngine({ ...scenario, equipmentFaults: { initial: {} } }, true, step);
      const dynamics = engine.regional.mechanics.dynamics;
      const solve = dynamics.solve.bind(dynamics);
      let trials = 0;
      let retries = 0;
      dynamics.solve = (...args) => {
        trials += 1;
        const result = solve(...args);
        if (!result) retries += 1;
        return result;
      };
      engine.start();
      engine.advance(5);
      trials = retries = 0;
      let maxTrialsPerFrame = 0;
      const frames = [];
      for (let frame = 0; frame < 1200; frame++) {
        const start = performance.now();
        const before = trials;
        engine.advance(1 / 60);
        if (frame % 6 === 0) engine.getSnapshot(false, false);
        else if (frame % 2 === 0) engine.getMonitorSnapshot();
        frames.push(performance.now() - start);
        maxTrialsPerFrame = Math.max(maxTrialsPerFrame, trials - before);
      }
      frames.sort((a, b) => a - b);
      console.log(JSON.stringify({
        preset: label, stepMs: 1000 * step, trials, retries, maxTrialsPerFrame,
        p95Ms: round(frames[1139]), maxMs: round(frames.at(-1)),
        overFrameBudget: frames.filter((time) => time > 1000 / 60).length,
      }));
    }
  }
} finally {
  await server.close();
}
