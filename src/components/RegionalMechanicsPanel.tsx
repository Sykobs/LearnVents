import type { CardiovascularState, LungCompartment, OxygenationState, RegionalMechanicsState } from '../domain';
import { RegionalElasticCurve } from './RegionalElasticCurve';

const COLORS = ['#ffd0a2', '#a6baff', '#75dddb', '#e2a3fc', '#d6e88e', '#fa9baa'];

export function regionalColor(index: number): string {
  return COLORS[index] ?? `hsl(${(47 + index * 137.508) % 360} 76% 74%)`;
}

function volume(value: number | null) {
  return value === null ? '—' : (value * 1000).toFixed(0);
}

function compliance(value: number | null): string {
  return value === null ? '—' : `${(value * 1000).toFixed(1)} mL/cmH₂O`;
}

export function RegionalMechanicsPanel({ regions, compartments, totalTrappedVolumeL, perfusion, oxygenation }: {
  regions: readonly RegionalMechanicsState[];
  compartments: readonly LungCompartment[];
  totalTrappedVolumeL: number;
  perfusion?: CardiovascularState['regions'];
  oxygenation?: OxygenationState['regions'];
}) {
  const thorax = regions[0]?.aeration;
  const lungCompliance = regions.reduce((total, region) => total + region.elastic.instantaneousComplianceLPerCmH2O, 0);
  const wall = thorax?.chestWallComplianceLPerCmH2O;
  const size = compartments.reduce((total, region) => total + region.baselineGasVolumeL, 0);
  const cycleAmount = (key: 'recruited' | 'derecruited') => regions.reduce((total, region, i) =>
    total + (region.aeration?.lastCycle?.[key] ?? 0) * compartments[i].baselineGasVolumeL / size, 0);
  return (
    <section className="measurements-panel" aria-labelledby="regional-mechanics-title">
      <div className="section-heading measure-heading">
        <h2 id="regional-mechanics-title">Regional lung mechanics</h2>
        <span>Total trapped volume <strong>{volume(totalTrappedVolumeL)} mL</strong></span>
      </div>
      {thorax ? (
        <p className="regional-note">
          Shared pleural pressure <strong>{thorax.sharedPleuralCmH2O.toFixed(1)} cmH₂O</strong>
          {' · '}Combined lung tissue compliance <strong>{compliance(lungCompliance)}</strong>
          {wall ? <> · Chest wall compliance <strong>{compliance(wall)}</strong></> : null}
          {thorax.lastCycle ? <> · Last breath, volume-weighted recruitment / derecruitment <strong>
            {(100 * cycleAmount('recruited')).toFixed(1)} / {(100 * cycleAmount('derecruited')).toFixed(1)} percentage points
          </strong></> : null}
        </p>
      ) : null}
      <div className="regional-grid">
        {regions.map((region, index) => (
          <article className="regional-card" key={region.id}>
            <h3 style={{ color: regionalColor(index) }}>{region.name}</h3>
            <dl>
              <div><dt>Distending volume</dt><dd>{volume(region.volumeL)} mL</dd></div>
              <div><dt>End inspiration</dt><dd>{region.endInspiratoryVolumeL === null ? '—' : `${volume(region.endInspiratoryVolumeL)} mL`}</dd></div>
              <div><dt>End expiration</dt><dd>{volume(region.endExpiratoryVolumeL)} mL</dd></div>
              <div><dt>Inspired / expired VT</dt><dd>{volume(region.inspiredVolumeL)} / {volume(region.expiredVolumeL)} mL</dd></div>
              <div><dt>Alveolar pressure</dt><dd>{region.alveolarPressureCmH2O.toFixed(1)} cmH₂O</dd></div>
              {region.aeration ? <>
                <div><dt>Regional pleural pressure</dt><dd>{region.aeration.pleuralCmH2O.toFixed(1)} cmH₂O</dd></div>
                <div><dt>Transpulmonary pressure</dt><dd>{region.aeration.transpulmonaryCmH2O.toFixed(1)} cmH₂O</dd></div>
                <div><dt>Elastic lung recoil</dt><dd>{region.elasticPressureCmH2O.toFixed(1)} cmH₂O</dd></div>
                <div><dt>Recruited fraction</dt><dd>{(100 * region.aeration.fraction).toFixed(1)}%</dd></div>
                {perfusion?.[index]?.id === region.id ? <div><dt>Pulmonary blood flow</dt><dd>{perfusion[index].bloodFlowLpm.toFixed(2)} L/min</dd></div> : null}
                {oxygenation?.[index]?.id === region.id ? <>
                  <div><dt>Estimated alveolar ventilation</dt><dd>{oxygenation[index].ventilationLpm.toFixed(2)} L/min</dd></div>
                  <div><dt>Breath-average perfusion</dt><dd>{oxygenation[index].perfusionLpm.toFixed(2)} L/min</dd></div>
                  <div><dt>Shunt flow</dt><dd>{oxygenation[index].shuntLpm.toFixed(2)} L/min</dd></div>
                  <div><dt>Estimated V/Q</dt><dd>{oxygenation[index].perfusionLpm > 0
                    ? (oxygenation[index].ventilationLpm / oxygenation[index].perfusionLpm).toFixed(2) : '—'}</dd></div>
                </> : null}
                <div><dt>Regional airway</dt><dd>{region.aeration.airwayClosed ? 'Closed' : 'Open'}</dd></div>
                <div><dt>Recruited mechanical capacity</dt><dd>{compliance(region.aeration.recruitedCapacityLPerCmH2O)}</dd></div>
                <div><dt>Trapped / isolated gas volume</dt><dd>{volume(region.aeration.trappedVolumeL)} / {volume(region.aeration.isolatedGasVolumeL)} mL</dd></div>
                {region.aeration.lastCycle ? <div><dt>Last breath recruitment / derecruitment</dt>
                  <dd>{(100 * region.aeration.lastCycle.recruited).toFixed(1)} / {(100 * region.aeration.lastCycle.derecruited).toFixed(1)} pp</dd>
                </div> : null}
              </> : null}
              {compartments[index].viscoelasticity?.enabled ? (
                <>
                  <div><dt>Elastic pressure</dt><dd>{region.elasticPressureCmH2O.toFixed(1)} cmH₂O</dd></div>
                  <div><dt>Tissue stress</dt><dd>{region.viscoelasticPressureCmH2O.toFixed(1)} cmH₂O</dd></div>
                  <div><dt>End-expiratory alveolar / elastic pressure</dt><dd>{region.endExpiratoryAlveolarPressureCmH2O.toFixed(1)} / {region.endExpiratoryElasticPressureCmH2O.toFixed(1)} cmH₂O</dd></div>
                  <div><dt>End-expiratory excess volume</dt><dd>{volume(region.endExpiratoryExcessVolumeL)} mL</dd></div>
                </>
              ) : null}
              <div><dt>End-expiratory AutoPEEP</dt><dd>{region.autoPeepCmH2O.toFixed(1)} cmH₂O</dd></div>
              <div><dt>Reference compliance</dt><dd>{compliance(region.elastic.referenceComplianceLPerCmH2O)}</dd></div>
              <div><dt>Instantaneous compliance</dt><dd>{compliance(region.elastic.instantaneousComplianceLPerCmH2O)}</dd></div>
              <div><dt>End-expiratory compliance</dt><dd>{compliance(region.elastic.endExpiratoryComplianceLPerCmH2O)}</dd></div>
              <div><dt>End-inspiratory compliance</dt><dd>{compliance(region.elastic.endInspiratoryComplianceLPerCmH2O)}</dd></div>
              <div><dt>Tidal compliance</dt><dd>{compliance(region.elastic.tidalComplianceLPerCmH2O)}</dd></div>
              <div><dt>Stiffness ratio</dt><dd>{region.elastic.stiffnessRatio.toFixed(2)}×</dd></div>
              <div><dt>Effective expiratory K₁</dt><dd>{region.expiration.effectiveResistanceCmH2OPerLps.toFixed(1)} cmH₂O/(L/s)</dd></div>
              <div><dt>Reference expiratory K₁</dt><dd>{region.expiration.referenceResistanceCmH2OPerLps.toFixed(1)} cmH₂O/(L/s)</dd></div>
              <div><dt>Reference time constant</dt><dd>{region.expiratoryTimeConstantSeconds.toFixed(2)} s</dd></div>
              <div><dt>Outward flow ceiling</dt><dd>{region.expiration.maximumFlowLps === null ? 'Off' : `${(region.expiration.maximumFlowLps * 60).toFixed(1)} L/min`}</dd></div>
              <div><dt>Actual expiratory flow</dt><dd>{region.expiration.actualFlowLps === null ? '—' : `${(region.expiration.actualFlowLps * 60).toFixed(1)} L/min`}</dd></div>
              <div><dt>Flow limitation</dt><dd className={region.expiration.flowLimited ? 'flow-limitation-active' : undefined}>
                {region.expiration.maximumFlowLps === null ? 'Off' : region.expiration.actualFlowLps === null ? 'Awaiting expiration'
                  : region.expiration.flowLimited ? 'Flow-limited' : 'Inactive'}
              </dd></div>
              <div><dt>Alveolar CO₂</dt><dd>{region.alveolarCo2MmHg === null ? '—' : `${region.alveolarCo2MmHg.toFixed(1)} mmHg`}</dd></div>
            </dl>
            {compartments[index].recruitment?.enabled && region.traces.recruitmentFraction?.length ? (
              <figure className="recruitment-trend">
                <figcaption>Recruited fraction · last 10 seconds</figcaption>
                <svg viewBox="0 0 240 48" width="100%" role="img" aria-label={`${region.name} recruitment trend, zero to one hundred percent`}>
                  <path d="M0 1H240M0 24H240M0 47H240" stroke="#334558" fill="none"/>
                  <polyline points={region.traces.recruitmentFraction.map(({ timeSeconds, value }, _index, points) =>
                    `${240 * (1 - (points.at(-1)!.timeSeconds - timeSeconds) / 10)},${47 - 46 * value}`).join(' ')}
                    stroke={regionalColor(index)} strokeWidth="2" fill="none"/>
                </svg>
              </figure>
            ) : null}
            <RegionalElasticCurve region={region} mechanics={compartments[index]} color={regionalColor(index)} />
          </article>
        ))}
      </div>
      <p className="regional-note">The reference time constant uses reference resistance and compliance. Both can change with lung volume. Negative flow is outward.</p>
      <p className="regional-note">The dot marks the current pressure and volume. The thick line marks the last delivered tidal range. A dashed line marks the start of stiffening.</p>
    </section>
  );
}
