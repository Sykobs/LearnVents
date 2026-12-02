import type { RegionalForecastExecutor } from '../engine/regionalForecast';

export const runForecastInWorker: RegionalForecastExecutor = (request, signal) => new Promise((resolve, reject) => {
  const worker = new Worker(new URL('../engine/regionalForecast.worker.ts', import.meta.url), { type: 'module' });
  const finish = () => {
    worker.terminate();
    signal.removeEventListener('abort', cancel);
  };
  const cancel = () => {
    finish();
    reject(signal.reason);
  };
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) return cancel();
  worker.onmessage = ({ data }) => {
    finish();
    resolve(data);
  };
  worker.onerror = worker.onmessageerror = () => {
    finish();
    reject(new Error('The forecast worker could not calculate this configuration.'));
  };
  try {
    worker.postMessage(request);
  } catch (error) {
    finish();
    reject(error);
  }
});
