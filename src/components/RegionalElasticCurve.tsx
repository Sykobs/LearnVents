import type { LungCompartment, RegionalMechanicsState } from '../domain';
import { elasticPressure } from '../engine/elasticMechanics';
import { lungRecoil } from '../engine/thoracicMechanics';

export function RegionalElasticCurve({ region, mechanics, color }: {
  region: RegionalMechanicsState;
  mechanics: LungCompartment;
  color: string;
}) {
  const left = 49;
  const right = 345;
  const top = 12;
  const bottom = 156;
  const fraction = region.aeration?.fraction ?? 1;
  const model = mechanics.recruitment;
  const reference = model?.enabled ? model.closedReferenceGasVolumeL + fraction *
    (model.openReferenceGasVolumeL - model.closedReferenceGasVolumeL) - mechanics.baselineGasVolumeL : 0;
  const knee = mechanics.nonlinearCompliance?.enabled ? reference + fraction * mechanics.nonlinearCompliance.stiffeningThresholdL : null;
  const endInspiration = region.endInspiratoryVolumeL;
  const start = region.elastic.tidalStartVolumeL;
  const highest = Math.max(region.volumeL, region.endExpiratoryVolumeL, endInspiration ?? 0, start, knee ?? 0);
  const maxVolume = Math.max(0.1, Math.ceil(highest * 1.12 / 0.1) * 0.1);
  const minVolume = Math.max(-mechanics.baselineGasVolumeL + 1e-9,
    Math.floor(Math.min(0, region.volumeL, region.endExpiratoryVolumeL, endInspiration ?? 0, start, knee ?? 0) / 0.1) * 0.1);
  const recoil = (volume: number) => region.aeration ? lungRecoil(volume, mechanics, fraction) : elasticPressure(volume, mechanics);
  const maxPressure = Math.max(10, Math.ceil(recoil(maxVolume) / 10) * 10);
  const minPressure = Math.min(0, Math.floor(recoil(minVolume) / 10) * 10);
  const x = (pressure: number) => left + (pressure - minPressure) / (maxPressure - minPressure) * (right - left);
  const y = (volume: number) => bottom - (volume - minVolume) / (maxVolume - minVolume) * (bottom - top);
  const path = (from: number, to: number, segments: number) => Array.from({ length: segments + 1 }, (_, i) => {
    const volume = from + (to - from) * i / segments;
    return `${i === 0 ? 'M' : 'L'} ${x(recoil(volume)).toFixed(2)} ${y(volume).toFixed(2)}`;
  }).join(' ');

  return (
    <svg className="regional-elastic-curve" viewBox="0 0 365 202" width="100%" role="img"
      aria-label={`${region.name} elastic pressure versus volume. The dot marks the current state and the thick segment marks the last delivered tidal range.`}
      fontSize="11" fill="#a9b9cb">
      {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
        const pressure = minPressure + (maxPressure - minPressure) * fraction;
        const volume = minVolume + (maxVolume - minVolume) * fraction;
        return (
          <g key={fraction}>
            <line x1={x(pressure)} x2={x(pressure)} y1={top} y2={bottom} stroke="#334558" />
            <line x1={left} x2={right} y1={y(volume)} y2={y(volume)} stroke="#334558" />
            <text x={x(pressure)} y={bottom + 16} textAnchor="middle">{Number(pressure.toFixed(1))}</text>
            <text x={left - 6} y={y(volume) + 4} textAnchor="end">{Math.round(volume * 1000)}</text>
          </g>
        );
      })}
      {knee !== null ? <line x1={left} x2={x(recoil(knee))} y1={y(knee)} y2={y(knee)} stroke={color} strokeDasharray="3 4" /> : null}
      <path d={path(minVolume, maxVolume, 48)} fill="none" stroke="#788ea5" strokeWidth="1.5" />
      {endInspiration !== null ? <path d={path(start, endInspiration, 24)} className="regional-tidal-range" fill="none" stroke={color} strokeWidth="4" /> : null}
      <circle cx={x(region.elasticPressureCmH2O)} cy={y(region.volumeL)} r="4.5" fill={color} stroke="#111c2b" strokeWidth="1.4" />
      <text x={(left + right) / 2} y="193" textAnchor="middle">{region.aeration ? 'Lung recoil at current recruitment' : 'Elastic pressure'} (cmH₂O)</text>
      <text x="13" y="84" textAnchor="middle" transform="rotate(-90 13 84)">Distending volume (mL)</text>
    </svg>
  );
}
