import { describe, expect, it } from 'vitest';
import { defaultPressureSupport } from '../engine/pressureSupport';
import { createDemonstrator, demonstratorInitialEffort, demonstratorInitialSettings, demonstratorPreset,
  demonstratorPresets, newDemonstratorRegion } from './demonstrator';
import { severeAsthmaScenario } from './severeAsthma';

describe('educator demonstrator', () => {
  it('maintains MAP above 65 at low PEEP and drops into the 50s at PEEP 20', () => {
    const { engine } = createDemonstrator(demonstratorPreset());
    engine.start();
    const mapAtPeep = (peepCmH2O: number) => {
      engine.updateSettings({ peepCmH2O });
      engine.advance(30);
      return engine.getSnapshot(false).cardiovascular!.meanArterialPressureMmHg;
    };
    for (const peep of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9.99]) {
      expect(mapAtPeep(peep), `MAP at PEEP ${peep}`).toBeGreaterThan(65);
    }
    const highPeepMap = mapAtPeep(20);
    expect(highPeepMap).toBeGreaterThanOrEqual(50);
    expect(highPeepMap).toBeLessThan(60);
    expect(mapAtPeep(9)).toBeGreaterThan(65);
  }, 20_000);

  it.each(demonstratorPresets)('runs the $label template with measured ventilation and a patient monitor', ({ id }) => {
    const { engine } = createDemonstrator(demonstratorPreset(id));
    engine.start();
    engine.advance(16);
    const state = engine.getSnapshot(false);
    expect(state.status).toBe('running');
    expect(state.sandboxMode).toBe(true);
    expect(state.measurements.exhaledTidalVolumeL?.value).toBeGreaterThan(0);
    expect(state.measurements.endTidalCo2MmHg?.value).toBeGreaterThan(0);
    expect(state.cardiovascular?.meanArterialPressureMmHg).toBeGreaterThan(0);
    expect(state.oxygenation?.spO2Percent).toBeGreaterThan(70);
    expect(engine.drawArterialBloodGas()?.result.paO2MmHg).toBeGreaterThan(40);
  });

  it('delivers volume to all five healthy and ARDS regions and reproduces their different compliances', () => {
    const assess = (id: 'healthy' | 'ards') => {
      const { engine } = createDemonstrator(demonstratorPreset(id));
      engine.start();
      engine.advance(20);
      const before = engine.getSnapshot(false);
      expect(before.regions).toHaveLength(5);
      expect(before.regions!.every((region) => (region.inspiredVolumeL ?? 0) > 0)).toBe(true);
      engine.requestInspiratoryHold();
      for (let sample = 0; !engine.activeHold && sample < 550; sample++) engine.advance(0.01);
      expect(engine.activeHold).toBe('inspiratory');
      engine.advance(2);
      engine.requestInspiratoryHold();
      const { measurements, activeSettings } = engine.getSnapshot(false);
      const plateau = measurements.plateauPressureCmH2O!.value;
      return {
        compliance: measurements.deliveredTidalVolumeL!.value / (plateau - activeSettings.peepCmH2O),
        resistance: (measurements.peakInspiratoryPressureCmH2O!.value - plateau) / activeSettings.inspiratoryFlowLps,
      };
    };
    const healthy = assess('healthy');
    const ards = assess('ards');
    expect(healthy.compliance).toBeGreaterThan(0.060);
    expect(healthy.compliance).toBeLessThan(0.100);
    expect(healthy.resistance).toBeGreaterThan(5);
    expect(healthy.resistance).toBeLessThan(10);
    expect(ards.compliance).toBeGreaterThan(0.020);
    expect(ards.compliance).toBeLessThan(0.040);
  });

  it('keeps both affected pneumothorax regions unventilated and perfused even with higher PEEP', () => {
    const { engine, scenario } = createDemonstrator(demonstratorPreset('pneumothorax'));
    engine.start();
    for (const peepCmH2O of [5, 20]) {
      engine.updateSettings({ peepCmH2O });
      engine.advance(16);
      const { regions, cardiovascular } = engine.getSnapshot(false);
      expect(regions).toHaveLength(5);
      for (const region of regions!) {
        if (region.id.startsWith('left-')) {
          expect(region.aeration?.airwayClosed).toBe(true);
          expect(region.aeration?.fraction).toBe(0.1);
          expect(region.inspiredVolumeL).toBe(0);
          expect(region.expiredVolumeL).toBe(0);
          expect(cardiovascular!.regions.find(({ id }) => id === region.id)!.bloodFlowLpm).toBeGreaterThan(0);
          expect(scenario.bloodGas!.shuntByRegion[region.id].fixedFraction).toBe(1);
        } else {
          expect(region.inspiredVolumeL).toBeGreaterThan(0);
        }
      }
    }
  });

  it('reuses the assessed Severe Asthma lung mechanics and circuit', () => {
    const { scenario } = createDemonstrator(demonstratorPreset('obstructive'));
    expect(scenario.compartments).toMatchObject(severeAsthmaScenario.compartments!);
    expect(scenario.thoracicMechanics).toMatchObject(severeAsthmaScenario.thoracicMechanics!);
    expect(scenario.endotrachealTube).toEqual(severeAsthmaScenario.endotrachealTube);
    expect(scenario.gasExchange).toMatchObject(severeAsthmaScenario.gasExchange!);
  });

  it('uses edited regional mechanics and retains the selected ventilator settings', () => {
    const draft = demonstratorPreset();
    const settings = { ...demonstratorInitialSettings, peepCmH2O: 7, fio2Percent: 45 };
    const before = createDemonstrator(draft, settings);
    draft.regions = [{ ...draft.regions[0], inspiratoryResistanceCmH2OPerLps: 29 }];
    const after = createDemonstrator(draft, settings);
    for (const { engine } of [before, after]) {
      engine.start();
      engine.advance(15);
    }
    const baseline = before.engine.getSnapshot(false);
    const changed = after.engine.getSnapshot(false);
    expect(changed.activeSettings).toMatchObject({ peepCmH2O: 7, fio2Percent: 45 });
    expect(changed.measurements.peakInspiratoryPressureCmH2O!.value).toBeGreaterThan(
      baseline.measurements.peakInspiratoryPressureCmH2O!.value + 5);
  });

  it('adds independent lung regions and keeps oxygenation tied to the regional configuration', () => {
    const draft = demonstratorPreset();
    const region = newDemonstratorRegion(draft.regions);
    draft.regions.push({ ...region, shunt: { fixedFraction: 0.1, recruitmentSensitiveFraction: 0.2 } });
    const { scenario, engine } = createDemonstrator(draft);
    engine.start();
    engine.advance(12);
    expect(engine.getSnapshot(false).regions).toHaveLength(2);
    expect(scenario.bloodGas?.shuntByRegion[region.id]).toEqual(draft.regions[1].shunt);
    expect(newDemonstratorRegion(draft.regions).id).not.toBe(region.id);
  });

  it('supports active pressure support with the arterial monitor enabled', () => {
    const settings = { ...demonstratorInitialSettings, ventilation: defaultPressureSupport(demonstratorInitialSettings) };
    const { engine } = createDemonstrator(demonstratorPreset(), settings);
    engine.start();
    engine.updateSpontaneousBreathing({ ...demonstratorInitialEffort, inspiratoryEffortCmH2O: 10 });
    engine.advance(15);
    const state = engine.getSnapshot(false);
    expect(state.spontaneousBreathing?.events.some(({ kind }) => kind === 'patient-trigger')).toBe(true);
    expect(state.oxygenation?.arterial).toBeTruthy();
  });

  it('preserves ventilation and circulation through a cuff leak and repair with ABGs unavailable', () => {
    const draft = demonstratorPreset();
    draft.faultsEnabled = true;
    draft.faults.cuffLeakCoefficient = 0.03;
    const { engine } = createDemonstrator(draft);
    engine.start();
    engine.advance(12);
    const leaking = engine.getSnapshot(false);
    expect(leaking.activeEquipmentAlarms).toContain('excessive-leak');
    expect(leaking.cardiovascular).toBeTruthy();
    expect(leaking.oxygenation).toBeUndefined();
    expect(engine.drawArterialBloodGas()).toBeNull();
    engine.interveneOnEquipment('seal-cuff');
    engine.advance(12);
    const repaired = engine.getSnapshot(false);
    expect(repaired.activeEquipmentAlarms).not.toContain('excessive-leak');
    expect(repaired.measurements.exhaledTidalVolumeL!.value).toBeGreaterThan(leaking.measurements.exhaledTidalVolumeL!.value);
  });
});
