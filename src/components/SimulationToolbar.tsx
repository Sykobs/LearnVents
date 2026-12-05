import { useEffect, useState, type Ref } from 'react';
import type { HoldMode, SimulationState } from '../domain';

interface Props {
  session: SimulationState;
  onStart: () => void;
  onPause: () => void;
  onReset: () => void;
  onInspiratoryHold: () => void;
  onExpiratoryHold: () => void;
  hideHolds?: boolean;
  onViewBriefing?: () => void;
  reducedPace?: boolean;
  pauseButton?: Ref<HTMLButtonElement>;
}

const holdFeedback = {
  inspiratory: {
    title: 'Inspiratory hold during PSV',
    detail: 'If the patient keeps making an effort during the hold, muscle pressure can distort the plateau pressure. A passive plateau requires relaxed respiratory muscles and time for pressures to equilibrate.',
  },
  expiratory: {
    title: 'Expiratory hold during PSV',
    detail: 'An attempt to inhale during the hold can lower airway pressure. Active exhalation can raise it. Either can distort the measured total PEEP and the AutoPEEP calculated from it.',
  },
} satisfies Record<HoldMode, { title: string; detail: string }>;

function formatElapsed(seconds: number): string {
  const wholeSeconds = Math.floor(Math.max(0, seconds) + 1e-9);
  const minutes = Math.floor(wholeSeconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(wholeSeconds % 60).padStart(2, '0')}`;
}

export function SimulationToolbar({ session, onStart, onPause, onReset, onInspiratoryHold, onExpiratoryHold,
  hideHolds = false, onViewBriefing, reducedPace = false, pauseButton }: Props) {
  const [feedbackMode, setFeedbackMode] = useState<HoldMode | null>(null);
  const activePsv = session.activeSettings.ventilation?.mode === 'PSV' && !session.spontaneousBreathing?.backupActive;
  const waitingForBreath = session.spontaneousBreathing?.hasBreath === false;
  const feedback = activePsv && feedbackMode ? holdFeedback[feedbackMode] : null;
  useEffect(() => {
    if (!activePsv) setFeedbackMode(null);
  }, [activePsv]);
  const running = session.status === 'running';
  const ended = session.status === 'failed' || session.status === 'completed';
  const holdMode = session.holdActive ?? session.holdRequest;
  const handleHold = { inspiratory: onInspiratoryHold, expiratory: onExpiratoryHold };
  const statusLabel = session.status === 'running'
    ? 'Running'
    : session.status === 'paused'
      ? 'Paused'
      : session.status === 'failed'
        ? 'Failed'
        : session.status === 'completed'
          ? 'Completed'
          : 'Ready';
  return (
    <div className="simulation-toolbar">
      <div className="toolbar-main">
        <div className={`run-state state-${session.status}`}><span />{statusLabel}</div>
        {running && reducedPace ? <small className="simulation-pace" role="status">Simulation time is slowed</small> : null}
        <span className="elapsed-time"><span className="clock-icon">◷</span>{formatElapsed(session.simulationTimeSeconds)}</span>
        {running
          ? <button ref={pauseButton} className="button button-pause" type="button" onClick={onPause}><span aria-hidden="true">Ⅱ</span> Pause</button>
          : <button className="button button-start" type="button" onClick={onStart} disabled={ended}><span aria-hidden="true">▶</span> {session.status === 'paused' ? 'Resume' : ended ? statusLabel : 'Start simulation'}</button>}
        <button className="button button-reset" type="button" onClick={() => { setFeedbackMode(null); onReset(); }}><span aria-hidden="true">↻</span> Reset</button>
        {onViewBriefing ? <button className="button button-secondary button-briefing" type="button"
          disabled={ended} onClick={onViewBriefing}>View simulation briefing</button> : null}
      </div>
      {!hideHolds ? <div className="toolbar-holds" role="group" aria-label="Measurement maneuvers">
        <strong className="maneuver-heading">Maneuvers</strong>
        {(['inspiratory', 'expiratory'] as HoldMode[]).map((mode) => {
          const active = session.holdActive === mode;
          const queued = session.holdRequest === mode;
          const canCease = active || queued;
          const title = mode === 'inspiratory' ? 'Inspiratory hold' : 'Expiratory hold';
          return (
            <button
              className={`button button-hold button-hold-${mode} ${active ? 'is-active' : ''} ${queued ? 'is-pending' : ''}`}
              disabled={(!running && !canCease) || (holdMode !== null && !canCease) || (waitingForBreath && !activePsv)}
              key={mode}
              onClick={() => {
                if (activePsv && !canCease) setFeedbackMode(mode);
                handleHold[mode]();
              }}
              type="button"
              aria-pressed={active || queued}
              aria-label={active ? `Release ${mode} hold` : queued ? `Cancel queued ${mode} hold` : `Start ${mode} hold`}
              title={active
                ? `Click to release this ${mode} hold; it automatically releases after 10 seconds.`
                : queued
                  ? `Click to cancel this queued ${mode} hold; it automatically releases after 10 seconds once active.`
                  : waitingForBreath && activePsv ? 'Show hold feedback while waiting for the first breath.'
                  : 'Queues a zero-flow measurement hold; click again to cancel or release. Maximum duration: 10 seconds.'}
            >
              <span className="hold-mark" aria-hidden="true">{mode === 'inspiratory' ? 'I' : 'E'}</span>
              <span className="hold-copy"><strong>{title}</strong><small>{active ? 'Holding · tap to release' : queued ? 'Queued · tap to cancel' : 'Hold · up to 10 sec'}</small></span>
            </button>
          );
        })}
      </div> : null}
      {feedback ? (
        <aside className="psv-hold-feedback" aria-label="Hold feedback">
          <div role="status">
            <strong>{feedback.title}</strong>
            <p>A hold briefly blocks airflow. Breathing against the occlusion can be uncomfortable and interrupt the patient’s breathing rhythm.</p>
            <p>{feedback.detail}</p>
          </div>
          <button type="button" className="button button-secondary" onClick={() => setFeedbackMode(null)}>Dismiss</button>
        </aside>
      ) : null}
    </div>
  );
}
