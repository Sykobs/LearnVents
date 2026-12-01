# LearnVents Sprint 9.1 validation

The audit used the repository's [engine equations](engine-equations.md) and the archived Sprint 9 inputs and outputs. The separately named `engine-equations(2).md` was unavailable. The [architecture diagram](../src/assets/engine-equations-flowchart.svg) now links persistent anatomical gas, airway patency, communicating compliance and paired hold measurements.

The production build succeeded. All 329 tests passed across 26 files, including 31 new regression cases. The validation run used a 30-second per-test timeout while the feasibility sweeps ran concurrently.

## Verified implementation findings

| Area | Finding and regression coverage |
| --- | --- |
| Isolated trachea | A completely isolated, storage-free junction previously reused a prior pressure for airway classification. The pressure is now unavailable until a path resolves it. Tests distinguish a sealed junction, a cuff leak and a disconnect. |
| Recruitment | A split fraction update could move pressure back across a kinetic threshold even when the mechanical trial stayed in one regime. Refinement compares the updated pressure and resolves the threshold. Opening and closing tests compare steps of 0.2 s and 0.002 s at fixed anatomy, including a low initial recruited fraction. |
| Equilibrium | The anatomical inverse could clip to its positive gas floor and still be reported as an equilibrium. The solver now reports the constraint separately. A sealed proximal reservoir can also be identified as circuit-only. Tests differentiate a feasible fixed-pressure root from a clipped inverse and verify the conductance of one patent lung sharing a wall with isolated gas. |
| Inflation and hold measurement | End-inspiratory VT omits later inflation from circuit decompression or redistribution. Absolute inflation peaks are now accumulated throughout the accepted breath and retained after completion. Configurable limits cover total volume, regional volume and regional transpulmonary pressure. Cstat uses paired same-breath hold release volumes, and debriefs distinguish an incomplete attempt from no attempt. |
| Gas accounting | A negligible sample could reset the absent-ventilation clock, untagged cuff outflow on a hold could be counted as alveolar gas, and a valid earlier sample could replace the current capnogram reading. Regressions cover each distinction, internal hold transfer, reinspiration, and independent cumulative sensor qualification. |
| Forecasting | A slowly drifting recruitment fraction or tracer concentration could meet a successive-cycle tolerance far from equilibrium. The mechanical check now screens continuing fraction drift. The tracer forecast also checks a periodic error bound across all reservoirs and the ordered airway profile. Tests cover slow drift, tracer bounds and an available full replay. |

## Equations and documentation

- Finite differences agree with the existing branch, pleural, coupled conductance, ETT and circuit derivatives on smooth stages, including nonlinear recoil, volume-dependent Rohrer resistance and tissue stress. Both midpoint and backward Euler scaling are covered. The compliant circuit uses a volume residual with storage derivative `Ccirc/θ`. The equivalent flow form has derivative `Ccirc/(θΔt)`. The production scaling required no change.
- The communicating equilibrium derivative and the signed leak derivative, including its smoothed near-zero interval, agree with finite differences. Separate tests exercise topology transitions and flow-limiting branches. Recruitment-dependent recoil and fixed airway resistance retain separate references.
- Active regional volume remains fixed on its anatomical reference when changing PEEP. Documentation now identifies persistent, anatomical, equilibrium, excess and displayed volumes and separates local, quasi-static and measured compliance. The reference compliance calculation describes the fully recruited linear comparison. Simplified single-compartment equations remain available for legacy fixtures.
- The existing scenario pressure, volume, CO₂ and recovery thresholds were retained. Severe Asthma adds a 0.10 L/min educational floor for the absent-ventilation clock and a separate 1 mL minimum cumulative alveolar sample for EtCO₂. Intact manual holds pause the absent-ventilation clock and systemic CO₂ exposure still advances. The absolute inflation limits are opt-in per scenario.

## Conservation and refinement

The topology regression checks combined lung and circuit volume against source, makeup and valve transfers to nine decimal places in litres at accepted intervals. It also closes the produced-and-emitted tracer balance to eight decimal places in mmHg·L across a cycle with an airway reopening event. The sealed hold circuit and reinspiration regression closes the tracer balance to ten decimal places.

| Step refinement from 20 ms to 5 ms | Absolute change in delivered VT | Absolute change in PIP | Absolute change in AutoPEEP | Absolute change in predicted peak systemic CO₂ |
| --- | ---: | ---: | ---: | ---: |
| Default VCV | 0.0090 mL | 0.00059 cmH₂O | 0.00091 cmH₂O | 0.00605 mmHg |
| PCV reference | 0.000065 mL | <0.000001 cmH₂O | 0.000003 cmH₂O | 0.00029 mmHg |
| VCV with 24 cmH₂O cutoff | 0.0928 mL | <0.000001 cmH₂O | 0.00190 cmH₂O | No effective expiration at any resolution |

The cutoff interrupted at every tested refinement level. A slow VCV example remained unavailable within the default 3,600 s forecast budget. With an extended budget it qualified after 3,895 simulated seconds, with a predicted peak of 129.62 mmHg and a periodic tracer bound of 0.121 mmHg. [Refinement data](sprint-9.1-refinement.json)

## Starting physiology and live outcomes

| Severe Asthma starting configuration | Delivered VT (mL) | PIP (cmH₂O) | Initial patient-only AutoPEEP (cmH₂O) | EtCO₂ in first 10 s (mmHg) |
| --- | ---: | ---: | ---: | ---: |
| Default VCV | 370 | 29.05 | 7.23 | 50.13 |
| PCV reference | 457 | 27.63 | 4.23 | 51.38 |

The starting measurement and waveform records match Sprint 9 exactly. All ten distinct previously successful strategies completed again, including seven VCV and three PCV settings. The two archived PCV failures again reached the existing sustained regional overdistension guard at 90 simulated seconds. [Starting traces](sprint-9.1-current.json) · [Live strategy replay](sprint-9.1-strategies.json)

## Feasibility grids

| Mode | Tested | Mechanics converged | Mechanically eligible | Gas forecast converged among those eligible | Met forecast objectives | Live completions verified |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [VCV](sprint-9.1-vcv-validation.json) | 720 | 720 | 396 | 353 | 97 | 4 |
| [PCV](sprint-9.1-pcv-validation.json) | 720 | 720 | 128 | 122 | 36 | 3 |

The counts match Sprint 9. Qualifying VCV profiles covered all four flow patterns. Gas forecasts stayed unavailable for 43 VCV and 6 PCV points with otherwise eligible mechanics within the default replay horizon. No point in either sweep hit the default inspiratory cutoff. The separate low-cutoff refinement cases verified the protective transition.

## Remaining model limits

The lung and thorax are lumped educational models. An undetermined junction has no pressure-bearing volume. Resolving its pressure history would require additional storage or a different airway model. Inflation thresholds use accepted substep endpoints, with failure processed by the outer simulation interval. Recruitment uses a split solve with a finite event resolution. Forecasts are one-breath periodic and can remain unavailable when there are longer patency cycles, incomplete washout, or no mechanically valid communicating equilibrium. The tracer bound applies to its fixed mechanical replay and does not bound error in the predicted mechanical trajectory.

## Reproduce

```sh
npm test -- --testTimeout 30000
npm run build
node scripts/sprint8-validation.mjs vcv thoracic
node scripts/sprint8-validation.mjs pcv thoracic
node scripts/sprint8-validation.mjs refinement thoracic
node scripts/sprint9-validation.mjs current
node scripts/sprint9-validation.mjs fixtures
node scripts/sprint9-validation.mjs strategies
```
