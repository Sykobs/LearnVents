import { expect, it } from 'vitest';
import { SimulationFrameClock } from './simulationFrameClock';

it('paces normal frames, bounds delayed frames and discards hidden elapsed time', () => {
  const clock = new SimulationFrameClock();
  expect(clock.takeElapsedSeconds(1000)).toBe(0);
  expect(clock.takeElapsedSeconds(1016)).toBe(0.016);

  let elapsed = clock.takeElapsedSeconds(6016);
  expect(elapsed).toBe(0.03);
  for (let frame = 0; frame < 9; frame++) elapsed += clock.takeElapsedSeconds(6016);
  expect(elapsed).toBeCloseTo(0.25, 12);

  clock.takeElapsedSeconds(7016);
  clock.reset();
  expect(clock.takeElapsedSeconds(30000)).toBe(0);
  expect(clock.takeElapsedSeconds(30016)).toBe(0.016);
});

it.each([20, 30, 60])('keeps simulated time aligned during sustained %s fps playback', (fps) => {
  const clock = new SimulationFrameClock();
  let simulated = 0;
  for (let frame = 0; frame <= fps * 10; frame++) simulated += clock.takeElapsedSeconds(frame * (1000 / fps));
  expect(simulated).toBeCloseTo(10, 8);
});
