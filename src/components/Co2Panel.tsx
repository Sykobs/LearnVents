import type { GasExchangeState } from '../domain';

export function Co2Trend({ gas, arterial = false }: { gas: GasExchangeState; arterial?: boolean }) {
  const end = Math.max(30, gas.trend.at(-1)?.timeSeconds ?? 0);
  const start = Math.max(0, end - 300);
  const points = gas.trend.filter((point) => point.timeSeconds >= start);
  const low = Math.floor(Math.min(...points.map((point) => point.value)) / 10) * 10;
  const high = Math.max(low + 20, Math.ceil((Math.max(...points.map((point) => point.value)) + 1) / 10) * 10);
  const coordinates = points.map((point) => {
    const x = 600 * (point.timeSeconds - start) / (end - start);
    const y = 110 - 110 * (point.value - low) / (high - low);
    return `${x.toFixed(2)} ${y.toFixed(2)}`;
  });
  const path = coordinates.length ? `M ${coordinates.join(' L ')}` : '';
  return (
    <section className="waveforms-panel co2-trend" aria-label="CO₂ trend">
      <div className="section-heading wave-heading">
        <h2>CO₂ trend</h2>
        <div className="co2-trend-value">{arterial ? 'Modelled PaCO₂' : gas.systemicCo2MmHg === undefined ? 'Modelled alveolar CO₂' : 'Modelled systemic CO₂'} <strong>{(gas.systemicCo2MmHg ?? gas.alveolarCo2MmHg).toFixed(1)} mmHg</strong></div>
      </div>
      <div className="wave-chart">
        <div className="y-labels"><span>{high}</span><span>{low}</span></div>
        <div className="chart-grid" aria-hidden="true">
          <svg viewBox="0 0 600 110" preserveAspectRatio="none"><path d={path} /></svg>
          {points.length === 1 ? <div className="chart-empty">Trend updates during ventilation</div> : null}
        </div>
      </div>
      <div className="x-labels"><span>{Math.floor(start)} s</span><span>Simulation time</span><span>{Math.ceil(end)} s</span></div>
      <p>{arterial ? 'EtCO₂ comes from gas sampled at the airway. PaCO₂ comes from simulated arterial blood.' : gas.systemicCo2MmHg === undefined
        ? 'EtCO₂ comes from a valid expiration. This case uses a single alveolar compartment.'
        : 'EtCO₂ samples exhaled gas at the sensor. The systemic trend uses a simplified tracer and exchange model.'}</p>
    </section>
  );
}
