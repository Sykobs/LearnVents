import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
try {
  const { severeAsthmaScenario } = await server.ssrLoadModule('/src/scenarios/severeAsthma.ts');
  const { initialMechanicsInput } = await server.ssrLoadModule('/src/engine/regionalLungModel.ts');
  const { predictRegionalMechanics } = await server.ssrLoadModule('/src/engine/parallelMechanics.ts');
  const { key, regions, equilibrium, settings, options } = initialMechanicsInput(severeAsthmaScenario);
  const prediction = predictRegionalMechanics(regions, equilibrium, settings, options);
  assert.ok(prediction.converged, 'The initial mechanics must converge.');
  const checkpoint = JSON.stringify({ key, prediction }, (_, value) => {
    if (typeof value === 'number') assert.ok(Number.isFinite(value), 'Checkpoint values must be finite.');
    return value;
  }, 2);
  writeFileSync(new URL('../src/scenarios/asthma-checkpoint.json', import.meta.url), checkpoint + '\n');
} finally {
  await server.close();
}
