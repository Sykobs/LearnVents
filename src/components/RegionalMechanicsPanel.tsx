import { useState } from 'react';
import type { LungCompartment, RegionalMechanicsState } from '../domain';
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

export function RegionalMechanicsPanel({ regions, compartments, totalTrappedVolumeL }: {
  regions: readonly RegionalMechanicsState[];
  compartments: readonly LungCompartment[];
  totalTrappedVolumeL: number;
}) {
  const [showCurves, setShowCurves] = useState(false);
  return (
    <section className="measurements-panel" aria-labelledby="regional-mechanics-title">
      <div className="section-heading measure-heading">
        <h2 id="regional-mechanics-title">Regional lung mechanics</h2>
        <span>Total trapped volume <strong>{volume(totalTrappedVolumeL)} mL</strong></span>
      </div>
      <label className="regional-toggle"><input type="checkbox" checked={showCurves} onChange={(event) => setShowCurves(event.currentTarget.checked)} /> Show regional pressure–volume curves</label>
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
            {showCurves ? <RegionalElasticCurve region={region} mechanics={compartments[index]} color={regionalColor(index)} /> : null}
          </article>
        ))}
      </div>
      <p className="regional-note">The reference time constant uses reference resistance and compliance. Both can change with lung volume. Negative flow is outward.</p>
      {showCurves ? <p className="regional-note">The dot marks the current pressure and volume. The thick line marks the last delivered tidal range. A dashed line marks the start of stiffening.</p> : null}
    </section>
  );
}
