import { ardsScenario } from './scenarios/ards';
import { dyssynchronyEncounters } from './scenarios/dyssynchronyAssessment';
import { severeAsthmaScenario } from './scenarios/severeAsthma';
import { preloadSensitivityScenario } from './scenarios/preloadSensitivity';

export const dyssynchronyAssessment = dyssynchronyEncounters[0].scenario;
export const assessedScenarios = [dyssynchronyAssessment, preloadSensitivityScenario, ardsScenario, severeAsthmaScenario];
