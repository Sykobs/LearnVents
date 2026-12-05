import type { ReactNode } from 'react';

const icons: Record<string, ReactNode> = {
  demonstrator: <>
    <path className="scenario-glyph-axis" d="M7 8h78v34H7zm41 0v34M35 47h22" />
    <path className="scenario-glyph-mint" d="M12 32h6V19l5-4 4 5h9v12h7" />
    <path className="scenario-glyph-gold" d="M52 27h7l4 4 4-13 4 9h9" />
    <path className="scenario-glyph-rose" d="M54 35h8m5 0h11" />
  </>,
  'peak-and-plateau': <>
    <path className="scenario-glyph-axis" d="M6 6v38h80" />
    <path className="scenario-glyph-gold" d="M7 42h9l6-28 12-6 4 16h31l4 18h13" />
    <path className="scenario-glyph-mint" d="M7 42h9l10-22 8-3 4 7h31l4 18h13" />
    <circle className="scenario-glyph-gold scenario-glyph-solid" cx="34" cy="8" r="2" />
    <circle className="scenario-glyph-mint scenario-glyph-solid" cx="54" cy="24" r="2" />
  </>,
  'cuff-leak-or-obstruction': <>
    <path className="scenario-glyph-muted" d="M10 16h48q9 0 9 9v14M10 25h44q4 0 4 4v10" />
    <path className="scenario-glyph-mint" d="M17 20h27m-5-5 5 5-5 5" />
    <path className="scenario-glyph-rose" d="M46 24v12m-5-5 5 5 5-5m14-2 12-8m-6 0h6v6" />
    <path className="scenario-glyph-gold" d="m54 37 8-8m-8 0 8 8" />
  </>,
  'auto-peep': <>
    <path className="scenario-glyph-axis" d="M6 6v38h80M7 23h79" />
    <path className="scenario-glyph-mint" d="M8 23h8V10h9v13c0 21 14 14 24 9V10h10v13c0 21 14 14 24 9" />
    <path className="scenario-glyph-rose" d="M44 32h5m29 0h5" />
  </>,
  'driving-pressure': <>
    <path className="scenario-glyph-axis" d="M6 6v38h80" />
    <path className="scenario-glyph-mint" d="M8 38h10l6-26 7-3 4 8h17l4 21h26" />
    <path className="scenario-glyph-gold" d="M54 17h17m-7 0v21m-4-17 4-4 4 4m-8 13 4 4 4-4" />
  </>,
  'breath-timing': <>
    <path className="scenario-glyph-axis" d="M7 7v38h78" />
    <path className="scenario-glyph-mint" d="M9 22h6V9h13v13h28V9h13v13h14" />
    <path className="scenario-glyph-gold" d="M9 41h6V28h13v13h13V28h13v13h13V28h13v13h3" />
  </>,
  'capnography-phases': <>
    <path className="scenario-glyph-axis" d="M6 6v38h80" />
    <path className="scenario-glyph-muted" d="M10 39h10l4-24h25v24h32" />
    <path className="scenario-glyph-mint" d="M10 39h10c8 0 11-10 19-14s19-6 29-7v21h13" />
  </>,
  'sandbox-dyssynchrony': <>
    <path className="scenario-glyph-axis" d="M5 40h82" />
    <path className="scenario-glyph-mint" d="M5 36h12l4 8 5-12 5-18 8-4 9 7v19h13l5 7 6-7h15" />
    <path className="scenario-glyph-rose" strokeDasharray="3 4" d="M10 25h8m32 0h10m14 0h10" />
  </>,
  'dyssynchrony-assessment': <>
    <path className="scenario-glyph-muted" d="M5 41h82" />
    <path className="scenario-glyph-gold" d="M5 39h9v-22l6-4 6 8 8-6v24h10v-20l5-5h8v25h5v-20l5-5h9v25h11" />
    <path className="scenario-glyph-rose" d="M14 45h20m10 0h32" />
  </>,
  'cardiac-auto-trigger': <>
    <path className="scenario-glyph-muted" d="M5 33h82" />
    <path className="scenario-glyph-rose" d="M5 33h10l4-5 4 11 5-23 5 17h10l4-5 4 11 5-23 5 17h10l4-5 4 11 5-23 3 17" />
    <path className="scenario-glyph-mint" d="M5 43h24V8h13v35h14V8h13v35h18" />
  </>,
  'haemodynamic-deterioration': <>
    <path className="scenario-glyph-gold" d="M5 16h26V7h55" />
    <path className="scenario-glyph-rose" d="M5 30h7l3-11 5 5 4 6h10l3-9 5 6 4 6h9l3-6 5 5 4 6h9l3-3 6 6" />
  </>,
  'severe-asthma': <>
    <path d="M4 28h84" className="scenario-trace-axis scenario-trace-baseline" />
    <path className="scenario-trace-line" d="M4 32h12C20 31 21 9 28 9s15 8 25 19c2 3 1 14 4 14 9-4 19-8 31-9" />
  </>,
  ards: <>
    <path className="scenario-glyph-axis" d="M9 6v39h75M9 32h4m-4-13h4m19 26v-4m23 4v-4m22 4v-4" />
    <path className="scenario-glyph-gold scenario-glyph-shaded"
      d="M13 42C22 42 34 36 45 29C57 21 67 18 82 17C74 14 66 12 58 13C45 14 32 23 23 31C17 36 14 39 13 42Z" />
  </>,
  'linear-thorax': <>
    <path className="scenario-glyph-axis" d="M11 7v36h69M11 31h5M11 19h5m17 24v-5m22 5v-5m22 5v-5" />
    <path className="scenario-glyph-mint" d="M17 39 75 10" />
    <g className="scenario-glyph-mint scenario-glyph-solid">
      <circle cx="29" cy="33" r="2" /><circle cx="46" cy="24.5" r="2" /><circle cx="63" cy="16" r="2" />
    </g>
  </>,
  'stiff-chest-wall': <>
    <g className="scenario-glyph-gold">
      <path d="M46 8v36M45 14c-7-6-16-5-20 1m22-1c7-6 16-5 20 1M45 23c-9-7-20-6-25 0m27 0c9-7 20-6 25 0M45 32c-9-6-19-5-24 1m26-1c9-6 19-5 24 1M44 40c-6-4-13-4-18 0m22 0c6-4 13-4 18 0" />
    </g>
    <path className="scenario-glyph-muted" d="M4 26h11l-4-4m4 4-4 4m77-4H77l4-4m-4 4 4 4" />
  </>,
  'recruitable-lung': <>
    <path className="scenario-glyph-mint scenario-glyph-shaded"
      d="M40 14C36 10 31 12 25 18C18 25 14 33 14 40C14 46 21 46 28 43L38 39C41 38 42 36 42 32V20Q42 16 40 14Z" />
    <path className="scenario-glyph-muted scenario-glyph-shaded"
      d="M53 21C56 18 60 19 65 24C71 29 75 35 75 39C75 43 71 44 67 43L55 39C52 38 51 36 51 32V25Q51 22 53 21Z" />
    <path className="scenario-glyph-mint" d="M46 5v12l-8 8-10 6m10-6-3 10" />
    <path className="scenario-glyph-muted" d="m46 17 10 11 10 7" />
  </>,
  'airway-closure-asthma': <>
    <path className="scenario-glyph-mint" strokeWidth="3" d="M45 6v12L28 30m0 0-15 2m15-2-6 13m6-13 7 9M45 18l12 8" />
    <path className="scenario-glyph-muted" strokeDasharray="3.5 4" d="m65 32 14 5m-14-5 3 12" />
    <path className="scenario-glyph-gold" strokeWidth="3" d="m58 33 7-8" />
  </>,
  'circulation-recruitable': <>
    <path className="scenario-glyph-muted" d="M7 42h34V10h43" />
    <path className="scenario-glyph-mint" d="M7 30h8l4-3 3 8 5-15 5 10h17l4-3 3 8 5-15 5 10h18" />
  </>,
  'circulation-limited': <>
    <path className="scenario-glyph-muted" d="M7 42h34V10h43" />
    <path className="scenario-glyph-rose" d="M7 29h8l4-3 3 8 5-15 5 10h10l7 7h5l4-2 3 4 5-7 4 5h14" />
  </>,
  'low-vq': <>
    <path className="scenario-glyph-muted" strokeDasharray="2.5 4" d="M47 16h32" />
    <path className="scenario-glyph-mint" d="M12 16h29l-5-5m5 5-5 5" />
    <path className="scenario-glyph-rose" strokeWidth="3" d="M12 35h67l-6-6m6 6-6 6" />
  </>,
  'recruitable-shunt': <>
    <path className="scenario-glyph-muted" d="M10 26h13c9 0 9-10 18-10h10c9 0 9 10 18 10h12" />
    <path className="scenario-glyph-mint" d="M40 6v6m6-8v8m6-6v6" />
    <path className="scenario-glyph-rose" strokeWidth="3" d="M10 26h13c9 0 9 14 18 14h10c9 0 9-14 18-14h12m0 0-6-5m6 5-6 5" />
  </>,
};

export function ScenarioCardIcon({ scenarioId }: { scenarioId: string }) {
  return (
    <svg className="scenario-card-trace" viewBox="0 0 92 52" fill="none" aria-hidden="true" focusable="false">
      {icons[scenarioId] ?? <path className="scenario-glyph-mint" d="M10 36h15l11-20 12 12 10-9 24 9" />}
    </svg>
  );
}
