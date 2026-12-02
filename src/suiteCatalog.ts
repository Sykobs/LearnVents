import { ardsScenario } from './scenarios/ards';
import { dyssynchronyEncounters } from './scenarios/dyssynchronyAssessment';
import { severeAsthmaScenario } from './scenarios/severeAsthma';

export const dyssynchronyAssessment = dyssynchronyEncounters[0].scenario;
export const assessedScenarios = [dyssynchronyAssessment, ardsScenario, severeAsthmaScenario];
