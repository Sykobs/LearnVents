import { writeFile } from 'node:fs/promises';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, appType: 'custom',
  server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const { SimulationEngine } = await server.ssrLoadModule('/src/engine/simulationEngine.ts');
  const { ardsScenario } = await server.ssrLoadModule('/src/scenarios/ards.ts');
  const engine = new SimulationEngine(ardsScenario, true);
  engine.updateSettings({ tidalVolumeL: 0.38, respiratoryRateBpm: 18, peepCmH2O: 10 });
  engine.start();
  engine.advance(60);
  const { pressureCmH2O, flowLps, lungVolumeL } = engine.getMonitorSnapshot().waveforms;
  const durationSeconds = 60 / 18;
  const start = pressureCmH2O.at(-1).timeSeconds - durationSeconds;
  const first = pressureCmH2O.findIndex(({ timeSeconds }) => timeSeconds >= start);
  const data = pressureCmH2O.slice(first).flatMap(({ timeSeconds, value }, index, points) => {
    if (index % 2 !== 0 && index !== points.length - 1) return [];
    return [[timeSeconds - start, value, flowLps[first + index].value * 60, lungVolumeL[first + index].value * 1000]
      .map((sample) => Number(sample.toFixed(3)))];
  });
  if (first < 0 || data.length < 100) throw new Error('ARDS waveform capture is incomplete.');
  await writeFile(new URL('../src/assets/home-ards-waveforms.json', import.meta.url),
    JSON.stringify({ durationSeconds, samples: data }) + '\n');
} finally {
  await server.close();
}
