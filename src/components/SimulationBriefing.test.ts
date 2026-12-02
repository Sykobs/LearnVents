import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SimulationWorkspace } from './SimulationWorkspace';
import { SandboxBriefing } from './SandboxBriefing';
import { SimulationStatusPanel } from './SimulationStatusPanel';
import { EquipmentAlarmPanel, getPressureWaveformAlert } from './EquipmentAlarmPanel';
import { WaveformPanel } from './WaveformPanel';
import { RegionalMechanicsPanel } from './RegionalMechanicsPanel';
import { VentilatorLoops } from './VentilatorLoops';
import { SimulationErrorModal, SimulationSuccessModal } from './ScenarioDialogs';
import type { ScenarioCompletionBlocker, SimulationError, SimulationState, SimulationSuccess, VentilatorLoopBreath } from '../domain';
import { SimulationEngine } from '../engine/simulationEngine';
import { severeAsthmaScenario } from '../scenarios/severeAsthma';
import { thoracicFixtures } from '../scenarios/thoracicFixtures';
import { cardiacAutoTriggerScenario } from '../scenarios/cardiacAutoTrigger';
import { dyssynchronyPresets, findDyssynchronyPreset } from '../scenarios/dyssynchrony';
import { sandboxModels } from '../scenarios/sandboxes';

describe('severe asthma simulation briefing', () => {
  it('appears while the simulation is ready and before its begin button is activated', () => {
    const markup = renderToStaticMarkup(createElement(SimulationWorkspace, {
      scenario: severeAsthmaScenario,
      onBack: () => undefined,
      hasNextScenario: false,
      onNextScenario: () => undefined,
    }));

    expect(markup).toContain('SCENARIO BRIEFING');
    expect(markup).toContain('Begin simulation');
    expect(markup).toContain('Predicted Body Weight (PBW)');
    expect(markup).toContain('Severe Asthma');
    expect(markup).toMatch(/AutoPEEP above 5 cmH₂O[^.]*unsafe exposure timer/);
    expect(markup).toContain('while the simulator checks for recovery');
    expect(markup).toContain('Keep AutoPEEP at or below <strong>5 cmH₂O</strong> for <strong>15 seconds</strong>');
    expect(markup).toContain('>Objective<');
    expect(markup).toContain('Permissive hypercapnia may be necessary.');
    expect(markup).toContain('240–480 mL per breath');
    expect(markup).toContain('at or below 85 mmHg');
    expect(markup).toMatch(/first minute is for assessment|60 second grace period/);
    expect(markup).toContain('The simulation fails after 30 seconds of unsafe exposure.');
    expect(markup).toContain('>Alarm limits</legend>');
    expect(markup).not.toContain('>Inspiratory cutoff<');
    expect(markup).toContain('High EtCO₂');
    expect(markup).toContain('Low EtCO₂');
    expect(markup).not.toContain('High MAP');
    expect(markup).not.toContain('Low SpO₂');
    expect(markup).toContain('60.0 kg');
    expect(markup).toContain('Capnography');
    expect(markup).toContain('No valid alveolar sample');
    expect(markup).toContain('Show regional lung mechanics');
    expect(markup).not.toContain('class="regional-legend"');
    const regionalPanel = markup.indexOf('aria-labelledby="regional-mechanics-title"');
    expect(regionalPanel).toBeGreaterThan(markup.indexOf('Pressure–volume loop'));
    expect(markup.slice(regionalPanel)).toContain('Fast compartment');
    expect(markup.slice(regionalPanel)).toContain('Fast compartment elastic pressure versus volume');
    expect(markup.slice(regionalPanel)).toContain('Shared pleural pressure');
    expect(markup.slice(regionalPanel)).toContain('Recruited fraction');
    expect(markup).not.toContain('Compare expiratory flows');
    expect(markup).not.toContain('Show ventilator loops');
    expect(markup).toMatch(/<input type="checkbox"\/>Show circuit and tissue traces/);
    expect(markup).toContain('Flow–volume loop');
    expect(markup).toContain('Pressure–volume loop');
    expect(markup).not.toContain('Show regional pressure–volume curves');
    expect(markup).not.toContain('Show thoracic mechanics and regional aeration');
    expect(markup).toContain('CO₂ trend');
    expect(markup).toContain('Peak inspiratory flow');
    const settings = markup.match(/<aside class="settings-panel"[^>]*>(.*?)<\/aside>/)?.[1];
    const measurements = markup.match(/<aside class="measurements-panel"[^>]*>(.*?)<\/aside>/)?.[1];
    expect(settings).toBeDefined();
    for (const label of ['Mean flow', 'Flow delivery time', 'Patient information']) {
      expect(measurements).toContain(label);
      expect(settings).not.toContain(label);
    }
    expect(markup).toContain('100% deceleration');
    expect(markup).toContain('50% deceleration');
    expect(markup).not.toContain('aria-label="FiO₂"');
    expect(markup).not.toContain('Terminal error');
    expect(markup).not.toContain('Predicted Pplat');
    expect(markup).not.toContain('Unsafe exposure ·');
    expect(markup).not.toContain('Success · AutoPEEP');
    expect(markup).toContain('Inspiratory hold');
    expect(markup).toContain('Expiratory hold');
    expect(markup).toContain('00:00');
    expect(markup).toContain('Ready');
    expect(markup).not.toContain('Running');
    expect(markup).not.toContain('3.00 seconds');
  });
});

it('places enabled equipment assessments above the waveforms', () => {
  const markup = renderToStaticMarkup(createElement(SimulationWorkspace, {
    scenario: { ...severeAsthmaScenario, equipmentFaults: { initial: {} } },
    teachingMode: true,
    onBack: () => undefined,
    hasNextScenario: false,
    onNextScenario: () => undefined,
  }));

  expect(markup).toContain('>Inspect circuit</button>');
  expect(markup.indexOf('>Inspect circuit</button>')).toBeLessThan(markup.indexOf('aria-label="Pressure waveform"'));
});

it('exposes the cardiac exercise within the shared dyssynchrony sandbox', () => {
  expect(sandboxModels.some(({ scenario }) => scenario === cardiacAutoTriggerScenario)).toBe(false);
  const model = sandboxModels.find(({ id }) => id === 'dyssynchrony')!;
  const briefing = renderToStaticMarkup(createElement(SandboxBriefing, {
    model, onBack() {}, onStart() {},
  }));
  for (const name of ['Dyssynchrony patterns', 'Flow starvation', 'Double triggering', 'Ineffective triggering',
    'Cardiac auto-triggering', 'Available combinations']) {
    expect(briefing).toContain(name);
  }

  const cardiac = findDyssynchronyPreset(model.presets!, ['auto-trigger'])!;
  const markup = renderToStaticMarkup(createElement(SimulationWorkspace, {
    scenario: cardiac.scenario, teachingMode: true,
    onBack: () => undefined, hasNextScenario: false, onNextScenario: () => undefined,
  }));
  for (const label of ['PSV · Pressure support', 'Flow trigger', 'Pressure trigger', 'Expiratory trigger (ETS)',
    'Apnoea backup', 'Backup tidal volume', 'Peak inspiratory effort', 'Cardiac oscillation', 'Show breathing event markers']) {
    expect(markup).toContain(label);
  }
  expect(markup).toContain('<option value="VCV" selected="">Volume control</option>');
  expect(markup).not.toContain('class="regional-legend"');
});

describe('regional lung mechanics panel', () => {
  it('shows recruitment trends while waveform overlays are off', () => {
    const scenario = thoracicFixtures.recruitable;
    const engine = new SimulationEngine(scenario, true);
    engine.start();
    engine.advance(0.02);
    const session = engine.getSnapshot(false, false, false, true);
    expect(session.regions![0].traces.flowLps).toHaveLength(0);

    const markup = renderToStaticMarkup(createElement(RegionalMechanicsPanel, {
      regions: session.regions!,
      compartments: scenario.compartments,
      totalTrappedVolumeL: session.totalTrappedVolumeL!,
    }));
    expect(markup).toContain('Dependent recruitment trend');
  });
});

it('places both PSV trigger types on the pressure time axis even with the teaching overlay off', () => {
  const engine = new SimulationEngine(cardiacAutoTriggerScenario, true);
  engine.start();
  engine.advance(12);
  const session = engine.getSnapshot(false);
  const markup = renderToStaticMarkup(createElement(WaveformPanel, {
    holdActive: null, holdRequest: null, waveforms: session.waveforms, measurements: session.measurements,
    autoPeepSafety: session.autoPeepSafety, activeTidalVolumeL: 0.42, error: null, sandboxMode: true,
    gasExchangeEnabled: false, showBreathingMarkers: false, breathingEvents: [
      { timeSeconds: 1, kind: 'patient-trigger', triggerKind: 'flow' },
      { timeSeconds: 3, kind: 'auto-trigger', triggerKind: 'flow' },
      { timeSeconds: 8, kind: 'patient-trigger', triggerKind: 'pressure' },
      { timeSeconds: 9, kind: 'backup' },
    ],
  }));
  const pressure = markup.match(/aria-label="Pressure waveform".*?<\/article>/)?.[0];
  expect(pressure).toContain('pressure-trigger-marker--flow" style="left:10%" role="img" aria-label="Flow trigger · 3.00 s"');
  expect(pressure).toContain('pressure-trigger-marker--pressure" style="left:60%" role="img" aria-label="Pressure trigger · 8.00 s"');
  expect(markup.match(/class="pressure-trigger-marker pressure-trigger-marker--/g)).toHaveLength(2);
});

it('reports auto-triggering and missed efforts together when the teaching overlay is on', () => {
  const preset = findDyssynchronyPreset(dyssynchronyPresets, ['auto-trigger', 'ineffective-trigger'])!;
  const engine = new SimulationEngine(preset.scenario, true);
  engine.start();
  engine.advance(10);
  const session = engine.getMonitorSnapshot();
  const markup = renderToStaticMarkup(createElement(WaveformPanel, {
    holdActive: null, holdRequest: null, waveforms: session.waveforms, measurements: session.measurements,
    autoPeepSafety: session.autoPeepSafety, activeTidalVolumeL: session.activeSettings.tidalVolumeL, error: null,
    sandboxMode: true, gasExchangeEnabled: false, showBreathingMarkers: true,
    breathingEvents: session.spontaneousBreathing!.events, dyssynchrony: session.spontaneousBreathing!.dyssynchrony,
  }));
  expect(markup).toContain('<strong>Auto-triggering.</strong>');
  expect(markup).toContain('<strong>Ineffective triggering.</strong>');
});

it('offers both assist–control modes in the dyssynchrony sandbox', () => {
  const [preset] = dyssynchronyPresets;
  const markup = renderToStaticMarkup(createElement(SimulationWorkspace, {
    scenario: preset.scenario, teachingMode: true, onBack: () => undefined,
    hasNextScenario: false, onNextScenario: () => undefined,
  }));
  expect(markup).toContain('VC-A/C · Volume assist–control');
  expect(markup).toContain('PC-A/C · Pressure assist–control');
  expect(markup).toContain('Assist–control trigger');
  expect(markup).not.toContain('aria-label="Dyssynchrony feedback"');
});

describe('pressure waveform alerts', () => {
  it('clears an alarm raised at 35 when the threshold is changed to 40 during expiration', () => {
    const engine = new SimulationEngine(severeAsthmaScenario, true);
    engine.updateSettings({
      tidalVolumeL: 0.44, respiratoryRateBpm: 11, inspiratoryFlowLps: 1.5, flowPattern: 'half-ramp',
    });
    engine.start();
    engine.advance(0.8);
    const before = engine.getSnapshot(false);
    expect(before.phase).toBe('expiration');
    expect(before.measurements.peakInspiratoryPressureCmH2O?.value).toBeGreaterThan(35);
    expect(before.measurements.peakInspiratoryPressureCmH2O?.value).toBeLessThan(40);
    expect(getPressureWaveformAlert(before)).toBe('alarm');

    engine.updateSettings({ highPressureAlarmCmH2O: 40 });
    const after = engine.getSnapshot(false);
    expect(getPressureWaveformAlert(after)).toBeUndefined();
    expect(after.activeSettings.highPressureAlarmCmH2O).toBe(40);
    expect(after.activeSettings.inspiratoryPressureCutoffCmH2O).toBe(50);
    expect(after.pendingSettings).toBeNull();
    expect(after.equipmentAlarms).toContainEqual(expect.objectContaining({ kind: 'high-pressure', limit: 35 }));
    engine.updateSettings({ highPressureAlarmCmH2O: 35 });
    expect(getPressureWaveformAlert(engine.getSnapshot(false))).toBeUndefined();
    engine.updateSettings({ highPressureAlarmCmH2O: 40 });
    engine.advance(6);
    expect(getPressureWaveformAlert(engine.getSnapshot(false))).toBeUndefined();
  });

  it('highlights only the pressure waveform, with cutoff taking priority over the high-pressure alarm', () => {
    const initial = new SimulationEngine(severeAsthmaScenario).getSnapshot(false);
    const warning: SimulationState = { ...initial, simulationTimeSeconds: 1.5, lastHighPressureAlarmAtSeconds: 1 };
    const renderWaveforms = (session: SimulationState) => renderToStaticMarkup(createElement(WaveformPanel, {
      holdActive: null, holdRequest: null, waveforms: session.waveforms, measurements: session.measurements,
      autoPeepSafety: session.autoPeepSafety, activeTidalVolumeL: 0.42, error: null, sandboxMode: false,
      gasExchangeEnabled: false, pressureAlert: getPressureWaveformAlert(session),
    }));
    expect(renderWaveforms(warning)).toContain('class="wave-card pressure-alert--alarm" aria-label="Pressure waveform"');
    const limited: SimulationState = {
      ...warning,
      activeEquipmentAlarms: ['high-pressure', 'pressure-limit'],
      equipmentAlarmDetails: [
        { kind: 'high-pressure', priority: 'warning', activeSeconds: 0.5, acknowledged: false },
        { kind: 'pressure-limit', priority: 'urgent', activeSeconds: 0.2, acknowledged: false },
      ],
      pressureLimitedBreath: { breathNumber: 1, timeSeconds: 1.3, patientVolumeL: 0.1 },
    };
    const markup = renderWaveforms(limited);
    expect(markup).toContain('class="wave-card pressure-alert--cutoff" aria-label="Pressure waveform"');
    expect(markup).toContain('class="wave-card" aria-label="Flow waveform"');
    expect(markup).toContain('>Pressure cutoff</span>');
    const alarms = renderToStaticMarkup(createElement(EquipmentAlarmPanel, { session: limited }));
    expect(alarms).toMatch(/equipment-alarm-row--urgent.*Inspiratory pressure cutoff/);
    expect(alarms).toMatch(/equipment-alarm-row--warning.*High airway pressure/);
    expect(getPressureWaveformAlert({ ...limited, simulationTimeSeconds: 4, activeEquipmentAlarms: [] })).toBeUndefined();
    expect(renderToStaticMarkup(createElement(EquipmentAlarmPanel, {
      session: { ...initial, equipmentAlarmDetails: [
        { kind: 'low-expired-volume', priority: 'warning', activeSeconds: 0, acknowledged: false },
      ] },
    }))).toContain('Low expired tidal volume');
  });
});

describe('simulation objective status', () => {
  it.each<{ blockers: ScenarioCompletionBlocker[]; heading: string }>([
    { blockers: ['alveolar-ventilation'], heading: 'Objective not met:' },
    { blockers: ['tidal-volume', 'alveolar-ventilation'], heading: 'Objectives not met:' },
  ])('renders $heading alongside the relevant details', ({ blockers, heading }) => {
    const engine = new SimulationEngine(severeAsthmaScenario);
    engine.start();
    const initial = engine.getSnapshot(false);
    const markup = renderToStaticMarkup(createElement(SimulationStatusPanel, {
      session: { ...initial, completionBlockers: blockers },
      scenario: severeAsthmaScenario,
    }));

    expect(markup).toContain('Simulation status');
    expect(markup).toContain(heading);
    expect(markup).toContain('Effective alveolar ventilation');
    expect(markup).not.toContain('Stability check');
    if (blockers.length > 1) expect(markup).toContain('240–480 mL');
  });
});

describe('ventilator loops', () => {
  it('renders both traces with visible strokes and no fill in the SVG markup', () => {
    const breath: VentilatorLoopBreath = {
      breathNumber: 1, startVolumeL: 0.45, equilibriumVolumeL: 0.12, tidalVolumeL: 0.3,
      peakFlowLps: 1, pressureScaleHintCmH2O: 40,
      entry: { volumeL: 0.45, flowLps: -0.15, pressureCmH2O: 4, phase: 'expiration', timeSeconds: 0, sequence: 0, regions: [] },
      samples: [
        { volumeL: 0.45, flowLps: 0, pressureCmH2O: 10, phase: 'inspiration', timeSeconds: 0, sequence: 1, regions: [] },
        { volumeL: 0.6, flowLps: 1, pressureCmH2O: 28, phase: 'inspiration', timeSeconds: 0.3, sequence: 2, regions: [] },
        { volumeL: 0.55, flowLps: -0.2, pressureCmH2O: 3, phase: 'expiration', timeSeconds: 0.6, sequence: 4, regions: [] },
        ...Array.from({ length: 30 }, (_, i) => ({
          volumeL: 0.55 - (i + 1) * 0.001, flowLps: -0.2, pressureCmH2O: 3,
          phase: 'expiration' as const, timeSeconds: 0.61 + i * 0.01, sequence: 5 + i, regions: [],
        })),
      ],
    };
    const markup = renderToStaticMarkup(createElement(VentilatorLoops, {
      history: { current: breath, previous: null, reference: null },
      compartments: [], onFreeze: () => undefined, onClear: () => undefined,
    }));

    expect(markup).toContain('Flow–volume loop');
    expect(markup).toContain('Pressure–volume loop');
    expect(markup.match(/<path[^>]+fill="none"/g)).toHaveLength(2);
    expect(markup).toContain('stroke="var(--flow-color, #e65ad9)"');
    expect(markup).toContain('stroke="var(--pressure-color, #f2c94c)"');
    expect(markup.match(/<title>Expiration<\/title>/g)).toHaveLength(2);
    const paths = [...markup.matchAll(/class="loop-trace" d="([^"]+)"/g)];
    expect(paths).toHaveLength(2);
    for (const [, path] of paths) {
      expect(path.match(/M /g)).toHaveLength(2);
      expect(path).not.toContain('Z');
    }
    const entryCoordinates = (path: string) => path.match(/^M ([\d.]+) ([\d.]+) L ([\d.]+) ([\d.]+)/)?.slice(1);
    const flowEntry = entryCoordinates(paths[0][1])!;
    const pressureEntry = entryCoordinates(paths[1][1])!;
    expect(flowEntry[0]).toBe(flowEntry[2]);
    expect(flowEntry[1]).not.toBe(flowEntry[3]);
    expect(pressureEntry[0]).not.toBe(pressureEntry[2]);
    expect(pressureEntry[1]).toBe(pressureEntry[3]);
    const initial = renderToStaticMarkup(createElement(VentilatorLoops, {
      history: { current: { ...breath, samples: breath.samples.slice(0, 1) }, previous: null, reference: null },
      compartments: [], onFreeze: () => undefined, onClear: () => undefined,
    }));
    expect(initial.match(/<text[^>]*>[^<]*<\/text>/g)).toEqual(markup.match(/<text[^>]*>[^<]*<\/text>/g));
  });
});

describe('simulation failure card', () => {
  it.each<{ error: SimulationError; reason: string }>([
    {
      error: { type: 'critical', timeSeconds: 20, autoPeepCmH2O: 6, durationSeconds: 15, thresholdCmH2O: 5 },
      reason: 'Sustained excessive hyperinflation',
    },
    {
      error: { type: 'terminal', timeSeconds: 5, plateauPressureCmH2O: 31, thresholdCmH2O: 30 },
      reason: 'Plateau pressure reached the safety limit',
    },
    {
      error: { type: 'co2', reason: 'no-effective-ventilation', timeSeconds: 30, alveolarCo2MmHg: 62, durationSeconds: 30, thresholdMmHg: null },
      reason: 'No effective alveolar ventilation',
    },
  ])('uses a shared failure title and explains $error.type failures', ({ error, reason }) => {
    const markup = renderToStaticMarkup(createElement(SimulationErrorModal, { error, onRetry: () => undefined }));

    expect(markup).toContain('>Simulation Failed</h2>');
    expect(markup).toContain(reason);
    expect(markup).toContain('Reset simulation');
  });
});

describe('scenario success debrief', () => {
  it('explains the effective settings change and offers the available next actions', () => {
    const success: SimulationSuccess = {
      timeSeconds: 25,
      initialAutoPeepCmH2O: 6,
      autoPeepCmH2O: 0.8,
      targetAutoPeepCmH2O: 2,
      durationSeconds: 15,
      initialSettings: { ...severeAsthmaScenario.initialSettings },
      settingsAtSuccess: { ...severeAsthmaScenario.initialSettings, respiratoryRateBpm: 10 },
    };
    const markup = renderToStaticMarkup(createElement(SimulationSuccessModal, {
      success,
      hasNextScenario: false,
      onContinueSandbox: () => undefined,
      onReturnToMenu: () => undefined,
      onNextScenario: () => undefined,
    }));

    expect(markup).toContain('AutoPEEP reduced');
    expect(markup).toContain('Respiratory rate:');
    expect(markup).toContain('14 → 10 /min');
    expect(markup).toContain('Lower rate gave more time to exhale.');
    expect(markup).toContain('Continue in sandbox mode');
    expect(markup).toContain('Return to scenario menu');
    expect(markup).toContain('Next scenario coming soon');
    expect(markup).not.toContain('Plateau pressure needed assessment');

    const pressureFeedback = renderToStaticMarkup(createElement(SimulationSuccessModal, {
      success: { ...success, unassessedPeakPressureAbovePeepCmH2O: 46.83 },
      hasNextScenario: false,
      onContinueSandbox: () => undefined,
      onReturnToMenu: () => undefined,
      onNextScenario: () => undefined,
    }));
    expect(pressureFeedback).toContain('Plateau pressure needed assessment');
    expect(pressureFeedback).toContain('46.8 cmH₂O');
    expect(pressureFeedback).toContain('Use an end-inspiratory hold and let the pressure settle.');
  });
});
