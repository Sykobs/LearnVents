import type { SimulationScenario } from '../../domain';
import { defaultVentilatorEquipment } from '../../engine/ventilatorController';
import { sprint7SevereAsthmaScenario } from '../severeAsthma';

// Historical reference used by the validation scripts and regression tests.
export const sprint8SevereAsthmaScenario: SimulationScenario = {
  ...sprint7SevereAsthmaScenario,
  autoPeepSafetyRules: {
    ...sprint7SevereAsthmaScenario.autoPeepSafetyRules,
    initialAssessmentSeconds: 60,
    maximumUnsafeExposureSeconds: 30,
  },
  ventilatorEquipment: defaultVentilatorEquipment,
  initialSettings: { ...sprint7SevereAsthmaScenario.initialSettings, highPressureAlarmCmH2O: 35, inspiratoryPressureCutoffCmH2O: 45 },
};
