import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { SimulationEngine } from '../engine/simulationEngine';
import { dyssynchronyEncounters } from '../scenarios/dyssynchronyAssessment';
import { DyssynchronyDebrief, DyssynchronySummary } from './DyssynchronyAssessmentPanels';
import { DyssynchronyAssessmentWorkspace } from './DyssynchronyAssessmentWorkspace';

it('opens the single assessment on Bed 1 with a briefing and without the training controls', () => {
  const html = renderToStaticMarkup(createElement(DyssynchronyAssessmentWorkspace, { onBack() {} }));
  expect(html).toContain('Troubleshooting Ventilator Dyssynchrony');
  expect(html).toContain('Bed 1');
  expect(html).toContain('Record your diagnosis to unlock the settings');
  expect(html).toContain('Begin encounter');
  expect(html).not.toContain('Simulated patient effort');
  expect(html).not.toContain('Show breathing event markers');
  expect(html).not.toContain('Show pressure breakdown');
  expect(html).not.toContain('Show circuit and tissue traces');
  expect(html).not.toContain('Inspiratory trigger markers');
});

it('reveals the before and after waveform replays and scores diagnosis separately from correction', () => {
  const [encounter] = dyssynchronyEncounters;
  const engine = new SimulationEngine(encounter.scenario);
  engine.start();
  engine.advance(14);
  const captured = engine.getSnapshot(false, false);
  const attempt = { encounter, diagnoses: encounter.diagnoses, clues: encounter.clues, before: captured, after: captured };
  const wrongClue = renderToStaticMarkup(createElement(DyssynchronyDebrief,
    { attempt: { ...attempt, clues: ['missed-deflection'] }, actions: null }));
  expect(wrongClue).toContain('Diagnosis or supporting evidence needs review');
  const review = renderToStaticMarkup(createElement(DyssynchronyDebrief, { attempt, actions: null }));
  expect(review).toContain('Correct pattern and supporting evidence');
  expect(review).toContain('Correction was not verified');
  expect(review).toContain('Shading shows the duration of patient effort');
  expect(review).toContain('Before adjustments');
  expect(review).toContain('After adjustments');
  const summary = renderToStaticMarkup(createElement(DyssynchronySummary, { attempts: [attempt], onBack() {}, onRestart() {} }));
  expect(summary).toContain('1 of 1 diagnoses supported');
  expect(summary).toContain('0 of 1 corrections verified');
});
