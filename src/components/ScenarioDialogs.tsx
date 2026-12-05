import { SimulationDialog } from './SimulationDialog';
import { ardsFailureLabels } from '../engine/ardsAssessment';
import type { ArdsCaseMeasurements, PreloadCaseSample, SimulationError, SimulationScenario, SimulationSuccess } from '../domain';
import { FLOW_PATTERN_LABELS } from '../engine/inspiratoryFlow';
import { calculatePredictedBodyWeightKg } from '../engine/tidalVolumeSafety';
import { PreloadOutcomeDetails } from './PreloadPanels';

interface BriefingProps {
  scenario: SimulationScenario;
  onBegin: () => void;
  paused?: boolean;
  onBack?: () => void;
  preloadBaseline?: PreloadCaseSample;
}

export function BriefingPatientProfile({ scenario }: Pick<BriefingProps, 'scenario'>) {
  const predictedBodyWeightKg = calculatePredictedBodyWeightKg(scenario.patientProfile);
  return (
    <dl className="briefing-profile">
      <div>
        <dt>Patient profile</dt>
        <dd>{Number(scenario.patientProfile.heightCm.toFixed(1))} cm · {scenario.patientProfile.pbwReferenceEquation} reference</dd>
      </div>
      <div>
        <dt>Predicted Body Weight (PBW)</dt>
        <dd>{predictedBodyWeightKg.toFixed(1)} kg</dd>
      </div>
    </dl>
  );
}

export function ScenarioBriefingModal({ scenario, onBegin, onBack, preloadBaseline, paused }: BriefingProps) {
  if (scenario.preloadAssessment) return <PreloadBriefing scenario={scenario} onBegin={onBegin} onBack={onBack} paused={paused}
    preloadBaseline={preloadBaseline} />;
  if (scenario.ardsAssessment) return <ArdsBriefing scenario={scenario} onBegin={onBegin} onBack={onBack} paused={paused} />;

  const safety = scenario.autoPeepSafetyRules;
  const assessmentSeconds = safety.initialAssessmentSeconds;
  const completion = scenario.gasExchange?.completion;
  return (
    <SimulationDialog className="briefing-dialog" titleId="briefing-title">
        <div className="dialog-body">
          <span className="section-kicker">SCENARIO BRIEFING</span>
          <h2 id="briefing-title" tabIndex={-1}>{scenario.title}</h2>
          <p className="dialog-lead">{completion
            ? 'Find ventilator settings that minimise dynamic hyperinflation while maintaining sufficient alveolar ventilation to prevent excessive CO₂ accumulation. Permissive hypercapnia may be necessary.'
            : 'The patient requires mechanical ventilation. Airway obstruction can prevent complete exhalation before the next breath.'}</p>
          <BriefingPatientProfile scenario={scenario} />
          <div className="scenario-objective">
            <h3>Objective</h3>
            <p>Keep AutoPEEP at or below <strong>{safety.successAutoPeepThresholdCmH2O} cmH₂O</strong> for <strong>{completion?.observationSeconds ?? safety.successDurationSeconds} seconds</strong>.</p>
            {completion ? <p className="briefing-start">During that period, deliver {Math.round(completion.minimumTidalVolumeL * 1000)}–{Math.round(completion.maximumTidalVolumeL * 1000)} mL per breath and maintain enough alveolar ventilation to keep current and projected CO₂ at or below {completion.maximumCo2MmHg} mmHg.</p> : null}
            {safety.initialAssessmentSeconds ? <p className="briefing-start">The patient begins with established hyperinflation. Use the waveforms and measurement holds to assess it.</p> : null}
          </div>
          <div className="briefing-section">
            <h3>Failure Condition</h3>
            {assessmentSeconds ? <p>{assessmentSeconds === 60 ? 'You have a 60 second grace period to assess the ventilator.' : `The first ${assessmentSeconds} seconds are for assessment.`} The AutoPEEP exposure timer may start after this window. Other safety limits apply from the start.</p> : null}
            <p className={safety.initialAssessmentSeconds ? 'briefing-start' : undefined}>AutoPEEP above {safety.excessiveAutoPeepCmH2O} cmH₂O starts the unsafe exposure timer. The simulation fails after {safety.maximumUnsafeExposureSeconds} seconds of unsafe exposure. A setting change that may help will pause the timer while the simulator checks for recovery.</p>
            {safety.enforceRegionalDistension !== false && scenario.compartments && scenario.compartments.length > 1 ? <p className="briefing-start">The simulator also checks for sustained worsening of regional gas trapping compared with the start of the case.</p> : null}
            {scenario.gasExchange ? <p className="briefing-start">Sustained or critical CO₂ elevation and prolonged absence of effective alveolar ventilation will also fail the scenario.</p> : null}
          </div>
          <div className="briefing-section">
            <h3>Learning objectives</h3>
            <ul>
              <li>Interpret pressure, flow, and volume waveforms.</li>
              <li>Assess peak and plateau pressure.</li>
              <li>Identify intrinsic PEEP.</li>
              <li>{completion ? 'Balance expiratory time and CO₂ clearance.' : 'Understand how expiratory time affects lung emptying.'}</li>
            </ul>
          </div>
        </div>
        <div className="dialog-footer briefing-actions">
        {paused ? <span className="briefing-pause-status" role="status">Simulation paused</span> : null}
          <button className="button button-start" type="button" onClick={onBegin}>{paused ? 'Resume simulation' : 'Begin simulation'}</button>
          {onBack ? <button className="button button-secondary" type="button" onClick={onBack}>Back to scenarios</button> : null}
        </div>
      </SimulationDialog>
  );
}

function PreloadBriefing({ scenario, onBegin, onBack, preloadBaseline, paused }: BriefingProps) {
  const rules = scenario.preloadAssessment!;
  return <SimulationDialog className="briefing-dialog" titleId="briefing-title">
      <div className="dialog-body">
        <span className="section-kicker">SCENARIO BRIEFING</span>
        <h2 id="briefing-title" tabIndex={-1}>{scenario.title}</h2>
        <p className="dialog-lead">{scenario.scriptedObservations[0].text}</p>
        <BriefingPatientProfile scenario={scenario} />
        <div className="briefing-section">
          <h3>Handover before the change</h3>
          <p>Set PEEP was increased from {scenario.initialSettings.peepCmH2O} to {rules.challengePeepCmH2O} cmH₂O.
            FiO₂ is {scenario.initialSettings.fio2Percent}%.</p>
          {preloadBaseline ? <p>Before the increase, MAP was {preloadBaseline.mapMmHg.toFixed(0)} mmHg, cardiac output was{' '}
            {preloadBaseline.cardiacOutputLpm.toFixed(1)} L/min and SpO₂ was {preloadBaseline.spO2Percent?.toFixed(0)}%.</p> : null}
        </div>
        <div className="scenario-objective">
          <h3>Objective</h3>
          <p>Check the patient and call the ICU team. Reassess bedside perfusion when it changes. Restore perfusion and maintain adequate oxygenation and ventilation for {rules.stabilitySeconds} seconds.</p>
          <p>Aim for MAP at or above {rules.minimumMapMmHg} mmHg, cardiac output at least {rules.minimumOutputFraction * 100}% of its pre-change value,
            and SpO₂ at or above {rules.minimumSpO2Percent}%.</p>
          <p>Maintain an arterial pH of at least {rules.minimumPH.toFixed(2)}, delivered tidal volume of at least{' '}
            {Math.round(rules.minimumDeliveredVolumeL * 1000)} mL, and expired minute ventilation of at least{' '}
            {rules.minimumExpiredMinuteVentilationLpm} L/min.</p>
        </div>
        <div className="briefing-section">
          <h3>Failure conditions</h3>
          <p>You have {rules.assessmentSeconds} seconds to assess the patient before the collapse timer can start. Alarms stay active.</p>
          <p>After that, the scenario ends if MAP stays below {rules.failureMapMmHg} mmHg and cardiac output stays below{' '}
            {rules.failureOutputFraction * 100}% of baseline for {rules.unsafeSeconds} continuous seconds.
            The separate plateau pressure safety limit applies from the start.</p>
        </div>
        <div className="briefing-section">
          <h3>Learning objectives</h3>
          <ul>{scenario.learningObjectives.map((objective) => <li key={objective}>{objective}</li>)}</ul>
        </div>
      </div>
      <div className="dialog-footer briefing-actions">
        {paused ? <span className="briefing-pause-status" role="status">Simulation paused</span> : null}
        <button className="button button-start" type="button" onClick={onBegin}>{paused ? 'Resume simulation' : 'Begin simulation'}</button>
        {onBack ? <button className="button button-secondary" type="button" onClick={onBack}>Back to scenarios</button> : null}
      </div>
    </SimulationDialog>;
}

function ArdsBriefing({ scenario, onBegin, onBack, paused }: BriefingProps) {
  const rules = scenario.ardsAssessment!;
  const [low, high] = rules.tidalVolumeMlPerKg;
  return (
    <SimulationDialog className="briefing-dialog" titleId="briefing-title">
        <div className="dialog-body">
          <span className="section-kicker">SCENARIO BRIEFING</span>
          <h2 id="briefing-title" tabIndex={-1}>{scenario.title}</h2>
          <p className="dialog-lead">{scenario.scriptedObservations[0].text}</p>
          <BriefingPatientProfile scenario={scenario} />
          <div className="scenario-objective">
            <h3>Objective</h3>
            <p>Maintain lung-protective ventilation and adequate oxygenation and perfusion for <strong>{rules.stabilitySeconds} seconds</strong>.</p>
            <ul>
              <li>Deliver <strong>{low}–{high} mL/kg PBW</strong> and confirm <strong>Pplat ≤{rules.plateauLimitCmH2O} cmH₂O</strong> with an inspiratory hold. Let the hold finish if pressure is still settling.</li>
              <li>Maintain <strong>SpO₂ ≥{rules.minimumSpO2Percent}%</strong> and <strong>MAP ≥{rules.minimumMapMmHg} mmHg</strong>.</li>
              <li>Draw an ABG on your final settings to confirm <strong>pH ≥{rules.minimumPH.toFixed(2)}</strong>.</li>
            </ul>
          </div>
          <div className="briefing-section">
            <h3>Failure conditions</h3>
            <p>After the first {rules.assessmentSeconds} seconds, any of these conditions ends the simulation if it lasts {rules.unsafeSeconds} continuous seconds.</p>
            <ul>
              <li>Plateau pressure above {rules.plateauLimitCmH2O} cmH₂O.</li>
              <li>Arterial saturation below {rules.failureSaO2Percent}%, MAP below {rules.failureMapMmHg} mmHg, or arterial pH below {rules.failurePH.toFixed(2)}.</li>
            </ul>
            <p className="briefing-start">A separate severe pressure safety limit applies from the start.</p>
          </div>
          <div className="briefing-section">
            <h3>Learning objectives</h3>
            <ul>
              {scenario.learningObjectives.map((objective) => <li key={objective}>{objective}</li>)}
              <li>Investigate driving pressure above {rules.drivingPressureWarningCmH2O} cmH₂O with paired inspiratory and expiratory holds.</li>
            </ul>
          </div>
        </div>
        <div className="dialog-footer briefing-actions">
        {paused ? <span className="briefing-pause-status" role="status">Simulation paused</span> : null}
          <button className="button button-start" type="button" onClick={onBegin}>{paused ? 'Resume simulation' : 'Begin simulation'}</button>
          {onBack ? <button className="button button-secondary" type="button" onClick={onBack}>Back to scenarios</button> : null}
        </div>
      </SimulationDialog>
  );
}

function ArdsFailureDetails({ error }: { error: Extract<SimulationError, { type: 'ards' }> }) {
  const label = ardsFailureLabels[error.cause];
  const format = (value: number) => value.toFixed(error.cause === 'acidaemia' ? 2 : 1) + (label.unit ? ' ' + label.unit : '');
  return (
    <div className="failure-details">
      <h3>{label.title}</h3>
      <p>{label.measurement} remained {error.cause === 'plateau-pressure' ? 'above' : 'below'} {format(error.limit)} for {error.durationSeconds.toFixed(0)} seconds.</p>
      <dl className="failure-stats">
        <div><dt>{label.measurement} at failure</dt><dd>{format(error.value)}</dd></div>
      </dl>
    </div>
  );
}

interface FailureProps {
  error: SimulationError;
  onRetry: () => void;
}

function Co2FailureDetails({ error }: { error: Extract<SimulationError, { type: 'co2' }> }) {
  const noVentilation = error.reason === 'no-effective-ventilation';
  const title = noVentilation ? 'No effective alveolar ventilation' : error.reason === 'critical-hypercapnia'
    ? 'Critical hypercapnia' : 'Sustained hypercapnia';
  return (
    <div className="failure-details">
      <h3>{title}</h3>
      <p>{noVentilation
        ? 'Exhalation did not move enough gas beyond the modelled dead space to clear CO₂.'
        : `Modelled CO₂ exceeded ${error.thresholdMmHg} mmHg for the allowed exposure time.`}</p>
      <dl className="failure-stats">
        <div><dt>{noVentilation ? 'Time without effective ventilation' : 'Time above the limit'}</dt><dd>{error.durationSeconds.toFixed(1)} s</dd></div>
        <div><dt>Modelled CO₂</dt><dd>{error.alveolarCo2MmHg.toFixed(1)} mmHg</dd></div>
      </dl>
    </div>
  );
}

export function SimulationErrorModal({ error, onRetry }: FailureProps) {
  return (
    <SimulationDialog className="failure-dialog" titleId="failure-title" urgent>
        <div className="dialog-body">
          <div className="dialog-status"><span className="failure-symbol" aria-hidden="true">!</span><span>Elapsed time · {error.timeSeconds.toFixed(2)} s</span></div>
          <h2 id="failure-title" tabIndex={-1}>Simulation Failed</h2>
          {error.type === 'critical' ? (
            <div className="failure-details">
              <h3>{error.regionalOverdistension ? 'Sustained regional overdistension' : 'Sustained excessive hyperinflation'}</h3>
              <p>{error.regionalOverdistension
                ? 'A lung compartment remained stiffer and at higher pressure at end inspiration than at the start of the case.'
                : error.regionalTrapping ? 'At least one compartment remained more distended than at the start of the case.'
                  : `End-expiratory AutoPEEP accumulated too much time above ${error.thresholdCmH2O} cmH₂O without sufficient recovery.`}</p>
              <dl className="failure-stats">
                <div><dt>Unsafe exposure</dt><dd>{error.durationSeconds.toFixed(1)} s</dd></div>
                <div><dt>AutoPEEP at failure</dt><dd>{error.autoPeepCmH2O.toFixed(1)} cmH₂O</dd></div>
              </dl>
            </div>
          ) : error.type === 'failure-to-escalate' ? <div className="failure-details">
            <h3>Failure to escalate</h3>
            <p>You adjusted the PEEP on a deteriorating patient without first seeking medical advice.</p>
            <PreloadOutcomeDetails result={error.preload} />
          </div> : error.type === 'circulatory-collapse' ? <div className="failure-details">
            <h3>Circulatory collapse</h3>
            <p>Arterial pressure and cardiac output stayed severely reduced for {error.durationSeconds.toFixed(0)} seconds.</p>
            <PreloadOutcomeDetails result={error.preload} />
          </div> : error.type === 'ards' ? <ArdsFailureDetails error={error} /> : error.type === 'co2' ? <Co2FailureDetails error={error} /> : error.type === 'inflation' ? (
            <div className="failure-details">
              <h3>Inflation reached the configured limit</h3>
              <p>{error.region ?? 'Lungs'} {error.metric === 'anatomical-gas-volume' ? 'anatomical gas volume' : 'transpulmonary pressure'} reached
                {' '}{error.value.toFixed(2)} {error.metric === 'anatomical-gas-volume' ? 'L' : 'cmH₂O'}.</p>
            </div>
          ) : (
            <div className="failure-details">
              <h3>Plateau pressure reached the safety limit</h3>
              <p>The simulator stops when modeled relaxed communicating pressure reaches the limit.</p>
              <dl className="failure-stats">
                <div><dt>Plateau pressure at failure</dt><dd>{error.plateauPressureCmH2O.toFixed(1)} cmH₂O</dd></div>
              </dl>
            </div>
          )}
        </div>
        <div className="dialog-footer">
          <button className="button button-start" type="button" onClick={onRetry}>Reset simulation</button>
        </div>
      </SimulationDialog>
  );
}

interface SuccessProps {
  success: SimulationSuccess;
  hasNextScenario: boolean;
  onContinueSandbox: () => void;
  onReturnToMenu: () => void;
  onNextScenario: () => void;
}

function settingChangeRows(success: SimulationSuccess): { label: string; values: string; explanation: string }[] {
  const initial = success.initialSettings;
  const final = success.settingsAtSuccess;
  const rows: { label: string; values: string; explanation: string }[] = [];
  const pcv = final.ventilation?.mode === 'PCV' ? final.ventilation : null;
  if (pcv) rows.push({
    label: 'Pressure control',
    values: `${pcv.pressureAbovePeepCmH2O} cmH₂O above PEEP · ${pcv.inspiratoryTimeSeconds.toFixed(2)} s inspiration`,
    explanation: 'The pressure target and inspiratory time determined the volume that entered the patient.',
  });
  if (initial.respiratoryRateBpm !== final.respiratoryRateBpm) {
    rows.push({
      label: 'Respiratory rate',
      values: `${initial.respiratoryRateBpm} → ${final.respiratoryRateBpm} /min`,
      explanation: final.respiratoryRateBpm < initial.respiratoryRateBpm ? 'Lower rate gave more time to exhale.' : 'Higher rate reduced time to exhale.',
    });
  }
  if (!pcv && initial.tidalVolumeL !== final.tidalVolumeL) {
    rows.push({
      label: 'Tidal volume',
      values: `${Math.round(initial.tidalVolumeL * 1000)} → ${Math.round(final.tidalVolumeL * 1000)} mL`,
      explanation: final.tidalVolumeL < initial.tidalVolumeL ? 'Less volume had to be exhaled each breath.' : 'More volume had to be exhaled each breath.',
    });
  }
  if (!pcv && initial.inspiratoryFlowLps !== final.inspiratoryFlowLps) {
    const initialFlow = Math.round(initial.inspiratoryFlowLps * 60);
    const finalFlow = Math.round(final.inspiratoryFlowLps * 60);
    rows.push({
      label: 'Peak inspiratory flow',
      values: `${initialFlow} → ${finalFlow} L/min`,
      explanation: finalFlow > initialFlow ? 'Higher peak flow can deliver the set volume faster.' : 'Lower peak flow can take longer to deliver the set volume.',
    });
  }
  if (!pcv && initial.inspiratoryPauseSeconds !== final.inspiratoryPauseSeconds) {
    rows.push({
      label: 'Inspiratory pause',
      values: `${initial.inspiratoryPauseSeconds.toFixed(1)} → ${final.inspiratoryPauseSeconds.toFixed(1)} s`,
      explanation: final.inspiratoryPauseSeconds < initial.inspiratoryPauseSeconds ? 'A shorter pause left more time to exhale.' : 'A longer pause left less time to exhale.',
    });
  }
  if (initial.peepCmH2O !== final.peepCmH2O) {
    rows.push({
      label: 'PEEP',
      values: `${initial.peepCmH2O} → ${final.peepCmH2O} cmH₂O`,
      explanation: 'The model preserved absolute lung volume while changing the AutoPEEP reference.',
    });
  }
  const initialPattern = initial.flowPattern ?? 'square';
  const finalPattern = final.flowPattern ?? 'square';
  const initialRise = initial.inspiratoryRiseTimeSeconds ?? 0;
  const finalRise = final.inspiratoryRiseTimeSeconds ?? 0;
  if (!pcv && initialRise !== finalRise && finalPattern !== 'sine') {
    rows.push({
      label: 'Inspiratory rise time',
      values: `${Math.round(initialRise * 1000)} → ${Math.round(finalRise * 1000)} ms`,
      explanation: 'Adjusts how quickly flow reaches its set peak.',
    });
  }
  if (!pcv && initialPattern !== finalPattern) {
    rows.push({
      label: 'Inspiratory flow pattern',
      values: `${FLOW_PATTERN_LABELS[initialPattern]} → ${FLOW_PATTERN_LABELS[finalPattern]}`,
      explanation: 'The flow pattern changes the mean flow and the time needed to deliver the set volume.',
    });
  }
  return rows;
}

function ArdsDebrief({ success }: { success: SimulationSuccess }) {
  const { baseline, final, drivingPressure } = success.ards!;
  const { initialSettings: start, settingsAtSuccess: end } = success;
  const format = (value: number | null | undefined, digits = 1) => value?.toFixed(digits) ?? '—';
  const volume = (value: ArdsCaseMeasurements) => value.deliveredVolumeL === null ? '—'
    : Math.round(value.deliveredVolumeL * 1000) + ' mL · ' + (value.deliveredVolumeL * 1000 / success.ards!.pbwKg).toFixed(1) + ' mL/kg';
  const modeSetting = (settings: SimulationSuccess['initialSettings']) => settings.ventilation?.mode === 'PCV'
    ? 'PCV · ' + settings.ventilation.pressureAbovePeepCmH2O + ' cmH₂O above PEEP · Ti ' + settings.ventilation.inspiratoryTimeSeconds + ' s'
    : 'VCV · ' + Math.round(settings.tidalVolumeL * 1000) + ' mL set · ' + Math.round(settings.inspiratoryFlowLps * 60) + ' L/min';
  const rows = [
    ['Ventilation', modeSetting(start), modeSetting(end)],
    ['RR (/min)', start.respiratoryRateBpm, end.respiratoryRateBpm],
    ['PEEP (cmH₂O)', start.peepCmH2O, end.peepCmH2O],
    ['FiO₂ (%)', start.fio2Percent, end.fio2Percent],
    ['Delivered Vt', volume(baseline), volume(final)],
    ['Plateau (cmH₂O)', format(baseline.plateauCmH2O) + ' (model)', format(final.plateauCmH2O) + ' (hold)'],
    ['SpO₂ (%)', format(baseline.spO2Percent), format(final.spO2Percent)],
    ['PaO₂ (mmHg)', format(baseline.arterial?.paO2MmHg), format(final.arterial?.paO2MmHg)],
    ['PaCO₂ (mmHg)', format(baseline.arterial?.paCo2MmHg), format(final.arterial?.paCo2MmHg)],
    ['Arterial pH', format(baseline.arterial?.pH, 2), format(final.arterial?.pH, 2)],
    ['MAP (mmHg)', format(baseline.meanArterialPressureMmHg), format(final.meanArterialPressureMmHg)],
    ['Cardiac output (L/min)', format(baseline.cardiacOutputLpm, 2), format(final.cardiacOutputLpm, 2)],
    ['Oxygen delivery (mL/min)', format(baseline.oxygenDeliveryMlPerMinute, 0), format(final.oxygenDeliveryMlPerMinute, 0)],
  ];
  const oxygenImproved = (final.arterial?.paO2MmHg ?? 0) > (baseline.arterial?.paO2MmHg ?? 0);
  const outputFell = final.cardiacOutputLpm < baseline.cardiacOutputLpm;
  const deliveryFell = final.oxygenDeliveryMlPerMinute < baseline.oxygenDeliveryMlPerMinute;
  return (
    <>
      <h2 id="success-title" tabIndex={-1}>Lung-protective ventilation achieved</h2>
      <p className="success-summary">Lung protection, oxygenation and perfusion stayed within the case targets for the stability check.</p>
      <div className="success-debrief ards-debrief">
        <table><thead><tr><th scope="col">Measurement</th><th scope="col">Starting</th><th scope="col">Final</th></tr></thead>
          <tbody>{rows.map(([label, initial, last]) => <tr key={label}><th scope="row">{label}</th><td>{initial}</td><td>{last}</td></tr>)}</tbody>
        </table>
        <p><strong>Driving pressure</strong>{' · '}Modelled peak {format(drivingPressure.peakCmH2O)} cmH₂O,
          final {format(drivingPressure.latestCmH2O)} cmH₂O.
          {drivingPressure.peakCmH2O !== null && drivingPressure.peakCmH2O > drivingPressure.warningThresholdCmH2O
            ? <> The peak exceeded the {drivingPressure.warningThresholdCmH2O} cmH₂O warning threshold. Compare plateau pressure and total PEEP using paired holds.</>
            : null}
        </p>
        <p>{oxygenImproved
          ? 'PaO₂ increased. Cardiac output ' + (outputFell ? 'fell' : 'was maintained or increased') +
            ' and oxygen delivery ' + (deliveryFell ? 'fell.' : 'was maintained or increased.')
          : 'The final measurements show how oxygenation and circulation responded together.'}
          {' '}The comparison reflects your combined changes. Change one setting at a time in the sandbox to isolate the effect of PEEP or FiO₂.</p>
      </div>
    </>
  );
}

export function SimulationSuccessModal({
  success,
  hasNextScenario,
  onContinueSandbox,
  onReturnToMenu,
  onNextScenario,
}: SuccessProps) {
  const changes = settingChangeRows(success);
  const unassessedPeak = success.unassessedPeakPressureAbovePeepCmH2O;
  return (
    <SimulationDialog className="success-dialog" titleId="success-title">
        <div className="dialog-body">
          <div className="dialog-status"><span className="success-symbol" aria-hidden="true">✓</span><span>Scenario complete · {success.timeSeconds.toFixed(1)} s</span></div>
          {success.preload ? <>
            <h2 id="success-title" tabIndex={-1}>Perfusion restored</h2>
            <p className="success-summary">Perfusion and gas exchange met the case objectives for {success.durationSeconds} seconds.
              You finished with PEEP at {success.settingsAtSuccess.peepCmH2O} cmH₂O.</p>
            <PreloadOutcomeDetails result={success.preload} />
          </> : success.ards ? <ArdsDebrief success={success} /> : <>
          <h2 id="success-title" tabIndex={-1}>AutoPEEP reduced</h2>
          <p className="success-summary">
            AutoPEEP stayed at or below {success.targetAutoPeepCmH2O} cmH₂O for {success.durationSeconds} seconds, falling from <strong>{success.initialAutoPeepCmH2O.toFixed(1)} to {success.autoPeepCmH2O.toFixed(1)} cmH₂O</strong>.
          </p>
          {unassessedPeak !== undefined ? (
            <section className="success-debrief pressure-debrief" aria-labelledby="pressure-debrief-title">
              <h3 id="pressure-debrief-title">Plateau pressure needed assessment</h3>
              <p>Peak inspiratory pressure exceeded set PEEP by <strong>{unassessedPeak.toFixed(1) === '30.0' ? 'more than 30 cmH₂O' : `${unassessedPeak.toFixed(1)} cmH₂O`}</strong> without an inspiratory hold while peak pressure was elevated under those settings.</p>
              <p>Use an end-inspiratory hold and let the pressure settle. The plateau estimates alveolar pressure at zero ventilator flow. Comparing it with peak pressure helps you tell how much pressure came from airway resistance.</p>
            </section>
          ) : null}
          {success.incompletePressureAssessmentCmH2O !== undefined ? <div className="success-pressure-feedback">
            <strong>Plateau pressure assessment attempted</strong>
            <p>You attempted an inspiratory hold during elevated peak pressure. An unavailable or incompletely equilibrated reading could not confirm plateau pressure.</p>
          </div> : null}
          {success.gasExchange ? (
            <p className="success-summary co2-success-summary">
              Modelled {success.gasExchange.systemic ? 'systemic' : 'alveolar'} CO₂ was <strong>{success.gasExchange.alveolarCo2MmHg.toFixed(1)} mmHg</strong> at completion, compared with {success.gasExchange.initialAlveolarCo2MmHg.toFixed(1)} mmHg at the start. Effective alveolar ventilation on the final breath was {success.gasExchange.alveolarVentilationLpm.toFixed(2)} L/min.
            </p>
          ) : null}
          <div className="success-debrief">
            <h3>Changes from your starting settings</h3>
            {changes.length > 0 ? (
              <ul>
                {changes.map((change) => (
                  <li key={change.label}><span><b>{change.label}:</b> {change.values}</span><small>{change.explanation}</small></li>
                ))}
              </ul>
            ) : (
              <p>No ventilator settings changed from the starting setup.</p>
            )}
          </div>
          {success.regionalChanges ? (
            <div className="success-debrief">
              <h3>Regional AutoPEEP before and after</h3>
              <ul>{success.regionalChanges.map((region) => (
                <li key={region.id}>{region.name}: {region.initialAutoPeepCmH2O.toFixed(1)} → {region.finalAutoPeepCmH2O.toFixed(1)} cmH₂O</li>
              ))}</ul>
            </div>
          ) : null}
          </>}
        </div>
        <div className="dialog-footer success-actions">
          <button className="button button-start" type="button" onClick={onContinueSandbox}>Continue in sandbox mode</button>
          <button className="button button-secondary" type="button" onClick={onReturnToMenu}>Return to scenario menu</button>
          {hasNextScenario || (!success.ards && !success.preload) ? <button className="button button-secondary" type="button" onClick={onNextScenario} disabled={!hasNextScenario}>
            {hasNextScenario ? 'Proceed to next scenario' : 'Next scenario coming soon'}
          </button> : null}
        </div>
      </SimulationDialog>
  );
}
