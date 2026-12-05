import type { CardiovascularState } from '../domain';
import { pathFor } from './waveformChart';

const identity = (value: number) => value;

export function CompactTrend({ label, unit, coordinates, stroke, value }: {
  label: string; unit: string; coordinates: string; stroke: string; value?: string;
}) {
  return <figure className="circulation-trend">
    <figcaption>{label} <span>{value === undefined ? unit : value + ' ' + unit}</span></figcaption>
    <svg viewBox="0 0 240 48" preserveAspectRatio="none" role="img" aria-label={label + ' over simulated time'}>
      <path d="M0 1H240M0 24H240M0 47H240" stroke="#334558" fill="none" />
      <polyline points={coordinates} fill="none" stroke={stroke} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  </figure>;
}

export function CirculationPanel({ circulation, oxygenDeliveryMlPerMinute, paired = false, spO2Percent, urgentLowMap }: {
  circulation: CardiovascularState; oxygenDeliveryMlPerMinute?: number;
  paired?: boolean; spO2Percent?: number | null; urgentLowMap?: boolean;
}) {
  const { arterialPressure, trend, meanArterialPressureMmHg: map, cardiacOutputLpm: output } = circulation;
  const bound = arterialPressure.reduce((highest, point) => Math.max(highest, point.value), 130);
  const high = 20 * Math.ceil((bound + 5) / 20);
  const path = pathFor(arterialPressure, identity, 0, high, arterialPressure.at(-1)?.timeSeconds ?? 0);
  const end = trend.at(-1)?.timeSeconds ?? 0;
  const start = Math.max(0, end - 180);
  const duration = Math.max(30, end - start);
  const trendChart = (metric: 'cardiacOutputLpm' | 'meanArterialPressureMmHg', label: string, unit: string) => {
    const max = Math.max(metric === 'cardiacOutputLpm' ? 8 : 120, ...trend.map((point) => point[metric]));
    const coordinates = trend.map((point) =>
      `${(240 * (point.timeSeconds - start) / duration).toFixed(1)},${(47 - 46 * point[metric] / max).toFixed(1)}`).join(' ');
    return <CompactTrend label={label} unit={unit} coordinates={coordinates}
      stroke={metric === 'cardiacOutputLpm' ? 'var(--mint)' : 'var(--arterial-color)'} />;
  };
  const trends = <div className="circulation-trends">
    {trendChart('cardiacOutputLpm', 'Cardiac output trend', 'L/min')}
    {trendChart('meanArterialPressureMmHg', 'MAP trend', 'mmHg')}
  </div>;
  return (
    <section className={`${paired ? 'wave-card preload-arterial-card' : 'waveforms-panel'} circulation-panel${urgentLowMap ? ' pressure-alert--cutoff' : ''}`}
      aria-labelledby="arterial-line-title">
      <div className="section-heading wave-heading">
        <h2 id="arterial-line-title">Arterial pressure</h2>
        <span className="monitor-status">Simulated arterial line</span>
      </div>
      <dl className="circulation-readouts">
        <div><dt>Arterial pressure</dt><dd>{Math.round(circulation.systolicPressureMmHg)}/{Math.round(circulation.diastolicPressureMmHg)} <small>mmHg</small></dd></div>
        <div><dt>MAP</dt><dd>{Math.round(map)} <small>mmHg</small></dd></div>
        <div><dt>Cardiac output</dt><dd>{output.toFixed(2)} <small>L/min</small></dd></div>
        {paired ? <div><dt>SpO₂</dt><dd>{spO2Percent == null ? '—' : spO2Percent.toFixed(1) + '%'}</dd></div> : null}
        {!paired && oxygenDeliveryMlPerMinute !== undefined ? <div><dt>Oxygen delivery</dt><dd>
          {Math.round(oxygenDeliveryMlPerMinute)} <small>mL/min</small></dd></div> : null}
      </dl>
      <div className="wave-chart">
        <div className="y-labels"><span>{high}</span><span>{high / 2}</span><span>0</span></div>
        <div className="chart-grid">
          <svg viewBox="0 0 540 110" preserveAspectRatio="none" role="img" aria-label="Simulated pulsatile arterial line waveform in mmHg">
            <path d={path} fill="none" stroke="var(--arterial-color)" strokeWidth="1.7" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
      </div>
      <div className="x-labels"><span>oldest</span><span>10 s rolling window</span><span>now</span></div>
      {paired ? <details className="preload-monitor-trends"><summary>MAP and cardiac output trends</summary>{trends}</details> : <>{trends}
      <p className="regional-note">Venous return <strong>{circulation.venousReturnLpm.toFixed(2)} L/min</strong>
        {' · '}Pulmonary vascular resistance <strong>{circulation.pulmonaryResistanceMmHgPerLpm.toFixed(2)} mmHg/(L/min)</strong></p></>}
    </section>
  );
}
