import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { prehistoryFingerprint } from './prehistory-fingerprint.mjs';

// Preserve the ordered tracer profile on a bounded volume grid at restart.
function compactPackets(packets) {
  const bins = 256;
  if (packets.length <= bins) return packets;
  const totalVolume = packets.reduce((sum, packet) => sum + packet.volumeL, 0);
  const totalContent = packets.reduce((sum, packet) => sum + packet.content, 0);
  const binSize = totalVolume / bins;
  const compacted = [];
  let volume = 0;
  let content = 0;
  for (const packet of packets) {
    if (packet.volumeL === 0) continue;
    const concentration = packet.content / packet.volumeL;
    let remaining = packet.volumeL;
    while (remaining > 0) {
      const space = binSize - volume;
      const portion = Math.min(remaining, space);
      volume += portion;
      content += portion * concentration;
      remaining -= portion;
      if (portion === space) {
        compacted.push({ volumeL: volume, content, expiration: -1 });
        volume = content = 0;
      }
    }
  }
  if (volume > 0) compacted.push({ volumeL: volume, content, expiration: -1 });
  assert.ok(Math.abs(compacted.reduce((sum, packet) => sum + packet.volumeL, 0) - totalVolume) < 1e-12);
  assert.ok(Math.abs(compacted.reduce((sum, packet) => sum + packet.content, 0) - totalContent) < 1e-9);
  return compacted;
}

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
try {
  const preload = process.argv[2] === 'preload';
  const { ardsScenario } = await server.ssrLoadModule('/src/scenarios/ards.ts');
  const { preloadSensitivityModel } = await server.ssrLoadModule('/src/scenarios/preloadSensitivity.ts');
  const { RegionalLungModel } = await server.ssrLoadModule('/src/engine/regionalLungModel.ts');
  const scenario = preload ? preloadSensitivityModel : ardsScenario;
  const simulation = new RegionalLungModel({ ...scenario, regionalInitialState: undefined });
  const state = simulation.precondition(preload ? 40 : ardsScenario.ardsAssessment.prehistoryBreaths, scenario.initialSettings, 0.01);
  for (const tracer of [state.airwayCarbon, state.bloodGas.airwayOxygen]) {
    tracer.packets = compactPackets(tracer.packets);
  }
  const file = preload ? 'preload-prehistory.json' : 'ards-prehistory.json';
  fs.writeFileSync(new URL('../src/scenarios/' + file, import.meta.url),
    JSON.stringify({ ...state, fingerprint: prehistoryFingerprint(scenario) }) + '\n');
  console.log(simulation.ardsMeasurements(state.deliveredVolumeL, state.plateauCmH2O));
} finally {
  await server.close();
}
