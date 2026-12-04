import type { DyssynchronyAssessmentResult, DyssynchronyAssessmentRules, DyssynchronyState } from '../domain';

export const assessmentHistorySeconds = 30;

interface AssessedBreath {
  finishedAt: number;
  volumeL: number;
  pressureLimited: boolean;
}

/** Scores complete patient-effort intervals on the current active settings. */
export class DyssynchronyAssessment {
  private activeSince = 0;
  private readonly deliveries = new Map<number, AssessedBreath>();

  constructor(private readonly rules: DyssynchronyAssessmentRules) {}

  restartVerification(time: number): void {
    this.activeSince = time;
    this.deliveries.clear();
  }

  finishInspiration(breath: number, time: number, volumeL: number, pressureLimited: boolean): void {
    for (const [number, delivery] of this.deliveries) {
      if (delivery.finishedAt >= time - assessmentHistorySeconds) break;
      this.deliveries.delete(number);
    }
    this.deliveries.set(breath, { finishedAt: time, volumeL, pressureLimited });
  }

  evaluate(log: DyssynchronyState, settingsPending: boolean): DyssynchronyAssessmentResult {
    const requiredEfforts = this.rules.requiredEfforts;
    const efforts = log.efforts.filter(({ startSeconds }) => startSeconds >= this.activeSince);
    // The next onset closes the preceding effort interval, including any intervening false or timed breaths.
    const result: DyssynchronyAssessmentResult = {
      observedEfforts: settingsPending ? 0 : Math.min(requiredEfforts, Math.max(0, efforts.length - 1)),
      requiredEfforts, passed: false, unassistedEfforts: 0, extraAssists: 0, autoTriggers: 0, timedBreaths: 0,
      flowStarvedEfforts: 0, stackedEfforts: 0, volumeViolations: 0, pressureCutoffs: 0, inspiredMinuteVentilationLpm: null,
    };
    if (result.observedEfforts < requiredEfforts) return result;

    const window = efforts.slice(-(requiredEfforts + 1));
    const start = window[0].startSeconds;
    const end = window.at(-1)!.startSeconds;
    result.window = { start, end };
    const assessedEfforts = window.slice(0, -1);
    const breaths = log.breaths.filter(({ timeSeconds }) => timeSeconds >= start && timeSeconds < end);
    const events = log.events.filter(({ timeSeconds }) => timeSeconds >= start && timeSeconds < end);
    const [low, high] = this.rules.deliveredTidalVolumeL;
    let inspiredL = 0;

    for (const effort of assessedEfforts) {
      const assisted = breaths.filter(({ effortId, origin }) => effortId === effort.id && origin === 'trigger').length;
      if (assisted === 0) result.unassistedEfforts += 1;
      else result.extraAssists += assisted - 1;
      if (events.some(({ kind, effortId }) => effortId === effort.id && kind === 'flow-starvation')) result.flowStarvedEfforts += 1;
      if (events.some(({ kind, effortId }) => effortId === effort.id && kind === 'double-trigger')) result.stackedEfforts += 1;
    }
    for (const breath of breaths) {
      if (breath.origin !== 'trigger') result.timedBreaths += 1;
      else if (breath.effortId === null) result.autoTriggers += 1;
      const delivery = this.deliveries.get(breath.number);
      if (!delivery || delivery.finishedAt > end) {
        result.volumeViolations += 1;
        continue;
      }
      if (delivery.volumeL < low || delivery.volumeL > high) result.volumeViolations += 1;
      if (delivery.pressureLimited) result.pressureCutoffs += 1;
      inspiredL += delivery.volumeL;
    }
    result.inspiredMinuteVentilationLpm = 60 * inspiredL / (end - start);
    result.passed = result.unassistedEfforts === 0 && result.extraAssists === 0 && result.autoTriggers === 0 &&
      result.timedBreaths === 0 && result.flowStarvedEfforts === 0 && result.volumeViolations === 0 &&
      result.pressureCutoffs === 0 && result.inspiredMinuteVentilationLpm >= this.rules.minimumInspiredMinuteVentilationLpm;
    return result;
  }
}
