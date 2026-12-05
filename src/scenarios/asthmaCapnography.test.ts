import { expect, it } from 'vitest';
import { SimulationEngine } from '../engine/simulationEngine';
import { calculateBreathTiming } from '../engine/volumeControl';
import type { SimulationScenario } from '../domain';
import { createDemonstrator, demonstratorPreset } from './demonstrator';
import { severeAsthmaScenario } from './severeAsthma';

const settings = { ...severeAsthmaScenario.initialSettings, respiratoryRateBpm: 6, tidalVolumeL: 0.4,
  flowPattern: 'square' as const, inspiratoryFlowLps: 0.75 };

function expiration(scenario: SimulationScenario) {
  const engine = new SimulationEngine(scenario, true);
  engine.updateSettings(settings);
  const timing = calculateBreathTiming(settings);
  const breathEnd = 5 * timing.cycleTimeSeconds;
  const expirationStart = breathEnd - timing.cycleTimeSeconds + timing.inspiratoryTimeSeconds;
  engine.start();
  engine.advance(breathEnd - 0.027);

  const { capnographyMmHg, flowLps } = engine.getSnapshot(false).waveforms;
  let expiredVolume = 0;
  const readings = capnographyMmHg.flatMap(({ timeSeconds, value }, index) => {
    if (value === null || timeSeconds < expirationStart) return [];
    const sampleSeconds = timeSeconds - Math.max(expirationStart, capnographyMmHg[index - 1].timeSeconds);
    expiredVolume += Math.max(0, -flowLps[index].value) * sampleSeconds;
    return [{ seconds: timeSeconds - expirationStart, expiredVolume, co2: value }];
  });
  const final = readings.at(-1)!.co2;
  const crossing = (fraction: number) => readings.find((reading) => reading.co2 >= fraction * final)!;
  const valueAtTime = (seconds: number) => readings.find((reading) => reading.seconds >= seconds)!.co2;
  const valueAtVolume = (fraction: number) => readings.find((reading) => reading.expiredVolume >= fraction * expiredVolume)!.co2;
  const riseStart = crossing(0.1);
  const riseEnd = crossing(0.9);
  engine.advance(0.04);
  const endTidal = engine.getSnapshot(false).measurements.endTidalCo2MmHg!.value;
  return { riseSeconds: riseEnd.seconds - riseStart.seconds, riseVolumeL: riseEnd.expiredVolume - riseStart.expiredVolume,
    lateChangeByTime: valueAtTime(8) - valueAtTime(3), lateChangeByVolume: valueAtVolume(0.95) - valueAtVolume(0.8),
    final, endTidal };
}

it('produces a sloped asthma capnogram that flattens when expiratory obstruction is relieved', () => {
  const asthma = expiration(severeAsthmaScenario);
  const relieved = expiration({
    ...severeAsthmaScenario,
    compartments: severeAsthmaScenario.compartments!.map((region) => region.id === 'slow' ? {
      ...region, expiratoryResistanceCmH2OPerLps: 18, nonlinearExpiration: undefined,
    } : region),
  });
  const healthy = expiration(createDemonstrator(demonstratorPreset('healthy'), settings).scenario);
  expect(asthma.riseSeconds).toBeGreaterThan(2);
  expect(asthma.riseVolumeL).toBeGreaterThan(relieved.riseVolumeL + 0.025);
  expect(asthma.lateChangeByTime).toBeGreaterThan(5);
  expect(asthma.lateChangeByVolume).toBeGreaterThan(relieved.lateChangeByVolume + 1);
  expect(relieved.riseSeconds).toBeLessThan(1);
  expect(relieved.lateChangeByTime).toBeLessThan(1);
  expect(healthy.riseSeconds).toBeLessThan(0.2);
  expect(healthy.lateChangeByTime).toBeLessThan(1);
  expect(asthma.final).toBeCloseTo(asthma.endTidal, 1);
});

it('keeps a single phase 0 downstroke at flow reversal in live and captured asthma traces', () => {
  const engine = new SimulationEngine({ ...severeAsthmaScenario, initialSettings: {
    ...settings, respiratoryRateBpm: 12, tidalVolumeL: 0.42, inspiratoryFlowLps: 0.7,
    peepCmH2O: 3, inspiratoryPauseSeconds: 0,
  } }, true);
  engine.start();
  engine.advance(20.2);
  for (const trace of [engine.getSnapshot(false).waveforms, engine.captureWaveforms(19.94, 20.12)]) {
    const samples = trace.capnographyMmHg.flatMap(({ timeSeconds, value }, i) =>
      timeSeconds >= 19.94 && timeSeconds <= 20.12 ? [{ co2: value, flow: trace.flowLps[i].value }] : []);
    const reversal = samples.findIndex(sample => sample.flow > 0);
    expect(reversal).toBeGreaterThan(0);
    for (const sample of samples.slice(0, reversal)) expect(sample.co2).toBeGreaterThan(40);
    for (const sample of samples.slice(reversal)) expect(sample.co2).toBe(0);
  }
});
