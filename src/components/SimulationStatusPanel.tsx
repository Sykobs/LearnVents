import type { GasExchangeConfiguration, ScenarioCompletionBlocker, SimulationScenario, SimulationState } from '../domain';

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

export function SimulationStatusPanel({ session, scenario }: { session: SimulationState; scenario: SimulationScenario }) {
  if (session.sandboxMode || session.status === 'ready' || session.status === 'failed') return null;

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
