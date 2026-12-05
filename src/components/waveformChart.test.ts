import { describe, expect, it } from 'vitest';
import { traceValueAt } from './waveformChart';

describe('waveform cursor values', () => {
  const points = [
    { timeSeconds: 1, value: 0 },
    { timeSeconds: 2, value: 1 },
    { timeSeconds: 3, value: 2 },
    { timeSeconds: 4, value: null },
    { timeSeconds: 5, value: 3 },
  ];
  const identity = (value: number) => value;

  it('interpolates in display units and keeps the sampled endpoints', () => {
    const litresPerMinute = (value: number) => value * 60;
    expect(traceValueAt(points, 1.5, litresPerMinute)).toBe(30);
    expect(traceValueAt(points, 5, litresPerMinute)).toBe(180);
  });

  it('follows steps on capnography and setting traces', () => {
    expect(traceValueAt(points, 1.5, identity, 'zero-step')).toBe(0);
    expect(traceValueAt(points, 2.5, identity, 'zero-step')).toBe(1.5);
    expect(traceValueAt(points, 2.5, identity, 'step')).toBe(1);
    expect(traceValueAt(points, 2, identity, 'step')).toBe(1);
  });

  it('leaves blank regions and signal gaps unmeasured', () => {
    for (const time of [0, 3.5, 4, 4.5, 6]) {
      expect(traceValueAt(points, time, identity)).toBeNull();
    }
  });
});
