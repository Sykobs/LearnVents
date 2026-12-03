import { ardsFailureLabels } from '../engine/ardsAssessment';
import { PreloadStatus } from './PreloadPanels';
import type { ArdsObjective, GasExchangeConfiguration, ScenarioCompletionBlocker, SimulationScenario, SimulationState } from '../domain';

function objectiveMessage(
  blocker: ScenarioCompletionBlocker,
  rules: GasExchangeConfiguration['completion'],
  autoPeepTarget: number,
  observedVentilationLpm: number | null,
): string {
  switch (blocker) {
    case 'end-expiratory-autopeep':
      return `AutoPEEP at the end of the last breath was above ${autoPeepTarget} cmH₂O.`;
    case 'absolute-distension':
      return 'Total end-expiratory pressure remains too high relative to the starting PEEP.';
    case 'regional-trapping':
      return 'A lung compartment is still more distended than at the start of the case.';
    case 'regional-overdistension':
      return 'A compartment is stiffer and at higher pressure at end inspiration than at the start.';
    case 'forecast-pending':
      return 'Calculating the forecast for current settings.';
    case 'mechanics-forecast-unavailable':
      return 'The forecast could not confirm stable lung emptying at these settings.';
    case 'projected-autopeep':
      return 'The current settings are projected to leave too much trapped gas.';
    case 'projected-regional-trapping':
      return 'The current settings are projected to worsen gas trapping in a lung compartment.';
    case 'projected-regional-overdistension':
      return 'The current settings are projected to increase end-inspiratory stiffness and pressure in a compartment.';
    case 'projected-plateau':
      return 'The current settings are projected to exceed the plateau pressure limit.';
    case 'invalid-expiration':
      return 'No fresh alveolar gas reached the sensor on the last breath.';
    case 'tidal-volume':
      return `Delivered tidal volume must be ${Math.round(rules.minimumTidalVolumeL * 1000)}–${Math.round(rules.maximumTidalVolumeL * 1000)} mL.`;
    case 'alveolar-ventilation': {
      const observed = observedVentilationLpm === null ? 'is too low' : `was ${observedVentilationLpm.toFixed(2)} L/min`;
      return `Effective alveolar ventilation ${observed}. The target is at least ${rules.minimumAlveolarVentilationLpm.toFixed(2)} L/min.`;
    }
    case 'current-co2':
      return `Modelled CO₂ exceeded ${rules.maximumCo2MmHg} mmHg on the last breath.`;
    case 'co2-forecast-unavailable':
      return 'The forecast could not confirm stable CO₂ at these settings.';
    case 'projected-co2':
      return `The current settings are projected to raise CO₂ above ${rules.maximumCo2MmHg} mmHg.`;
  }
}

function ArdsStatus({ session, scenario }: { session: SimulationState; scenario: SimulationScenario }) {
  const result = session.ardsAssessment!;
  const rules = scenario.ardsAssessment!;
  const [low, high] = rules.tidalVolumeMlPerKg;
  const descriptions: Record<ArdsObjective, string> = {
    volume: 'Keep delivered Vt between ' + low + ' and ' + high + ' mL/kg PBW.',
    plateau: 'Reduce end-inspiratory pressure to ' + rules.plateauLimitCmH2O + ' cmH₂O or less.',
    hold: 'Confirm plateau pressure with an equilibrated inspiratory hold on the current settings.',
    oxygenation: 'Maintain a valid SpO₂ reading of at least ' + rules.minimumSpO2Percent + '%.',
    perfusion: 'Maintain MAP of at least ' + rules.minimumMapMmHg + ' mmHg.',
    ph: 'Maintain arterial pH of at least ' + rules.minimumPH.toFixed(2) + '.',
    abg: 'Draw a qualifying ABG on the current settings.',
    cutoff: 'The last breath reached the pressure cutoff.',
    pending: 'Waiting for the new ventilator settings to take effect.',
  };
  const completed = session.status === 'completed';
  return (
    <section className="simulation-status-panel" aria-labelledby="simulation-status-title">
      <h2 id="simulation-status-title">Simulation status</h2>
      <div className="simulation-status-content">
        {completed ? <p className="status-success">Objectives met</p> : <>
          {result.drivingPressureCmH2O !== null && result.drivingPressureCmH2O > rules.drivingPressureWarningCmH2O ? (
            <p className="status-warning"><strong>High driving pressure</strong>{' · '}
              Modelled {result.drivingPressureCmH2O.toFixed(1)} cmH₂O. Use inspiratory and expiratory holds to check plateau pressure and total PEEP.
            </p>
          ) : null}
          {result.objectives.length ? (
            <div className="status-objectives">
              <strong>{result.objectives.length === 1 ? 'Objective not met' : 'Objectives not met'}</strong>
              <ul>{result.objectives.map((item) => <li key={item}>{descriptions[item]}</li>)}</ul>
            </div>
          ) : null}
          {result.stabilitySeconds > 0 && result.stabilitySeconds < rules.stabilitySeconds && !session.holdActive &&
            !result.objectives.includes('pending') ? (
            <p className="status-timer status-success"><span>Stability check</span>
              <strong>{result.stabilitySeconds.toFixed(1)} <small>/ {rules.stabilitySeconds} s</small></strong>
            </p>
          ) : null}
          {(Object.keys(ardsFailureLabels) as (keyof typeof ardsFailureLabels)[]).filter((cause) => result.unsafeSeconds[cause] > 0)
            .map((cause) => <p className="status-timer status-warning" key={cause}>
              <span>{ardsFailureLabels[cause].title}</span>
              <strong>{result.unsafeSeconds[cause].toFixed(1)} <small>/ {rules.unsafeSeconds} s</small></strong>
            </p>)}
        </>}
      </div>
    </section>
  );
}

export function SimulationStatusPanel({ session, scenario }: { session: SimulationState; scenario: SimulationScenario }) {
  if (session.sandboxMode || session.status === 'ready' || session.status === 'failed') return null;
  if (session.preloadAssessment && scenario.preloadAssessment) {
    return <PreloadStatus session={session} assessment={session.preloadAssessment} rules={scenario.preloadAssessment} />;
  }
  if (session.ardsAssessment) return <ArdsStatus session={session} scenario={scenario} />;

  const safety = session.autoPeepSafety;
  const rules = scenario.autoPeepSafetyRules;
  const completion = scenario.gasExchange?.completion;
  const blockers = session.completionBlockers;
  const completed = session.status === 'completed';
  const waitingForBreath = completion && blockers === null;
  const objectives = completion && blockers?.length
    ? blockers.map((blocker) => ({
      blocker,
      text: objectiveMessage(blocker, completion, rules.successAutoPeepThresholdCmH2O, session.gasExchange?.lastBreathAlveolarVentilationLpm ?? null),
    }))
    : [];
  const recovery = safety.hyperinflationStatus === 'recovering';
  const warning = safety.hyperinflationStatus === 'worsening'
    ? 'End-expiratory AutoPEEP is rising.'
    : safety.hyperinflationStatus === 'persistently-elevated' && !blockers?.includes('end-expiratory-autopeep')
      ? 'Hyperinflation remains elevated.'
      : null;

  if (!completed && !waitingForBreath && !objectives.length && !safety.successConditionActive &&
      !safety.criticalErrorActive && !recovery && !warning) return null;

  return (
    <section className="simulation-status-panel" aria-labelledby="simulation-status-title">
      <h2 id="simulation-status-title">Simulation status</h2>
      <div className="simulation-status-content">
        {completed ? <p className="status-success">Objectives met</p> : (
          <>
            {safety.successConditionActive ? (
              <p className="status-timer status-success">
                <span>{completion ? 'Stability check · updated after each breath' : `Stability check · AutoPEEP ≤ ${rules.successAutoPeepThresholdCmH2O}`}</span>
                <strong>{safety.successConditionElapsedSeconds.toFixed(1)} <small>/ {(completion?.observationSeconds ?? rules.successDurationSeconds).toFixed(0)} s</small></strong>
              </p>
            ) : waitingForBreath || objectives.length ? (
              <div className={objectives.length ? 'status-objectives' : undefined} aria-live="polite">
                {waitingForBreath ? <p>Waiting for the next completed breath.</p> : null}
                {objectives.length === 1 ? <p><strong>Objective not met:</strong> {objectives[0].text}</p> : null}
                {objectives.length > 1 ? (
                  <>
                    <strong>Objectives not met:</strong>
                    <ul>{objectives.map(({ blocker, text }) => <li key={blocker}>{text}</li>)}</ul>
                  </>
                ) : null}
              </div>
            ) : null}
            {safety.criticalErrorActive ? (
              <p className="status-timer status-warning">
                <span>{safety.regionalOverdistensionActive ? 'Unsafe exposure · regional overdistension above baseline'
                  : safety.regionalTrappingActive ? 'Unsafe exposure · regional trapping above baseline'
                    : `Unsafe exposure · AutoPEEP > ${rules.excessiveAutoPeepCmH2O}`}</span>
                <strong>{safety.criticalErrorElapsedSeconds.toFixed(1)} <small>/ {rules.maximumUnsafeExposureSeconds.toFixed(0)} s</small></strong>
              </p>
            ) : null}
            {recovery ? <p className="status-success">Recovery in progress · evaluating ventilator changes.</p> : null}
            {warning ? <p className="status-warning">{warning}</p> : null}
          </>
        )}
      </div>
    </section>
  );
}
