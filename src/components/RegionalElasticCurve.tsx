import type { LungCompartment, RegionalMechanicsState } from '../domain';
import { elasticPressure } from '../engine/elasticMechanics';

export function RegionalElasticCurve({ region, mechanics, color }: {
  region: RegionalMechanicsState;
  mechanics: LungCompartment;
  color: string;
}) {
  const left = 49;
  const right = 345;
  const top = 12;
  const bottom = 156;
  const knee = mechanics.nonlinearCompliance?.enabled ? mechanics.nonlinearCompliance.stiffeningThresholdL : 0;
  const endInspiration = region.endInspiratoryVolumeL;
  const start = region.elastic.tidalStartVolumeL;
  const highest = Math.max(region.volumeL, region.endExpiratoryVolumeL, endInspiration ?? 0, start, knee);
  const maxVolume = Math.max(0.1, Math.ceil(highest * 1.12 / 0.1) * 0.1);
  const maxPressure = Math.max(10, Math.ceil(elasticPressure(maxVolume, mechanics) / 10) * 10);
  const x = (pressure: number) => left + pressure / maxPressure * (right - left);
  const y = (volume: number) => bottom - volume / maxVolume * (bottom - top);
  const path = (from: number, to: number, segments: number) => Array.from({ length: segments + 1 }, (_, i) => {
    const volume = from + (to - from) * i / segments;
    return `${i === 0 ? 'M' : 'L'} ${x(elasticPressure(volume, mechanics)).toFixed(2)} ${y(volume).toFixed(2)}`;
  }).join(' ');

  return (
    <svg className="regional-elastic-curve" viewBox="0 0 365 202" width="100%" role="img"
      aria-label={`${region.name} elastic pressure versus volume. The dot marks the current state and the thick segment marks the last delivered tidal range.`}
      fontSize="11" fill="#a9b9cb">
      {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
        const pressure = maxPressure * fraction;
        const volume = maxVolume * fraction;
        return (
          <g key={fraction}>
            <line x1={x(pressure)} x2={x(pressure)} y1={top} y2={bottom} stroke="#334558" />
            <line x1={left} x2={right} y1={y(volume)} y2={y(volume)} stroke="#334558" />
            <text x={x(pressure)} y={bottom + 16} textAnchor="middle">{Number(pressure.toFixed(1))}</text>
            <text x={left - 6} y={y(volume) + 4} textAnchor="end">{Math.round(volume * 1000)}</text>
          </g>
        );
      })}
      {knee > 0 ? <line x1={left} x2={x(elasticPressure(knee, mechanics))} y1={y(knee)} y2={y(knee)} stroke={color} strokeDasharray="3 4" /> : null}
      <path d={path(0, maxVolume, 48)} fill="none" stroke="#788ea5" strokeWidth="1.5" />
      {endInspiration !== null ? <path d={path(start, endInspiration, 24)} className="regional-tidal-range" fill="none" stroke={color} strokeWidth="4" /> : null}
      <circle cx={x(region.elasticPressureCmH2O)} cy={y(region.volumeL)} r="4.5" fill={color} stroke="#111c2b" strokeWidth="1.4" />
      <text x={(left + right) / 2} y="193" textAnchor="middle">Elastic pressure (cmH₂O)</text>
      <text x="13" y="84" textAnchor="middle" transform="rotate(-90 13 84)">Distending volume (mL)</text>
    </svg>
  );
}
