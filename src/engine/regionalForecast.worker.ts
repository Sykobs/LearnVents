import { runRegionalForecast, type RegionalForecastRequest } from './regionalForecast';

self.onmessage = ({ data }: MessageEvent<RegionalForecastRequest>) => {
  self.postMessage(runRegionalForecast(data));
};
