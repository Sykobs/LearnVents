// Each task pairs a simulator event with the panel where it can be practised.
// Tasks can be credited in any order within a chapter.
export interface Chapter {
  id: string;
  title: string;
  summary: string;
  tasks: readonly (readonly [event: string, target: string, instruction: string, hint: string])[];
  check?: readonly [target: string, prompt: string, answers: readonly string[], correct: number, explanation: string];
}

const run = '.toolbar-main';
const patient = '.demonstrator-patient';
const setting = (name: string) => '[data-setting="' + name + '"]';
const waves = '.waveforms-panel';
const holds = '.toolbar-holds';
const loops = '.loop-controls';
const abg = '.abg-controls';
const alarms = '.equipment-alarm-panel';
const bedside = '.equipment-assessment';
const menu = '.catalogue-navigation';
const launch = (panel: string) => '[data-panel="' + panel + '"]';

export const chapters = [
  { id: 'clock', title: 'Run a simulation', summary: 'Start, pause, resume and reset your first practice patient.', tasks: [
    ['start', run, 'Start the simulation.', 'Watch the elapsed clock and the first breath appear together.'],
    ['pause', run, 'Pause on a breath you want to inspect.', 'The clock and traces stop together. Scroll down to inspect the frozen breath.'],
    ['resume', run, 'Resume the same run.', 'The clock continues from where you paused.'],
    ['reset', run, 'Reset the practice run.', 'Check the clock returns to 00:00. Reset clears the recording and measurements.'],
  ]},
  { id: 'patient', title: 'Build a patient', summary: 'Load a preset, edit the lung and apply your setup.', tasks: [
    ['patient-panel', launch('patient'), 'Open Patient settings using Show here.', 'The same editor is available in a separate window using Pop out.'],
    ['preset', patient, 'Load a patient preset, such as Healthy patient.', 'Compare its regions with ARDS, fixed collapse in Pneumothorax, or Severe Asthma. The editor holds a draft.'],
    ['region-edit', '.demonstrator-region:first-of-type', 'Edit a lung region or add one.', 'Expand a region to edit resistance or compliance. Other groups configure chest wall, gas exchange, circulation and circuit faults.'],
    ['apply', '.demonstrator-apply', 'Apply your edited patient setup.', 'The traces restart with the selected ventilator settings. Patient effort is a live control and needs no Apply.'],
  ]},
  { id: 'delivery', title: 'Set breath delivery', summary: 'Adjust volume control and compare it with pressure control.', tasks: [
    ['vent-panel', launch('controls'), 'Open Ventilator settings using Show here.', 'In volume control (VCV), find tidal volume, rate, PEEP, FiO₂, peak flow, P-ramp and pause.'],
    ['volume', setting('Tidal volume'), 'Change the set tidal volume in VCV.', 'Drag the slider, use an arrow, or type a value and press Enter. Watch the pending notice until the next breath.'],
    ['pattern', '.flow-pattern-control', 'Select a different inspiratory flow pattern in VCV.', 'Compare the shape of the next flow trace with the shape on the selected tile.'],
    ['pcv', '.case-mode', 'Switch to pressure control (PCV).', 'Use the mode display at the top right or the first control in Ventilator settings. Wait for the mode to become active.'],
    ['itime', setting('Inspiratory time'), 'Adjust inspiratory time in PCV.', 'Find pressure above PEEP and P-ramp beside inspiratory time. Compare delivered volume in Measurements.'],
  ]},
  { id: 'interaction', title: 'Follow patient effort', summary: 'Explore pressure support, triggering, cycling and backup.', tasks: [
    ['effort', '.patient-drive-settings', 'Under Patient settings → Patient effort, set Peak inspiratory effort above zero.', 'Choose Show here and expand Patient effort. Try 5 cmH₂O. Effort duration, rate and cardiac oscillations are also adjustable.'],
    ['psv', '.case-mode', 'Select pressure support (PSV) and wait for it to become active.', 'The status above Alarms shows whether the model is waiting for a trigger, supporting a breath or using backup.'],
    ['ets', setting('Expiratory trigger (ETS)'), 'Open Ventilator settings and change Expiratory trigger (ETS) in PSV.', 'Inspiratory sensitivity controls triggering. ETS and maximum inspiratory time govern cycling. Explore the apnoea delay and backup mode below.'],
    ['markers', waves, 'Enable Show breathing event markers under Waveform options.', 'Use the legend to compare each simulated effort with the timing of a ventilator trigger.'],
  ]},
  { id: 'backup', title: 'Explore triggers and backup', summary: 'Switch trigger type in assist-control and observe apnoea backup in PSV.', tasks: [
    ['assist', '.case-mode', 'Select volume or pressure assist-control (VC-A/C or PC-A/C).', 'This practice patient has no spontaneous effort. The ventilator continues to deliver timed breaths.'],
    ['trigger', '.ventilator-controller-controls', 'In Ventilator settings, switch the assist-control trigger from flow to pressure.', 'Find the sensitivity control. Notice its unit changes from L/min to cmH₂O.'],
    ['psv', '.case-mode', 'Switch to PSV and let the mode become active.', 'Leave patient effort at zero. Watch for Waiting for inspiratory trigger above Alarms.'],
    ['delay', setting('Apnoea delay'), 'Change the apnoea delay in the PSV backup controls.', 'Try 5 seconds for this demonstration. The backup mode selector reveals the settings for volume or pressure backup.'],
    ['backup', '.psv-status', 'Watch for Apnoea backup active.', 'Leave the simulation running. Without a patient trigger, the countdown expires and the selected backup starts.'],
  ]},
  { id: 'traces', title: 'Read the waveforms', summary: 'Compare pressure, flow, volume, capnography and regional traces.', tasks: [
    ['regions', waves, 'Expand Waveform options and show regional lung mechanics.', 'Follow one breath across the pressure, flow and volume traces. Colours identify individual regions.'],
    ['compare', waves, 'Enable Compare expiratory flows.', 'With regional mechanics on, compare the modelled flow with the unrestricted expiratory trace.'],
    ['physics', waves, 'Enable Show circuit and tissue traces.', 'Use the legend to distinguish measurements at different locations in the circuit and lung.'],
    ['breakdown', '.pressure-controls', 'Enable Show pressure breakdown on the pressure trace.', 'Use Pressure view to inspect one region. Scroll to capnography to see the CO₂ waveform and its longer trend.'],
  ], check: ['[aria-label="Capnography waveform"]', 'Where would you look for a change in end-tidal CO₂ across several breaths?', ['The volume scalar', 'The trend under capnography', 'The pressure breakdown'], 1, 'The capnogram shows variation within a breath. Its trend lets you follow CO₂ over time.'] },
  { id: 'holds', title: 'Measure with holds', summary: 'Queue both holds and find the resulting pressures.', tasks: [
    ['inspiration', holds, 'Record a plateau pressure with an inspiratory hold.', 'Keep the run active. Press once, wait for the queued hold to start, then let it release automatically after 10 simulated seconds.'],
    ['expiration', holds, 'Record total PEEP with an expiratory hold.', 'Wait for the first hold to release. A second press cancels a queued hold or releases an active one.'],
    ['diagnostics', '.sandbox-diagnostics-summary', 'Open Measurements, loops and model details.', 'Find plateau pressure, total PEEP, auto-PEEP and the latest hold. Look for driving pressure and static compliance after both holds.'],
  ], check: ['.measure-heading', 'Which result comes from the end-expiratory hold?', ['Peak inspiratory pressure', 'Plateau pressure', 'Total PEEP'], 2, 'The expiratory hold measures total PEEP. The inspiratory hold measures plateau pressure.'] },
  { id: 'loops', title: 'Compare breaths and regions', summary: 'Freeze a reference loop and explore regional mechanics.', tasks: [
    ['diagnostics', '.sandbox-diagnostics-summary', 'Expand Measurements, loops and model details.', 'Below the measurements are flow–volume and pressure–volume loops. The dot tracks the current sample.'],
    ['freeze', loops, 'Freeze a reference loop after a breath finishes.', 'The frozen breath stays on the plot as new breaths arrive. Show previous breath follows the latest completed breath.'],
    ['peep', setting('PEEP'), 'Open Ventilator settings and change PEEP with the reference loop frozen.', 'Try increasing PEEP from 5 to 8 cmH₂O for this comparison. Wait for the change to become active, then return to the loops.'],
    ['loop-regions', loops, 'Select Educational · absolute and show regional loop overlays.', 'The clinical volume reference starts at each breath. Absolute volume uses a fixed reference and enables regional plots.'],
    ['clear', loops, 'Clear the frozen reference loop.', 'Below the loops, inspect the regional cards for time constants, trapped volume and elastic curves.'],
  ], check: ['#regional-mechanics-title', 'Which display lets you inspect the time constant of an individual lung region?', ['Regional lung mechanics', 'The elapsed clock', 'ABG history'], 0, 'Each regional card links the model parameters for that region to its behaviour during ventilation.'] },
  { id: 'monitor', title: 'Monitor the patient', summary: 'Read arterial and pleth traces, then compare timed blood gases.', tasks: [
    ['abg', abg, 'Draw a baseline arterial blood gas (ABG) and close the result.', 'The monitor shows heart rate, SpO₂, EtCO₂ and MAP. The ABG captures a sample at one simulation time.'],
    ['oxygen', setting('FiO₂'), 'Open Ventilator settings and change FiO₂ after your baseline ABG.', 'Try raising it from 35% to 45% in this practice patient. Watch the pending notice clear. The first sample keeps its original values.'],
    ['abg-two', abg, 'Draw a second ABG after the FiO₂ change takes effect.', 'Close the first sample and let the clock advance. Compare the new result with the previous sample, then close it.'],
    ['history', abg, 'Reopen an earlier ABG from the timestamped history.', 'Select ABG 1 after drawing the second sample. Close the dialog to continue.'],
  ], check: ['#arterial-line-title', 'Where can you track perfusion continuously between samples?', ['The saved ABG', 'The arterial trace and CO/MAP trends', 'The SpO₂ pleth alone'], 1, 'The arterial panel displays pressure, cardiac output and MAP trends. The pleth displays the pulse oximeter signal.'] },
  { id: 'limits', title: 'Configure alarms', summary: 'Practise single and paired limits in the alarm panel.', tasks: [
    ['alarm-open', alarms, 'Open Alarm settings from Alarms.', 'The tour keeps limits inline. In a regular run, the panel opens in a separate window when your browser allows it.'],
    ['single', '.alarm-settings-grid', 'Adjust High airway pressure by one step.', 'This limit has a single handle. Use the slider, number field or arrows.'],
    ['pair', '.alarm-settings-grid', 'Adjust either limit on a two-handle slider.', 'The upper and lower limits share a scale. Keep the lower limit below the upper, then close the panel.'],
  ]},
  { id: 'fault', title: 'Investigate an alarm', summary: 'Inspect a disconnected circuit and verify the repair.', tasks: [
    ['ack', alarms, 'Acknowledge an active equipment alarm.', 'This practice circuit starts disconnected. Wait for an alarm, read its priority and acknowledge it before reconnecting.'],
    ['inspect', bedside, 'Select Inspect circuit in Equipment assessment.', 'Read the finding. Auscultation, ETT and cuff checks reveal different evidence and available interventions.'],
    ['repair', bedside, 'Reconnect the circuit using the action under the finding.', 'Watch for ventilation to return. Fault-enabled patients have no SpO₂ or ABG in this model.'],
    ['recheck', bedside, 'Inspect the circuit again after reconnecting.', 'Compare the new finding with the original one and check the alarm list for cleared entries.'],
  ]},
  { id: 'windows', title: 'Arrange the workspace', summary: 'Practise working across windows or on a single screen.', tasks: [
    ['window-open', launch('controls'), 'Pop out Ventilator settings, or use Show here for one screen.', 'Patient settings, waveforms and the monitor can also be detached. All windows share the same clock and patient.'],
    ['window-close', launch('controls'), 'Dock the settings window or hide the inline panel.', 'Use Return to Sandbox in the window, Return here in the launcher, or Hide for inline settings.'],
  ]},
  { id: 'briefing', title: 'Revisit a case briefing', summary: 'Practise reading and reopening the ARDS briefing with outcomes off.', tasks: [
    ['brief-open', run, 'Open View simulation briefing in this practice copy of the ARDS case.', 'Read the objectives and failure conditions used in the scored case. Outcomes are off throughout this chapter.'],
    ['brief-start', run, 'Begin the practice case from its briefing.', 'In a scored case the briefing opens automatically. Begin simulation starts the clock.'],
    ['brief-paused', run, 'Reopen the briefing while the simulation is running.', 'Check the paused indicator and reread the objectives. The same patient and elapsed time are preserved.'],
    ['brief-resume', run, 'Resume the same patient from the briefing.', 'The briefing stays available throughout an assessed run. The case debrief appears when a scored attempt ends.'],
  ]},
  { id: 'catalogue', title: 'Choose your next activity', summary: 'Try the menu and preview the workflows in each category.', tasks: [
    ['filter', menu, 'Select a difficulty in Quizzes or Simulations.', 'The tabs show category counts. Return to All levels to see every card. Cards here open a workflow preview.'],
    ['tutorial', menu, 'Preview a quiz by selecting its card.', 'Quizzes guide you through predictions, observations and explanations.'],
    ['assessed', menu, 'Preview a simulation by selecting its card.', 'Read how briefings, case-specific actions and debriefs work. Select other cases to compare their workflows.'],
    ['sandbox', menu, 'Preview a sandbox card.', 'Compare focused models with the configurable Demonstrator. These activities have outcomes turned off.'],
  ], check: [menu, 'During an assessed run, how can you reread the handover and keep your progress?', ['Reset the simulation', 'View simulation briefing', 'Return to the menu'], 1, 'View simulation briefing pauses the run while you read. Resume from the briefing to continue.'] },
] as const satisfies readonly Chapter[];

export type TourEvent = typeof chapters[number]['tasks'][number][0];
export type Reporter = (event: TourEvent) => void;
export const tourKey = 'learnvents.simulator-tour.v1';
export function parseCompleted(raw: string | null): string[] {
  try {
    const data: unknown = JSON.parse(raw ?? 'null');
    return Array.isArray(data) ? chapters.filter(c => data.includes(c.id)).map(c => c.id) : [];
  } catch { return []; }
}
