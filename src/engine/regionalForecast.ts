import type { LungCompartment, VentilatorSettings } from '../domain';
import { ParallelGas, predictRegionalGas } from './parallelGas';
import { predictRegionalMechanics, type RegionalPredictionOptions } from './parallelMechanics';

export interface RegionalForecastRequest {
  regions: readonly LungCompartment[];
  volumes: readonly number[];
  settings: VentilatorSettings;
  options: RegionalPredictionOptions;
  knownMechanics?: ReturnType<typeof predictRegionalMechanics>;
  gas?: ReturnType<ParallelGas['forecastState']>;
}

export type RegionalForecastExecutor = (request: RegionalForecastRequest, signal: AbortSignal) =>
  Promise<ReturnType<typeof runRegionalForecast>>;

export function runRegionalForecast({ regions, volumes, settings, options, knownMechanics, gas }: RegionalForecastRequest) {
  const mechanics = knownMechanics ?? predictRegionalMechanics(regions, volumes, settings, options);
  if (!gas) return { mechanics, gas: null };
  const model = new ParallelGas(regions, gas.configuration, gas.conductance, volumes, gas.systemicCo2MmHg,
    undefined, gas.circuitStoredL);
  model.restoreTransport(gas.transport);
  return { mechanics, gas: predictRegionalGas(model, volumes, settings, mechanics) };
}
