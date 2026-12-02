import { ardsScenario } from './scenarios/ards';
import { dyssynchronyEncounters } from './scenarios/dyssynchronyAssessment';
import { severeAsthmaScenario } from './scenarios/severeAsthma';

export const assessedScenarios = [severeAsthmaScenario, ardsScenario, dyssynchronyEncounters[0].scenario];
