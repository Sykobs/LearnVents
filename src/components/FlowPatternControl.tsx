import type { FlowPattern } from '../domain';
import { FLOW_PATTERNS, FLOW_PATTERN_LABELS, normalizedInspiratoryFlow } from '../engine/inspiratoryFlow';

const previewPaths = Object.fromEntries(FLOW_PATTERNS.map((pattern) => {
  const flow = Array.from({ length: 25 }, (_, index) => {
    const fraction = index / 24;
    return `L ${6 + fraction * 60} ${25 - normalizedInspiratoryFlow(pattern, fraction) * 21}`;
  });
  return [pattern, `M 1 25 H 6 ${flow.join(' ')} V 25 H 71`];
}));

interface Props {
  selected: FlowPattern;
  active: FlowPattern;
  riseTimeMs: number;
  onChange: (pattern: FlowPattern) => void;
  onRiseTimeChange: (milliseconds: number) => void;
}

export function FlowPatternControl({
  selected, active, riseTimeMs, onChange, onRiseTimeChange,
}: Props) {
  return (
    <fieldset className="flow-pattern-control">
      <legend>Inspiratory flow pattern</legend>
      <div className="flow-pattern-options">
        {FLOW_PATTERNS.map((pattern) => (
          <label className="flow-pattern-option" key={pattern}>
            <input type="radio" name="inspiratory-flow-pattern" value={pattern} checked={selected === pattern} onChange={() => onChange(pattern)} />
            <span className="flow-pattern-tile">
              <svg viewBox="0 0 72 28" aria-hidden="true" focusable="false">
                <path className="pattern-baseline" d="M1 25H71" />
                <path d={previewPaths[pattern]} />
              </svg>
              <strong>{FLOW_PATTERN_LABELS[pattern]}</strong>
              {pattern === 'full-ramp' || pattern === 'half-ramp' ? <small>{pattern === 'full-ramp' ? '100%' : '50%'} deceleration</small> : null}
            </span>
          </label>
        ))}
      </div>
      {selected === 'sine' ? <p className="flow-pattern-summary">The sine profile rises to peak over the first half of inspiration.</p> : (
        <label className="flow-rise-control">
          <span>Inspiratory rise time</span>
          <select value={riseTimeMs} onChange={(event) => onRiseTimeChange(Number(event.currentTarget.value))}>
            <option value={0}>0 ms (immediate)</option>
            {[25, 50, 75, 100, 150, 200].map((time) => <option key={time} value={time}>{time} ms</option>)}
          </select>
        </label>
      )}
      {selected !== active ? <p className="flow-pattern-summary"><span className="pending-indicator">Active pattern: {FLOW_PATTERN_LABELS[active]}</span></p> : null}
    </fieldset>
  );
}
