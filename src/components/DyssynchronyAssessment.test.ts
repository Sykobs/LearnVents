import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { SimulationEngine } from '../engine/simulationEngine';
import type { PressureSupportSettings } from '../domain';
import { dyssynchronyEncounters, patternLabels, shuffleAssessmentChoices, waveformClues } from '../scenarios/dyssynchronyAssessment';
import { DyssynchronyBriefing, DyssynchronyDebrief, DyssynchronySummary } from './DyssynchronyAssessmentPanels';
import { DyssynchronyAssessmentWorkspace } from './DyssynchronyAssessmentWorkspace';
import { WaveformPanel } from './WaveformPanel';

it('opens the single assessment on Bed 1 with a briefing and without the training controls', () => {
  const html = renderToStaticMarkup(createElement(DyssynchronyAssessmentWorkspace, { onBack() {} }));
  expect(html).toContain('Troubleshooting Ventilator Dyssynchrony');
  expect(html).toContain('Bed 1');
  expect(html).toContain('Record your assessment to unlock the settings');
  expect(html).toContain('Begin encounter');
  expect(html).not.toContain('Simulated patient effort');
  expect(html).not.toContain('Show breathing event markers');
  expect(html).not.toContain('Show pressure breakdown');
  expect(html).not.toContain('Show circuit and tissue traces');
  expect(html).toContain('You will assess four beds.');
  expect(html).not.toContain('pressure-trigger-marker--');
});

it('reveals the before and after waveform replays and scores the waveform assessment separately from correction', () => {
  const [encounter] = dyssynchronyEncounters;
  const engine = new SimulationEngine(encounter.scenario);
  engine.start();
  engine.advance(14);
  const captured = engine.getSnapshot(false, false);
  const attempt = { encounter, patterns: encounter.patterns, clues: encounter.clues, before: captured, after: captured };
  const wrongClue = renderToStaticMarkup(createElement(DyssynchronyDebrief,
    { attempt: { ...attempt, clues: ['missed-deflection'] }, actions: null }));
  expect(wrongClue).toContain('Correct pattern and incorrect supporting evidence');
  const wrongPattern = renderToStaticMarkup(createElement(DyssynchronyDebrief,
    { attempt: { ...attempt, patterns: ['double-trigger'] }, actions: null }));
  expect(wrongPattern).toContain('Incorrect pattern and correct supporting evidence');
  const neither = renderToStaticMarkup(createElement(DyssynchronyDebrief,
    { attempt: { ...attempt, patterns: ['double-trigger'], clues: ['missed-deflection'] }, actions: null }));
  expect(neither).toContain('Incorrect pattern and incorrect supporting evidence');
  const review = renderToStaticMarkup(createElement(DyssynchronyDebrief, { attempt, actions: null }));
  expect(review).toContain('Correct pattern and supporting evidence');
  expect(review.indexOf('Your answer')).toBeLessThan(review.indexOf('Correct answer'));
  expect(review).toContain('Correction was not verified');
  expect(review).toContain('Shading shows the duration of patient effort');
  expect(review).toContain('Before adjustments');
  expect(review).toContain('After adjustments');
  const attempts = dyssynchronyEncounters.map((bed) => ({ ...attempt, encounter: bed, patterns: bed.patterns, clues: bed.clues }));
  const summary = renderToStaticMarkup(createElement(DyssynchronySummary, { attempts, onBack() {}, onRestart() {} }));
  expect(summary).toContain('4 of 4 waveform assessments correct');
  expect(summary).toContain('0 of 4 corrections verified');
  expect(summary).toContain('Bed 4');
});

it('addresses the nurse directly in Bed 2 and offers no skip in the Bed 4 briefing', () => {
  const [, second, , fourth] = dyssynchronyEncounters;
  const briefing = (encounter: typeof fourth) =>
    renderToStaticMarkup(createElement(DyssynchronyBriefing, { encounter, onBegin() {}, onBack() {} }));
  expect(briefing(second)).toContain('You have noticed closely spaced inspirations.');
  expect(briefing(fourth)).toContain('Bed 4');
  expect(briefing(fourth)).not.toMatch(/Skip|See assessment results/);
});

it('shuffles each answer list independently without losing choices', () => {
  const random = vi.spyOn(Math, 'random');
  try {
    random.mockReturnValue(0);
    expect(shuffleAssessmentChoices(patternLabels)).toEqual(['double-trigger', 'ineffective-trigger', 'auto-trigger', 'flow-starvation']);
    random.mockReturnValue(0.99);
    expect(shuffleAssessmentChoices(patternLabels)).toEqual(Object.keys(patternLabels));
    random.mockReturnValue(0);
    const clues = shuffleAssessmentChoices(waveformClues);
    expect(clues).not.toEqual(Object.keys(waveformClues));
    expect(clues.slice().sort()).toEqual(Object.keys(waveformClues).sort());
  } finally {
    random.mockRestore();
  }
});

it.each(['flow', 'pressure'] as const)('renders one coloured %s triangle per accepted trigger with the teaching overlay off', (kind) => {
  const encounter = dyssynchronyEncounters[kind === 'flow' ? 0 : 2];
  const engine = new SimulationEngine(encounter.scenario);
  if (kind === 'pressure') {
    const settings = encounter.scenario.initialSettings.ventilation as PressureSupportSettings;
    engine.updateSettings({ ventilation: { ...settings, trigger: { kind, dropCmH2O: 1 } } });
  }
  engine.start();
  engine.advance(8);
  const capture = engine.getMonitorSnapshot();
  const breathingEvents = capture.spontaneousBreathing!.events;
  const accepted = breathingEvents.filter((event) =>
    (event.kind === 'patient-trigger' || event.kind === 'auto-trigger') && event.triggerKind === kind);
  expect(accepted.length).toBeGreaterThan(0);
  const html = renderToStaticMarkup(createElement(WaveformPanel, {
    waveforms: capture.waveforms, measurements: capture.measurements, autoPeepSafety: capture.autoPeepSafety,
    activeTidalVolumeL: capture.activeSettings.tidalVolumeL, error: null, sandboxMode: false, gasExchangeEnabled: false,
    holdActive: capture.holdActive, holdRequest: capture.holdRequest, breathingEvents, showBreathingMarkers: false,
  }));
  expect(html.match(/class="pressure-trigger-marker pressure-trigger-marker--/g)).toHaveLength(accepted.length);
  expect(html).toContain('pressure-trigger-marker--' + kind + '"');
  expect(html).not.toContain('Show breathing event markers');
  expect(html).not.toContain('Trigger during patient effort');
});
