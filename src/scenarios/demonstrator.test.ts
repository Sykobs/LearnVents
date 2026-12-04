import { describe, expect, it } from 'vitest';
import { defaultPressureSupport } from '../engine/pressureSupport';
import { createDemonstrator, demonstratorInitialEffort, demonstratorInitialSettings, demonstratorPreset,
  demonstratorPresets, newDemonstratorRegion } from './demonstrator';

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
