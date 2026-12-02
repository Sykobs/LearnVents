import brandMark from '../assets/learnccrn.svg';
import ardsTrace from '../assets/home-ards-waveforms.json';
import { libraryPath } from '../siteRoutes';
import './learnccrn.css';

const breathWidth = 300;
const cycleWidth = 2 * breathWidth;
const artworkWidth = 2 * cycleWidth;
const signals = [
  { name: 'Pressure', color: '#f3cd6c', min: 5, max: 35, baseline: 10, top: 12 },
  { name: 'Flow', color: '#ee82ce', min: -80, max: 70, baseline: 0, top: 120 },
  { name: 'Volume', color: '#85dfa3', min: 280, max: 650, baseline: 280, top: 228 },
];
const signalY = (signal: typeof signals[number], value: number) =>
  signal.top + 83 - 70 * (value - signal.min) / (signal.max - signal.min);
const breathPaths = signals.map((signal, index) => ardsTrace.samples.map((sample, point) => {
  const x = point === ardsTrace.samples.length - 1 ? breathWidth : sample[0] / ardsTrace.durationSeconds * breathWidth;
  return (point === 0 ? 'M' : 'L') + x.toFixed(1) + ' ' + signalY(signal, sample[index + 1]).toFixed(1);
}).join(' '));

function VentilatorArtwork() {
  return <figure className="ccrn-artwork">
    <div className="ccrn-wave-window">
      <svg className="ccrn-strip" viewBox={'0 0 ' + artworkWidth + ' 330'} preserveAspectRatio="none" role="img"
        aria-label="Scrolling pressure, flow and volume traces from a simulated ARDS breath">
        <defs>
          <g id="ccrn-vent-cycle">
            {signals.map((signal, index) => <g key={signal.name}>
              <path className="ccrn-trace-baseline" d={'M0 ' + signalY(signal, signal.baseline) + 'H' + cycleWidth} />
              {[0, breathWidth].map((position) => <path key={position} d={breathPaths[index]} stroke={signal.color}
                transform={'translate(' + position + ' 0)'} className="ccrn-trace" />)}
            </g>)}
          </g>
        </defs>
        <use href="#ccrn-vent-cycle" />
        <use href="#ccrn-vent-cycle" x={cycleWidth} />
      </svg>
    </div>
  </figure>;
}

const pacingBeatInterval = cycleWidth / 2;
const pacingBeatScale = 0.5;
const pacingBeatEnd = breathWidth * pacingBeatScale;
const atrialSpikeX = 40;
const ventricularSpikeX = 107;
const pacedBeat = 'M0 97H' + atrialSpikeX + 'C46 97 50 86 58 86S73 97 84 97H' + ventricularSpikeX +
  'L120 144 126 141 132 146 151 97H162C184 97 204 83 224 83S250 97 264 97H300';

function PacingArtwork() {
  return <figure className="ccrn-artwork ccrn-pacing-artwork">
    <div className="ccrn-wave-window">
      <svg className="ccrn-strip" viewBox={'0 0 ' + artworkWidth + ' 180'} preserveAspectRatio="none" role="img"
        aria-label="Scrolling DDD paced ECG with atrial and ventricular pacing spikes">
        <defs>
          <g id="ccrn-pacing-cycle">
            {[0, pacingBeatInterval].map((position) => <g key={position} transform={`translate(${position} 0)`}>
              <g transform={`scale(${pacingBeatScale} 1)`}>
                <path className="ccrn-trace ccrn-ecg-trace" d={pacedBeat} />
                <path className="ccrn-trace ccrn-pacing-spike" d={'M' + atrialSpikeX + ' 97V65'} />
                <path className="ccrn-trace ccrn-pacing-spike" d={'M' + ventricularSpikeX + ' 97V42'} />
              </g>
              <path className="ccrn-trace ccrn-ecg-trace" d={`M${pacingBeatEnd} 97H${pacingBeatInterval}`} />
            </g>)}
          </g>
        </defs>
        <use href="#ccrn-pacing-cycle" />
        <use href="#ccrn-pacing-cycle" x={cycleWidth} />
      </svg>
    </div>
  </figure>;
}

export function LearnCCRNHome() {
  return <div className="ccrn-home">
    <header className="ccrn-header ccrn-container">
      <a className="ccrn-brand" href="/" aria-label="LearnCCRN home">
        <img src={brandMark} alt="" width="38" height="38" />
        <span>Learn<span>CCRN</span></span>
      </a>
    </header>
    <main>
      <section className="ccrn-banner ccrn-vent-banner" aria-labelledby="ccrn-vents-title">
        <div className="ccrn-banner-inner ccrn-container">
          <div className="ccrn-banner-copy">
            <h1 id="ccrn-vents-title">LearnVents</h1>
            <p>Practise ICU ventilator management through assessed scenarios and sandbox simulations.</p>
            <a className="ccrn-primary" href={libraryPath}>Open LearnVents <span aria-hidden="true">→</span></a>
          </div>
          <VentilatorArtwork />
        </div>
      </section>
      <section className="ccrn-banner ccrn-pacing-banner" aria-labelledby="ccrn-pacing-title">
        <div className="ccrn-banner-inner ccrn-container">
          <div className="ccrn-banner-copy">
            <h2 id="ccrn-pacing-title">LearnPacing</h2>
            <p>Cardiac pacing simulation and rhythm interpretation.</p>
            <span className="ccrn-primary">Coming Soon</span>
          </div>
          <PacingArtwork />
        </div>
      </section>
    </main>
    <footer className="ccrn-footer">For Educational Use Only</footer>
  </div>;
}
