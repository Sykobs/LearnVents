import { describe, expect, it } from 'vitest';
import { regressionScenario } from './testFixtures';
import {
  calculateBreathTiming,
  validateVentilatorSettings,
  volumeAfterConstantFlow,
} from './volumeControl';

describe('volume-control timing and validation', () => {
  it('delivers constant-flow volume linearly', () => {
    expect(volumeAfterConstantFlow(0.12, 1, 0.1)).toBeCloseTo(0.22, 10);
  });

  it('rejects non-positive expiratory time', () => {
    const settings = { ...regressionScenario.initialSettings, respiratoryRateBpm: 200 };
    expect(validateVentilatorSettings(settings)).toMatch(/no time for expiration/i);
    expect(() => calculateBreathTiming(settings)).toThrow(/no time for expiration/i);
  });

  it('rejects non-finite and physically invalid control values', () => {
    expect(validateVentilatorSettings({ ...regressionScenario.initialSettings, tidalVolumeL: Number.NaN }))
      .toMatch(/finite numbers/i);
    expect(validateVentilatorSettings({ ...regressionScenario.initialSettings, inspiratoryFlowLps: 0 }))
      .toMatch(/flow must be greater than zero/i);
    expect(validateVentilatorSettings({ ...regressionScenario.initialSettings, fio2Percent: 101 }))
      .toMatch(/FiO₂/i);
  });
});
