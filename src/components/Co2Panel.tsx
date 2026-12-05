import type { GasExchangeState } from '../domain';
import { CompactTrend } from './CirculationPanel';

export function Co2Trend({ gas, arterial = false }: { gas: GasExchangeState; arterial?: boolean }) {
  const end = Math.max(30, gas.trend.at(-1)?.timeSeconds ?? 0);
  const start = Math.max(0, end - 300);
  const points = gas.trend.filter((point) => point.timeSeconds >= start);
  const low = Math.floor(Math.min(...points.map((point) => point.value)) / 10) * 10;
  const high = Math.max(low + 20, Math.ceil((Math.max(...points.map((point) => point.value)) + 1) / 10) * 10);
  const coordinates = points.map((point) => {
    const x = 240 * (point.timeSeconds - start) / (end - start);
    const y = 47 - 46 * (point.value - low) / (high - low);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  const label = arterial ? 'Modelled PaCO₂ trend' : gas.systemicCo2MmHg === undefined
    ? 'Modelled alveolar CO₂ trend' : 'Modelled systemic CO₂ trend';
  return <section className="co2-trend" aria-label="CO2 trend">
    <CompactTrend label={label} unit="mmHg" value={(gas.systemicCo2MmHg ?? gas.alveolarCo2MmHg).toFixed(1)}
      coordinates={coordinates} stroke="#68d8ec" />
  </section>;
}
