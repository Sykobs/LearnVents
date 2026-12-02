# LearnCCRN

An educational React + TypeScript + Vite ventilator simulator. The respiratory mechanics engine is independent of React and uses a deterministic 100 Hz clock with a rolling ten-second waveform buffer.

## Run locally

```sh
npm install
npm run dev
```

## Automated tests

```sh
npm test
```

## Simulation model

See the [engine equation reference](docs/engine-equations.md) for the formulas, units, measurement rules, and safety timers used in the implementation.

- Passive VCV and PCV share the same parallel lung compartments. VCV uses square, full ramp (100% deceleration), half ramp (50% deceleration), or sine flow. Square and ramp profiles support an adjustable flow rise. PCV sets pressure above PEEP, inspiratory time and pressure rise time. Flow and patient VT follow from the coupled pressure gradients and the available source flow.
- Internal units are litres, litres/second, cmH₂O, and seconds. Each branch stiffens progressively above its configured distending volume. During nonlinear expiration, effective resistance and the flow ceiling also vary with anatomical gas volume.
- Severe Asthma uses a 60 kg PBW and two compartments. Each compartment uses its local pressure gradient to choose linear inward resistance or volume-dependent outward Rohrer resistance. The empirical outward ceiling applies during ordinary cycling and is more restrictive in the slow compartment. Holds bypass that ceiling. The patient-side airway connects to the set PEEP boundary through a common resistance of 3 cmH₂O/(L/s) and has 0.002 L/cmH₂O circuit compliance. Each compartment has persistent, signed tissue stress that relaxes over time.
- Residual volume carries between breaths. Settings changes apply at the next breath boundary. Changing set PEEP shifts the passive equilibrium and driving pressure while preserving absolute volume.
- Severe Asthma starts at 420 mL commanded VT, 14 breaths/min, 60 L/min peak source flow, full ramp with a 50 ms rise, and 3 cmH₂O set PEEP. With independent lung recoil and a passive chest wall, delivered VT is about 370 mL, relaxed patient-only AutoPEEP is 7.23 cmH₂O and proximal PIP is 29.05 cmH₂O. Both regional airways remain patent and the lung is fully recruited in this assessment case.
- The source, expiratory valve and fresh-gas PEEP makeup have finite responses. The inspiratory cutoff is always 10 cmH₂O above the adjustable high airway pressure alarm. Alarm limits are available for the measurements supported by each model. Cutoff stops source delivery, reports the achieved VT, and keeps the next mandatory breath on schedule. The independent physiological plateau rule remains active.
- The case gives one simulated minute for initial assessment. End-expiratory AutoPEEP, calculated as total PEEP minus the current set PEEP, accrues unsafe exposure above 5 cmH₂O after that window when recovery evaluation is inactive. The simulation fails after 30 seconds of such exposure. Recovery compares equivalent breath endpoints and uses a shared 36-second evaluation budget. The 30 cmH₂O equilibrated plateau limit and CO₂ safety boundaries apply from the start. Regional trapping and stiffness are teaching diagnostics in this case.
- Completion requires at least 15 seconds of qualifying breaths, with AutoPEEP at or below 5 cmH₂O, delivered tidal volume of 4–8 mL/kg PBW (240–480 mL), and current and predicted CO₂ at or below 85 mmHg. The observed alveolar ventilation floor is about 1.93 L/min, derived from the CO₂ ceiling. The debrief shows the outcome and changed settings. Sandbox continuation disables outcome checks.
- Holds close the source and valve boundaries for up to ten seconds. Gas can still move between the circuit and patient and between regions. Measured plateau and total PEEP use actual proximal pressure at release, with an equilibration flag based on pressure differences, residual flow, and pressure relaxation.
- The paired ventilator loops are visible whenever the patient model supports them. They show the current breath with options for a previous or frozen reference breath, clinical breath-relative volume, and educational absolute volume with regional overlays. The regional panel displays compliance, pressure–volume curves and available aeration details. The waveform toggle controls regional overlays and the expiratory flow comparison.
- Open a model under **Sandbox Simulations** to compare resistance, compliance, compensation, tissue stress and optional common ETT resistance with scenario outcomes disabled. Select any combination of secretion obstruction, kink, circuit leak, cuff leak and disconnection under **Equipment fault presets**. In the simulation, **Equipment assessment** offers inspection and correction actions. Circuit readouts distinguish connector, ETT and true lung flow, in addition to source, makeup, valve and leak paths. The circuit uses a lumped gas reservoir and an ideal downstream PEEP regulator.
- The sandbox cards also include linear and stiff chest wall fixtures, heterogeneous recruitment, and regional airway closure. The regional panel shows pleural pressure, transpulmonary pressure, airway patency, and available recruitment trends. Educational absolute loops can show regional alveolar and transpulmonary pressure separately.
- The two **PEEP and circulation** sandboxes add a modelled arterial line, cardiac output and MAP trends, and regional pulmonary blood flow. Use the same PEEP change in both to compare how recruitment and circulation respond. [Sprint 10 equations and replay](docs/engine-equations.md#sprint-10-heartlung-interaction)
- The **Low V/Q** and **Recruitable shunt** sandboxes add adjustable FiO₂, an independent SpO₂ trace, regional shunt and oxygen delivery. Use **Draw ABG** at the bottom of Ventilator settings to capture and reopen timestamped arterial samples. [Sprint 11 equations and replay](docs/engine-equations.md#sprint-11-oxygenation-and-arterial-blood-gases)

- The cardiac auto-triggering exercise in **Ventilator Dyssynchrony** starts with zero respiratory muscle effort. Adjust trigger sensitivity or turn off the cardiac oscillator to explore apnoea backup. [Sprint 13 equations](docs/engine-equations.md#sprint-13-spontaneous-breathing-and-pressure-support)
- **Troubleshooting Ventilator Dyssynchrony** is an assessed case with four required beds, including a mixed triggering case. Each bed scores waveform assessment and verified correction separately.
- **Ventilator Dyssynchrony** offers flow starvation, double triggering, ineffective triggering and cardiac auto-triggering. Select one pattern or a validated combination to load a shared set of patient and ventilator settings. Volume and pressure assist–control reuse the PSV trigger sensors. The optional breathing event overlay shows the estimated flow demand and explains detected interactions. [Sprint 14 equations](docs/engine-equations.md#sprint-14-patientventilator-dyssynchrony)
- **ARDS Following Pneumonia** is an assessed case with lung-protection, oxygenation and perfusion objectives, including a valid plateau hold and ABG on the final settings. Open its sandbox card to explore PEEP and FiO₂ with scoring off. [Sprint 12 equations and verification](docs/engine-equations.md#sprint-12-ards-following-pneumonia)

## CO₂ model

- Severe Asthma uses 160 mL of shared conducting-airway dead space, 190 mL/min CO₂ production, a 55 mmHg initial systemic and regional CO₂, and a 10 L provisional systemic distribution volume. A total exchange conductance of 24 L/min is split into 9 and 15 L/min by the regional perfusion weights. These are educational calibration choices.
- The capnogram comes from flow-weighted regional gas passing through the shared airway. Retained airway gas can be rebreathed. EtCO₂ is available after current-breath alveolar gas reaches the sensor. The separate trend displays systemic CO₂. This is a simplified conserved tracer and exchange model.
- Safety uses systemic CO₂. The case warns above 70 mmHg and fails after 60 seconds above 90 mmHg or 15 seconds above 110 mmHg. An independent alarm has a 30-second failure timer for absent effective alveolar ventilation. A qualifying settings change can pause sustained exposure within a shared 30-second recovery budget. Critical and absent ventilation timers continue during recovery.

## Engine modules

- `src/engine/parallelMechanics.ts` — signed-flow junction, regional integration, and numerical mechanical prediction.
- `src/engine/coupledDynamics.ts` — implicit circuit-storage and tissue-stress solver with optional common ETT resistance and bounded compliance compensation.
- `src/engine/thoracicMechanics.ts` — passive chest wall, compartment recoil and recruitment relations. The coupled solver advances patency and exposure clocks on accepted substeps.
- `src/engine/ventilatorController.ts` — mode targets, actuator commands and response, mandatory timing, and equipment alarm evaluation.
- `src/engine/elasticMechanics.ts` — nonlinear elastic pressure, instantaneous compliance, and pressure-to-volume inversion.
- `src/engine/expiratoryMechanics.ts` — volume-dependent resistance, signed Rohrer flow, and the outward flow envelope.
- `src/engine/parallelGas.ts` — conserved regional and systemic CO₂, dead-space transport, and independent CO₂ prediction.
- `src/engine/cardiovascular.ts` — optional beat-averaged circulation, regional pulmonary perfusion, and a reconstructed arterial pulse.
- `src/engine/bloodGas.ts` — optional arterial O₂ and CO₂ transport, regional shunt, acute acid–base calculations, pulse oximetry, and oxygen delivery.
- `src/engine/regionalLungModel.ts` — regional waveform and measurement sampling and cached forecasts.
- `src/engine/respiratoryMechanics.ts` — single-compartment reference mechanics retained for legacy cases and analytical regression tests.
- `src/engine/volumeControl.ts` — VCV timing and setting validation.
- `src/engine/inspiratoryFlow.ts` — flow profiles, analytical volume integration, and the pressure maximum.
- `src/engine/gasExchange.ts` — alveolar clearance, capnography samples, CO₂ history, and safety checks.
- `src/engine/waveformGenerator.ts` — 100 Hz rolling waveform buffer.
- `src/engine/ventilatorLoopRecorder.ts` — synchronized, breath-segmented loop samples and frozen references.
- `src/engine/measurements.ts` — timestamped measurements and paired mechanics calculations.
- `src/engine/autoPeepSafety.ts` — derived AutoPEEP and scenario safety-rule validation.
- `src/engine/hyperinflationSafety.ts` — single-compartment forecast and safety reference calculations for legacy cases.
- `src/engine/simulationEngine.ts` — start/pause/reset/advance, breath phases, holds, and boundary-applied settings.
- Scenario outcome timers and success state are maintained in the engine; sandbox continuation disables both pass and fail checks.
- Waveforms use a fixed ten-second time window and stable default value limits with headroom; limits expand in clean steps when a trace exceeds them.

## Validation

The Vitest suite covers VCV, PCV and PSV, analytical limiting cases, regional mechanics and tracer conservation, holds, retry, safety and scenario outcomes. Run it with `npm test`. The [Sprint 9.1 validation report](docs/sprint-9.1-validation.md) records the current feasibility grids, refinement checks and live strategy replays.

Append `thoracic` to the VCV or PCV sweep to run the same grid with the current model. Use `node scripts/sprint9-validation.mjs baseline` or `current` to sample the starting waveforms, `strategies` to replay the previous sprint's successful settings, and `fixtures` to record the mechanics lab calibration results.

## Site navigation

LearnCCRN opens at the site root. The LearnVents library is at `/learnvents`. Assessed briefings use `/learnvents/assessed/<scenario-id>`, and sandbox briefings use `/learnvents/sandbox/<model-id>`. The production build emits a directory index for every valid URL. Serve dist with directory indexes or the hosting provider’s SPA fallback so direct links and refreshes work. Each direct link begins a fresh briefing.

The homepage waveform animation replays a recorded breath without running the engine in the browser. Run `node scripts/capture-home-waveform.mjs` to regenerate it after changes to the ARDS model. The capture uses a 380 mL tidal volume, a rate of 18/min and PEEP of 10 cmH₂O, and records a full breath of pressure, flow and volume.
