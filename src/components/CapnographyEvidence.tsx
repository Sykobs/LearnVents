import type { TutorialEvidence } from '../scenarios/tutorials';
import { WaveformCursor } from './WaveformCursor';
import { pathFor } from './waveformChart';

const identity = (value: number) => value;
const litresPerMinute = (value: number) => value * 60;

export function CapnographyEvidence({ recording }: { recording: TutorialEvidence }) {
  const { waveforms, fromSeconds = 0, simulationTimeSeconds: end, measurements, capnogram } = recording;
  const duration = end - fromSeconds;
  const markers = capnogram?.markers ?? [];
  const lostSignal = waveforms.capnographyMmHg.find(({ value }) => value === null)?.timeSeconds;
  const volume = (value?: number) => value === undefined ? 'Unavailable' : Math.round(value * 1000) + ' mL';
  const co2 = measurements.endTidalCo2MmHg;
  return <figure className="capnography-evidence">
    <figcaption>{recording.label}</figcaption>
    {markers.length ? <p className="regional-note">A marks the early flat segment, B the rise, C the plateau and D the fall.</p> :
      <dl className="capnography-quiz-measurements">
        <div><dt>Inspired volume</dt><dd>{volume(measurements.deliveredTidalVolumeL?.value)}</dd></div>
        <div><dt>Returned volume</dt><dd>{volume(measurements.exhaledTidalVolumeL?.value)}</dd></div>
        <div><dt>EtCO₂</dt><dd>{co2 ? co2.value.toFixed(1) + ' mmHg' : 'Unavailable'}</dd></div>
      </dl>}
    <h3>CO₂ <small>mmHg</small></h3>
    <div className="wave-chart capnography-quiz-co2">
      <div className="y-labels" aria-hidden="true"><span>65</span><span>0</span></div>
      <WaveformCursor className="chart-grid" label="Recorded capnogram" unit="mmHg"
        traces={[{ samples: waveforms.capnographyMmHg, interpolation: 'zero-step' }]}
        start={fromSeconds} end={end} min={0} max={65}>
        <svg viewBox="0 0 540 110" preserveAspectRatio="none" aria-hidden="true">
          <path stroke="var(--mint)" d={pathFor(waveforms.capnographyMmHg, identity, 0, 65, end, 'zero-step', duration)} />
        </svg>
        {markers.map(({ label, timeSeconds }) => <span className="capnography-quiz-marker" aria-hidden="true" key={label}
          style={{ left: (timeSeconds - fromSeconds) / duration * 100 + '%' }}><b>{label}</b></span>)}
        {lostSignal !== undefined && <span className="capnography-quiz-missing"
          style={{ left: (lostSignal - fromSeconds) / duration * 100 + '%' }}>No signal</span>}
      </WaveformCursor>
    </div>
    <h3>Flow <small>L/min</small></h3>
    <div className="wave-chart capnography-quiz-flow">
      <div className="y-labels" aria-hidden="true"><span>60</span><span>0</span><span>−60</span></div>
      <WaveformCursor className="chart-grid" label="Aligned flow trace" unit="L/min"
        traces={[{ samples: waveforms.flowLps, display: litresPerMinute }]}
        start={fromSeconds} end={end} min={-60} max={60}>
        <span className="zero-baseline" style={{ top: '50%' }} />
        <svg viewBox="0 0 540 110" preserveAspectRatio="none" aria-hidden="true">
          <path stroke="var(--flow-color)" d={pathFor(waveforms.flowLps, litresPerMinute, -60, 60, end, 'linear', duration)} />
        </svg>
      </WaveformCursor>
    </div>
    <div className="x-labels"><span>{fromSeconds.toFixed(2)} s</span><span>Simulation time</span><span>{end.toFixed(2)} s</span></div>
    <p className="regional-note">Negative flow is expiration. Hover over a trace for a reading or click to pin it.</p>
  </figure>;
}
