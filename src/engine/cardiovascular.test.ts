import { describe, expect, it } from 'vitest';
import { circulationFixtures } from '../scenarios/circulationFixtures';
import { severeAsthmaScenario } from '../scenarios/severeAsthma';
import { CardiovascularModel } from './cardiovascular';
import { SimulationEngine } from './simulationEngine';
import { initialAeration } from './thoracicMechanics';

const fixture = circulationFixtures.circulationRecruitable;
const volumes = fixture.initialRegionalDistendingVolumesL!;
const lungs = fixture.compartments!;
const aeration = lungs.map(initialAeration);
const zeros = [0, 0];
const make = () => new CardiovascularModel(fixture.cardiovascular!, lungs, -5, volumes, aeration);

describe('optional circulation', () => {
  it('records a separate pleth pulse at the configured heart rate on the arterial sampling clock', () => {
    const heartRateBpm = 75;
    const model = new CardiovascularModel({ ...fixture.cardiovascular!, heartRateBpm }, lungs, -5, volumes, aeration);
    for (let sample = 1; sample <= 600; sample++) model.record(sample * 0.02);
    const { arterialPressure, pleth } = model.snapshot();
    expect(pleth.map(({ timeSeconds }) => timeSeconds)).toEqual(arterialPressure.map(({ timeSeconds }) => timeSeconds));
    expect(pleth.at(-1)!.timeSeconds - pleth[0].timeSeconds).toBeCloseTo(10);
    const peaks = pleth.filter((point, i) => point.value > 0.8 &&
      point.value > (pleth[i - 1]?.value ?? Infinity) && point.value > (pleth[i + 1]?.value ?? Infinity));
    expect(peaks.length).toBeGreaterThan(10);
    expect(peaks[1].timeSeconds - peaks[0].timeSeconds).toBeCloseTo(60 / heartRateBpm);
    const arterialPeak = arterialPressure.filter((point) => point.timeSeconds > peaks[0].timeSeconds - 0.3 &&
      point.timeSeconds < peaks[0].timeSeconds).reduce((a, b) => a.value > b.value ? a : b);
    expect(peaks[0].timeSeconds - arterialPeak.timeSeconds).toBeGreaterThan(0.05);
  });

  it.each([75, 98, 140])('records a dicrotic dip and rebound on each pulse at %s bpm', (heartRateBpm) => {
    const model = new CardiovascularModel({ ...fixture.cardiovascular!, heartRateBpm }, lungs, -5, volumes, aeration);
    for (let sample = 1; sample <= 150; sample++) model.record(sample * 0.02);
    const { arterialPressure } = model.snapshot();
    for (let beat = 0; beat < 3; beat++) {
      const phase = (timeSeconds: number) => timeSeconds * heartRateBpm / 60 - beat;
      const downslope = arterialPressure.filter(({ timeSeconds }) => phase(timeSeconds) >= 0.25 && phase(timeSeconds) <= 0.56);
      expect(downslope.some((point, i) => i > 0 && i < downslope.length - 1 &&
        point.value < downslope[i - 1].value && point.value < downslope[i + 1].value)).toBe(true);
    }
  });

  it('restricts venous return with a rise in pleural pressure while lung geometry is fixed', () => {
    const model = make();
    const baseline = model.snapshot();
    model.advance(0.01, -1, volumes, aeration, zeros);
    const next = model.snapshot();
    expect(next.venousReturnLpm).toBeLessThan(baseline.venousReturnLpm - 1);
    expect(next.pulmonaryResistanceMmHgPerLpm).toBe(baseline.pulmonaryResistanceMmHgPerLpm);
  });

  it('increases pulmonary resistance with inflation at the same pleural pressure and recruited fraction', () => {
    const model = make();
    const baseline = model.snapshot();
    model.advance(0.01, -5, [0.48, 0.45], aeration, zeros);
    expect(model.snapshot().pulmonaryResistanceMmHgPerLpm).toBeGreaterThan(2 * baseline.pulmonaryResistanceMmHgPerLpm);
  });

  it('assigns a share of pulmonary blood flow to an isolated, unventilated branch', () => {
    const model = make();
    model.advance(0.01, -5, volumes, [aeration[0], { ...aeration[1], closed: true }], [0.001, 0]);
    const state = model.snapshot();
    expect(state.regions[1]).toMatchObject({ id: 'dependent', ventilationFlowLps: 0, recruitedFraction: 0.45 });
    expect(state.regions[1].bloodFlowLpm).toBeGreaterThan(0);
    expect(state.regions.reduce((sum, region) => sum + region.bloodFlowLpm, 0)).toBeCloseTo(state.pulmonaryBloodFlowLpm, 12);
  });

  it('conserves blood over ten minutes and resolves a pressure transition at 10 and 5 ms', () => {
    const drive = (step: number) => {
      const model = make();
      const baseline = model.snapshot();
      const advance = (from: number, to: number, level: number, target: readonly number[]) => {
        for (let i = from / step; i < to / step; i++) {
          const cycle = Math.sin(2 * Math.PI * (i * step) / 4);
          model.advance(step, level + cycle, target, aeration, zeros);
        }
        const measured = model.snapshot();
        expect(measured.totalBloodVolumeL).toBeCloseTo(baseline.totalBloodVolumeL, 9);
        return measured;
      };
      return [advance(0, 30, -5, volumes), advance(30, 600, -2, [0.30, 0.15])];
    };
    const coarse = drive(0.01);
    const fine = drive(0.005);
    const withinTwoPercent = (a: number, b: number) => expect(Math.abs(a - b) / Math.abs(b)).toBeLessThan(0.02);
    coarse.forEach((sample, endpoint) => {
      withinTwoPercent(sample.cardiacOutputLpm, fine[endpoint].cardiacOutputLpm);
      withinTwoPercent(sample.meanArterialPressureMmHg, fine[endpoint].meanArterialPressureMmHg);
      sample.regions.forEach((region, i) => withinTwoPercent(region.bloodFlowLpm, fine[endpoint].regions[i].bloodFlowLpm));
    });
  });

  it('replays the same PEEP change with opposite pulmonary resistance responses in the two presets', () => {
    const run = (scenario: typeof fixture) => {
      const engine = new SimulationEngine(scenario, true);
      engine.start();
      engine.advance(36);
      const before = engine.getSnapshot(false).cardiovascular!;
      engine.updateSettings({ peepCmH2O: 10 });
      engine.advance(65);
      const after = engine.getSnapshot(false).cardiovascular!;
      expect(after.cardiacOutputLpm).toBeLessThan(before.cardiacOutputLpm);
      expect(after.totalBloodVolumeL).toBeCloseTo(before.totalBloodVolumeL, 10);
      return { before, after };
    };
    const more = run(fixture);
    const less = run(circulationFixtures.circulationLimited);
    expect(more.after.pulmonaryResistanceMmHgPerLpm).toBeLessThan(more.before.pulmonaryResistanceMmHgPerLpm);
    expect(less.after.pulmonaryResistanceMmHgPerLpm).toBeGreaterThan(less.before.pulmonaryResistanceMmHgPerLpm);
    expect(more.after.regions[1].recruitedFraction).toBeGreaterThan(less.after.regions[1].recruitedFraction);
  }, 20_000);

  it('advances blood and the arterial trace during holds and reproduces both after reset', () => {
    const engine = new SimulationEngine(fixture, true);
    const initial = engine.getSnapshot(false).cardiovascular!;
    const run = () => {
      engine.start();
      engine.requestInspiratoryHold();
      engine.advance(1);
      const held = engine.getSnapshot(false);
      expect(held.holdActive).toBe('inspiratory');
      engine.advance(2);
      const end = engine.getSnapshot(false).cardiovascular!;
      expect(end.totalBloodVolumeL).toBeCloseTo(initial.totalBloodVolumeL, 10);
      expect(end.arterialPressure.at(-1)!.timeSeconds).toBeGreaterThan(held.cardiovascular!.arterialPressure.at(-1)!.timeSeconds);
      expect(end.arterialPressure.every((point, i, points) => i === 0 || point.timeSeconds - points[i - 1].timeSeconds >= 0.02 - 1e-9)).toBe(true);
      expect(new Set(end.arterialPressure.map((point) => Math.round(point.value))).size).toBeGreaterThan(20);
      expect(end.systolicPressureMmHg).toBeGreaterThan(end.meanArterialPressureMmHg);
      expect(end.meanArterialPressureMmHg).toBeGreaterThan(end.diastolicPressureMmHg);
      engine.pause();
      engine.advance(2);
      expect(engine.getSnapshot(false).cardiovascular).toEqual(end);
      return end;
    };
    const first = run();
    engine.reset();
    expect(engine.getSnapshot(false).cardiovascular).toEqual(initial);
    expect(run()).toEqual(first);
  });

  it('leaves the scored Severe Asthma case without a circulation state', () => {
    expect(new SimulationEngine(severeAsthmaScenario).getSnapshot(false).cardiovascular).toBeUndefined();
  });
});
