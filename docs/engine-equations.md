# LearnVents engine equations

This reference covers the simulation engine and the calculations used to configure Severe Asthma. Time is in seconds unless marked otherwise. Volume is in litres, flow in L/s, mechanical pressure in cmH₂O, CO₂ partial pressure in mmHg, resistance in cmH₂O/(L/s), and compliance in L/cmH₂O. Convert L to mL by multiplying by 1,000 and L/s to L/min by multiplying by 60. `VT` denotes tidal volume and `RR` denotes breaths per minute.

## Active model notation

| Symbol | Quantity |
| --- | --- |
| `Vᵢ` | Persistent signed regional volume above a fixed anatomical reference |
| `Gbase,ᵢ`, `Gᵢ = Gbase,ᵢ + Vᵢ` | Reference gas volume and actual regional anatomical gas volume |
| `Veq,ᵢ(Pset,f)` | All-patent passive reference at set PEEP and current recruitment fractions |
| `Xᵢ = Vᵢ − Veq,ᵢ(Pset,f)` | Current regional excess gas above that passive reference |
| `Vdisplay = Σ[Vᵢ − Veq,ᵢ(Pset,fstart)]` | Teaching volume zeroed using the initial fractions. With connector sensing the displayed volume is the signed connector integral from breath start. |
| `Grec,ᵢ`, `Gair,ᵢ` | Recruitment-dependent recoil reference and fixed airway resistance reference |
| `Δt`, `h = θΔt` | Whole accepted interval and weighted implicit stage interval |
| `Paw`, `Ptrach`, `Palv,ᵢ`, `Ppl,ᵢ`, `PLᵢ` | Proximal airway, tracheal, alveolar, regional pleural and transpulmonary pressures. `PLᵢ = Palv,ᵢ − Ppl,ᵢ`. |

A PEEP change moves the passive and display references and the regulator boundary. The persistent regional volumes, circuit storage and gas contents retain their values at the change. Only the legacy single-compartment path rebases its persistent PEEP-relative volume.

## Sprint 9 thoracic mechanics

The [mechanics diagram](../src/assets/engine-equations-flowchart.svg) shows the nested pressure solve and feedback from regional volume, recruitment and airway patency.

### Lung and chest wall

- `Vᵢ` is a signed distending-volume coordinate on a fixed anatomical reference. Actual gas volume is `Gᵢ = Gbase,ᵢ + Vᵢ > 0`. A passive linear chest wall uses `Vtotal = ΣVᵢ`, `Ppl = Ppl,ref + (Vtotal − Vtotal,ref)/Ccw`, and `Ppl,ᵢ = Ppl + offsetᵢ`. Neither reference changes with set PEEP. Negative pleural and regional gauge pressures are valid. The legacy circuit that stores compressed gas alone has a nonnegative storage coordinate. Fault-enabled circuits with a positive atmospheric gas reserve permit negative proximal gauge pressure while their total stored gas stays nonnegative.
- With recruited fraction `fᵢ`, `Grec,ᵢ = Gclosed,ᵢ + fᵢ(Gopen,ᵢ − Gclosed,ᵢ)` and `uᵢ = (Gᵢ − Grec,ᵢ)/fᵢ`. At full recruitment this reduces to the configured open recoil curve. With recruitment disabled, `fᵢ = 1` and the recoil reference is `Gbase,ᵢ`. Airway resistance and the outward flow ceiling use the independent fixed reference `Gair,ᵢ`.
- Set `zᵢ = max(0, (uᵢ − Vk,ᵢ)/Sk,ᵢ)` with stiffening enabled and zero otherwise. `Plung,ᵢ = Plung,ref,ᵢ + (uᵢ + Sk,ᵢ zᵢ³/3)/C0,ᵢ`. The below-reference extension is linear in `uᵢ` and subject to positive anatomical gas volume. `Clung,ᵢ = fᵢ C0,ᵢ/(1 + zᵢ²)` and recruited reference capacity is `fᵢ C0,ᵢ`. The plot draws the quasi-static curve at the current fraction.
- Tissue stress `Pve,ᵢ` is a lung element. `Palv,ᵢ = Ppl,ᵢ + Plung,ᵢ + Pve,ᵢ`, `PLᵢ = Palv,ᵢ − Ppl,ᵢ`, and relaxed regional pressure is `Ppl,ᵢ + Plung,ᵢ`. At fixed tissue stress and fraction, `∂Palv,ᵢ/∂Vⱼ = δᵢⱼ/Clung,ᵢ + 1/Ccw`. Fully recruited, linear and all-patent lungs give the reference value `1/Crs,ref = 1/(ΣC0,ᵢ) + 1/Ccw`.

### Implicit stage and topology

- For accepted duration `Δt`, stage weight `θ` and `h = θΔt`, `Vstage,ᵢ = Vold,ᵢ + h qᵢ`. At fixed `Ppl,stage` and `Ptrach`, the signed branch pressure residual is `Plung(Vstage,ᵢ,fᵢ) + Ppl,stage + offsetᵢ + Pve,stage,ᵢ + ΔPbranch(qᵢ,Vstage,ᵢ) − Ptrach`. Its pressure-per-flow derivative is `h/Clung,ᵢ + dPve,stage,ᵢ/dqᵢ + dΔPbranch/dqᵢ` including the stage dependence of outward resistance. Bounds keep anatomical gas volume positive.
- Solve `F(Ppl,stage) = Ppl,stage − Ppl,old − hΣqᵢ/Ccw = 0`. With `S = Σ(∂qᵢ/∂Ptrach)|Ppl`, `dF/dPpl,stage = 1 + hS/Ccw` and `dΣqᵢ/dPtrach = S/(1 + hS/Ccw)`. A closed or flow-capped branch contributes zero slope. The pleural bracket runs between `Ppl,old` and `Ppl,old + hΣqᵢ(Ppl,old)/Ccw`. The outer ETT and circuit roots use the coupled slope. The pleural residual is in cmH₂O; the ETT residual is also pressure, while the compliant circuit residual is in litres with slope `Ccirc/θ + Δt × total conductance`.
- When patent, `df/dt = (ftarget − f)/τ`. Use `(ftarget, τ) = (1, τopen)` for `PL > Popen` and `(fmin, τclose)` for `PL < Pclose`. Between the thresholds the rate is zero. The split update is `fnext = ftarget + (fold − ftarget)e^(−Δt/τ)`. A regional closure or fully closed common ETT freezes recruitment. Fractions remain fixed in each mechanical trial. The solver checks the endpoint again after the fraction update. If recruitment alone crosses back into the hysteresis band, the solver refines the interval. At event resolution, it brackets the fraction at the threshold.
- The airway closure stimulus is `Ptm = Ptrach − Ppl,ᵢ`. A patent branch accumulates closing exposure if `Ptm < Pclose,airway`; an isolated branch accumulates reopening exposure if `Ptm > Popen,airway`. Exposure resets when its condition ceases. A change of state occurs when continuous exposure reaches its configured duration. The solver compares start, stage and end classifications with accepted state updates only. It bisects crossings or exposure-clock overshoot to approximately 10 µs. Kinetics additionally limit the nominal step to a tenth of the fastest recruitment time constant and no longer than the shortest exposure period, down to the event resolution.
- A closed branch has `qᵢ = 0` and zero junction conductance. Its anatomical volume stays fixed and its pressure can still respond to shared pleural pressure and tissue relaxation. When every branch is closed, the compliant proximal circuit can still charge, exhaust and reach cutoff. With the ETT and all regional branches closed and no cuff path, every junction flow is zero and `Ptrach` is undetermined. The engine exposes an unavailable pressure and clears exposure clocks. Reopening exposure can resume once a pressure-determining path is restored. A prescribed nonzero flow into a completely closed, storage-free junction has no admissible solution.
- Regional flow delivers `ΔVᵢ = qᵢ Δt` only on acceptance. Closed branches have zero advective tracer transfer. Their gas still exchanges CO₂ through perfusion using anatomical gas volume. Neither recruitment nor patency transitions rescale gas mass or gas volume. During sealed holds, the valve, makeup and source are closed; patent branches can exchange gas with each other and with the circuit. Bypassing the empirical outward flow ceiling leaves the airway patency state and exposure rules in force. Cuff, ETT and circuit fault paths retain their existing rules.

### Equilibrium, displays and safety

- At imposed airway pressure `P`, invert `Plung(Vᵢ,fᵢ) = P − Ppl,ᵢ` in the communicating reservoirs, retain the volume of each isolated reservoir, then solve the chest wall relation for `Ppl`. For an unconstrained solution, use `Svol = Σcommunicating [fᵢ C0,ᵢ/(1 + zᵢ²)]` and `Crs,qs = Svol/(1 + Svol/Ccw)`. This is communicating, fixed-fraction, relaxed quasi-static compliance. `Clung,ᵢ` is the local instantaneous elastic slope. Measured tidal compliance is a pressure–volume secant.
- For the patient-only volume root the total volume and pleural pressure are fixed. For the sealed circuit–patient root, `R(P) = ΣVᵢ(P) + Ccirc P − ΣVold,ᵢ − Ccirc Paw,old = 0`, with `R′(P) = Ccirc + Crs,qs`. A clipped anatomical inverse or an unsupported volume residual marks this equilibrium domain-constrained. The clipped inverse remains usable as a plotting reference. A closed circuit with no patient path can report a circuit-only pressure. An externally vented circuit or unobservable patient cannot provide a communicating sealed equilibrium.
- The actual finite hold uses the proximal pressure at release. It may be flagged for pressure differences, leaks, isolation or continuing relaxation above 0.1 cmH₂O/s. The closed-system and patient-only fixed-fraction equilibria are model references. A hypothetical all-patent equilibrium lets every region share pressure. The prolonged sealed-hold forecast separately uses a cloned dynamic model, allowing tissue relaxation, recruitment and patency transitions, with a bounded horizon. It returns unavailable if it cannot verify that flows, stresses and aeration settle.
- Model trapping compares actual volumes with an all-patent equilibrium at set PEEP and the current fractions. An isolated region's entire anatomical gas volume is tracked separately. The volume waveform uses a set-PEEP equilibrium referenced to the initial fractions, so changing fraction alone does not create apparent flow or VT. Delivered VT uses the change in actual regional volume, or connector VT where the sensor explicitly measures at the connector. Regional stress assessment uses increasing absolute volume, increasing lung stiffness and increased transpulmonary pressure. An isolated region with pressure above the communicating reference also contributes to the existing regional trapping check.
- Breath recruitment and derecruitment are `Σ max(0, fnext − fold)` and `Σ max(0, fold − fnext)` per region over accepted steps. The displayed aggregate weights each region by `Gbase,ᵢ/ΣGbase`. These quantities describe cyclic changes in aeration.
- Periodic prediction clones lung volumes, tissue stress, aeration fractions, patency and exposure clocks, circuit and junction pressures, and actuator state. Equivalent phase endpoints must satisfy the existing volume/pressure tolerances, fraction error ≤ 10⁻⁸ and clock error ≤ 10 µs. Consecutive cycle patency transitions must match in order and within 20 µs. A multi-breath pattern that fails the one-breath check returns unavailable at the configured horizon. Gas replay uses the same accepted trajectory and preserves the live mechanical and gas state.

### Calibration and limits

The linear fixture gives `Clung = 0.05`, `Ccw = 0.20`, and `Crs = 0.04` L/cmH₂O. A 0.4 L inflation produces 8 cmH₂O lung recoil, 2 cmH₂O chest wall recoil and 10 cmH₂O system driving pressure. The stiff chest wall fixture holds the lung parameters fixed. The heterogeneous and airway-closure fixtures are available in the Mechanics Lab. Configurations with dynamic aeration start from their configured fractions, patency and optional distending volumes. They use a fixed-fraction passive volume reference if no explicit volumes are supplied.

In the [fixture validation](sprint-9-fixtures.json), the stiff wall reduces linear system compliance to 0.02222 L/cmH₂O with the same intrinsic lung compliance. The airway-closure fixture starts with a fixed-fraction circuit–patient hold equilibrium of 4.42 cmH₂O and a hypothetical all-patent patient-only pressure of 12.25 cmH₂O. Its forecast converges after 137.14 simulated seconds. The heterogeneous recruitment fixture converges after 175.71 simulated seconds.

Severe Asthma uses two fully recruited patent regions with lung compliances of 0.01875 and 0.03125 L/cmH₂O, a 0.20 L/cmH₂O chest wall and opposing lung and pleural pressure references of +5 and −5 cmH₂O at zero distending volume. The nonlinear knees remain at 0.25 and 0.40 L, with scales 0.15 and 0.20 L. The linear reference compliance is preserved while the regional dynamics change. The archived Sprint 8 configuration remains available. The [baseline waveforms](sprint-9-baseline.json), [thoracic waveforms](sprint-9-current.json) and [live strategy comparison](sprint-9-strategies.json) record the recalibration.

| Starting model and ventilation | Delivered VT (mL) | PIP (cmH₂O) | Relaxed patient-only AutoPEEP (cmH₂O) | EtCO₂ in first 10 s (mmHg) |
| --- | ---: | ---: | ---: | ---: |
| Sprint 8 VCV | 369 | 29.55 | 7.78 | 50.20 |
| Thoracic VCV | 370 | 29.05 | 7.23 | 50.13 |
| Sprint 8 PCV reference | 452 | 27.63 | 4.43 | 51.51 |
| Thoracic PCV reference | 457 | 27.63 | 4.23 | 51.38 |

The PCV reference uses RR 9/min, 24 cmH₂O above PEEP, a 0.85 s inspiratory time and a 0.15 s rise. Four archived VCV strategies and one archived PCV strategy completed when applied to the Sprint 9 assessment. Two other archived PCV strategies improved global AutoPEEP but failed on regional overdistension after 90 simulated seconds. The regional safety rules were retained.

| Thoracic feasibility grid | Settings tested | Mechanics converged | Mechanically eligible | Gas forecast converged among eligible mechanics | Met forecast objectives | Live completions verified |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [VCV](sprint-9-vcv-validation.json) | 720 | 720 | 396 | 353 | 97 | 4 |
| [PCV](sprint-9-pcv-validation.json) | 720 | 720 | 128 | 122 | 36 | 3 |

The qualifying VCV settings included all four flow patterns. Gas replay remained unavailable within its default horizon for 43 mechanically eligible VCV settings and six PCV settings.

The audit found local elastic pressure and pressure inversion in the branch and junction roots, passive set-PEEP reference, hold candidates, training plots, regional safety comparisons and prognostic checks. The Sprint 9 path overrides those assumptions where pressure depends on shared thoracic volume. The original nonnegative distending-volume assumptions remain in the legacy analytical path.

The fraction and airway state are lumped educational models. The crossing search samples the integrator stages and can miss excursions shorter than its time resolution. The prolonged hold forecast may remain unavailable with repeated topology changes. See the [Sprint 9.1 validation report](sprint-9.1-validation.md) for regression results and forecast limits.

## Sprint 10 heart–lung interaction

The two **PEEP and circulation** Lab presets enable a separate beat-averaged blood circuit. The respiratory solver supplies shared pleural pressure, absolute gas volume and recruited fraction after each accepted interval. The same interval provides signed regional ventilation `ΔVᵢ/Δt` in L/s for the perfusion interface. The circulation consumes these accepted inputs once. Failed trials, pause, and snapshots leave its state unchanged. The existing CO₂ tracer retains its fixed exchange weights. The circulation is ready to supply regional blood flows for a later oxygen model.

### Closed blood circuit

The reservoir order is systemic arterial `sa`, systemic venous `sv`, right atrial `ra`, pulmonary arterial `pa`, and left atrial `la`. The last reservoir also represents the pulmonary venous pool. For each reservoir `j`, gauge pressure is `Pⱼ = (Bⱼ − B0ⱼ)/Cⱼ + Pext,ⱼ`. `Bⱼ` and `B0ⱼ` are total and unstressed blood volume in L, and `Cⱼ` is in L/mmHg. `Pext = 0` for systemic reservoirs and `0.73556 × Ppl` for the intrathoracic reservoirs, converting cmH₂O to mmHg.

| Reservoir | Unstressed volume (L) | Compliance (L/mmHg) |
| --- | ---: | ---: |
| Systemic arterial | 0.800 | 0.0016 |
| Systemic venous | 2.800 | 0.075 |
| Right atrial | 0.075 | 0.024 |
| Pulmonary arterial | 0.150 | 0.006 |
| Left atrial | 0.250 | 0.014 |

Flows in L/min around the circuit are:

```text
Qsystemic = max(0, Psa − Psv) / 16.4
Qvenous   = max(0, Psv − Pra) / 1.0
QRV       = max(0, Q0 + 0.82[(Pra − Pext) − fillingRV,0] − 0.20[(Ppa − Pra) − loadRV,0])
Qlung     = Σᵢ Qlung,ᵢ
QLV       = max(0, Q0 + 0.72[(Pla − Pext) − fillingLV,0] − 0.045[(Psa − Pla) − loadLV,0])
```

Pump gains are in L/min/mmHg. Start with `Q0 = 5 L/min` and gauge pressures `Psv = Pla = 8`, `Psa = 8 + 16.4Q0`, `Pra = 8 − Q0`, and `Ppa = 8 + Q0 × PVR`. Use those pressures and the starting pleural pressure to initialise volumes, reference filling pressures and pump loads. `loadLV,0 = 16.4Q0`. With the first mechanical input fixed, these values balance initial circuit flows. Each interval transfers `δBⱼ = min(Bⱼ, Qⱼ Δt/60)` and advances `Bⱼ ← Bⱼ + δBprevious − δBⱼ`. The donor cap keeps volumes nonnegative while preserving paired transfer amounts. Recalculate pressures and measured flows at the updated state. Modelled MAP is `Psa` and cardiac output is `QLV`. During transients pulmonary flow and left-heart output can differ as blood moves between reservoirs.

### Regional perfusion

For baseline perfusion weight `wᵢ`, `g0ᵢ = wᵢ / (1.8 Σwᵢ)` in L/min/mmHg. Use the existing fraction-dependent recoil reference `Grec,ᵢ` and anatomical gas volume `Gᵢ`.

```text
sᵢ = min(2, max(0, (Gᵢ − Grec,ᵢ)/(Gbase,ᵢ fᵢ) − 0.20) / 0.30)
gᵢ = g0ᵢ / [1 + 2.2(1 − fᵢ)² + 3 sᵢ²]
Qlung,ᵢ = gᵢ max(0, Ppa − Pla)
PVR = 1 / Σᵢ gᵢ
```

An isolated gas pathway leaves its blood conductance defined. The vascular factors represent lumped effects of low aeration and excessive regional stretch. The model uses fixed systemic resistances, fixed heart rate and no reflexes, pulsatile blood transfer, oxygen feedback or hypoxic vasoconstriction.

### Arterial line and trend sampling

The pulse is a display reconstruction around the beat-averaged pressure. For phase `φ = (HR × t / 60) mod 1`, the shape is `b(φ) = sin²(πφ/0.30)` before phase 0.15. For the remainder, set `x = (φ − 0.15)/0.85` and `b = (exp(−4x) − exp(−4))/(1 − exp(−4))`. Precompute 128 phase points once and interpolate linearly across them, including across the wrap. Use `A = (QLV/HR)/Csa` and display `max(0, MAP + A[b − mean(b)])`. Systolic and diastolic readouts use the same reconstruction at the peak and trough. The 50 Hz arterial trace retains 10 seconds and the 1 Hz MAP and output trends retain up to 180 seconds. The reconstructed pulse drives no blood transfers or outcome rules.

### Reproduce the Lab comparison

1. Open **PEEP and circulation · more recruitable** with default equipment. Keep the starting settings for 36 simulated seconds.
2. Raise set PEEP from 5 to 10 cmH₂O and advance another 65 simulated seconds. Repeat with **less recruitable**.
3. Compare recruited fraction and regional perfusion with the arterial pressure and cardiac output trends. The pumps, circuit, starting blood volume and regional starting fractions match. The non-dependent and dependent opening thresholds are 14 and 15 cmH₂O of transpulmonary pressure in the more recruitable model and 29 and 30 cmH₂O in the less recruitable model.

| Preset | Dependent fraction | PVR (mmHg/(L/min)) | Cardiac output (L/min) | MAP (mmHg) |
| --- | ---: | ---: | ---: | ---: |
| More recruitable | 54.8% → 89.4% | 2.21 → 1.83 | 4.94 → 4.80 | 89.41 → 87.07 |
| Less recruitable | 45.0% → 45.0% | 2.39 → 2.46 | 4.94 → 4.82 | 89.05 → 86.33 |

These readings are samples at the stated simulated times. The circulation tests also compare a controlled pressure and inflation transition at 10 and 5 ms. Cardiac output, MAP and regional flow must agree within 2% at both endpoints. The conservation check uses ten simulated minutes of changing inputs.

## Sprint 11 oxygenation and arterial blood gases

**Low V/Q** and **Recruitable shunt** enable the coupled gas model in the sandbox menu. The presets use the Sprint 10 blood circuit with 12 g/dL haemoglobin, 230 mL/min oxygen demand, 190 mL/min CO₂ production, 30% FiO₂, and 5 cmH₂O PEEP at reset. Low V/Q increases dependent inspiratory and expiratory resistance to 60 and 35 cmH₂O/(L/s), respectively. These are educational model parameters.

### Gas and blood coordinates

- Alveolar, conducting-airway and circuit gas use the existing signed accepted volume transfers and two pressure-volume tracers. The dry gas-pressure budget is `760 − 47 = 713 mmHg` at sea level and 37 °C. Oxygen in fresh source and makeup gas enters at `713 × FiO₂/100` mmHg, with FiO₂ entered in percent. CO₂ in fresh gas is zero. Circuit and ordered dead-space mixing use actual accepted transfers. Equipment fault presets are disabled for coupled gas exchange.
- Gas tracer amount is represented by `Mgas = Pgas × Vgas` in mmHg·L. The conversion is `ΔMgas = 0.863 × Δm`, where `Δm` is mL of standardized gas. Mechanical volumes remain the fixed-volume mixing geometry for each accepted interval. Untracked inert gas is the remaining dry gas pressure. Exchange enforces a joint O₂ + CO₂ ceiling of 713 mmHg and keeps both tracked gases nonnegative. Changes in total gas volume from non-equimolar exchange are omitted. Both tracked species have separate conserved ledgers.
- The initial O₂ gas pressures are seeded at `clamp(713 × FiO₂/100 − 55, 0, 713 − PCO₂,seed)`. Reset seeds systemic arterial and pulmonary venous blood at 80/40 mmHg O₂/CO₂, and the other blood reservoirs at 40/46 mmHg. The first few minutes show wash-in and blood redistribution from these initial conditions.

### Exchange and metabolism

Blood content curves use mL gas/L blood. For oxygen, `SaO₂(P) = (P³ + 150P)/(P³ + 150P + 23400)` as a fraction. Oxygen content is `Coxygen(P) = 13.4 × Hb[g/dL] × SaO₂(P) + 0.031 × P`, where the last term is dissolved oxygen.

For carbon dioxide, let `D = 0.03 × PCO₂` in mmol/L and solve the acute buffer relation:

```text
pH = 6.1 + log10(HCO₃ / D)
HCO₃ + 15(pH − 7.4) = 24
Ccarbon(P) = 22.414 × (HCO₃ + D)
```

Use the zero-pressure limit `HCO₃ = 0, pH = 9.0`. The buffer relation omits renal and metabolic compensation and separate carbamino binding. The oxygen curve uses fixed temperature and does not shift with pH. Both monotone content curves are tabulated in 1 mmHg steps from 0 to 713 mmHg. Interpolate for forward evaluation and binary-search with interpolation for inversion.

The cardiovascular solver supplies each accepted blood transfer, including the pulmonary transfer split by regional conductance. Each region has an explicit shunt fraction `sᵢ = fixedᵢ + sensitivityᵢ × (1 − fᵢ)`. Low V/Q gives the dependent region 2% fixed shunt. Recruitable shunt uses fixed/sensitive fractions of 0.12/0.40 and 0.21/0.78 for the non-dependent and dependent regions. For regional blood volume `ΔBᵢ` transferred in the interval, the perfused exchange volume is `Bex = (1 − sᵢ)ΔBᵢ`. The shunted share bypasses exchange and retains its entering content. For each gas, solve the signed transfer into blood:

```text
Δm = Bex × [C(Pgas − 0.863 × Δm/Vgas) − Cvenous]
```

Bracket between zero and the ideal infinite-gas-volume transfer `Bex × (C(Pgas) − Cvenous)`, restricted by gas inventory and the remaining joint pressure capacity. Apply O₂ exchange first, then use the updated gas capacity for CO₂. The same signed amount removed from gas enters blood. Blood mixes by content via the accepted reservoir transfers. Tissue consumes `min(available arterial O₂ transferred, VO₂ × Δt/60)`. Tissue CO₂ production is `VCO₂ × Δt/60` and enters the systemic venous return up to its supported content capacity, with the excess carried in a tissue CO₂ pool. The conservation checks use `O₂ stored + exhaust + tissue uptake − fresh input` and `CO₂ stored + exhaust + pending tissue carbon − tissue production`.

### Readouts and replay

- ABGs use the systemic arterial blood reservoir. Divide each gas amount by arterial blood volume and invert the corresponding content curve. Compute SaO₂ and the acute buffer fields from those pressures. The P/F ratio is `PaO₂ /(FiO₂/100)`. Oxygen delivery is `left-heart output × arterial O₂ content` in mL/min. The sample is immutable and includes active FiO₂, active PEEP, and simulation time.
- SpO₂ follows SaO₂ using a 2 s exponential display lag. At accepted left-heart flow below 0.1 L/min the monitor shows no signal. Its standalone plot retains a 120 s display window sampled at 1 Hz. EtCO₂ still samples the airway through the same CO₂ transport used for the coupled ABG.
- For the regional teaching display, estimate alveolar volume by subtracting one configured shared dead-space volume from total positive inspired branch volume, with a floor at zero. Allocate that remainder by inspired shares. Convert ventilation, perfusion and bypass volume totals to L/min over the same completed breath. Estimated V/Q divides these paired ventilation and perfusion rates. This estimate does not drive blood gas exchange.

From Sandbox Simulations, run each preset for 120 simulated seconds, draw an ABG, apply the change, then draw another after 120 seconds. Run the PEEP comparison from a fresh baseline.

| Preset and change | PaO₂ (mmHg) | Cardiac output (L/min) | Oxygen delivery (mL/min) |
| --- | ---: | ---: | ---: |
| Low V/Q, FiO₂ 30% → 60% | 95.6 → 171.5 | 4.96 → 4.96 | 792 → 820 |
| Recruitable shunt, FiO₂ 30% → 60% | 53.6 → 55.0 | 4.96 → 4.96 | 706 → 712 |
| Recruitable shunt, PEEP 5 → 10 cmH₂O | 53.6 → 59.9 | 4.96 → 4.79 | 706 → 707 |

## Sprint 12 ARDS following pneumonia

This assessed case and its sandbox share the Sprint 9 regional recruitment and recoil equations, the Sprint 10 circulation, and the Sprint 11 two-gas transport and arterial readouts. The case uses a 70 kg predicted body weight, RR 22/min, 590 mL set Vt, 60 L/min square flow with a 50 ms rise, PEEP 6 cmH₂O and FiO₂ 50%. Each region uses 0.020 L/cmH₂O reference compliance and a 0.15 L nonlinear stiffening scale. The starting VCV breath reaches the 45 cmH₂O airway-pressure cutoff about 0.61 s after the simulation starts. The non-dependent and dependent units use opening/closing pressures of 15/5 and 20/10 cmH₂O, with opening/closing time constants of 4/3 s. Their fixed and recruitment-sensitive shunt fractions are 0.15/0.26 and 0.24/0.76, respectively. The resting circulation reference is 4.65 L/min.

### Initial state and hold refinement

`node scripts/sprint12-prehistory.mjs` advances 66 mandatory breaths (180 s) with a 10 ms outer step and the existing controller, lung, gas, and blood solves. A generated checkpoint stores regional volumes and aeration, circuit pressure and actuator state, blood volumes and gas contents, and the ordered airway packets at the next breath boundary. At checkpoint export, bound the packet grid to about 256 cells per tracer by dividing the airway into equal-volume bins. Transfer each overlap at the original packet concentration, conserving dead-space volume and tracer content. Loading this checkpoint reconstructs blood pressure and gas readouts from physical state at time zero. The last prehistory breath delivered 489.7 mL. The baseline P/F ratio is 101.6 mmHg, SpO₂ 85.6%, and MAP 82.4 mmHg. The modelled baseline relaxed plateau of 39.9 cmH₂O is labelled as a model reference in the debrief. The clinician’s plateau measurement still requires a hold.

In any respiratory phase, if the start, midpoint and endpoint cross a recruitment threshold within a pressure span `max(Pstart, Pmid, Pend) − min(Pstart, Pmid, Pend) ≤ 0.001 cmH₂O`, use the midpoint regime. Larger pressure-driven crossings still subdivide. When the fraction update itself would cross the threshold at fixed endpoint volume and tissue stress, bound it at the fraction where endpoint recoil plus stress equals that threshold. This avoids repeated subdivisions when opposing changes in lung recoil and recruitment pin pressure near a threshold during equilibration.

### Assessment

- Protective volume uses `VT/PBW = 1000 × measured patient VT[L] / PBW[kg]`. Verify 4–7 mL/kg and a valid measured plateau at or below 30 cmH₂O after the latest applied ventilation change. Let `Pplat,model` be the patient-only relaxed communicating pressure at actual end-inspiratory volume, and `PEEPtotal,model` the same equilibrium pressure at the start of that breath, after expiration. Calculate `ΔPmodel = Pplat,model − PEEPtotal,model`. A qualifying breath requires `Pplat,model ≤ 30 cmH₂O`. A modelled driving pressure above 15 cmH₂O shows a warning. The success debrief gives the peak and final modelled values. The 40 cmH₂O immediate backstop uses `Pplat,model`. Visible plateau, total PEEP and driving pressure remain hold measurements.
- Qualifying non-hold segments require valid SpO₂ ≥90%, MAP ≥65 mmHg, and arterial pH ≥7.25. Credit the segment time on completion of a protective breath without pressure cutoff. Reset the credit on an out-of-range ordinary segment, unsuitable breath or applied ventilation change. Holds add zero to the clock. Completion requires 30 s plus an equilibrated inspiratory hold and a recorded ABG with pH ≥7.25 on the current settings. Adjusting only alarm thresholds does not invalidate either measurement.
- Each sustained failure timer is independent. For an accepted interval ending at time `t`, add `max(0, min(Δt, t − 60))` while arterial saturation is below 75%, MAP is below 50 mmHg, arterial pH is below 7.10, or modelled plateau exceeds 30 cmH₂O. Use the most recent completed inspiratory pressure samples until the next end inspiration. A safe sample clears that timer. Thirty continuous qualifying seconds cause failure. An edit alone does not clear pressure exposure. Alarms remain independent of this calculation.
- The legacy CO₂ monitor still samples the airway. ARDS assessment uses current arterial gas and pH from the coupled model.

### Replay validation

Run `node scripts/sprint12-validation.mjs`. For each successful strategy, apply the changes before starting, run for 82 s, draw an ABG and let an inspiratory hold run to completion. RR remains 22/min. The tests compare 10 and 5 ms steps and check total blood volume and both gas inventories across each replay.

| Mode and settings | Step | Completion (s) | Delivered Vt (mL) | Hold Pplat (cmH₂O) | Final PaO₂ / PaCO₂ (mmHg) | pH | MAP (mmHg) | CO (L/min) | DO₂ (mL/min) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| VCV · 340 mL, PEEP 10, FiO₂ 70% | 10 ms | 121.82 | 290.8 | 19.67 | 66.45 / 44.46 | 7.365 | 82.96 | 4.54 | 687 |
| VCV · same settings | 5 ms | 121.82 | 290.8 | 19.67 | 66.46 / 44.40 | 7.365 | 82.96 | 4.54 | 687 |
| PCV · 14 cmH₂O above PEEP, Ti 0.80 s, rise 0.12 s, PEEP 12, FiO₂ 55% | 10 ms | 94.55 | 348.8 | 25.81 | 75.50 / 38.75 | 7.412 | 78.15 | 4.38 | 679 |
| PCV · same settings | 5 ms | 94.55 | 348.9 | 25.80 | 75.50 / 38.75 | 7.412 | 78.15 | 4.38 | 679 |

The confirming ABGs at 82 s in the 10 ms runs were pH 7.390, PaO₂ 59.27 and PaCO₂ 41.24 mmHg in VCV, and pH 7.420, PaO₂ 73.64 and PaCO₂ 37.85 mmHg in PCV. The table reports the arterial state at completion. With the starting settings, the plateau timer is active after the grace period and the case ends at 90 s.

In isolated sandbox comparisons at 120 s with 340 mL set Vt, raising FiO₂ from 50% to 75% at PEEP 6 raised PaO₂ from 47.8 to 50.5 mmHg, with the dependent recruited fraction at 26%. Raising PEEP to 10 at FiO₂ 50% increased recruitment to 82% and PaO₂ to 59.5 mmHg. Raising PEEP from 10 to 17 increased PaO₂ to 72.3 mmHg, while cardiac output fell from 4.55 to 4.33 L/min and oxygen delivery fell from 669 to 666 mL/min. Measured Vt was 290 and 282 mL, respectively.

## Sprint 9.1 residuals, measurements and forecast quality

### Active circuit residual

At stage pressure `P*`, let `Qdown` be ETT flow when connected or ventilator outlet flow when disconnected. Any connected cuff loss enters `Qdown` through the tracheal mass balance. All flows represent the same implicit stage. The active circuit uses the **volume** residual

```text
R = Ccirc(P* − Paw,old)/θ + Δt(Qdown + Qvalve + Qleak) − ΔVsource − ΔVmakeup
R′ = Ccirc/θ + Δt(dQdown/dP* + dQvalve/dP* + dQleak/dP*)
```

Dividing both equations and their tolerances by `Δt` gives the flow form, whose storage derivative is `Ccirc/(θΔt)`. The bracket allows a volume imbalance of `10⁻¹² L` at its ends and rejects a solved residual above `10⁻¹⁰ L`. Use `h = θΔt` only in the mechanical stage state and in the stage tissue response. Regional accepted volume transfers and the mean actuator transfers use `Δt`. In a smooth, unconstrained branch, the outward pressure-drop derivative includes the change of the resistance with stage volume. In the implicit solve the capped-branch flow root is independent of tracheal pressure, so its junction conductance is zero. The branch direction, clamp and ceiling transitions are handled piecewise.

### Hold quality and inflation safety

- Record `Pplat,hold = Paw(t_insp_release)` and `PEEPtotal,hold = Paw(t_exp_release)` with the patient volumes at those times. For two compatible holds in one breath, `ΔP = Pplat,hold − PEEPtotal,hold` and `Cstat = (ΣVᵢ,insp_release − ΣVᵢ,exp_release)/ΔP` for positive `ΔP` and a valid volume increment. The paired calculation leaves the conventional delivered and expired VT measurements intact. An incomplete pair can show a flagged `ΔP` but supplies no Cstat.
- Hold validity depends on the sensor connection and leak path, patency throughout the hold, the spread of proximal and regional pressures, residual connector and regional flows, and ongoing recoil or stress relaxation. With compliant storage the residual flow screening uses `qres = max(|Qconnector|, maxᵢ|qᵢ|)` and the limits `qres > 0.5/60 L/s` or `qres/Ccirc > 0.1 cmH₂O/s`. The latter is a screen for residual flow, with actual proximal pressure change screened separately. Check `|ΔPaw|/Δt`, `|Plung(Vnew,fnew) − Plung(Vnew,fold)|/Δt`, and `|Pve,ᵢ|/τve,ᵢ` against 0.1 cmH₂O/s in the thoracic model.
- A hold with high peak pressure can register an attempted, incomplete or valid plateau assessment within the active settings period. The debrief distinguishes an incomplete measurement attempt from high pressure with no attempt. A valid measurement in the same settings period satisfies the assessment.
- Track `max_t ΣGᵢ`, `max_t Gᵢ`, and `max_t PLᵢ` at the start and accepted solver endpoints, including holds, circuit decompression, valve or source actuator tails, and redistribution. A scenario can configure an immediate limit for any of these maxima. The default Severe Asthma case gains no new absolute inflation thresholds. Its existing sustained regional guards, delivered-VT criterion, and proximal alarms retain their thresholds. The active relaxed patient-only plateau backstop is checked across phases. An isolated region remains in the thoracic pressure and regional trapping checks. Without a valid communicating pressure, compare its stressed alveolar pressure with set PEEP.

### Regional gas accounting and timing

| Metric | Calculation |
| --- | --- |
| Distal alveolar delivery | Volume of alveolar-tagged packets from the current expiration reaching the distal airway outlet |
| Sensor-observed alveolar gas | Alveolar-tagged volume passing the connected ETT sensor. At a cuff split with positive total outflow from the mixing node, multiply the distal tagged volume by `ΔVett,out/ΔVnode,out`. |
| Actual emitted CO₂ | Sum pressure-volume content leaving through the valve, cuff or circuit leak, ventilator outlet, or patient outlet |
| Reinspired CO₂ | Pressure-volume content returned to the lungs from the ordered shared airway packet buffer |
| Net pulmonary advective clearance | `ΣMregional,before advection − ΣMregional,after advection`, signed, excluding perfusion and production |
| Systemic CO₂ | `Msystemic/Vsystemic`, the concentration used for hypercapnia safety |

Report per-breath gas volumes in litres and tracer content in mmHg·L. Gas reaching the distal outlet can still mix into the circuit or return to the lungs. The tracer balance is `Mregional + Msystemic + Mairway + Mcircuit + Memitted − Mproduced = constant`. Capnography shows the current proximal sample. Breath-end EtCO₂ uses the last eligible alveolar sample after the cumulative connected sample exceeds the scenario's minimum. The Severe Asthma minimum is 0.001 L. A disconnect invalidates the current breath's earlier sensor samples.

For absent-ventilation timing, credit a regional breath once when the accumulated distal alveolar volume reaches `0.10 L/min × T_nominal/60` in Severe Asthma. The clock otherwise keeps counting as simulated time advances. An intact manual measurement hold pauses only this clock. Faulted, isolated and programmed holds do not get the exemption. The existing systemic CO₂ exposure and recovery timers continue. The numerical transfer epsilon controls arithmetic and is independent of both the educational ventilation floor and EtCO₂ sample size.

### Periodic forecast certification

Mechanical convergence compares both continuous states and the ordered patency events. If recruitment continues to drift, require at least one slow recruitment time constant `τslow = max(τopen, τclose)` of simulated time and `|Δf|/[−expm1(−Tcycle/τslow)] ≤ 10⁻⁶`, in addition to the fraction and state tolerances above. This single-exponential screening estimate is conditional on observed drift and does not prove convergence of a nonlinear hybrid mechanical system.

For the fixed accepted mechanical replay write the tracer cycle as `x_next = A x + b` in concentrations. The vector contains systemic, regional, circuit, and the complete ordered shared airway profile. The positive mixing and exchange map has nonnegative weights and includes clean inflow. Applying eight cycles of the production-free map to a uniform 1 mmHg perturbation estimates `ρ = ||A⁸||∞` from the largest retained concentration. The calculation adds `10⁻¹⁰` to the measured norm. For `ρ < 1`, use the bound `||x − x_periodic||∞ ≤ 8δ/(1 − ρ)`, where `δ = ||x_next − x||∞`. Evaluate the pointwise airway norm on overlapping ordered packets. Use the existing 0.001 mmHg peak, endpoint and volume-weighted L¹ profile tests as well. A thoracic forecast earns convergence when the bound is at most 0.25 mmHg. Undefined contraction, nonperiodic mechanics or exhausted replay budget leave the forecast unavailable. An unavailable forecast blocks verified completion and does not itself trigger physiological failure.

## Parallel compartments in Severe Asthma

In this section, each `Vᵢ` is distending volume relative to **zero pressure**. The shared VCV timing and normalized flow functions below still apply. The single-compartment pressure extrema, periodic trapping formula, and uniform CO₂ equations in later sections are references for legacy cases.

This section describes the pre-thoracic recoil model, which remains available for regression. The active Severe Asthma model combines the Sprint 9 pressure partition with the coupled circuit, controller and tracer equations below.

### Mechanics and regional measurements

- For each branch, let `C0ᵢ` be reference compliance, `Vkᵢ` the stiffening threshold and `Sᵢ` the stiffening scale. Use `z = max(0,(Vᵢ − Vkᵢ)/Sᵢ)` when nonlinear compliance is enabled and `z = 0` otherwise. The elastic and alveolar pressure is `Pelᵢ = Palvᵢ = Vᵢ/C0ᵢ + Sᵢz³/(3C0ᵢ)`. Stiffness ratio is `1 + z²`, elastance is `dPelᵢ/dVᵢ = (1 + z²)/C0ᵢ`, instantaneous compliance is `Cᵢ(Vᵢ) = C0ᵢ/(1 + z²)`, and remaining reference compliance is `1/(1 + z²)`. The supported model domain is finite nonnegative distending volume and pressure, with no anatomical volume ceiling. The numerical implementation evaluates the cubic term as `(Vᵢ − Vkᵢ)z²/(3C0ᵢ)` above threshold.
- Passive equilibrium uses `Veqᵢ = volumeAtPressure(Pset, i)` and `Xᵢ = Vᵢ − Veqᵢ`. Up to the knee or with linear elasticity the inverse is `V = P × C0ᵢ`. Above the knee let `u = (P × C0ᵢ − Vkᵢ)/Sᵢ` and solve `z + z³/3 − u = 0` on `[0, min(u, cbrt(3u))]` with derivative `1 + z²`. Then `V = Vkᵢ + Sᵢz`. The bracketed Newton method starts at the upper bound, updates the bracket by the sign of the residual, and uses `x_new = x − f(x)/f′(x)` when that step stays inside the bracket. Otherwise it bisects. The iteration ends at floating-point resolution or after 64 steps. Setting PEEP changes equilibrium and excess volume while preserving `Vᵢ` and gas contents.
- The theoretical equilibrated pressure is the root of `ΣvolumeAtPressure(Peq, i) − ΣVᵢ = 0` with bracket `[min(Palvᵢ), max(Palvᵢ)]`. The derivative is `ΣCᵢ(volumeAtPressure(Peq, i))`, evaluated at the common pressure. This derivative is used for the root and does not describe instantaneous global compliance when branches are at unequal pressures. With every elastic curve linear, the pressure reduces to `ΣVᵢ/ΣC0ᵢ`.
- During inspiration with imposed flow `Qtotal`, common airway pressure is `Paw = (Qtotal + ΣPalvᵢ/Rinspᵢ)/(Σ1/Rinspᵢ)`. Each signed flow is `Qᵢ = (Paw − Palvᵢ)/Rinspᵢ`, with `ΣQᵢ = Qtotal` and `dVᵢ/dt = Qᵢ`. The external inspiratory waveform uses the instantaneous imposed flow. PIP is the maximum of airway pressure samples at phase onset, segment ends, and the exact end of inspiration.
- For an inspiratory segment of length `Δt`, the analytical flow integral below supplies the exact prescribed volume increment `ΔVtotal`. Use `Qbar = ΔVtotal/Δt` for the coupled integration, dividing this prescribed volume across any solver substeps in proportion to their duration. If all elastic curves are linear and the junction is linear, use `R*ᵢ = Rᵢ + θΔt/C0ᵢ`, `P* = (Qbar + Σ(Palvᵢ,old/R*ᵢ))/(Σ1/R*ᵢ)` and `ΔVᵢ = Δt × (P* − Palvᵢ,old)/R*ᵢ`. Use implicit midpoint (`θ = 1/2`) unless `Δt > Rᵢ × C0ᵢ` in any branch, in which case use backward Euler (`θ = 1`). Other cases use the nonlinear integration below.
- Open expiration connects the patient junction `Paw` to the set PEEP boundary `Pset` through the common resistance described below. When that resistance is zero, `Paw = Pset`. With zero circuit resistance and linear branch mechanics, use `τrefᵢ = Rexpᵢ × C0ᵢ`, `Qᵢ = (Pset − Palvᵢ)/Rexpᵢ`, and `Vᵢ,new = Veqᵢ + Xᵢ × exp(−Δt/τrefᵢ)`. The exact increment is `ΔVᵢ = Xᵢ × expm1(−Δt/τrefᵢ)`.
- During inspiratory holds and programmed inspiratory pauses, `Qbar = Qtotal = 0` and the junction uses inspiratory resistances. For any hold with linear resistances the junction gives `Paw,hold = (ΣPalvᵢ/Rholdᵢ)/(Σ1/Rholdᵢ)`, using current elastic pressures. A Rohrer expiratory hold computes the zero-flow root below. Holds conserve total volume, `ΣΔVᵢ = 0`, while allowing regional redistribution.
- At end expiration, regional AutoPEEP is `Pelᵢ(V_EE,ᵢ) − Pset`, total trapped volume is `ΣX_EE,ᵢ`, and theoretical global AutoPEEP is `Peq(V_EE) − Pset`. The global volume trace is `ΣXᵢ`. The regional overlay shows `Xᵢ` and the regional table uses `Vᵢ`. Regional inspired volume is `V_EI,ᵢ − V_breath_start,ᵢ`. Regional expired volume is `V_open_expiration_start,ᵢ − V_EE,ᵢ`. Regional end-inspiratory and end-expiratory compliance are the local derivatives' reciprocals at the sampled volumes. Regional tidal compliance is `(V_EI,ᵢ − V_breath_start,ᵢ)/(Pelᵢ(V_EI,ᵢ) − Pelᵢ(V_breath_start,ᵢ))` for a positive pressure rise, using both endpoints of the same inspiration. When an expiratory hold redistributes gas, the next inspiration uses its actual post-hold start. The optional regional pressure–volume curve plots `(Pelᵢ(V), 1000V)` and highlights those same tidal endpoints.
- Measured plateau and total PEEP equal the actual `Paw,hold` at release. Measured AutoPEEP is `max(0, Paw,expiratory_hold − Pset)`. Flag a potentially incomplete measurement when `max(Palvᵢ) − min(Palvᵢ) > measurement_tolerance`. This flag also applies to paired driving pressure and measured static compliance, which uses exhaled VT divided by measured driving pressure for the paired maneuvers. System resistance is omitted when multiple branches are present. The independent plateau alarm uses the theoretical equilibrated end-inspiratory pressure `Peq(V_EI)` before any hold. The ideal volume-controlled source continues to deliver the prescribed breath until that outcome check.

### Nonlinear expiration and occlusion

- Anatomical gas volume is `Gᵢ = Gbaseᵢ + Vᵢ` and the volume ratio is `rᵢ = Gᵢ/Gairᵢ`. Both must be finite and positive. The fixed reference volume `Gairᵢ` stays unchanged when set PEEP changes. Reference linear resistance is `K1refᵢ` in cmH₂O/(L/s). The current linear term is `K1ᵢ = K1refᵢ × clamp(rᵢ^(−γᵢ), 0.4, 4.0)`. The multiplier bounds are numerical safeguards. The panel's reference time constant is `τrefᵢ = K1refᵢ × C0ᵢ`. Nonlinear emptying depends on volume and driving pressure.
- The signed pressure gradient is `Dᵢ = Paw − Palvᵢ`. When circuit resistance is zero, open expiration evaluates the equivalent `Pelᵢ(Veqᵢ) − Pelᵢ(Vᵢ)`. The pressure difference between volumes `a` and `b` is evaluated as `[a − b + Sᵢ(za − zb)(za² + za·zb + zb²)/3]/C0ᵢ` to retain small gradients and give exactly zero at equilibrium. The Rohrer relationship for a flow magnitude `q` is `|Dᵢ| = K1ᵢ × q + K2ᵢ × q²`, with `K2ᵢ` in cmH₂O/(L/s)². Signed unrestricted flow is `Qfreeᵢ = 2Dᵢ/[K1ᵢ + sqrt(K1ᵢ² + 4K2ᵢ|Dᵢ|)]`. The solver evaluates the root as `hypot(K1ᵢ, 2sqrt(K2ᵢ)sqrt(|Dᵢ|))` and halves each denominator term to use numerator `Dᵢ`. If `K2ᵢ = 0`, use `Qfreeᵢ = Dᵢ/K1ᵢ`.
- When enabled during open expiration, the maximum outward magnitude is `Qmaxᵢ = Qrefᵢ × rᵢ^βᵢ`. The actual signed regional flow is `Qᵢ = max(Qfreeᵢ, −Qmaxᵢ)`. The branch is flow-limited when `Qfreeᵢ < −Qmaxᵢ`. Inward branch flow uses the unrestricted Rohrer relation. Increasing driving pressure at fixed volume leaves outward flow unchanged once the ceiling is reached. The empirical isovolume envelope adds an implicit branch pressure drop.
- Set PEEP is the ideal regulator pressure, `Paw` is the patient-side proximal pressure and `Palvᵢ` is regional alveolar pressure. During open expiration with common resistance `Rc` in cmH₂O/(L/s), solve `G(Paw) = Paw − Pset + Rc × Qtotal(Paw) = 0`, with `Qtotal = ΣQᵢ`. The bracket is `[min(Pset,min(Palvᵢ)), max(Pset,max(Palvᵢ))]`. The root derivative is `1 + Rc × Σgᵢ`, with `gᵢ = 1/(K1ᵢ + 2K2ᵢ|Qfreeᵢ|)` for an uncapped branch and zero when capped. Outward net flow gives `Paw > Pset`. Net inward makeup flow gives `Paw < Pset`, with a finite inward flow set by the circuit and regional resistances. This simplified bidirectional pressure boundary represents a regulator with makeup flow. The model includes neither one-way valve dynamics nor circuit compliance, gas compression, or actuator state.
- Both holds isolate the regulator. During a nonlinear expiratory hold, use the volume-dependent Rohrer relation in both directions with the open-expiration ceiling disabled. Solve `ΣQfreeᵢ(Paw,hold) = 0` by bisection on `[min(Palvᵢ), max(Palvᵢ)]`. Each bisection evaluates the midpoint `lo + (hi − lo)/2` and retains the sign-changing bracket, up to 52 iterations or floating-point resolution. Internal flow redistributes tracer and gas while external flow remains zero. On inspiratory hold release, open expiration again uses the finite circuit. An end-expiratory hold releases into the next VCV inspiration.
- Evolve `dVᵢ/dt = Qᵢ(V, Paw)` in substeps `Δt = duration/ceil(duration/0.01)`. For a state vector `V` and the relevant flow function `f`, the RK4 stages are `a = f(V)`, `b = f(V + Δta/2)`, `c = f(V + Δtb/2)`, and `d = f(V + Δtc)`. The candidate increment is `ΔV = Δt(a + 2b + 2c + d)/6`. The coupled solver evaluates regional pressures and solves the shared junction at every stage. A coupled explicit stage uses `Δt ≤ 0.2 × Rstage,ᵢ × Cᵢ(Vstage,ᵢ)` in all branches and requires nonnegative volumes. Closed holds also require regional pressures inside the pre-step pressure range, with a `10⁻¹⁰ cmH₂O` rounding tolerance.
- With zero circuit resistance, nonlinear open expiration uses the previous scalar RK4 eligibility rule `Δt ≤ 0.2 × Rbound,ᵢ × Cᵢ(max(Vold,Veq))`, with `Rbound = 0.4 × K1ref` for combined nonlinear elasticity and volume-dependent resistance and the reference resistance otherwise. If the update would cross equilibrium or is stiff, solve `Δt × Qᵢ(Vnext) − (Vnext − Vold) = 0` on the interval between old volume and equilibrium.
- With finite circuit resistance, every RK4 stage reevaluates regional elasticity, resistance and ceilings and solves the shared circuit root. The stage rate is `Eᵢ/(K1ᵢ + 2K2ᵢ|Qᵢ|)` on the uncapped branch and `βᵢ Qmaxᵢ/Gᵢ` on the capped branch. Explicit stages require `Δt × rate ≤ 0.2` and nonnegative volumes. Stage and accepted pressures stay within the pre-step pressure bracket up to `10⁻¹⁰ cmH₂O` rounding.
- For a stiff finite-circuit step, freeze `K1ᵢ` at the old volume and solve backward Euler at a shared candidate `Paw`. The uncapped branch volume `Uᵢ` solves `Pelᵢ(Uᵢ) + K1ᵢqᵢ + K2ᵢqᵢ|qᵢ| − Paw = 0` with `qᵢ=(Uᵢ−Voldᵢ)/Δt` and bracket between `Voldᵢ` and `volumeAtPressure(Paw,i)`. Its derivative in volume is `Eᵢ(Uᵢ) + (K1ᵢ + 2K2ᵢ|qᵢ|)/Δt`. The capped branch lower candidate `Lᵢ` solves `Lᵢ − Voldᵢ + Δt × Qmaxᵢ(Lᵢ)=0`, derivative `1 + Δt × βᵢ Qmaxᵢ/Gᵢ`, on `[0,Voldᵢ]` when that root is positive. Use `Vnextᵢ = max(Uᵢ,Lᵢ)`, with the zero lower candidate when the ceiling is disabled or its root is negative. The outer solve sets `Paw − Pset + Rc × Σ(Vnextᵢ−Voldᵢ)/Δt=0` within the pre-step pressure bracket. The outer derivative is again `1 + Rc × Σgᵢ`, now with `gᵢ = 1/(Δt Eᵢ(Vnextᵢ) + K1ᵢ + 2K2ᵢ|qᵢ|)` for the uncapped branch. Accepted increments feed the conserved gas transport.
- The stiff coupled fallback freezes resistance at the start of the step and keeps the full nonlinear elastic term. For each candidate common pressure, solve `Pelᵢ(Vnext) + Rᵢqᵢ + K2ᵢqᵢ|qᵢ| − Paw = 0` with `qᵢ = (Vnext − Vold)/Δt` and derivative `Eᵢ(Vnext) + (Rᵢ + 2K2ᵢ|qᵢ|)/Δt`. The branch bracket is `[0, max(Vold, Paw × C0ᵢ)]`. Then find the pressure where `ΣVnext = ΣVold + ΔVtotal` by bisection. The pressure bracket runs from the minimum old pressure to the maximum old pressure for a hold. For inspiration, its upper bound is the maximum branch pressure at `Vold + ΔVtotal` plus that branch's resistive drop at `ΔVtotal/Δt`. `K2 = 0` for inspiration and inspiratory holds, and the outward ceiling is disabled during expiratory holds. Add the residual `ΔVtotal − ΣΔVᵢ` to the largest-magnitude coupled increment to remove summation roundoff. Every accepted increment feeds CO₂ and dead-space transport, independently of waveform sampling.
- The optional comparison plots `Qfreeᵢ` at the solved proximal pressure against actual signed `Qᵢ`. The loop sampling and volume display references are documented below.

For one linear compartment with no quadratic term or ceiling, the airway and circuit resistances add in series. With excess volume `X = V − C × Pset`, `Palv = Pset + X/C`, `Qtotal = −X/[C × (Rexp + Rc)]` and `Paw = Pset − Rc × Qtotal`. The analytical solution is `X(t) = X(0) × exp(−t/[C × (Rexp + Rc)])`. For `C = 0.05`, `Rexp = 10`, `Rc = 5`, `Pset = 3` and `X(0) = 0.30`, the initial alveolar pressure is 9 cmH₂O, flow is −0.4 L/s, proximal pressure is 5 cmH₂O and the decay time constant is 0.75 s. The regression compares the numerical decay with this solution at circuit resistances 0, 2 and 5.

### Compliant circuit and regional tissue stress

These pre-thoracic special cases remain available for regression. The active residual and notation are specified above.

- Proximal pressure `Paw` is a persistent state when `Ccirc > 0`. The gas-equivalent compressed volume is `S = Ccirc × Paw` relative to a fixed zero gauge pressure. The state requires finite nonnegative pressure, stored gas and regional absolute distending volumes. Positive compliance requires positive `Rc`. Changing PEEP moves the ideal regulator boundary without changing `Paw`, `S`, regional volumes, or tracer content at that instant.
- Take `Qpatient = ΣQᵢ`, positive into the lungs. Valve flow `Qvalve = (Paw − Pset)/Rc` is positive outward in open expiration. It can be negative during makeup flow from the simplified pressure regulator. The valve is closed during inspiration and holds. Source flow `Qsource` is zero outside inspiration. The circuit satisfies `dS/dt = Qsource − Qpatient − Qvalve`, or `dPaw/dt = (Qsource − Qpatient − Qvalve)/Ccirc`. Regional inflow satisfies `dVᵢ/dt = Qᵢ`.
- Regional alveolar pressure is `Palvᵢ = Pelᵢ(Vᵢ) + Pveᵢ`. The signed tissue contribution follows `dPveᵢ/dt = Kveᵢ × Qᵢ − Pveᵢ/τveᵢ`. The exact update over any duration `Δt` with fixed flow `qᵢ` is `Pveᵢ(Δt) = Pveᵢ(0) × exp(−Δt/τveᵢ) − Kveᵢ × qᵢ × τveᵢ × expm1(−Δt/τveᵢ)`. The same accepted regional flow advances both volume and stress. Negative stress persists during deflation. Stress decays exponentially at zero regional flow and continues evolving during redistribution. Disabled branches have zero stress.
- The coupled solver selects resistance per region from `Dᵢ = Paw − Palvᵢ`. For `Dᵢ ≥ 0` use `Qᵢ = Dᵢ/Rinspᵢ` and `∂Qᵢ/∂Paw = 1/Rinspᵢ`, including inward makeup flow during expiration. For `Dᵢ < 0`, use the signed Rohrer solution with volume-dependent `K1ᵢ` and `K2ᵢ`. Its uncapped conductance is `1/(K1ᵢ + 2K2ᵢ|Qfreeᵢ|)`. During ordinary inspiration and expiration, an enabled ceiling uses `Qᵢ = max(Qfreeᵢ, −Qmaxᵢ)`, with zero conductance on the capped side. Occluded holds and programmed pauses bypass this ceiling while retaining both directional resistance laws. At `Dᵢ = 0` the flow is continuous and the inward slope is used. Recorded waveforms and loops use this same instantaneous law.
- With zero compliance, the inspiratory and hold roots impose `ΣQᵢ = Qsource` and `ΣQᵢ = 0` respectively. In open expiration use `Paw − Pset + Rc × ΣQᵢ = 0`, or `Paw = Pset` when `Rc = 0`. These roots use stressed alveolar pressure when tissue is enabled. With zero compliance and disabled tissue, the original algebraic solver and its optimized special cases are retained.

#### Implicit integration

- The solver takes steps no longer than 0.01 s and can bisect them independently of the waveform clock. The implicit stage uses `θ = 1/2`, or `θ = 1` when `Δt × (Σ1/min(Rinspᵢ,K1ᵢ) + Gvalve)/Ccirc > 1.95`. The resistance estimate is at the old state and `Gvalve = 1/Rc` in open expiration and zero otherwise. Backward Euler damps stiff circuit transients. The step's nominal source increment is the exact difference of integrated flow-profile volumes at its endpoints.
- At each trial proximal stage pressure `P*`, compare it with the zero-flow stage pressure `Pelᵢ(Vᵢ,old) + Pveᵢ,old × exp(−θΔt/τveᵢ)` to bracket the root on one side of zero flow. For inward flow solve `Pelᵢ(Vᵢ,old + θΔt qᵢ) + Pveᵢ(θΔt) + Rinspᵢ qᵢ − P* = 0`. For outward flow replace `Rinspᵢ qᵢ` with `[K1ᵢ(Vstage) + K2ᵢ|qᵢ|]qᵢ`. The rate is constant over this accepted substep for the tissue update. On the outward side, an enabled ceiling uses the larger of the unrestricted solution and the root of `qᵢ + Qmaxᵢ(Vstage) = 0`. The trial floor is at least `−Vᵢ,old/Δt`. An accepted state outside the physical branch bounds triggers refinement or a numerical error.
- Let `gveᵢ = Kveᵢ τveᵢ[1 − exp(−θΔt/τveᵢ)]`. The inward residual slope is `θΔt/Cᵢ(Vstage) + Rinspᵢ + gveᵢ`. The uncapped outward residual slope is `θΔt/Cᵢ(Vstage) + K1ᵢ + 2K2ᵢ|qᵢ| + gveᵢ + θΔt qᵢ dK1ᵢ/dV`. The last derivative is `−γᵢ K1ᵢ / (Gbaseᵢ + Vstage)` in the unclipped resistance range and zero elsewhere. For the ceiling root, the slope is `1 + θΔt βᵢ Qmaxᵢ/(Gbaseᵢ + Vstage)`. An uncapped branch contributes the inverse of its directional residual slope to the outer junction derivative. A capped branch contributes zero.
- With storage the outer residual is `Ccirc × (P* − Paw,old)/θ + Δt × [Σqᵢ + Gvalve × (P* − Pset)] − ΔVsource = 0`. Its derivative is `Ccirc/θ + Δt × (Σdqᵢ/dP* + Gvalve)`. The lower bracket is `(1 − θ)Paw,old`, so the resulting `Paw,new = [P* − (1 − θ)Paw,old]/θ` is nonnegative. The upper bracket covers the trial zero-flow/target pressure and the circuit-only compression `Paw,old + θ ΔVsource/Ccirc`. The accepted increments are `ΔVᵢ = Δt qᵢ` and `ΔVvalve = Δt Gvalve(P* − Pset)` during open expiration, or zero otherwise. The solve checks the gas-volume residual to `10⁻¹⁰ L`.
- Patient, regional, and valve flow directions are checked at the endpoints and against the accepted mean. Opposite signs with `Δt × min(|Qleft|, |Qright|) > 10⁻⁷ L` require bisection, so significant reversals use distinct transport transfers. A failure to obtain a supported state at a step of at most `10⁻⁷ s` reports a numerical error. The failed segment rolls back before transfer callbacks are applied.

#### Compensation, holds, and outcome references

- Uncompensated source delivery follows the nominal integral; patient delivered VT is `Σ(Vᵢ,EI − Vᵢ,start)`. Patient expired VT is `Σ(Vᵢ,open-exp-start − Vᵢ,EE)`. For closed-valve inspiration, `Vsource = Vpatient + (S_EI − S_start)`. Commanded, source and patient VT are displayed separately. Completion and the lung pressure and volume calculations use actual patient delivery. The volume waveform in this mode is `Σ[Vᵢ − volumeAtPressure(initial_PEEP,i)]`, a fixed reference that avoids a display jump on a PEEP change.
- Optional VCV compensation is bounded feed-forward. At each step solve the implicit branch junction for target patient flow `Σqᵢ = ΔVnominal/Δt` at pressure `Ptarget`. Request `ΔVnominal + Ccirc(Ptarget − Paw,old)/θ` at the source and clamp the request to `[0, ΔVnominal + Δt × maxExtraFlow]`. The lab's additional flow cap is 2 L/s. The legacy source imposes this input directly. Active equipment passes the request through the source actuator and cutoff described below.
- During a hold `Qsource = Qvalve = 0`. Circuit and regional pressures can evolve while `S + ΣVᵢ` is conserved. Release samples actual `Paw`. Incomplete equilibration is flagged if the spread of alveolar and circuit pressures exceeds the existing scenario tolerance, if `|Qpatient| > 0.5/60 L/s`, or if `|dPaw/dt| = |Qpatient|/Ccirc > 0.1 cmH₂O/s`. Without storage but with tissue, the additional rate check uses `|Qᵢ/Cᵢ + dPveᵢ/dt| > 0.1 cmH₂O/s`.
- Fully relaxed patient-only pressure solves `ΣvolumeAtPressure(Peq,i) = ΣVᵢ`. For the closed circuit–patient pressure solve `Ccirc × Peq + ΣvolumeAtPressure(Peq,i) = S + ΣVᵢ`; the derivative is `Ccirc + ΣCᵢ` at the common pressure, with the bracket spanning current elastic regional pressures and circuit pressure. In the linear case use `(S + ΣVᵢ)/(Ccirc + ΣC0ᵢ)`. The plateau safety check retains relaxed patient-only end-inspiratory pressure and the overdistension guard retains regional elastic pressure and absolute volumes. Measured holds use finite-duration proximal pressure. The model tracks both `Palvᵢ,EE − Pset` and `Pelᵢ,EE − Pset`, and the absolute end-expiratory excess `Vᵢ,EE − Veqᵢ`. Existing global and regional safety references retain their relaxed elastic basis.

#### Compressed-gas CO₂ transport and forecast

- The circuit is a well-mixed gas-equivalent reservoir, with tracer content `M_circ = S × PCO₂,circ`. It adds no fixed anatomical dead space. For accepted transfer `E = ΣΔVᵢ`, incoming volume is `ΔVsource + max(0, −ΔVvalve) + max(0, −E)`. Fresh source and makeup gas have zero tracer. Outward patient flow passes through the existing airway packet buffer before entering circuit storage. The patient-side sensor reads the emitted packet concentration. Only open expiration contributes to the expired alveolar volume and EtCO₂ statistics.
- Let `Mmix = M_circ + M_from_airway` and `Smix = S_old + incomingVolume`. Patient inhalation and outward valve flow remove `max(0,E) × Mmix/Smix` and `max(0,ΔVvalve) × Mmix/Smix` respectively (zero for an empty mixture). The first portion enters the existing airway buffer. The second represents emitted CO₂ and counts toward elimination. The residual tracer stays in the circuit. Thus `systemicContent + ΣregionalContent + airwayContent + circuitContent + emittedContent = initialContent + producedContent`. No external tracer is lost in a closed hold. The stored volume is checked against the mechanical transfers and the previous gas state to `2 × 10⁻¹⁰ L`. Systemic CO₂ remains the safety variable.
- Forecasts clone the lung volumes, circuit pressure and signed regional stress. Periodic mechanics requires the volume convergence above and each circuit/stress pressure to change by at most `max(10⁻⁸ cmH₂O, volume_tolerance/ΣC0ᵢ)`. Gas replay uses the same accepted directional transfers, retains the airway packets, and clones circuit tracer concentration into the periodic stored volume. Circuit tracer concentration joins the gas convergence signature. The controller is stateless apart from the last displayed mean source flow. Forecasts operate on copies.

### Regional and systemic CO₂

This is a simplified pressure-volume tracer and exchange model. It uses neither a blood CO₂ dissociation curve nor a validated blood gas transport model.

- For each branch, anatomical gas volume is `Gᵢ = baseline_gas_volumeᵢ + Vᵢ`, tracer content is `Mᵢ = Gᵢ × PCO₂,ᵢ`, and concentration is `PCO₂,ᵢ = Mᵢ/Gᵢ`. Systemic content is `Ms = W × Ps`. The systemic and regional concentrations and the initial airway packet start at 55 mmHg in Severe Asthma.
- With perfusion weights `wᵢ` and set exchange conductance `K_total` in L/min, each conductance in L/s is `Kᵢ = K_total × wᵢ/(60 × Σwⱼ)`. During an exchange substep of length `d`, let `b = 1/W + 1/Gᵢ`. Transfer `ΔMᵢ = (Ps − PCO₂,ᵢ) × [−expm1(−Kᵢ × d × b)]/b` from systemic content to regional content. A negative transfer reverses that direction. Metabolic production per segment is `0.863 × production_mL/min × Δt/60`. The solver adds half that amount and performs half-step exchange before transport, then adds the remainder and performs half-step exchange in reverse branch order at the new volumes.
- For signed regional increments, `Iᵢ = max(0, ΔVᵢ)`, `Oᵢ = max(0, −ΔVᵢ)`, and net regional transfer is `E = ΣIᵢ − ΣOᵢ`. A sealed hold without circuit storage has zero net regional transfer but can redistribute gas. A sealed hold with circuit storage may have nonzero `E` into or out of that storage. Each outgoing branch loses `Oᵢ × PCO₂,ᵢ` from its content. Let `M_out = Σ(Oᵢ × PCO₂,ᵢ)`.
  - If `E > 0`, fresh zero-tracer gas enters the sensor side of the airway. The airway passes its displaced content `M_in` into the junction. The incoming branches receive `Iᵢ × (M_out + M_in)/(ΣIᵢ)`.
  - If `E < 0`, the junction mix has concentration `M_out/(ΣOᵢ)`. Move `|E| × M_out/(ΣOᵢ)` into the airway and distribute the rest to the receiving branches in proportion to `Iᵢ`. If `E = 0`, all displaced content is distributed internally in those same proportions. Volume discrepancies of at most `10⁻¹² L` are treated as roundoff. Any unmatched outflow of that size remains in its original reservoir.
- The airway is an ordered packet buffer, with gas entering at one end and displacing the same volume at the other. A removed packet portion of volume `v` carries `packet_content × v/packet_volume`. The pressure sampled at the sensor is `mass_emitted/|E|` during outward transport and zero with inward or zero external flow. Its profile follows the gas reaching the sensor, including gas left in the airway. The total content identity is `Ms + ΣMᵢ + M_airway + cumulative_emitted = initial_total + cumulative_produced`.
- New alveolar gas is tagged when it enters the airway during each open expiration. Let `E_fresh` be the sum of emitted volumes that carry the current expiration tag. Observed effective ventilation is `60 × E_fresh/(t_breath_end − t_breath_start)`. A breath needs `E_fresh > 10⁻⁹ L` to report EtCO₂, taken from its final sample with a valid emitted portion. This signal also resets the absent ventilation clock. A sealed hold can transport tracer internally and has zero emission to atmosphere. The trend, warning thresholds and hypercapnia timers use `Ps`, independently of the sensor reading.

### Numerical forecasts, safety, and settings

- For mechanical initialization, start from `Vᵢ = volumeAtPressure(Pset, i)`. A settings forecast starts with copies of the live absolute volumes. Repeat complete breaths until `maxᵢ|V_EE,ᵢ,new − V_EE,ᵢ,old| ≤ volume_tolerance`. The default outer step is 0.01 seconds, the tolerance is `10⁻⁹ L`, and the time budget is 300 seconds. Forecasts use the live solver and report end-inspiratory pressures and compliances as well as intrinsic PEEP and equilibrated plateau. Purely linear expiration can use one exact exponential step when transport history is unnecessary.
- Gas prediction uses a copy of the live reservoir concentrations and airway packets, re-expressing regional content as `PCO₂,ᵢ × Gᵢ` for the forecast's mechanically periodic starting volumes. Legacy gas prediction uses a 0.04 s forecast interval and compares successive breath-end systemic, regional, and mean dead-space concentrations (`M_airway/D`, or zero when `D = 0`) and each breath's peak systemic concentration. The active extension uses a 0.02 s forecast interval with smaller shared solver steps and the additional convergence checks below. The default tolerance is 0.001 mmHg and the default gas time budget is 3,600 seconds. The forecast used for completion is the converged cycle's maximum systemic CO₂. A forecast that fails to converge is unavailable for outcome checks. The presets use `VA_required = 0.863 × production_mL/min / CO₂_ceiling` as the minimum observed ventilation, while the forecast calculates CO₂ by transport and exchange.
- The equilibrated end-expiratory total pressure is `PEEPtotal = Peq(V_EE)`. Safety uses `Aref = PEEPtotal − initial_PEEP` and `A = max(PEEPtotal − active_PEEP, Aref)`. For multiple branches, regional trapping severity is `W_EE = max(0, maxᵢ[Pelᵢ(V_EE,ᵢ) − Pelᵢ(V_EE,ᵢ,initial)])`. Overdistension severity `W_EI` applies the same positive pressure-difference comparison at end inspiration to branches whose absolute volume and stiffness ratio both increased from the initial periodic breath. Both checks use the existing measurement tolerance. If `W = max(W_EI, W_EE)` exceeds that tolerance, recovery severity is `max(A, excessive_limit + W)`. Otherwise it is `A`. This is a case-relative comparison at equivalent breath phases.
- A qualifying breath clears observed and forecast trapping and overdistension guards, raw and reference global AutoPEEP, and the forecast plateau limit, along with the general completion rules below. For recovery with nonlinear elasticity and regional gas exchange, a candidate must also predict systemic CO₂ at or below the completion ceiling and effective alveolar ventilation at or above its floor. This adds a forecast assessment to the existing recovery clock and measured trajectory requirements.

| Severe Asthma branch | C0, L/cmH₂O | Vk, L | S, L | Rinsp | K1ref | K2 | γ | τref, s | Baseline gas, L | Reference gas, L | Reference flow, L/s | β | Perfusion weight |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fast | 0.015 | 0.25 | 0.15 | 50 | 65 | 50 | 1 | 0.975 | 0.9 | 0.945 | 0.45 | 1 | 0.375 |
| Slow | 0.025 | 0.40 | 0.20 | 35 | 280 | 200 | 2 | 7.0 | 1.5 | 1.575 | 0.03 | 2 | 0.625 |

Nonlinear elasticity and the expiratory flow ceiling are enabled in both branches of Severe Asthma.

Total exchange conductance is 24 L/min (9 fast, 15 slow). Shared dead space is 0.16 L, production is 190 mL/min, and systemic storage volume is provisionally 10 L.

### Active ventilator control (Sprint 8)

**Baseline audit.** The original 236 tests passed before the controller changes. The [Sprint 7 regression fixture](sprint-8-baseline.json) records the original default, representative pressure, flow, volume, capnography and loop samples, and the original 720-setting sweep. In the baseline code, `volumeControl.ts` and `inspiratoryFlow.ts` derived a fixed inspiratory duration, programmed flow and nominal source volume from VCV settings. `SimulationEngine.inspiredVolume` and `runRegionalBreath` used that duration and volume at phase transitions. This assumption is valid for the ideal source, and a compliant circuit already made patient VT differ from source VT. `CoupledDynamics.output` and the implicit stage solve used the same proximal and regional junction pressure. `ParallelGas` inferred makeup from a signed valve flow and checked the airway tracer mean in the forecast. The plateau rule was the lone pressure backstop. The active model changes those boundaries and accounting while retaining the baseline as a regression mode.

#### Schedule, pressure target, and commands

- The mandatory cycle is `Tcycle = 60/RR`. VCV's programmed inspiration still uses the VCV profile integral and optional pause. PCV delivers mandatory breaths with a programmed time `Ti` and no programmed pause. At ordinary cycling or after a cutoff, `Te = Tcycle − actualTi − actualPause`. A requested measurement hold extends the schedule by its actual duration. Mechanical settings apply at the breath boundary. The high airway pressure alarm and its linked cutoff apply immediately when valid with the active PEEP and pressure-control target. Applying a new alarm limit clears the current alarm and its recent waveform highlight while preserving logged events.
- For PCV, `Ptarget(t) = Pset + Pcontrol × clamp(t/trise, 0, 1)`. At zero rise time, `Ptarget = Pset + Pcontrol` from onset. Time and pressure validation require positive expiration time, a rise no longer than inspiration, and a full target below the configured cutoff. The simulator uses one finite source with a proportional controller and patient-flow feed-forward. At the midpoint of an accepted interval, the command is `u_source = clamp(max(0, Qpatient,old) + Kp × (Ptarget − Paw,old), 0, Qsource,max)`. Here `Kp = 0.45 L/s/cmH₂O`. The proportional design has no integral state or windup. The coupled pressure solve determines actual proximal pressure and patient flow.
- During VCV, `u_source = clamp(ΔVrequest/Δt, 0, Qsource,max)`. The request comes from the analytical flow profile, including the optional bounded compensation above. During open expiration, the source command is zero, the valve command is one, and `u_makeup = clamp(Kmakeup × (Pset − Paw,old), 0, Qmakeup,max)` with `Kmakeup = 0.20 L/s/cmH₂O`. During inspiration, the valve and makeup commands are zero.

#### Actuators, circuit pressure, and the common tube

- Each actuator obeys `da/dt = (u − a)/τ`. For a constant command across an interval `Δt`, `a_end = u + (a_old − u) × exp(−Δt/τ)` and `a_mean = u + (a_old − u) × (1 − exp(−Δt/τ))/(Δt/τ)`. An ideal actuator with `τ = 0` uses `u` for both. The source, valve and makeup time constants are 0.01, 0.02 and 0.01 s respectively. Default capacities are 3 L/s source and 0.5 L/s makeup. These are synthetic calibration parameters. The programmed pressure or flow rise is a separate setting.
- The downstream PEEP regulator remains ideal. The one-way valve has outward flow `Qvalve = opening × max(0, Paw − Pset)/Rc`. Integrate it with the stage proximal pressure `P*` and mean opening: `ΔVvalve = Δt × opening_mean × max(0, P* − Pset)/Rc`. Source and makeup volumes are `Δt × a_mean` for their respective actuators. The flow commands are mutually exclusive by phase. Actual flows can overlap briefly at normal transitions because they retain their actuator state.
- Circuit storage obeys `dS/dt = Qsource + Qmakeup − Qpatient − Qvalve`, with `S = Ccirc × Paw` in the compressed-volume convention above. The active stage residual is `Ccirc(P* − Paw,old)/(θΔt) + Σqᵢ(P*) − Qsource,mean − Qmakeup,mean + opening_mean × max(0,P*−Pset)/Rc`. The residual's valve slope is `opening_mean/Rc` above PEEP and zero below it. The existing implicit tissue and lung solver provides `qᵢ` and its conductance.
- With the optional common ETT, proximal pressure `Paw` is at the sensor and `Ptrach` is the downstream branch-junction pressure. Each regional gradient is `Dᵢ = Ptrach − Palvᵢ`, with the same directional resistance, tissue stress and outward ceiling. For `Q = Σqᵢ(Ptrach)`, solve `Ptrach + K1ett × Q + K2ett × Q|Q| − Paw = 0`. Bracket between the proximal pressure and the extremes of the regional zero-flow pressures. If `g = dQ/dPtrach` and `m = K1ett + 2K2ett|Q|`, the tube residual derivative is `1 + m × g`, and the effective proximal conductance is `g/(1 + m × g)`. The sandbox model configuration offers synthetic coefficients `K1ett = 2` cmH₂O/(L/s), `K2ett = 4` cmH₂O/(L/s)². The Severe Asthma default has zero added tube resistance. The shared anatomical airway gas buffer already represents conducting volume.

#### Pressure cutoff, alarms, and measurement validity

- Severe Asthma starts with a 35 cmH₂O high-pressure alarm and 45 cmH₂O inspiratory cutoff. Pressure cutoff uses proximal pressure and triggers immediately upon an existing or newly detected crossing in VCV or PCV. Active trials use steps of at most 5 ms during inspiration and at most 10 ms otherwise, with further subdivision when a trial fails the physical checks. An endpoint crossing brackets the event. When both endpoints are below the limit and the step starts within 2 cmH₂O, an additional midpoint probe checks for an interior crossing. Bisection narrows the crossing bracket to 10⁻¹⁰ s. Only the accepted state and gas transfers up to the event are committed. The emergency cutoff zeroes the source actuator immediately, cancels further compensation and skips the programmed pause. Expiration commands the valve open from the event, and its actual opening follows the finite response. The interrupted breath records true achieved patient VT and keeps the next mandatory start time. If Paw already reaches the cutoff at onset, expiration occupies the cycle and no inspiratory source volume is accepted. PIP uses the largest proximal pressure over accepted integrations during inspiration, including shorter steps inside the display interval.
- The high-pressure alarm is immediate by default. The automatic cutoff is the adjustable high airway pressure alarm limit plus 10 cmH₂O. The other independent equipment checks use measured net inspired VT below 240 mL or expired VT below its adjustable low limit, expired minute ventilation below 2 L/min, target under-tracking by over 2 cmH₂O after the ramp for 0.25 s, or PEEP under-tracking by over 2 cmH₂O for 1 s. For completed-breath volume alarms, the default 1 s exposure is evaluated over the duration of the qualifying breath. Delays and alarm limits can be configured on scenario equipment. Alarm time accumulates while the test is true and resets when it clears. The educational outcome model still uses the separate equilibrated patient-only plateau limit and established regional, volume and CO₂ rules.
- Established inspiratory or expiratory holds close source, valve and makeup immediately. Internal circuit–patient and regional flow continue. In a sealed connected circuit, gas and CO₂ remain within the occluded system, apart from modeled CO₂ production. The fault paths described below remain open. The proximal pressure at release is usable as a maneuver pressure only with appropriate sensor connectivity and equilibration. The debrief gives assessment credit for a suitable attempt and distinguishes incomplete and equilibrated measurements.

#### Actual volumes, tracer, and periodic forecasts

- Record commanded VT for VCV, actual source volume during inspiration `ΣΔVsource`, net patient VT `Σ(V_EI,ᵢ − V_start,ᵢ)`, gross positive patient inspiration `Σsteps max(0, ΣᵢΔVᵢ)`, net patient expired VT `Σ(V_open_expiration_start,ᵢ − V_EE,ᵢ)`, and circuit storage change `ΔS`. Normal actuator lag may produce a separately tracked source tail after inspiration. In any complete interval, net patient transfer is `ΔVsource + ΔVmakeup − ΔVvalve − ΔS`. Expired minute ventilation is `60 × expired VT / actual breath duration`. For regional volume safety, the inspired tidal-volume guard and completion criterion use net patient VT. Equipment low expired VT and minute ventilation use expired volume. CO₂ production, elimination and capnography use the actual accepted signed transfers.
- Fresh source and makeup tracer concentration is zero. Outward valve gas removes circuit tracer at its current mixed concentration. Signed patient transfers move gas through the regional and ordered shared-airway reservoirs, using the transport and exchange equations above. The optional chart series are simulated target pressure, proximal pressure, tracheal and regional alveolar pressure, source/patient/valve/makeup flow, valve opening and stored gas. The default flow trace uses patient flow.
- The periodic mechanics solver uses the same controller, equipment, ETT, and cutoff as the live engine and checks like-for-like end-expiratory volume, pressure, tissue stress and actuator state. The gas forecast clones regional, systemic, circuit and airway states, then replays the accepted transfers of a periodic mechanics breath. The maximum default replay budget is 3,600 s. In addition to systemic and regional endpoint concentration, circuit concentration, airway mean and systemic breath peak, active forecasting tests the ordered airway tracer profile. For two piecewise-constant overlapping packet profiles, `distance = Σsegments ΔV × |Cnew − Cold| / airwayVolume`, compared with the same 0.001 mmHg tolerance. A fixed accepted trajectory suggests an affine conservative tracer map, but a validated accelerated solve would need to reproduce the ordered packet state, conservative mixing and split exchange. The forecast retains conservative replay.
- The Severe Asthma browser session sends periodic mechanics and CO₂ forecasts to a worker with a copy of the applied settings and model state. Superseded requests are cancelled. A qualifying breath requires an available forecast for the active settings. Measured safety timers keep advancing while the forecast runs. The default starting mechanics checkpoint is generated by the same solver with `node scripts/asthma-checkpoint.mjs` and is used only when the mechanics inputs match.
- Forecast exhaustion and numerical failure are distinct from a converged forecast outside the objectives. Missing forecasts cannot qualify for completion. Active equipment permits bounded observation of measured recovery when a forecast is unavailable, while independently measured critical safety boundaries continue to apply. Absent effective expiration has its own forecast reason and independent measured ventilation rule. Zero-storage algebraic models and the former bidirectional boundary remain reference modes. The ideal zero-storage PCV fixture is the analytical regulator limit, where the imposed pressure gives `τ = RC`, `Q(t) = (Pcontrol/R) × exp(−t/τ)` and `VT(t) = C × Pcontrol × (1 − exp(−t/τ))`.

#### Fault topology and interventions

- Fault-enabled scenarios use the same controller and regional solver with an active compliant circuit. Initial faults are applied to the starting reference physiology without reinitializing lung volumes, circuit pressure, tissue stress, or tracer. The timeline applies scheduled events in simulation time and interpolates numeric ramps linearly. Topology changes are instantaneous. The live solver partitions at scheduled event times and uses a midpoint fault state for each accepted subinterval of a ramp. Forecasts freeze a copy of the current fault state and never apply unrequested future repairs. Retry rebuilds the scenario configuration, event cursor, actuators, and reservoirs.
- For secretion and kink fractions `fₛ` and `fₖ`, residual patency is `(1 − fₛ)(1 − fₖ)`. Both baseline Rohrer coefficients are multiplied by `1/[(1 − fₛ)(1 − fₖ)]²`. Each partial fraction is finite and at most 0.99. A fraction of 1 explicitly sets `Qett = 0`; the isolated tracheal node can still distribute gas between regions and through an open cuff leak. The resistance multiplier is empirical. The developer tube uses synthetic coefficients 2 and 4, and the healthy Severe Asthma scenario has zero added ETT resistance. An obstruction-enabled scenario with no configured tube uses the synthetic tube as its persistent baseline. Progressive suction reduces the current secretion fraction to zero over four simulated seconds. Straightening the ETT removes only kink. The circuit, connector and cuff interventions correct their own fault paths. Regional bronchospasm, compliance, stress, and gas concentrations evolve through the existing equations.
- Each leak is signed outward. For gauge pressure `P` and leak coefficient `k`, `Qleak = k × sign(P) × sqrt(|P|)`. At `|P| < ε`, use `x = P/ε` and `Qleak = k × sqrt(ε) × x(1.25 − 0.25x²)`, with `ε = 0.01 cmH₂O`. The corresponding derivative is `k(1.25 − 0.75x²)/sqrt(ε)` and matches the outer derivative `k/(2sqrt(|P|))` at the boundary. The circuit leak uses proximal pressure and the cuff leak tracheal pressure. Both remain open during holds. A leak can cause pressure decay during a correctly attempted hold. Such a result is flagged as incomplete even if instantaneous flows later fall.
- For a connected circuit, `Qlung = Σqᵢ`, `Qett = Qlung + Qcuff`, and `Paw − Ptrach = K1ett × Qett + K2ett × Qett|Qett|`. The regional gradient is `Ptrach − Palvᵢ`. For the tracheal root, include atmospheric zero in the bracket when the cuff path is enabled. If regional conductance is `gᵣ` and the cuff derivative is `g꜀`, use `g = gᵣ+g꜀`; the tracheal residual slope is `1 + (K1ett + 2K2ett|Qett|)g`. The effective proximal conductance is the tracheal conductance divided by that residual slope. The ventilator and patient systems separate at disconnection: the patient-side upstream ETT pressure becomes zero gauge, and the ventilator connector vents `Qoutlet = Paw/Routlet`. Each solves independently with the same patient state carried forward. Reconnection restores the shared junction.
- Fault-enabled circuit inventory is `S = S₀ + Ccirc × Paw` with a synthetic reference `S₀ = 0.08 L`. This storage offset permits subatmospheric gauge pressure with nonnegative stored volume. It is an equipment reservoir, with no added anatomical dead space. For connected steps, `ΔS = ΔVsource + ΔVmakeup − ΔVett − ΔVvalve − ΔVcircuitLeak`. For disconnected steps, substitute `ΔVoutlet` for `ΔVett` in the ventilator inventory. The patient-side identity remains `ΔVett = ΣΔVᵢ + ΔVcuff`. Signed integrals use the accepted implicit stages, and significant reversal of the lung, ETT, cuff, circuit leak or outlet flow refines the integration step before tracer is moved. Algebraic pressure roots are bracketed and dynamic storage stays nonnegative.

#### Fault transport, sensors, and alarms

- The shared conducting-airway packet buffer is distal to the cuff. The capnography sensor samples the ETT stream at the proximal patient connector. For a step, the tracheal node receives outflow from the airway packets, any inflow through the ETT and any atmospheric inflow through the cuff. Its mixed tracer concentration is the sum of incoming content divided by total incoming gas volume. This concentration applies to gas leaving through the ETT, cuff, or back into the airway. Connected ETT outflow returns to the mixed ventilator reservoir. Disconnected ETT outflow goes directly to atmosphere. Circuit gas leaving by the valve, circuit leak or ventilator outlet removes tracer at the circuit concentration. Atmospheric and fresh supply inflows have zero tracer. The identity is `Msys + ΣMregion + Mairway + Mcircuit + Memitted = Minitial + Mproduced`, with separate emissions for the valve, circuit leak, cuff leak, patient outlet and ventilator outlet. Regional exchange and endogenous production continue during disconnection.
- Effective alveolar clearance is measured internally as current-expiration alveolar gas emerging from the distal packet buffer. The sensor only credits the fraction routed into connected ETT outflow, namely `E_sensor = E_distal × max(0,−ΔVett)/Vtrach,out`. EtCO₂ comes from the last valid proximal sample. Disconnected capnography has a gap and no valid EtCO₂. The clearance estimate does not subtract subsequent circuit rebreathing from that breath’s counted volume; systemic CO₂ and emitted tracer reflect actual modeled recirculation and removal. Missing EtCO₂ never substitutes for systemic CO₂ safety.
- Fault-enabled clinical waveforms use proximal pressure and patient-connector flow. Once disconnected, that flow is ventilator-side outlet flow. Clinical volume is the signed time integral of the connector flow, relative to the breath start. Inspired and expired connector volumes integrate positive inspiratory flow and negative expiratory flow respectively. Clinical loops pair the same pressure, flow, and integrated volume timestamps, retaining any natural end-to-start difference. Teaching mode distinguishes ETT flow and volumes, true lung flow and volume, compressed-circuit storage change and leak flows. True lung inflation still drives regional overdistension assessment. Disconnection invalidates patient plateau and total PEEP from the proximal sensor. With a connected but leaking circuit, the observed hold can be displayed as incomplete, with assessment credit for the attempt.
- Equipment alarms use measured conditions. Defaults include peak pressure less than set PEEP + 5 cmH₂O, expired VT above 650 mL, an inspired/expired imbalance or circuit balance residual above 120 mL, and end-expiratory pressure above set PEEP + the pressure tolerance. A peak below set PEEP + 7 cmH₂O together with less than 60 mL returned gas suggests disconnection. The adjustable high EtCO₂ alarm defaults to 60 mmHg and immediately compares the latest valid EtCO₂ at display precision (0.1 mmHg) with the set limit. The capnography card highlights only while that value is strictly above the limit. A missing valid sample has its own equipment alarm. These reports are independent of patient outcome rules. Developer rules can set activation and clearing thresholds, delays and priority for the other measured alarms. Acknowledging an active alarm records that it was seen, and active duration starts at activation. The hardware cutoff follows the high airway pressure limit and its event is immediate.
- Adjustable low/high defaults are 25/60 mmHg for EtCO₂, 65/110 mmHg for MAP, 90/100% for SpO₂, and 240/650 mL for expired VT. EtCO₂ compares the latest valid end-tidal sample, MAP compares modelled mean arterial pressure, SpO₂ compares the simulated pulse-oximeter signal, and expired VT compares the measured breath return. High alarms use a value strictly above the limit and low alarms use a value strictly below it. Missing signals cannot trigger a high or low reading alarm. Each pair is available where the model supplies its measurement.
- Possible ETT obstruction defaults to urgent, as do possible disconnection and the inspiratory pressure cutoff. At the end of each breath, the obstruction signal is `max(0, inspired VT, expired VT)` if `PIP − set PEEP ≥ 7 cmH₂O` and any of these apply: the cutoff acted during that breath, `PIP − set PEEP ≥ 20 cmH₂O`, or in pressure control `PIP − set PEEP ≥ target pressure above PEEP − pressure tolerance`. Otherwise the signal is `+∞`. The default alarm activates when this signal is below 120 mL for the configured equipment alarm delay. These are simulator detection thresholds.
- Fault assessment findings are simplified observations. Suction does not introduce catheter flow, negative suction pressure, procedural oxygenation changes or other procedure models. No new outcome or score is tied to an intervention. In the Mechanics Lab, the five presets can be enabled independently or combined to exercise the same equipment logic in VCV and PCV.

#### Sprint 8 Severe Asthma calibration and feasibility

The Sprint 8 default used 420 mL VCV at RR 14/min, 60 L/min peak, full ramp and PEEP 3 cmH₂O. Measured patient VT was approximately 369 mL, proximal PIP 29.55 cmH₂O, relaxed patient-only AutoPEEP 7.78 cmH₂O and trapped lung volume 311 mL. Forecast peak systemic CO₂ was 66.52 mmHg and effective ventilation was 2.93 L/min. The finite source and valve reduce patient delivery at the same commanded VT, and the protective cutoff interrupts settings with sufficiently high proximal pressure.

Severe Asthma gives 60 simulated seconds for initial assessment and fails after a further 30 seconds of accumulated unsafe hyperinflation exposure. Recovery evaluation can pause that exposure timer. The plateau and CO₂ safety rules apply from the start.

| 720-setting sweep | Mechanics converged | Mechanically eligible | Gas forecast converged among eligible mechanics | Met all forecast objectives | Live completions checked |
| --- | ---: | ---: | ---: | ---: | ---: |
| Sprint 7 reference VCV | 720 | 531 | 357 | 87 | 4 |
| Active VCV at the previous 45 cmH₂O cutoff | 709 | 490 | 300 | 69 | 4 |
| Active VCV at the historical 60 cmH₂O cutoff | 720 | 540 | 346 | 77 | 4 |
| Active PCV | 719 | 293 | 150 | 31 | 3 |

The 257 pre-fault automated tests passed. The recorded VCV default and qualifying PCV reference still give approximately 369 and 452 mL achieved VT, 29.55 and 27.69 cmH₂O PIP, and 66.52 and 72.34 mmHg forecast peak systemic CO₂. No point in the current fault-free VCV sweep reached the 60 cmH₂O cutoff. The preceding 45 cmH₂O sweep recorded 90 interruptions among mechanically converged profiles. The obstructed VCV test reaches the 60 cmH₂O cutoff, and an obstructed PCV test verifies the same crossing logic above its programmed target. Qualifying VCV profiles span all four flow patterns. A representative live VCV completion at RR 10 and 480 mL commanded delivered 428 mL. A representative live PCV completion at RR 9, control pressure 24 cmH₂O, `Ti = 0.85 s` and rise 0.15 s delivered 452 mL. The patient safety and completion criteria were retained. Reproduce the grids with `node scripts/sprint8-validation.mjs legacy`, `vcv`, or `pcv`. The [VCV results](sprint-8-vcv-validation.json) and [PCV results](sprint-8-pcv-validation.json) record unavailable forecast reasons and representative live outcomes.

Among the mechanically eligible active profiles, 194 current VCV and 143 PCV forecasts reached the gas replay budget before the endpoint and tracer tests passed. The legacy sweep showed 174 gas-budget exhaustions. Extending the replay for one mechanically eligible case in each mode in the pre-fault investigation showed slow CO₂ equilibration across systemic, regional and ordered airway measurements. The VCV sample converged after 5,580 simulated seconds at 172.69 mmHg peak systemic CO₂ and the PCV sample after 4,972.5 seconds at 155.18 mmHg. These results characterize the two samples. The default budget and its explicit status remain in effect.

The [timestep and convergence report](sprint-8-refinement.json) uses 20, 10 and 5 ms forecast intervals with shared internal substeps. The default VCV and qualifying PCV cases each changed by under 0.02 mL VT, 0.002 cmH₂O AutoPEEP and 0.01 mmHg peak CO₂ across these intervals. The cutoff case reached 24 cmH₂O within numerical event tolerance at all three resolutions, with approximately 100.3–100.4 mL delivered and no effective alveolar expiration. Its CO₂ forecast remains unavailable. Reproduce the comparison with `node scripts/sprint8-validation.mjs refinement`.

This controller models passive time-triggered VCV and PCV, with a lumped compliant circuit, a synthetic source, valve and optional ETT, and an ideal downstream PEEP regulator. A fast pressure step can produce transient overshoot as the finite source responds. The cutoff finder resolves crossings bracketed on its integration and near-limit midpoint samples. Hold isolation is instantaneous. Calibration and alarm values are educational. The model uses the established empirical expiratory flow ceiling.

### Sprint 7 Severe Asthma regression baseline

This archived case starts from the legacy combined periodic steady state. The synthetic parameters are `Rc = 3 cmH₂O/(L/s)`, `Ccirc = 0.002 L/cmH₂O`, fast `Kve = 12 cmH₂O/L` with `τve = 0.6 s`, and slow `Kve = 8 cmH₂O/L` with `τve = 1.2 s`. The assessment uses uncompensated VCV, a 50 ms rise, 0.84 s inspiratory time, nonlinear regional lung parameters and the existing scenario thresholds.

| Combined model, default settings | Result |
| --- | --- |
| Commanded / source / patient inspired / patient expired VT | 420.0 / 420.0 / 380.5 / 380.5 mL |
| Proximal PIP | 30.24 cmH₂O |
| Plateau after 0.5 / 2 / 10 s inspiratory hold | 20.63 / 20.73 / 21.12 cmH₂O. The first two are flagged for incomplete equilibration. |
| Total PEEP after approximately 0.5 / 2 / 10 s expiratory hold | 6.58 / 8.41 / 10.59 cmH₂O. All three are flagged for incomplete equilibration. |
| Fully relaxed patient-only / circuit–patient end-inspiratory pressure | 21.01 / 21.13 cmH₂O |
| Global intrinsic PEEP, relaxed patient-only | 8.11 cmH₂O |
| Fast / slow regional intrinsic pressure, instantaneous | 0.74 / 12.09 cmH₂O |
| Fast / slow regional intrinsic pressure, relaxed elastic | 0.86 / 12.46 cmH₂O |
| Fast / slow end-inspiratory compliance | 14.52 / 16.19 mL/cmH₂O |
| Fast / slow tissue stress at end inspiration | +1.20 / +0.67 cmH₂O |
| Fast / slow tissue stress at end expiration | −0.12 / −0.37 cmH₂O |
| Compressed gas at end expiration / end inspiration / peak pressure | 6.31 / 45.84 / 60.47 mL |
| Total trapped lung gas above passive equilibrium | 324.47 mL |
| First-breath systemic CO₂ / EtCO₂ | 55.68 / 51.54 mmHg |
| Periodic forecast peak systemic CO₂ / effective ventilation | 64.66 mmHg / 3.09 L/min |

The first flow–volume breath spans approximately −17.3 to +48.7 L/min. Its clinical volume trace briefly dips to −0.71 mL as patient expiration continues into source onset. Patient flow is −3.12 L/min on both sides of the normal expiration-to-inspiration boundary and turns inward about 21 ms later. Flow and proximal pressure are also continuous at the normal inspiration-to-expiration boundary, where proximal pressure is 22.92 cmH₂O.

In the default hold checks, both hold entries and releases preserve continuous proximal pressure. Entering an expiratory hold changes patient flow from −3.12 to −4.00 L/min because the hold bypasses the active slow-branch ceiling. The sampled inspiratory hold entry and both hold releases have no patient-flow step. Gas-equivalent volume and CO₂ are conserved during occlusion. Regional alveolar pressure–volume loops show different inflation and deflation paths through the signed tissue term.

[View the recorded flow–volume and proximal pressure–volume loops](severe-asthma-combined-loops.svg).

The directional-law sweep used 720 combinations at PEEP 3 cmH₂O. It covered RR 8–13/min, commanded VT 320, 360, 400, 420, 440 or 480 mL, peak source flow 40, 60, 80, 100 or 120 L/min, and all four patterns. All 720 mechanics forecasts converged. Of 531 configurations that met the mechanical guards and actual patient VT bounds, 357 had converged gas forecasts within the 3,600-second budget. The 87 profiles that met the effective-ventilation and CO₂ criteria comprised 15 square, 26 full ramp, 20 half ramp and 26 sine. The preceding phase-based combined model had 91 qualifying profiles on this grid. Four directional-law configurations were replayed through full live scenario outcomes.

| Completed flow pattern | RR (/min) | Commanded VT (mL) | Peak source flow (L/min) | Achieved patient VT (mL) | AutoPEEP at completion (cmH₂O) | Predicted peak systemic CO₂ (mmHg) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Square | 10 | 480 | 40 | 421.0 | 4.76 | 73.81 |
| Full ramp | 10 | 480 | 120 | 438.3 | 4.93 | 69.82 |
| Half ramp | 10 | 480 | 60 | 425.9 | 4.79 | 72.68 |
| Sine | 10 | 480 | 80 | 434.9 | 4.91 | 70.57 |

Full ramp at 10/min, 420 mL, 60 L/min and sine at 10/min, 420 mL, 40 L/min also cleared the live scenario. The provisional circuit and tissue values were retained.

The following table and sweep record the earlier resistance-only zero-rise comparison.

| Starting estimate | Rc = 0 | Rc = 2 | Rc = 5 |
| --- | ---: | ---: | ---: |
| Proximal pressure at 0.86 s (cmH₂O) | 3.00 | 3.63 | 4.52 |
| PIP (cmH₂O) | 31.85 | 31.95 | 32.09 |
| Equilibrated plateau (cmH₂O) | 23.18 | 23.31 | 23.52 |
| Equilibrated global intrinsic PEEP (cmH₂O) | 8.71 | 8.80 | 8.94 |
| Fast intrinsic PEEP (cmH₂O) | 0.49 | 0.63 | 0.86 |
| Slow intrinsic PEEP (cmH₂O) | 13.65 | 13.71 | 13.80 |
| Trapped volume (mL) | 348.46 | 352.14 | 357.77 |
| EtCO₂ after first breath (mmHg) | 50.77 | 50.78 | 50.82 |
| Forecast peak systemic CO₂ (mmHg) | 55.52 | 55.48 | 55.42 |
| Forecast effective ventilation (L/min) | 3.64 | 3.64 | 3.64 |

Systemic CO₂ starts at 55.0 mmHg and reaches about 55.6 mmHg by the first completed breath in all three cases. The slow branch reaches its outward flow ceiling in early expiration. The fast branch is below its ceiling.

At circuit resistance 2 and PEEP 3 cmH₂O, the sweep covered 720 combinations of RR 8–13/min, VT 320, 360, 400, 420, 440 or 480 mL, peak flow 40, 60, 80, 100 or 120 L/min, and all four flow patterns. All mechanics forecasts converged. Of 450 combinations that cleared the mechanical checks, 410 had converged gas forecasts and 210 met both gas-exchange criteria. By pattern, 55 square, 48 full ramp, 54 half ramp and 53 sine combinations met both forecast criteria. The prior zero-circuit sweep found 214 meeting both criteria. Four full live runs passed with VT 420 mL and PEEP 3 cmH₂O.

| Flow pattern | RR (/min) | Peak flow (L/min) | AutoPEEP on completion (cmH₂O) | Systemic CO₂ on completion (mmHg) |
| --- | ---: | ---: | ---: | ---: |
| Square | 9 | 80 | 3.57 | 57.9 |
| Full ramp | 10 | 60 | 4.61 | 57.9 |
| Half ramp | 10 | 40 | 4.58 | 57.9 |
| Sine | 10 | 40 | 4.69 | 57.9 |

With circuit resistance 2, the stress test at RR 30/min, VT 480 mL, half ramp at 20 L/min and PEEP 0 exhausts the 300-second forecast budget. The live case ends at the terminal plateau pressure limit. The forecasts simulate prescribed ventilation without alarm interruption, so an invalid clinical course can reach very high modeled pressures before the forecast is excluded.

## Shared timing and flow profiles, with single-compartment pressure

`Tcycle = 60/RR`, `Qmean = Qpeak × r`, `Ti = VT/Qmean`, and `Te = Tcycle − Ti − Tpause`. Delivery time `Ti` excludes the programmed inspiratory pause. The displayed I:E ratio is `1 : Te/(Ti + Tpause)`. Timing requires finite positive cycle, inspiratory and expiratory durations and mean flow. A manual hold extends the actual cycle beyond the programmed timing.

Let `clip(x) = min(1, max(0, x))`, `x = clip(t_inspiration/Ti)`, and `τinsp = Rinsp × C`. The engine uses `Q(x) = Qpeak × f(x)` and incremental delivered volume `ΔV = Qpeak × Ti × [F(x_end) − F(x_start)]`. Here `F(x)` is the integral of `f` from zero to `x` and `r = F(1)`.

| Flow pattern | f(x) | F(x) | r | Fraction at peak airway pressure |
| --- | --- | --- | --- | --- |
| Square | `1` | `x` | `1` | `1` |
| Full ramp | `1 − x` | `x − x²/2` | `1/2` | `max(0, 1 − τinsp/Ti)` |
| Half ramp | `1 − x/2` | `x − x²/4` | `3/4` | `clip(2 − τinsp/Ti)` |
| Sine | `sin(πx)`, with exact zero at x = 1 | `2sin²(πx/2)/π` | `2/π` | `1 − atan2(πτinsp, Ti)/π` |

- `V(x) = V_start + Qpeak × Ti × F(x)`. The exact end-inspiratory volume is `V_EI = V_start + VT`. The constant-flow helper is `V_end = V_start + Q × Δt`.
- Alveolar pressure is `Palv = Pset + V/C`. During inspiration, `Paw = Palv + Rinsp × Q`.
- `PIP = Paw(x_peak)` at `t_peak = t_breath_start + x_peak × Ti`. The peak flow measurement is `Qpeak`.
- During programmed inspiratory pauses and measurement holds, `Q = 0`, `ΔV = 0`, and `Paw = Palv`. Hold duration is `t_release − t_start`, capped at 10 seconds. Breath extension is the sum of the hold intervals.

### Optional inspiratory rise

Square, full-ramp and half-ramp flow can start with a linear rise of length `Tr` from zero to the set `Qpeak`. Zero rise uses the base profile in the table. The sine profile uses its own rise and reaches peak at `Ti/2`.

- Let `a = F₀(1)` be the mean-to-peak ratio of the base profile. The rising segment delivers `Qpeak × Tr/2`. The time for the rest of the breath's delivered volume is `Tcore = (VT/Qpeak − Tr/2)/a`. With finite rise, `Ti = Tr + Tcore`, `Qmean = VT/Ti`, and `Te = 60/RR − Ti − inspiratoryPause`. The setup requires `Tcore > 0` and `Te > 0`. At fixed peak flow and tidal volume this preserves the full-ramp `Ti`, adds `Tr/2` to square `Ti`, and adds `Tr/3` to half-ramp `Ti`.
- With normalized inspiratory time `x = t/Ti` and `r = Tr/Ti`, for `0 ≤ x < r` use `Q/Qpeak = x/r` and `ΔV/(Qpeak × Ti) = x²/(2r)`. For `r ≤ x ≤ 1`, let `y = (x − r)/(1 − r)` and use `Q/Qpeak = f₀(y)` and `ΔV/(Qpeak × Ti) = r/2 + (1 − r)F₀(y)`. The engine and forward forecasts split integration at the end of the rise and use differences of this integral for delivered volume.
- In the linear single-compartment model, pressure increases during the rise. Apply the table's pressure maximum formula to `Tcore` to get `y_peak`, then use `x_peak = r + (1 − r)y_peak`. The parallel model samples the actual shared junction pressure at the exact end of rise in addition to its regular samples.

## Legacy single-compartment passive expiration and trapped volume

Here `V` is the legacy compartment volume relative to the passive equilibrium at set PEEP.

- `τexp = Rexp × C`. When the scenario provides one resistance, `Rexp = Rinsp`.
- `V_end = V_start × exp(−Δt/τexp)` for each passive expiratory segment. At the resulting volume, `Qexp = −V_end/τexp`. During open expiration, the airway trace is `Paw = Pset`. The mechanics helper computes the equivalent `Paw = Palv + Rexp × Qexp = Pset`.
- End-expiratory recurrence at constant settings: `V_EE,next = (V_EE,previous + VT) × exp(−Te/τexp)`. The periodic solution is `V_EE,steady = VT/expm1(Te/τexp)`, where `expm1(z) = exp(z) − 1`. Legacy single-compartment cases can use this solution for initialization and forecasts. Severe Asthma computes its periodic state with the coupled solver above.
- `AutoPEEP = max(0, V_EE)/C`. The live internal value uses current volume during expiration and expiratory hold and breath-start volume otherwise. Trend and safety comparisons use values at the end of expiration.
- At a PEEP change, `V_new = V_old − C × (Pset,new − Pset,old)`. This preserves `V + C × Pset`. With initial PEEP `Pref`, the safety and forecast comparison uses `AutoPEEP_ref(V) = max(0, V + C × (Pset − Pref))/C`.

## Measurements

The linear pressure and expired-volume rows describe the legacy one-compartment model. See the active hold, actuator and connector sections for regional sampling.

| Measurement | Calculation and sampling |
| --- | --- |
| Delivered tidal volume | `V_EI − V_start`, at end inspiration |
| Expired tidal volume, VTe | `V_EI − V_EE`, at end expiration |
| Delivered minus expired tidal volume | `VT − VTe` |
| Plateau pressure, Pplat | `Pset + V_EI/C`, reported after inspiratory hold |
| Total PEEP | `Pset + V_EE/C`, reported after expiratory hold |
| Measured AutoPEEP | `max(0, Total PEEP − Pset)`, using the same expiratory hold |
| Inspiratory resistance | `(PIP − Pplat)/Qpeak` for square flow with positive peak flow and an inspiratory hold |
| Driving pressure | `Pplat − Total PEEP`, with both holds on the same breath |
| Static compliance | `(V_insp_hold − V_exp_hold)/(Pplat − Total PEEP)`, with a valid same-breath pair |
| Dynamic compliance | `VTe/(PIP − Pset)` |
| Predicted body weight | `B + 0.91 × (height_cm − 152.4)` kg. The equation uses `B = 50` for the male reference and `B = 45.5` for the female reference. |

Both compliance measurements require a positive pressure denominator and a nonnegative numerator. To configure 60 kg PBW, Severe Asthma uses `height_cm = 152.4 + (60 − 50)/0.91`. Its qualifying tidal volume limits in litres are `4 × PBW/1000` and `8 × PBW/1000`.

## Legacy single-compartment CO₂ production, elimination, and capnography

Let `D` denote effective dead space in L, `M` CO₂ production in mL/min, `W` effective CO₂ distribution volume in L, and `P` modelled alveolar CO₂ in mmHg.

- Forecast alveolar ventilation: `VA_forecast = max(0, VT − D) × RR` in L/min. Forecast equilibrium: `P_eq = 0.863 × M/VA_forecast`. Zero ventilation or a nonfinite quotient produces an unavailable forecast. The ventilation needed at a target pressure is `VA_required = 0.863 × M/P_target`.
- For cumulative expired volume `E = V_EI − V`, effective expired volume is `A(E) = max(0, E − D)`. An expiratory segment contributes `ΔA = A(E_end) − A(E_previous)` when `E` increases, and zero otherwise. The completed breath measurement is `VA_observed = 60 × A(E_end)/(t_breath_end − t_breath_start)`, including hold time. A zero duration yields zero observed ventilation.
- With time in minutes and mean ventilation over the interval, `dP/dt = (0.863 × M − VA × P)/W`, where `VA = 60 × ΔA/Δt_seconds`. The engine advances analytically with `s = 0.863 × M × Δt_seconds/(60 × W)` and `u = ΔA/W`. When `u = 0`, `P_new = P_old + s`. Otherwise, `P_new = P_old × exp(−u) + s × [−expm1(−u)/u]`.
- The capnography sample is `P_new` when `ΔA > 0`, and zero during inspiration, dead-space washout, or no flow. At the end of expiration, `EtCO₂ = P` when `E > D + 10⁻⁹ L`; otherwise that breath has no valid EtCO₂. The breath maximum is updated as `P_max,new = max(P_max,old, P_new)`, starting with the breath-start value.

## Outcome calculations

Severe Asthma uses overall AutoPEEP, plateau pressure and gas exchange for safety, with a delivered VT criterion for completion. Its regional trapping and overdistension calculations are teaching diagnostics. The regional outcome equations below apply to cases that enable the regional guard and to the archived results recorded with that guard active.

For the current Severe Asthma failure timer, recovery, and failure card, use `AutoPEEP = PEEPtotal − Pset,current`. Only values strictly above 5 cmH₂O accrue unsafe exposure. The absolute-distension completion check separately compares end-expiratory pressure with the starting PEEP.

The success debrief checks `PIP − Pset > 30 cmH₂O` using the PEEP active on each measured breath. Changing a pressure-relevant setting starts a new assessment period. Each period can record a valid hold, an incomplete attempt, or high pressure with no attempt. The debrief reports the largest peak-minus-PEEP in each applicable unresolved category across the run.

### AutoPEEP

Let `A` be the latest measured `AutoPEEP_ref`, `Aprev` the preceding end-expiratory value, `Ahat` the forecast at the same reference, `L` the excessive AutoPEEP threshold, `εm` the scenario measurement tolerance, and `I` the minimum meaningful improvement.

- Worsening requires `A > Aprev + εm` while above the acceptable level and outside recovery. A settings change can qualify for recovery when `A > L`, `Ahat ≤ L + εm`, and `A − Ahat + εm ≥ I`. After at least one programmed cycle in recovery, the first observed improvement requires `A_recovery_start − A + εm ≥ I`. Later qualifying breaths require `A_last_confirmed − A > εm`. The acceptable level resets accumulated exposure and the recovery budget.
- For segment length `Δt` ending at simulated time `t`, the recovery interval is `d_rec = min(Δt, max(0, recovery_limit − recovery_used))` when recovery is active, and zero otherwise. The recovery budget and cycle clocks increase by `d_rec`. Once the assessment period is over and protection ends, apply `d_unsafe = min(Δt − d_rec, max(0, t − assessment_end))` to accumulated unsafe exposure while pressure or a regional guard remains excessive. Failure occurs when accumulated exposure reaches its limit. In the regional model the global value is `max(Peq − Pset, Peq − Pset,initial)` using the relaxed patient equilibrium, and an independent plateau check uses that same equilibrium pressure. Only the legacy single-compartment plateau check uses `Pset + V_EI/C` at end inspiration.

### CO₂

- In the legacy single-compartment path the absent-ventilation clock resets when `ΔA > 0`. The active Severe Asthma model uses the breath-based educational floor above. An invalid expiration or reaching the warning duration raises the alarm. Reaching the failure duration ends the run.
- When `P > P_sustained`, the sustained exposure clock increases by `Δt − d_pause`, where `d_pause = min(Δt, max(0, recovery_limit − recovery_used))` in active CO₂ recovery and zero otherwise. The shared recovery budget increases by `d_pause`. The sustained exposure clock resets at or below the threshold. The spent budget clears when the breath CO₂ maximum is at or below the warning threshold. The critical exposure clock independently increases by all of `Δt` when `P > P_critical` and resets otherwise. Each exposure fails at its own duration limit.
- A CO₂ recovery trial needs `P > P_sustained`, unspent recovery time, `P_eq,new < P_sustained`, `P − P_eq,new ≥ minimum_drop`, and `P_eq,old − P_eq,new ≥ minimum_drop` when starting the trial. An unavailable forecast is treated as infinite for these comparisons. An actual decline requires `P_baseline − P_end_exp ≥ minimum_drop`. The first confirmation can take two valid expirations. Subsequent confirmations compare consecutive end-expiratory samples.

### Completion

- In cases with gas exchange, each qualifying breath has a valid expiration, `VT_min ≤ VT_delivered ≤ VT_max`, `VA_observed ≥ VA_required`, and both the breath maximum and finite forecast CO₂ at or below the ceiling. The measured raw AutoPEEP, measured reference AutoPEEP, and forecast reference AutoPEEP must each be at or below the AutoPEEP target. The first qualifying breath sets the observation clock to zero. Each subsequent consecutive qualifying breath adds its actual duration. A failed check or an applied settings change resets observation. Completion occurs once the clock reaches the configured duration.
- The simulation status above the waveforms lists unmet objectives from the last completed breath. It waits for a new completed breath after applying settings. A CO₂ forecast is checked once the observed gas exchange checks qualify and a mechanics forecast is available. The pressure checks use the model's end-expiratory state. An expiratory hold reading is a separate measurement at hold release.
- In cases without gas exchange, the observation clock adds elapsed simulation time while the last end-expiratory reference AutoPEEP qualifies. A nonqualifying observation resets the clock. Sandbox continuation bypasses outcome checks.

## Clock and waveform sampling

- The engine accumulates elapsed wall time while running and consumes steps of `1/100 s`. Regular timestamps are `t = sample_index/100`. Each step can be split into segments of `min(step_time_remaining, phase_duration − phase_elapsed)`. Phase elapsed time and the event clock increase by segment duration. Pause freezes these clocks and all model updates.
- Exact phase-boundary samples use `max(last_sample_time, min(step_end, event_time))`. Events within `10⁻⁹ s` of step end are recorded at step end. The time-series waveform buffer removes points earlier than `latest_sample_time − 10 s`, retaining at least one point per series. The CO₂ trend takes a sample after about one second has elapsed since the last trend sample and retains a rolling 300-second history.
- The engine uses `10⁻¹⁰` for phase and fixed-step rounding, and `10⁻⁹` for applicable safety, completion, and event comparisons. These are numerical tolerances separate from scenario-specific measurement tolerances.

## Ventilator loop sampling

- The Sprint 6 audit found that open expiration used `Paw = Pset` as documented. Its pressure–volume loop used proximal pressure, and its flow–volume loop used actual signed external flow. Both assembled synchronized regular samples from the same rolling ten-second buffers. The loop adapter omitted some exact phase-boundary samples that the engine recorded between regular ticks. The full-ramp curvature followed the specified inspiratory flow equation.
- A loop sample contains simultaneous `Paw`, `Qtotal`, `Vtotal = ΣVᵢ`, and optional regional values. The recorder stores the outgoing and incoming samples at a phase transition in sequence order, even when they share a timestamp. If adjacent end-expiratory and inspiratory-onset samples share both timestamp and total volume, the new breath uses the outgoing sample as its entry point. The chart can then show the instantaneous switch at constant total volume, including any change in proximal pressure as the boundary changes. Holds and releases use the same sample ordering. Each breath remains a separate open path, and a sequence gap starts a new segment. The latest marker uses the latest actual sample.
- Clinical mode uses signed `Vdisplay = Vtotal − Vtotal,breath_start` independently for each breath. Educational mode uses `Vdisplay = Vtotal`, measured from zero-pressure distending volume. Switching modes changes display coordinates only. The flow–volume axes plot `(1000 × Vdisplay, 60 × Qpatient)`; the pressure–volume axes plot `(Paw, 1000 × Vdisplay)`. Inspiration is positive, with a zero-flow line. Educational regional flow overlays plot `(1000 × Vᵢ, 60 × Qᵢ)`. The separately labeled regional alveolar charts plot `(Palvᵢ, 1000 × Vᵢ)`. The optional quasi-static regional curve uses `Pelᵢ`.
- Previous and frozen breaths are separate layers. Freezing captures the most recent completed breath and preserves it until cleared or reset. The axes use breath-start settings and completed or frozen samples for fixed limits during the current breath. Changing the display mode or visible layers recalculates bounds. A label identifies samples beyond the displayed scale. Phase arrows follow consecutive recorded samples spanning at least two SVG units. Their rendered angle is `atan2(Δy, Δx) × 180/π` in screen coordinates.
- The VCV pressure-axis hint is `Paw(V_breath_start, Qpeak) + 1.5 × VT/Crs,ref`, with the configured fully recruited linear reference. In the pre-thoracic path `Crs,ref = ΣC0ᵢ`. The hint affects the graph scale only.
- The full-ramp flow–volume curve has two parts when rise is enabled. During the rise, eliminating time gives `Q = Qpeak × sqrt(ΔV/Vrise)`, where `Vrise = Qpeak × Tr/2` and `ΔV` is delivered volume since inspiration began. During deceleration, `Q = Qpeak × sqrt(1 − (ΔV − Vrise)/(VT − Vrise))`. For zero rise, the deceleration formula applies to the entire inspiration with `Vrise = 0`. Developer fixtures compare all four patterns across a passive linear lung, high resistance, low compliance, heterogeneous linear branches, and nonlinear Severe Asthma. Higher resistance raises inspiratory pressure and extends the expiratory flow tail. Lower compliance raises the elastic pressure increase. Heterogeneous branches produce different regional emptying trajectories.


## Sprint 13 spontaneous breathing and pressure support

### Respiratory and cardiac drive

- Use the same accepted simulation clock for the patient and ventilator. Patient and cardiac phases advance independently of ventilator inspiration or expiration. For rate `r` in beats or breaths per minute, cumulative cycles are `c(t) = c_anchor + (t − t_anchor) × r/60`. A rate edit captures both current cycle values before replacing the anchors. Cardiac rate follows the modelled circulation where present and uses a fixed adjustable rate in the sandbox.
- For patient rate `RR`, time since effort onset is `u = frac(c_effort) × 60/RR`. For `0 ≤ u < T_effort`, signed muscle pressure is `P_mus = −A_mus sin²(πu/T_effort)`. At other times or when `A_mus = 0`, `P_mus = 0`. For cardiac phase `frac(c_heart)`, the cardiopleural contribution is `P_card = −A_card sin(2π frac(c_heart))`. The cardiac component is independent of muscle effort.
- Shared pleural pressure is `P_pl = P_cw(ΣV_i) + P_mus + P_card`. Evaluate the drive at `t + θΔt` in the mechanics residual and at accepted endpoints for waveforms and flow reversals. Each region adds its pleural offset, lung recoil and tissue stress to obtain alveolar pressure. No drive volume is injected into the airway. This model uses `V_circ = 0.08 L + C_circ × Paw` so a small subatmospheric gauge pressure can still represent positive absolute circuit gas volume.
- The displayed volume reference is the passive equilibrium at set PEEP. For fixed regional volumes and airway patency, modeled passive intrinsic PEEP is the patient-only equilibrated pressure minus `P_mus + P_card` and set PEEP. Recorded holds with any respiratory effort are unavailable as passive pressure measurements. The system flags the hold in Measurements.

### Ventilator state transitions

- During eligible expiration the pressure detector tests `PEEP − Paw ≥ S_pressure`. The flow detector tests `Q_connector ≥ S_flow`, with positive flow toward the patient. Flow is measured at the patient connector after circuit supply/return bias has been excluded by sensor placement. The detector must observe a below-threshold sample to arm. It accepts a crossing after a 0.15 s expiration guard and 0.02 s of confirmed above-threshold samples. An unavailable sensor clears detector state. The logic never reads muscle pressure to decide whether to deliver inspiration.
- On a sensed trigger, the existing pressure actuator targets `P_cmd = PEEP + PS × clamp(t_insp / T_rise, 0, 1)`. With zero rise time the full target applies immediately. The breath tracks the maximum observed inspiratory connector flow `Q_peak`. After `max(0.15 s, T_rise)`, falling connector flow at or below `Q_peak × ETS/100` cycles to expiration. A maximum inspiratory time provides fallback. The existing inspiratory pressure cutoff takes precedence when reached in the same step.
- The apnoea deadline is `t_last_accepted_trigger + T_apnoea`, with mode entry used before the first trigger. A measurement hold suspends that timer for its duration. Backup starts at the first eligible expiration at or after the deadline, with a newly confirmed trigger winning a tie at that boundary. Backup uses the existing mandatory VCV or PCV settings. During eligible backup expiration, the first confirmed trigger finishes the outgoing breath and cancels the next scheduled mandatory inspiration. A mandatory inspiration already in progress finishes using its original delivery settings.
- During PSV, changes to ventilator settings apply in expiration and new delivery parameters are used at the next inspiration. The measured I:E ratio is `1:(T_exp/T_insp)` using the actual transition times. The PSV sandbox runs without an assessed periodic forecast. Its event markers use simulation time. An accepted trigger with overlap in a simulated effort is labeled as such, while a trigger with zero effort is labeled auto-triggering.

The cardiac auto-triggering preset in Ventilator Dyssynchrony starts with zero muscle effort, 75 beats/min, a 0.6 cmH₂O cardiopleural amplitude and a 0.75 L/min flow trigger. Its initial pressure support is 10 cmH₂O above 5 cmH₂O PEEP, ETS is 25%, and the backup delay is 20 s. These are simulator settings for demonstrating interactions. [Schuessler et al.](https://pubmed.ncbi.nlm.nih.gov/9134921/) · [Van Diepen et al.](https://link.springer.com/article/10.1007/s10877-022-00822-4) · [Imanaka et al.](https://pubmed.ncbi.nlm.nih.gov/10708174/)

Run `node scripts/sprint13-validation.mjs` to replay 1,200 simulated browser frames at each engine step size. The benchmark includes engine work and dashboard snapshots, and reports solver retries and the number of frames over 16.7 ms.


## Sprint 14 patient–ventilator dyssynchrony

### Assist–control timing

- VC-A/C and PC-A/C use the same flow and pressure detector as PSV, including the 0.15 s expiratory guard and 0.02 s confirmation. Each breath retains its existing VCV or PCV delivery law and pressure cutoff. The timed deadline is `t_last_inspiration + 60/RR` during unextended cycling. The initial deadline uses mode entry. An accepted trigger advances the next inspiration and reschedules the timed deadline from that inspiration. At a shared deadline, a confirmed trigger wins and starts one breath. Holds extend the existing breath timing.
- The dyssynchrony monitor records effort starts and ends from the prescribed muscle drive, and tracks each breath's origin (trigger, timed, or PSV backup) and its associated effort ID. The detector continues to act on pressure and flow alone. When cardiac and muscle signals overlap, association records timing and does not establish which signal caused the trigger.

### Waveforms and education

- To estimate flow demand in VC-A/C, take `Q_demand = max(0, Q_connector(Paw = PEEP))` using the current absolute regional volumes and thoracic pressure, tissue stress, airway patency, directional resistance and optional tube. This is an instantaneous reference with proximal pressure clamped to set PEEP. It adds no volume or pressure terms to the live solve. With active effort and a connected sensor, `shortfall = Q_demand − Q_measured`. A shortfall of at least 5 L/min for 0.10 s marks a sustained mismatch. These thresholds define the sandbox diagnostic. The displayed pressure scoop comes from the live patient effort and flow-limited delivery.
- Double triggering requires two consecutive sensor-triggered inspirations within the same effort and an open expiratory gap `0 < t_second − t_first_expiration ≤ 0.5 s`. Holds disqualify the attempt from pairing. Retained volume is `ΣV(second trigger) − ΣV(first trigger)`. Pair excursion is `max(ΣV(t)) − ΣV(first trigger)` from the first trigger through the end of the second inspiration. The sandbox volume waveform uses a fixed passive reference at initial set PEEP, so the trace retains volume between breaths. Connector flow and anatomical lung volume remain independent when a leak is present.
- An effort that overlaps expiratory detector observations and ends without a breath associated during that effort is classified as ineffective. Signals reaching confirmation without a delivered breath are reported as too brief. Signals that only exceed threshold during detector re-arming are reported as re-arming. Otherwise the signal stayed below threshold. Unavailable sensors alone, intentional holds, and intervals without effort cannot generate missed-effort events.

The default presets demonstrate that 24 → 60 L/min can relieve the flow-shortfall flag at the same programmed tidal volume, ETS 85 → 25% can remove the short-expiration pair, and changing the pressure trigger from a 2 to a 1 cmH₂O drop can recover assistance at the same effort. The obstructive validation changes patient rate while keeping trigger sensitivity and effort amplitude fixed, so the change in residual gas emerges from exhalation time. [Flow mismatch study](https://pubmed.ncbi.nlm.nih.gov/9377881/) · [Breath stacking study](https://pubmed.ncbi.nlm.nih.gov/27342819/) · [Expiratory cycling study](https://pubmed.ncbi.nlm.nih.gov/16109983/)

The sandbox selector loads one shared patient and ventilator configuration per choice. Validated mixed configurations include five two-pattern combinations and a three-pattern combination with flow starvation, ineffective triggering and cardiac auto-triggering. The selected events come from the same engine run and can occur on separate breaths. The teaching overlay lists the latest occurrence of each pattern in the waveform window.

Run `node scripts/sprint14-validation.mjs` to benchmark 1,200 engine and dashboard snapshot frames per preset at each step size.

### Assessed dyssynchrony

The assessment has four required encounters. The first three use the existing flow-starvation, double-triggering and ineffective-triggering mechanics. Bed 4 uses the existing cardiac pressure oscillator alongside genuine patient effort. Pattern identification and waveform evidence are scored separately from the physiological response. Cardiac breaths retain their origin even if an unrelated muscle effort starts while they are being delivered.

Let `s_j` be the simulated onset time of patient effort `j`. Verification uses three complete consecutive intervals `[s_j, s_(j+3))` after the final settings are active. It requires exactly one sensor-triggered assisted breath per effort. Timed or backup breaths and sensor triggers without a patient effort are counted separately. A sustained flow shortfall, extra assistance on the same effort, a pressure cutoff, or a breath volume outside the case bounds blocks verification.

The case uses delivered lung volume between 0.24 and 0.48 L and estimated inspired minute ventilation of at least 3 L/min. If `V_T,b` is delivered lung volume at end inspiration for breath `b`, estimated inspired ventilation is `60 × Σ V_T,b / (s_(j+3) − s_j)` in L/min. The sum includes breaths started in the window whose inspirations finish by its end. Settings that affect delivery restart the observation window. The severe pressure backstop remains active.
