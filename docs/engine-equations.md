# LearnVents engine architecture and equations

This reference follows one accepted step from ventilator command to patient response, gas exchange, measurement and assessment. The model parameters and assessment thresholds are educational. Patient histories, equipment findings and briefing text are authored separately from computed signals.

- [Architecture and state](#architecture-and-state)
- [Ventilation modes, timing and trigger sensing](#ventilation-modes-timing-and-trigger-sensing)
- [Controller, circuit and equipment faults](#controller-circuit-and-equipment-faults)
- [Regional mechanics and the implicit solve](#regional-mechanics-and-the-implicit-solve)
- [Gas transport and capnography](#gas-transport-and-capnography)
- [Circulation, oxygenation and arterial blood gases](#circulation-oxygenation-and-arterial-blood-gases)
- [Measurements, waveforms and alarms](#measurements-waveforms-and-alarms)
- [Forecasts and assessed outcomes](#forecasts-and-assessed-outcomes)
- [Analytical limits and regression models](#analytical-limits-and-regression-models)

## Architecture and state

[SimulationEngine](../src/engine/simulationEngine.ts) owns the fixed-step clock, phases, applied and pending settings, measurement records and outcomes. [RegionalLungModel](../src/engine/regionalLungModel.ts) assembles mechanics, tracer transport, circulation and blood gas according to the [scenario types](../src/domain.ts). React submits actions and reads snapshots. It does not integrate physiology.

```mermaid
flowchart TD
    A[Scenario parameters and applied settings] --> B[Clock, breath timing and sensors]
    B --> C[Controller, actuators and patient drive]
    C --> D[Circuit, ETT and regional lung pressure solve]
    D --> E[Accepted state and signed gas transfers]
    E --> F[Circulation and regional perfusion]
    E --> G[Gas transport and exchange]
    F --> G
    E --> H[Waveforms, loops and pressure holds]
    F --> H
    G --> H
    H --> I[Equipment alarms and scenario assessment]
    E --> J[Periodic prediction on a copy]
    J --> I
```

The standard outer interval is 10 ms. The engine splits each interval at phase boundaries. The regional solver takes smaller steps at pressure, recruitment, topology or flow reversal events. Only accepted steps commit regional volume, circuit and actuator states, or transfer gas and blood. Pause freezes simulated time. Reset reloads the configured initial state or saved checkpoint. Forecasts and UI snapshots do not advance the live patient.

The [browser frame clock](../src/components/simulationFrameClock.ts) caps queued wall time at 250 ms and advances at most 30 ms per animation frame. Slow frames can make simulated time fall behind wall time. They leave the engine’s integration interval unchanged.

Mechanical pressure is in cmH₂O, gas and blood pressure in mmHg, volume in L, flow in L/s, resistance in cmH₂O/(L/s), and compliance in L/cmH₂O. Time is in seconds unless marked otherwise. Multiply volume by 1,000 for mL and flow by 60 for L/min. Flow toward the patient is positive. Named valve and leak flows are positive outward from their respective pressure nodes.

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

Changing set PEEP changes the regulator boundary and passive volume reference while preserving actual lung volume, circuit storage and gas contents. A scenario can set its initial volumes explicitly or use a passive equilibrium or simulated prehistory.

## Ventilation modes, timing and trigger sensing

[volumeControl.ts](../src/engine/volumeControl.ts) and [inspiratoryFlow.ts](../src/engine/inspiratoryFlow.ts) define the requested profile. [spontaneousDrive.ts](../src/engine/spontaneousDrive.ts) supplies independent patient and cardiac drive. [pressureSupport.ts](../src/engine/pressureSupport.ts) handles detection and flow cycling.

### Volume-controlled flow

`Tcycle = 60/RR`, `Qmean = Qpeak × r`, `Ti = VT/Qmean`, and `Te = Tcycle − Ti − Tpause`. Delivery time `Ti` excludes the programmed inspiratory pause. The displayed I:E ratio is `1 : Te/(Ti + Tpause)`. Timing requires finite positive cycle, inspiratory and expiratory durations and mean flow. A manual hold extends the actual cycle beyond the programmed timing.

Let `clip(x) = min(1, max(0, x))`, `x = clip(t_inspiration/Ti)`. The engine uses `Q(x) = Qpeak × f(x)` and incremental delivered volume `ΔV = Qpeak × Ti × [F(x_end) − F(x_start)]`. Here `F(x)` is the integral of `f` from zero to `x` and `r = F(1)`.

| Flow pattern | f(x) | F(x) | r |
| --- | --- | --- | --- |
| Square | `1` | `x` | `1` |
| Full ramp | `1 − x` | `x − x²/2` | `1/2` |
| Half ramp | `1 − x/2` | `x − x²/4` | `3/4` |
| Sine | `sin(πx)`, with exact zero at x = 1 | `2sin²(πx/2)/π` | `2/π` |

Square, full-ramp and half-ramp flow can start with a linear rise of length `Tr` from zero to the set `Qpeak`. Zero rise uses the base profile in the table. The sine profile uses its own rise and reaches peak at `Ti/2`.

- Let `a = F₀(1)` be the mean-to-peak ratio of the base profile. The rising segment delivers `Qpeak × Tr/2`. The time for the rest of the breath's delivered volume is `Tcore = (VT/Qpeak − Tr/2)/a`. With finite rise, `Ti = Tr + Tcore`, `Qmean = VT/Ti`, and `Te = 60/RR − Ti − inspiratoryPause`. The setup requires `Tcore > 0` and `Te > 0`. At fixed peak flow and tidal volume this preserves the full-ramp `Ti`, adds `Tr/2` to square `Ti`, and adds `Tr/3` to half-ramp `Ti`.
- With normalized inspiratory time `x = t/Ti` and `r = Tr/Ti`, for `0 ≤ x < r` use `Q/Qpeak = x/r` and `ΔV/(Qpeak × Ti) = x²/(2r)`. For `r ≤ x ≤ 1`, let `y = (x − r)/(1 − r)` and use `Q/Qpeak = f₀(y)` and `ΔV/(Qpeak × Ti) = r/2 + (1 − r)F₀(y)`. The engine and forward forecasts split integration at the end of the rise and use differences of this integral for delivered volume.

### Patient effort, PSV and assist–control

- Use the same accepted simulation clock for the patient and ventilator. Patient and cardiac phases advance independently of ventilator inspiration or expiration. For rate `r` in beats or breaths per minute, cumulative cycles are `c(t) = c_anchor + (t − t_anchor) × r/60`. A rate edit captures both current cycle values before replacing the anchors. Cardiac rate follows the modelled circulation where present and uses a fixed adjustable rate in the sandbox.
- For patient rate `RR`, time since effort onset is `u = frac(c_effort) × 60/RR`. For `0 ≤ u < T_effort`, signed muscle pressure is `P_mus = −A_mus sin²(πu/T_effort)`. At other times or when `A_mus = 0`, `P_mus = 0`. For cardiac phase `frac(c_heart)`, the cardiopleural contribution is `P_card = −A_card sin(2π frac(c_heart))`. The cardiac component is independent of muscle effort.
- Shared pleural pressure is `P_pl = P_cw(ΣV_i) + P_mus + P_card`. Evaluate the drive at `t + θΔt` in the mechanics residual and at accepted endpoints for waveforms and flow reversals. Each region adds its pleural offset, lung recoil and tissue stress to obtain alveolar pressure. No drive volume is injected into the airway.

- During eligible expiration the pressure detector tests `PEEP − Paw ≥ S_pressure`. The flow detector tests `Q_connector ≥ S_flow`, with positive flow toward the patient. Flow is measured at the patient connector after circuit supply/return bias has been excluded by sensor placement. The detector must observe a below-threshold sample to arm. It accepts a crossing after a 0.15 s expiration guard and 0.02 s of confirmed above-threshold samples. An unavailable sensor clears detector state. The logic never reads muscle pressure to decide whether to deliver inspiration.
- On a sensed trigger, the existing pressure actuator targets `P_cmd = PEEP + PS × clamp(t_insp / T_rise, 0, 1)`. With zero rise time the full target applies immediately. The breath tracks the maximum observed inspiratory connector flow `Q_peak`. After `max(0.15 s, T_rise)`, falling connector flow at or below `Q_peak × ETS/100` cycles to expiration. A maximum inspiratory time provides fallback. The existing inspiratory pressure cutoff takes precedence when reached in the same step.
- The apnoea deadline is `t_last_accepted_trigger + T_apnoea`, with mode entry used before the first trigger. A measurement hold suspends that timer for its duration. Backup starts at the first eligible expiration at or after the deadline, with a newly confirmed trigger winning a tie at that boundary. Backup uses the existing mandatory VCV or PCV settings. During eligible backup expiration, the first confirmed trigger finishes the outgoing breath and cancels the next scheduled mandatory inspiration. A mandatory inspiration already in progress finishes using its original delivery settings.
- During PSV, delivery settings can apply in eligible expiration and new delivery parameters are used at the next inspiration. The measured I:E ratio is `1:(T_exp/T_insp)` using the actual transition times. The PSV sandbox runs without an assessed periodic forecast. Its event markers use simulation time. An accepted trigger with overlap in a simulated effort is labeled as such, while a trigger with zero effort is labeled auto-triggering.

- VC-A/C and PC-A/C use the same flow and pressure detector as PSV, including the 0.15 s expiratory guard and 0.02 s confirmation. Each breath retains its existing VCV or PCV delivery law and pressure cutoff. The timed deadline is `t_last_inspiration + 60/RR` during unextended cycling. The initial deadline uses mode entry. An accepted trigger advances the next inspiration and reschedules the timed deadline from that inspiration. At a shared deadline, a confirmed trigger wins and starts one breath. Holds extend the existing breath timing.

Flow-triggered inspirations have pink triangles and pressure-triggered inspirations have yellow triangles beneath the pressure trace. The optional event overlay adds simulated effort and interaction markers. Disabling cardiac oscillation sets its amplitude to zero. The independently configured respiratory effort continues.

## Controller, circuit and equipment faults

[ventilatorController.ts](../src/engine/ventilatorController.ts) computes source, valve and fresh-gas makeup commands. [equipmentFaults.ts](../src/engine/equipmentFaults.ts) supplies obstruction, leak and disconnect topology. [coupledDynamics.ts](../src/engine/coupledDynamics.ts) integrates circuit gas storage.

### Setpoints and actuator response

- The mandatory cycle is `Tcycle = 60/RR`. VCV's programmed inspiration still uses the VCV profile integral and optional pause. PCV delivers mandatory breaths with a programmed time `Ti` and no programmed pause. At ordinary cycling or after a cutoff, `Te = Tcycle − actualTi − actualPause`. A requested measurement hold extends the schedule by its actual duration. Mechanical settings apply at the breath boundary. The high airway pressure alarm and its linked cutoff apply immediately when valid with the active PEEP and pressure-control target. Applying a new alarm limit clears the current alarm and its recent waveform highlight while preserving logged events.
- For PCV, `Ptarget(t) = Pset + Pcontrol × clamp(t/trise, 0, 1)`. At zero rise time, `Ptarget = Pset + Pcontrol` from onset. Time and pressure validation require positive expiration time, a rise no longer than inspiration, and a full target below the configured cutoff. The simulator uses one finite source with a proportional controller and patient-flow feed-forward. At the midpoint of an accepted interval, the command is `u_source = clamp(max(0, Qpatient,old) + Kp × (Ptarget − Paw,old), 0, Qsource,max)`. Here `Kp = 0.45 L/s/cmH₂O`. The proportional design has no integral state or windup. The coupled pressure solve determines actual proximal pressure and patient flow.
- During VCV, `u_source = clamp(ΔVrequest/Δt, 0, Qsource,max)`. The request comes from the analytical flow profile, including the optional bounded compensation below. During open expiration, the source command is zero, the valve command is one, and `u_makeup = clamp(Kmakeup × (Pset − Paw,old), 0, Qmakeup,max)` with `Kmakeup = 0.20 L/s/cmH₂O`. During inspiration, the valve and makeup commands are zero.

- Each actuator obeys `da/dt = (u − a)/τ`. For a constant command across an interval `Δt`, `a_end = u + (a_old − u) × exp(−Δt/τ)` and `a_mean = u + (a_old − u) × (1 − exp(−Δt/τ))/(Δt/τ)`. An ideal actuator with `τ = 0` uses `u` for both. The source, valve and makeup time constants are 0.01, 0.02 and 0.01 s respectively. Default capacities are 3 L/s source and 0.5 L/s makeup. These are synthetic calibration parameters. The programmed pressure or flow rise is a separate setting.
- The downstream PEEP regulator remains ideal. The one-way valve has outward flow `Qvalve = opening × max(0, Paw − Pset)/Rc`. Integrate it with the stage proximal pressure `P*` and mean opening: `ΔVvalve = Δt × opening_mean × max(0, P* − Pset)/Rc`. Source and makeup volumes are `Δt × a_mean` for their respective actuators. The flow commands are mutually exclusive by phase. Actual flows can overlap briefly at normal transitions because they retain their actuator state.

Limits in the command equations are actuator capacities. The effective source flow can differ from the programmed flow because of actuator lag, circuit compression, leaks and cutoff. VCV can optionally compensate by solving for `Ptarget` at `Σqᵢ = ΔVnominal/Δt` and requesting `ΔVnominal + Ccirc(Ptarget − Paw,old)/θ`, bounded to `[0, ΔVnominal + Δt × maxExtraFlow]`. The configured sandbox cap is 2 L/s of additional flow.

### Storage and equipment topology

The circuit inventory is `S = S₀ + Ccirc Paw`. The atmospheric gas reserve, when enabled, is `S₀ = 0.08 L`. It permits subatmospheric pressure with positive inventory. Without storage the proximal flow balance is algebraic. The common tube uses a signed Rohrer pressure drop with `Qett = Σqᵢ + Qcuff`.

- Fault-enabled scenarios use the same controller and regional solver with an active compliant circuit. Initial faults are applied to the starting reference physiology without reinitializing lung volumes, circuit pressure, tissue stress, or tracer. The timeline applies scheduled events in simulation time and interpolates numeric ramps linearly. Topology changes are instantaneous. The live solver partitions at scheduled event times and uses a midpoint fault state for each accepted subinterval of a ramp. Forecasts freeze a copy of the current fault state and never apply unrequested future repairs. Retry rebuilds the scenario configuration, event cursor, actuators, and reservoirs.
- For secretion and kink fractions `fₛ` and `fₖ`, residual patency is `(1 − fₛ)(1 − fₖ)`. Both baseline Rohrer coefficients are multiplied by `1/[(1 − fₛ)(1 − fₖ)]²`. Each partial fraction is finite and at most 0.99. A fraction of 1 explicitly sets `Qett = 0`; the isolated tracheal node can still distribute gas between regions and through an open cuff leak. The resistance multiplier is empirical. The optional common tube uses synthetic coefficients 2 and 4, and the healthy Severe Asthma scenario has zero added ETT resistance. An obstruction-enabled scenario with no configured tube uses the synthetic tube as its persistent baseline. Progressive suction reduces the current secretion fraction to zero over four simulated seconds. Straightening the ETT removes only kink. The circuit, connector and cuff interventions correct their own fault paths. Regional bronchospasm, compliance, stress, and gas concentrations evolve through the existing equations.
- Each leak is signed outward. For gauge pressure `P` and leak coefficient `k`, `Qleak = k × sign(P) × sqrt(|P|)`. At `|P| < ε`, use `x = P/ε` and `Qleak = k × sqrt(ε) × x(1.25 − 0.25x²)`, with `ε = 0.01 cmH₂O`. The corresponding derivative is `k(1.25 − 0.75x²)/sqrt(ε)` and matches the outer derivative `k/(2sqrt(|P|))` at the boundary. The circuit leak uses proximal pressure and the cuff leak tracheal pressure. Both remain open during holds. A leak can cause pressure decay during a correctly attempted hold. Such a result is flagged as incomplete even if instantaneous flows later fall.
- For a connected circuit, `Qlung = Σqᵢ`, `Qett = Qlung + Qcuff`, and `Paw − Ptrach = K1ett × Qett + K2ett × Qett|Qett|`. The regional gradient is `Ptrach − Palvᵢ`. For the tracheal root, include atmospheric zero in the bracket when the cuff path is enabled. If regional conductance is `gᵣ` and the cuff derivative is `g꜀`, use `g = gᵣ+g꜀`; the tracheal residual slope is `1 + (K1ett + 2K2ett|Qett|)g`. The effective proximal conductance is the tracheal conductance divided by that residual slope. The ventilator and patient systems separate at disconnection: the patient-side upstream ETT pressure becomes zero gauge, and the ventilator connector vents `Qoutlet = Paw/Routlet`. Each solves independently with the same patient state carried forward. Reconnection restores the shared junction.
- Fault-enabled circuit inventory is `S = S₀ + Ccirc × Paw` with a synthetic reference `S₀ = 0.08 L`. This storage offset permits subatmospheric gauge pressure with nonnegative stored volume. It is an equipment reservoir, with no added anatomical dead space. For connected steps, `ΔS = ΔVsource + ΔVmakeup − ΔVett − ΔVvalve − ΔVcircuitLeak`. For disconnected steps, substitute `ΔVoutlet` for `ΔVett` in the ventilator inventory. The patient-side identity remains `ΔVett = ΣΔVᵢ + ΔVcuff`. Signed integrals use the accepted implicit stages, and significant reversal of the lung, ETT, cuff, circuit leak or outlet flow refines the integration step before tracer is moved. Algebraic pressure roots are bracketed and dynamic storage stays nonnegative.

### Pressure cutoff

The inspiratory cutoff equals the adjustable high airway pressure alarm plus 10 cmH₂O. The active solver takes inspiratory trials of at most 5 ms and bisects a detected cutoff crossing to a 10⁻¹⁰ s bracket. It checks the midpoint when both endpoints are below cutoff and the step starts within 2 cmH₂O of it. Only transfers up to the crossing commit. The cutoff zeroes inspiratory source delivery, cancels compensation, skips the programmed pause and opens the expiratory phase. A timed breath keeps its next scheduled start. If already at cutoff on inspiration entry, no new source volume is accepted. The cutoff uses proximal pressure. Scenario plateau safeguards use relaxed patient pressure.

## Regional mechanics and the implicit solve

[thoracicMechanics.ts](../src/engine/thoracicMechanics.ts), [elasticMechanics.ts](../src/engine/elasticMechanics.ts) and [expiratoryMechanics.ts](../src/engine/expiratoryMechanics.ts) supply the constitutive equations. [parallelMechanics.ts](../src/engine/parallelMechanics.ts) and [coupledDynamics.ts](../src/engine/coupledDynamics.ts) solve the regional, pleural, tracheal and proximal pressure constraints.

### Elastic recoil and tissue stress

- `Vᵢ` is a signed distending-volume coordinate on a fixed anatomical reference. Actual gas volume is `Gᵢ = Gbase,ᵢ + Vᵢ > 0`. The linear chest wall and patient drive give `Vtotal = ΣVᵢ`, `Ppl = Ppl,ref + (Vtotal − Vtotal,ref)/Ccw + Pmus + Pcard`, and `Ppl,ᵢ = Ppl + offsetᵢ`. Neither reference changes with set PEEP. Negative pleural and regional gauge pressures are valid.
- With recruited fraction `fᵢ`, `Grec,ᵢ = Gclosed,ᵢ + fᵢ(Gopen,ᵢ − Gclosed,ᵢ)` and `uᵢ = (Gᵢ − Grec,ᵢ)/fᵢ`. At full recruitment this reduces to the configured open recoil curve. With recruitment disabled, `fᵢ = 1` and the recoil reference is `Gbase,ᵢ`. Airway resistance and the outward flow ceiling use the independent fixed reference `Gair,ᵢ`.
- Set `zᵢ = max(0, (uᵢ − Vk,ᵢ)/Sk,ᵢ)` with stiffening enabled and zero otherwise. `Plung,ᵢ = Plung,ref,ᵢ + (uᵢ + Sk,ᵢ zᵢ³/3)/C0,ᵢ`. The below-reference extension is linear in `uᵢ` and subject to positive anatomical gas volume. `Clung,ᵢ = fᵢ C0,ᵢ/(1 + zᵢ²)` and recruited reference capacity is `fᵢ C0,ᵢ`. The plot draws the quasi-static curve at the current fraction.
- Tissue stress `Pve,ᵢ` is a lung element. `Palv,ᵢ = Ppl,ᵢ + Plung,ᵢ + Pve,ᵢ`, `PLᵢ = Palv,ᵢ − Ppl,ᵢ`, and relaxed regional pressure is `Ppl,ᵢ + Plung,ᵢ`. At fixed tissue stress and fraction, `∂Palv,ᵢ/∂Vⱼ = δᵢⱼ/Clung,ᵢ + 1/Ccw`. Fully recruited, linear and all-patent lungs give the reference value `1/Crs,ref = 1/(ΣC0,ᵢ) + 1/Ccw`.

To invert the elastic curve above the knee, let `b = [(Plung − Plung,ref) C0 − Vk]/Sk` and solve `z + z³/3 = b` on `[0, min(b, cbrt(3b))]` with slope `1 + z²`. Then `u = Vk + Sk z` and `G = Grec + f u`. Below the knee the inverse is linear.

Tissue stress obeys `dPve/dt = Kve q − Pve/τve`. For a constant accepted flow, `Pve,new = Pve,old exp(−Δt/τve) + Kve q τve [1 − exp(−Δt/τve)]`. Stress can be negative during deflation. Zero flow still permits relaxation.

### Directional resistance and expiratory flow limitation

For the local gradient `Dᵢ = Ptrach − Palv,ᵢ`, inward flow is `qᵢ = Dᵢ/Rinsp,ᵢ`. Outward flow follows the signed Rohrer law with volume ratio `rᵢ = Gᵢ/Gair,ᵢ`:

```text
K1ᵢ = K1ref,ᵢ × clamp(rᵢ^(−γᵢ), 0.4, 4)
Qfree,ᵢ = 2Dᵢ / [K1ᵢ + sqrt(K1ᵢ² + 4 K2ᵢ |Dᵢ|)]
Qmax,ᵢ = Qref,ᵢ × rᵢ^βᵢ
qᵢ = max(Qfree,ᵢ, −Qmax,ᵢ) when the outward flow ceiling is enabled
```

This root solves `|Dᵢ| = K1ᵢ|qᵢ| + K2ᵢ|qᵢ|²`. The fixed-volume conductance is `1/Rinsp,ᵢ` inward, `1/(K1ᵢ + 2K2ᵢ |Qfree,ᵢ|)` outward when uncapped, and zero when capped. Direction is local to each region. Sealed holds and programmed pauses bypass the empirical flow ceiling and retain directional resistance and patency. The reference time constant is `τref,ᵢ = K1ref,ᵢ C0,ᵢ`. Actual emptying depends on volume, pressure gradient, tissue stress, and the state of the lung and circuit.

### Recruitment, patency and event timing

- When patent, `df/dt = (ftarget − f)/τ`. Use `(ftarget, τ) = (1, τopen)` for `PL > Popen` and `(fmin, τclose)` for `PL < Pclose`. Between the thresholds the rate is zero. The split update is `fnext = ftarget + (fold − ftarget)e^(−Δt/τ)`. A regional closure or fully closed common ETT freezes recruitment. Fractions remain fixed in each mechanical trial. The solver checks the endpoint again after the fraction update. If recruitment alone crosses back into the hysteresis band, the solver refines the interval. At event resolution, it brackets the fraction at the threshold.
- The airway closure stimulus is `Ptm = Ptrach − Ppl,ᵢ`. A patent branch accumulates closing exposure if `Ptm < Pclose,airway`; an isolated branch accumulates reopening exposure if `Ptm > Popen,airway`. Exposure resets when its condition ceases. A change of state occurs when continuous exposure reaches its configured duration. The solver compares start, stage and end classifications with accepted state updates only. It bisects crossings or exposure-clock overshoot to approximately 10 µs. Kinetics additionally limit the nominal step to a tenth of the fastest recruitment time constant and no longer than the shortest exposure period, down to the event resolution.
- A closed branch has `qᵢ = 0` and zero junction conductance. Its anatomical volume stays fixed and its pressure can still respond to shared pleural pressure and tissue relaxation. When every branch is closed, the compliant proximal circuit can still charge, exhaust and reach cutoff. With the ETT and all regional branches closed and no cuff path, every junction flow is zero and `Ptrach` is undetermined. The engine exposes an unavailable pressure and clears exposure clocks. Reopening exposure can resume once a pressure-determining path is restored. A prescribed nonzero flow into a completely closed, storage-free junction has no admissible solution.
- Regional flow delivers `ΔVᵢ = qᵢ Δt` only on acceptance. Closed branches have zero advective tracer transfer. Their gas still exchanges CO₂ through perfusion using anatomical gas volume. Neither recruitment nor patency transitions rescale gas mass or gas volume. During sealed holds, the valve, makeup and source are closed; patent branches can exchange gas with each other and with the circuit. Bypassing the empirical outward flow ceiling leaves the airway patency state and exposure rules in force. Cuff, ETT and circuit fault paths retain their existing rules.

In any respiratory phase, if the start, midpoint and endpoint cross a recruitment threshold within a pressure span `max(Pstart, Pmid, Pend) − min(Pstart, Pmid, Pend) ≤ 0.001 cmH₂O`, use the midpoint regime. Larger pressure-driven crossings still subdivide. When the fraction update itself would cross the threshold at fixed endpoint volume and tissue stress, bound it at the fraction where endpoint recoil plus stress equals that threshold. This avoids repeated subdivisions when opposing changes in lung recoil and recruitment pin pressure near a threshold during equilibration.

Breath recruitment and derecruitment are `Σ max(0, fnext − fold)` and `Σ max(0, fold − fnext)` per region over accepted steps. The displayed aggregate weights each region by `Gbase,ᵢ/ΣGbase`. These quantities describe cyclic changes in aeration.

### Nested pressure roots

At stage weight `θ`, let `h = θΔt` and `Vstage,ᵢ = Vold,ᵢ + h qᵢ`. Each branch solves `Plung(Vstage,ᵢ,fᵢ) + Ppl,stage,ᵢ + Pve,stage,ᵢ + ΔPbranch(qᵢ,Vstage,ᵢ) − Ptrach = 0`. Its slope is `h/Clung,ᵢ + gve,ᵢ + dΔPbranch/dqᵢ`, with `gve,ᵢ = Kve,ᵢ τve,ᵢ [1 − exp(−h/τve,ᵢ)]`. The outward pressure-drop slope is `K1ᵢ + 2K2ᵢ |qᵢ| + h qᵢ dK1ᵢ/dV` and `dK1ᵢ/dV = −γᵢ K1ᵢ/Gᵢ` within the unclipped range, zero outside it. The inward pressure-drop slope is `Rinsp,ᵢ`. An active ceiling solves `qᵢ + Qmax,ᵢ(Vstage,ᵢ) = 0` with slope `1 + h βᵢ Qmax,ᵢ/Gᵢ`.

Use `Ppl,base` from the old lung volumes and the drive evaluated at stage time. The pleural constraint is `F = Ppl,stage − Ppl,base − h Σqᵢ/Ccw = 0`. At fixed pleural pressure let `Sbranch = Σ∂qᵢ/∂Ptrach`. Then `F′ = 1 + h Sbranch/Ccw` and the coupled regional conductance is `Sbranch/F′`. The ETT maps this to the proximal conductance through its pressure-drop slope.

For `Qdown` equal to connected ETT flow or disconnected ventilator outlet flow, the proximal root is:

```text
R = Ccirc(P* − Paw,old)/θ + Δt(Qdown + Qvalve + Qleak) − ΔVsource − ΔVmakeup
R′ = Ccirc/θ + Δt(dQdown/dP* + dQvalve/dP* + dQleak/dP*)
```

The solver uses implicit midpoint (`θ = 1/2`) or backward Euler (`θ = 1`) in stiff conditions. A circuit stiffness screen is `Δt × (Gbranch + Gvalve + Gextra)/Ccirc > 1.95` with conductances estimated at the current state. The endpoint pressure is `Paw,new = [P* − (1 − θ)Paw,old]/θ`. Regional accepted volume is `ΔVᵢ = Δt qᵢ` and the mean actuator transfers also use the full interval. The circuit residual must be within 10⁻¹⁰ L. Significant flow sign changes refine the step before transport. Failed trials roll back without moving gas.

### Relaxed equilibrium and persistent volume

- At imposed airway pressure `P`, invert `Plung(Vᵢ,fᵢ) = P − Ppl,ᵢ` in the communicating reservoirs, retain the volume of each isolated reservoir, then solve the chest wall relation for `Ppl`. For an unconstrained solution, use `Svol = Σcommunicating [fᵢ C0,ᵢ/(1 + zᵢ²)]` and `Crs,qs = Svol/(1 + Svol/Ccw)`. This is communicating, fixed-fraction, relaxed quasi-static compliance. `Clung,ᵢ` is the local instantaneous elastic slope. Measured tidal compliance is a pressure–volume secant.
- For the patient-only volume root the total volume and pleural pressure are fixed. For the sealed circuit–patient root, `R(P) = ΣVᵢ(P) + Ccirc P − ΣVold,ᵢ − Ccirc Paw,old = 0`, with `R′(P) = Ccirc + Crs,qs`. A clipped anatomical inverse or an unsupported volume residual marks this equilibrium domain-constrained. The clipped inverse remains usable as a plotting reference. A closed circuit with no patient path can report a circuit-only pressure. An externally vented circuit or unobservable patient cannot provide a communicating sealed equilibrium.
- The actual finite hold uses the proximal pressure at release. It may be flagged for pressure differences, leaks, isolation or continuing relaxation above 0.1 cmH₂O/s. The closed-system and patient-only fixed-fraction equilibria are model references. A hypothetical all-patent equilibrium lets every region share pressure. The prolonged sealed-hold forecast separately uses a cloned dynamic model, allowing tissue relaxation, recruitment and patency transitions, with a bounded horizon. It returns unavailable if it cannot verify that flows, stresses and aeration settle.

Residual volume carries between breaths. Modelled end-expiratory pressure comes from the patient-only relaxed equilibrium. For passive intrinsic PEEP in models with patient drive, remove the instantaneous pleural drive contribution before subtracting set PEEP. The regional teaching trace generally subtracts the passive equilibrium at active PEEP with the initial recruitment fractions. The dyssynchrony sandbox retains its initial PEEP reference. The regional trapped-volume comparison uses current fractions. Fault-enabled clinical volume integrates connector flow from breath start.

## Gas transport and capnography

[parallelGas.ts](../src/engine/parallelGas.ts) moves ordered gas packets through the shared conducting airway and mixes gas at the circuit and regional junctions. Only accepted transfers move gas. The same geometry can carry either the simplified CO₂ tracer or the two tracked respiratory gases.

For branch volume change `ΔVᵢ`, inward and outward amounts are `Iᵢ = max(0, ΔVᵢ)` and `Oᵢ = max(0, −ΔVᵢ)`. Outflow removes `Oᵢ × Cᵢ`. At a junction mix using `Cmix = ΣMin/ΣVin` and deliver `Vout × Cmix` to each outgoing path. The well-mixed circuit includes its stored volume and content in those sums. An ordered packet loses `Mpacket × Vremoved/Vpacket` when partly displaced. The airway lies downstream of a cuff leak. Gas can circulate between the airway, patient and circuit, or escape through the valve, leaks and disconnected outlets.

### Regional and systemic CO₂ tracer

- For each branch, anatomical gas volume is `Gᵢ = baseline_gas_volumeᵢ + Vᵢ`, tracer content is `Mᵢ = Gᵢ × PCO₂,ᵢ`, and concentration is `PCO₂,ᵢ = Mᵢ/Gᵢ`. Systemic content is `Ms = W × Ps`. The systemic and regional concentrations and the initial airway packet start at 55 mmHg in Severe Asthma.
- With perfusion weights `wᵢ` and set exchange conductance `K_total` in L/min, each conductance in L/s is `Kᵢ = K_total × wᵢ/(60 × Σwⱼ)`. During an exchange substep of length `d`, let `b = 1/W + 1/Gᵢ`. Transfer `ΔMᵢ = (Ps − PCO₂,ᵢ) × [−expm1(−Kᵢ × d × b)]/b` from systemic content to regional content. A negative transfer reverses that direction. Metabolic production per segment is `0.863 × production_mL/min × Δt/60`. The solver adds half that amount and performs half-step exchange before transport, then adds the remainder and performs half-step exchange in reverse branch order at the new volumes.

Fresh and atmospheric inflow carry zero CO₂ tracer. Regional exchange and endogenous production continue even when an airway closes. Exchange uses each branch's anatomical gas volume and configured perfusion weight.

### Sensing and gas accounting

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

Early expiration first washes out gas held in the conducting airway. The capnogram can stay low while flow is already negative. It rises as alveolar gas reaches the connected sensor. Observed effective ventilation in L/min is `60 × Ealveolar / actual breath duration`, using the relevant tagged volume and sample location.

When regional airway transport is enabled, the configured dead space is split between the common airway and regional branches. Each branch receives a share of the regional volume proportional to its baseline gas volume. Signed branch transfers move gas through their own airways before outflow mixes at the junction. Inflow carries junction gas in the opposite direction, including during redistribution between regions.

Each airway can include an ordered packet segment and a proximal mixed volume. For a mixed volume `Vm` exposed to a displacement `dV` at mean incoming concentration `Cin`, the new concentration is `Cin + (Cold − Cin) × exp(−dV/Vm)`. The outgoing tracer mass is incoming mass plus the change in stored mass from before to after. The same calculation tracks the fraction of gas exhaled on the current breath. The proximal signal therefore depends on gas displacement, regional emptying and CO₂ composition throughout expiration.

## Circulation, oxygenation and arterial blood gases

[cardiovascular.ts](../src/engine/cardiovascular.ts) uses accepted respiratory state to calculate vascular pressures, blood flows and regional perfusion. The coupled gas model in [bloodGas.ts](../src/engine/bloodGas.ts) uses those blood transfers. The CO₂-only tracer uses its own fixed exchange weights.

### Blood circuit, perfusion and arterial line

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

The optional initial systemic venous deficit changes one blood inventory before the prehistory replay. With configured deficit `Dveno`, seed `Bsv = Bsv,reference − Dveno`, with `0 ≤ Dveno < Bsv,reference`. Derive pump references from the original balanced pressures. During simulation, the same five paired transfers conserve the resulting total blood volume.

#### Regional perfusion

For baseline perfusion weight `wᵢ`, `g0ᵢ = wᵢ / (1.8 Σwᵢ)` in L/min/mmHg. Use the existing fraction-dependent recoil reference `Grec,ᵢ` and anatomical gas volume `Gᵢ`.

```text
sᵢ = min(2, max(0, (Gᵢ − Grec,ᵢ)/(Gbase,ᵢ fᵢ) − 0.20) / 0.30)
gᵢ = g0ᵢ / [1 + 2.2(1 − fᵢ)² + 3 sᵢ²]
Qlung,ᵢ = gᵢ max(0, Ppa − Pla)
PVR = 1 / Σᵢ gᵢ
```

An isolated gas pathway leaves its blood conductance defined. The vascular factors represent lumped effects of low aeration and excessive regional stretch. The model uses fixed systemic resistances, fixed heart rate and no reflexes, pulsatile blood transfer, oxygen feedback or hypoxic vasoconstriction.

#### Arterial line and trend sampling

The pulse is a display reconstruction around the beat-averaged pressure. For phase `φ = (HR × t / 60) mod 1`, the shape is `b(φ) = sin²(πφ/0.30)` before phase 0.15. For the remainder, set `x = (φ − 0.15)/0.85` and `b = (exp(−4x) − exp(−4))/(1 − exp(−4))`. Precompute 128 phase points once and interpolate linearly across them, including across the wrap. Use `A = (QLV/HR)/Csa` and display `max(0, MAP + A[b − mean(b)])`. Systolic and diastolic readouts use the same reconstruction at the peak and trough. The 50 Hz arterial trace retains 10 seconds and the 1 Hz MAP and output trends retain up to 180 seconds. The reconstructed pulse drives no blood transfers or outcome rules.

### Oxygen and CO₂ exchange in blood

- Alveolar, conducting-airway and circuit gas use the existing signed accepted volume transfers and two pressure-volume tracers. The dry gas-pressure budget is `760 − 47 = 713 mmHg` at sea level and 37 °C. Oxygen in fresh source and makeup gas enters at `713 × FiO₂/100` mmHg, with FiO₂ entered in percent. CO₂ in fresh gas is zero. Circuit and ordered dead-space mixing use actual accepted transfers. Equipment fault presets are disabled for coupled gas exchange.
- Gas tracer amount is represented by `Mgas = Pgas × Vgas` in mmHg·L. The conversion is `ΔMgas = 0.863 × Δm`, where `Δm` is mL of standardized gas. Mechanical volumes remain the fixed-volume mixing geometry for each accepted interval. Untracked inert gas is the remaining dry gas pressure. Exchange enforces a joint O₂ + CO₂ ceiling of 713 mmHg and keeps both tracked gases nonnegative. Changes in total gas volume from non-equimolar exchange are omitted. Both tracked species have separate conserved ledgers.
- The initial O₂ gas pressures are seeded at `clamp(713 × FiO₂/100 − 55, 0, 713 − PCO₂,seed)`. Reset seeds systemic arterial and pulmonary venous blood at 80/40 mmHg O₂/CO₂, and the other blood reservoirs at 40/46 mmHg. The first few minutes show wash-in and blood redistribution from these initial conditions.

#### Exchange and metabolism

Blood content curves use mL gas/L blood. For oxygen, `SaO₂(P) = (P³ + 150P)/(P³ + 150P + 23400)` as a fraction. Oxygen content is `Coxygen(P) = 13.4 × Hb[g/dL] × SaO₂(P) + 0.031 × P`, where the last term is dissolved oxygen. In mL O₂/dL blood the same equation has coefficients 1.34 and 0.0031.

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

### ABGs, oximetry and estimated V/Q

- ABGs use the systemic arterial blood reservoir. Divide each gas amount by arterial blood volume and invert the corresponding content curve. Compute SaO₂ and the acute buffer fields from those pressures. The P/F ratio is `PaO₂ /(FiO₂/100)`. Oxygen delivery is `left-heart output × arterial O₂ content` in mL/min. The sample is immutable and includes active FiO₂, active PEEP, and simulation time.
- SpO₂ follows SaO₂ with `SpO₂,new = SaO₂ + (SpO₂,old − SaO₂) exp(−Δt/2)`. At accepted left-heart flow below 0.1 L/min the monitor shows no signal. Its standalone plot retains a 120 s display window sampled at 1 Hz. EtCO₂ still samples the airway through the same CO₂ transport used for the coupled ABG.
- For the regional teaching display, estimate alveolar volume by subtracting one configured shared dead-space volume from total positive inspired branch volume, with a floor at zero. Allocate that remainder by inspired shares. Convert ventilation, perfusion and bypass volume totals to L/min over the same completed breath. Estimated V/Q divides these paired ventilation and perfusion rates. This estimate does not drive blood gas exchange.

The ABG list beneath Draw ABG reopens earlier timestamped samples from the current run.

## Measurements, waveforms and alarms

[measurements.ts](../src/engine/measurements.ts) derives respiratory measurements from accepted state and sampled maneuvers. [waveformGenerator.ts](../src/engine/waveformGenerator.ts) and [ventilatorLoopRecorder.ts](../src/engine/ventilatorLoopRecorder.ts) preserve synchronized samples.

### Pressure holds and tidal measurements

- Record `Pplat,hold = Paw(t_insp_release)` and `PEEPtotal,hold = Paw(t_exp_release)` with the patient volumes at those times. For two compatible holds in one breath, `ΔP = Pplat,hold − PEEPtotal,hold` and `Cstat = (ΣVᵢ,insp_release − ΣVᵢ,exp_release)/ΔP` for positive `ΔP` and a valid volume increment. The paired calculation leaves the conventional delivered and expired VT measurements intact. An incomplete pair can show a flagged `ΔP` but supplies no Cstat.
- Hold validity depends on the sensor connection and leak path, patency throughout the hold, the spread of proximal and regional pressures, residual connector and regional flows, and ongoing recoil or stress relaxation. With compliant storage the residual flow screening uses `qres = max(|Qconnector|, maxᵢ|qᵢ|)` and the limits `qres > 0.5/60 L/s` or `qres/Ccirc > 0.1 cmH₂O/s`. The latter is a screen for residual flow, with actual proximal pressure change screened separately. Check `|ΔPaw|/Δt`, `|Plung(Vnew,fnew) − Plung(Vnew,fold)|/Δt`, and `|Pve,ᵢ|/τve,ᵢ` against 0.1 cmH₂O/s in the thoracic model.

A manual hold stops source, valve and makeup delivery for up to ten seconds or until release. Internal gas redistribution and tissue relaxation can continue, and any unsealed fault path remains open. Patient effort can invalidate the passive reading. The PSV toolbar explains why holds are unsuitable during spontaneous breathing.

| Measurement | Calculation |
| --- | --- |
| PIP and peak inspiratory flow | Maxima of accepted samples during inspiration |
| Net delivered and expired lung VT | `Σ(V_EI,ᵢ − V_start,ᵢ)` and `Σ(V_open_expiration_start,ᵢ − V_EE,ᵢ)` |
| Connector inspired and expired VT | Sum positive inspiratory and negative expiratory connector transfers, taking the magnitude for expired VT |
| Expired minute ventilation | `60 × VTe / actual breath duration` |
| Delivered minus expired VT | `VT − VTe` for the recorded volume context |
| Hold AutoPEEP | `max(0, PEEPtotal,hold − Pset)` |
| Dynamic compliance | `VTe/(PIP − Pset)` with a positive pressure denominator |
| Square-flow single-compartment resistance | `(PIP − Pplat)/Qpeak` with a suitable hold and positive inspiratory flow |
| Predicted body weight | `B + 0.91 × (height_cm − 152.4)` kg, with `B = 50` or `45.5` for the male or female reference |
| Delivered VT indexed to PBW | `1000 × VT[L]/PBW[kg]` in mL/kg |

### Waveforms and loops

For a patent connected region, the pressure breakdown is `Paw = (Paw − Ptrach) + (Ptrach − Palv,ᵢ) + Ppl,ᵢ + Plung,ᵢ + Pve,ᵢ`. The first two terms are the common tube drop and regional airway drop. The optional `PLᵢ = Plung,ᵢ + Pve,ᵢ` trace combines recoil and tissue stress. With an isolated region, the tracheal-to-alveolar difference is shown as a pressure difference across a closed airway and flow stays zero.

- The engine accumulates elapsed wall time while running and consumes steps of `1/100 s`. Regular timestamps are `t = sample_index/100`. Each step can be split into segments of `min(step_time_remaining, phase_duration − phase_elapsed)`. Phase elapsed time and the event clock increase by segment duration. Pause freezes these clocks and all model updates.
- Exact phase-boundary samples use `max(last_sample_time, min(step_end, event_time))`. Events within `10⁻⁹ s` of step end are recorded at step end. The time-series waveform buffer removes points earlier than `latest_sample_time − 10 s`, retaining at least one point per series. The CO₂ trend takes a sample after about one second has elapsed since the last trend sample and retains a rolling 300-second history.
- The engine uses `10⁻¹⁰` for phase and fixed-step rounding, and `10⁻⁹` for applicable safety, completion, and event comparisons. These are numerical tolerances separate from scenario-specific measurement tolerances.

Clinical loops pair simultaneous proximal pressure, signed measured flow and breath-relative volume. If connector sensing is enabled, clinical volume is its signed flow integral. Otherwise subtract the lung volume at breath start. Plot `(1000 V, 60 Q)` for flow–volume and `(Paw, 1000 V)` for pressure–volume. Educational mode can use signed distending volume `ΣVᵢ` and overlay regional flow and pressures. Consecutive transition samples can share a timestamp. Each breath retains its own natural end-to-start difference and shows its own path. Previous and frozen breath references are separate layers. A phase arrow follows `atan2(Δy, Δx) × 180/π` in screen coordinates. For an ideal full ramp, `Q = Qpeak sqrt(ΔV/Vrise)` on the rise with `Vrise = Qpeak Tr/2`, then `Q = Qpeak sqrt(1 − (ΔV − Vrise)/(VT − Vrise))`.

### Equipment alarms

- Equipment alarms use measured conditions. Defaults include peak pressure less than set PEEP + 5 cmH₂O, expired VT above 650 mL, an inspired/expired imbalance or circuit balance residual above 120 mL, and end-expiratory pressure above set PEEP + the pressure tolerance. A peak below set PEEP + 7 cmH₂O together with less than 60 mL returned gas suggests disconnection. The adjustable high EtCO₂ alarm defaults to 60 mmHg and immediately compares the latest valid EtCO₂ at display precision (0.1 mmHg) with the set limit.  A missing valid sample has its own equipment alarm. These reports are independent of patient outcome rules. Developer rules can set activation and clearing thresholds, delays and priority for the other measured alarms. Active duration is time since activation.
- Adjustable low/high defaults are 25/60 mmHg for EtCO₂, 65/110 mmHg for MAP, 90/100% for SpO₂, and 240/650 mL for expired VT. EtCO₂ compares the latest valid end-tidal sample, MAP compares modelled mean arterial pressure, SpO₂ compares the simulated pulse-oximeter signal, and expired VT compares the measured breath return. High alarms use a value strictly above the limit and low alarms use a value strictly below it. Missing signals cannot trigger a high or low reading alarm. Each pair is available where the model supplies its measurement.
- Possible ETT obstruction defaults to urgent, as do possible disconnection and the inspiratory pressure cutoff. At the end of each breath, the obstruction signal is `max(0, inspired VT, expired VT)` if `PIP − set PEEP ≥ 7 cmH₂O` and any of these apply: the cutoff acted during that breath, `PIP − set PEEP ≥ 20 cmH₂O`, or in pressure control `PIP − set PEEP ≥ target pressure above PEEP − pressure tolerance`. Otherwise the signal is `+∞`. The default alarm activates when this signal is below 120 mL for the configured equipment alarm delay. These are simulator detection thresholds.

The alarm panel places urgent events first. A cleared tile remains visible for five seconds of wall time. The pressure card uses yellow for high proximal pressure and red for cutoff, with recent pressure events retained briefly in simulation time. Capnography highlights only while the displayed valid EtCO₂ is above its limit. Acknowledgement records that the learner saw an alarm. Equipment alarms and assessment timers are independent.

## Forecasts and assessed outcomes

[regionalForecast.ts](../src/engine/regionalForecast.ts) coordinates copied-state prediction. A browser worker runs the same calculation off the UI thread. A result can be superseded when input changes. The live model and the safety timers keep advancing.

The mechanics forecast replays equivalent breaths with a default 10 ms outer step and 10⁻⁹ L volume convergence tolerance. It compares pressure, tissue stress, circuit and actuator state, recruitment, and patency exposure clocks. Fractions must agree within 10⁻⁸ and clocks within 10 µs, with matching ordered patency events within 20 µs. The gas forecast replays accepted mechanics transfers on copies of the regional, systemic, circuit and ordered airway states for up to 3,600 simulated seconds by default. The forecast value for asthma scoring is the maximum systemic CO₂ over the converged breath.

For two ordered airway profiles, use `Σoverlaps ΔV × |Cnew − Cold| / Vairway` for the volume-weighted distance, independent of packet boundaries. This and the systemic pressure checks use a default 0.001 mmHg tolerance.

Mechanical convergence compares both continuous states and the ordered patency events. If recruitment continues to drift, require at least one slow recruitment time constant `τslow = max(τopen, τclose)` of simulated time and `|Δf|/[−expm1(−Tcycle/τslow)] ≤ 10⁻⁶`, in addition to the fraction and state tolerances above. This single-exponential screening estimate is conditional on observed drift and does not prove convergence of a nonlinear hybrid mechanical system.

For the fixed accepted mechanical replay write the tracer cycle as `x_next = A x + b` in concentrations. The vector contains systemic, regional, circuit, and the complete ordered shared airway profile. The positive mixing and exchange map has nonnegative weights and includes clean inflow. Applying eight cycles of the production-free map to a uniform 1 mmHg perturbation estimates `ρ = ||A⁸||∞` from the largest retained concentration. The calculation adds `10⁻¹⁰` to the measured norm. For `ρ < 1`, use the bound `||x − x_periodic||∞ ≤ 8δ/(1 − ρ)`, where `δ = ||x_next − x||∞`. Evaluate the pointwise airway norm on overlapping ordered packets. Use the existing 0.001 mmHg peak, endpoint and volume-weighted L¹ profile tests as well. A thoracic forecast earns convergence when the bound is at most 0.25 mmHg. Undefined contraction, nonperiodic mechanics or exhausted replay budget leave the forecast unavailable. An unavailable forecast blocks verified completion and does not itself trigger physiological failure.

### Severe Asthma

The assessed case has two fully recruited lung regions, 60 kg PBW, 420 mL commanded VT, 14/min, full ramp at 60 L/min with a 50 ms rise, and PEEP 3 cmH₂O. The matching mechanics checkpoint comes from the periodic solver. Gas begins at 55 mmHg in the systemic and regional pools. The case uses 0.16 L of conducting-airway dead space split between the branches (45%) and the common airway (55%). Each airway has a mixed volume equal to 45% of its capacity. CO₂ production is 190 mL/min, total exchange conductance is 24 L/min and systemic distribution volume is 10 L.

Compare equivalent end-expiratory samples. Failure uses `A = PEEPtotal,model − Pset,current`. A value strictly above 5 cmH₂O accrues unsafe exposure after the 60 s assessment period and outside eligible recovery. For a segment ending at time `t`, `drec = min(Δt, max(0, recovery budget − used time))` in recovery and zero otherwise. Count `min(Δt − drec, max(0, t − 60))` toward the 30 s limit while excessive. The shared 36 s recovery budget uses forecasts and measured trajectory. First confirmed improvement needs a 0.25 cmH₂O drop within the 0.1 cmH₂O measurement tolerance. Subsequent confirmation compares against the last confirmed end-expiratory sample and requires a drop greater than the tolerance. An acceptable sample clears the exposure and budget. Regional trapping and overdistension are teaching diagnostics. A separate relaxed plateau rule is active at 30 cmH₂O.

Systemic CO₂ warns above 70 mmHg, fails after 60 s above 90 mmHg or after 15 s above 110 mmHg, and has an independent absent-ventilation failure after 30 s. Only the sustained timer can exclude time protected by its 30 s recovery budget. CO₂ recovery tests for a lower forecast below the sustained threshold, at least a 0.2 mmHg projected decline and subsequent measured improvement. First confirmation can take two valid expirations. Critical exposure and the absent-ventilation clock continue independently, with the intact-hold exception described above.

Completion needs at least 15 s of consecutive qualifying breaths. Delivered VT must be 4–8 mL/kg PBW. Observed and forecast AutoPEEP must be at or below 5 cmH₂O against both active and initial PEEP references, with a forecast plateau below 30 cmH₂O. Observed peak and projected systemic CO₂ must be at or below 85 mmHg. Observed effective alveolar ventilation must reach `0.863 × VCO₂[mL/min]/85 ≈ 1.93 L/min`. The first qualifying breath starts the observation and later qualifying breaths add their actual duration. A missed objective or a settings change resets observation. Unknown forecasts block completion.

The debrief checks `PIP − Pset > 30 cmH₂O` using the set PEEP on each breath. Each pressure-relevant settings period tracks a valid plateau, an incomplete attempt or high peak pressure without an attempt.

### Haemodynamic Deterioration

The case uses a 0.30 L initial systemic venous volume deficit and a chest wall compliance of 0.045 L/cmH₂O. The existing circuit, perfusion and coupled gas equations apply. The checkpoint contains 40 breaths of prehistory at PEEP 5 cmH₂O. The normal settings path applies PEEP 19 cmH₂O on case entry, while circuit and patient inventories evolve continuously. Systemic venous return follows `max(0, Psv − Pra) / Rvenous`. Rising pleural pressure increases the gauge pressure at the right atrium for a fixed right atrial volume. The subsequent changes in right-heart output, pulmonary blood flow and left-heart output follow the conserved blood transfers.

Severe low perfusion is `MAP < 52 mmHg` and `CO < 0.70 × CO_baseline`. The first 30 simulated seconds are an assessment window. While both conditions are true, add `max(0, min(Δt, t − 30))` to the severe exposure clock for an accepted interval ending at time `t`. Reset that clock as soon as either condition clears. The case ends after 16 continuous seconds of eligible exposure. The adjustable MAP alarm, proximal pressure cutoff and separate relaxed plateau safeguard remain active during the assessment window.

After a bedside patient check and ICU team call, accrue stability on completed breaths without cutoff or pending delivery settings. Each qualifying interval requires `MAP ≥ 65 mmHg`, `CO ≥ 0.90 × CO_baseline`, `SpO₂ ≥ 92%` and arterial `pH ≥ 7.25`. Each qualifying breath needs delivered VT of at least 0.26 L and expired minute ventilation of at least 4 L/min. Manual holds add no stability time. A missed target or applied ventilation change resets stability. Thirty credited seconds complete the case. The debrief timestamps escalation and aligns applied PEEP, pleural pressure, venous return, output and MAP.

### ARDS Following Pneumonia

The case combines regional recruitment and stiffening, circulation, and coupled O₂ and CO₂ exchange. Reset loads a checkpoint from 180 simulated seconds of prehistory. Export divides the shared airway into equal-volume cells, transferring overlapping amounts at their original concentrations to conserve gas and tracer.

- Protective volume uses `VT/PBW = 1000 × measured patient VT[L] / PBW[kg]`. Verify 4–7 mL/kg and a valid measured plateau at or below 30 cmH₂O after the latest applied ventilation change. Let `Pplat,model` be the patient-only relaxed communicating pressure at actual end-inspiratory volume, and `PEEPtotal,model` the same equilibrium pressure at the start of that breath, after expiration. Calculate `ΔPmodel = Pplat,model − PEEPtotal,model`. A qualifying breath requires `Pplat,model ≤ 30 cmH₂O`. A modelled driving pressure above 15 cmH₂O shows a warning. The success debrief gives the peak and final modelled values. Driving pressure does not have a failure timer. The 40 cmH₂O immediate backstop uses `Pplat,model`. Visible plateau, total PEEP and driving pressure remain hold measurements.
- Qualifying non-hold segments require valid SpO₂ ≥90%, MAP ≥65 mmHg, and arterial pH ≥7.25. Credit the segment time on completion of a protective breath without pressure cutoff. Reset the credit on an out-of-range ordinary segment, unsuitable breath or applied ventilation change. Holds add zero to the clock. Completion requires 30 s plus an equilibrated inspiratory hold and a recorded ABG with pH ≥7.25 on the current settings. Adjusting only alarm thresholds does not invalidate either measurement.
- Each sustained failure timer is independent. For an accepted interval ending at time `t`, add `max(0, min(Δt, t − 60))` while arterial saturation is below 75%, MAP is below 50 mmHg, arterial pH is below 7.10, or modelled plateau exceeds 30 cmH₂O. Use the most recent completed inspiratory pressure samples until the next end inspiration. A safe sample clears that timer. Thirty continuous seconds of violation cause failure. An edit alone does not clear pressure exposure. Alarms remain independent of this calculation.
- EtCO₂ still samples the airway. ARDS assessment uses current arterial gas and pH from the coupled model.

### Troubleshooting Ventilator Dyssynchrony

[dyssynchrony.ts](../src/engine/dyssynchrony.ts) records patient efforts and associates timed, backup and sensor-triggered breaths with effort IDs. Association tracks timing while the trigger decides from measured pressure or flow.

- To estimate flow demand in VC-A/C, take `Q_demand = max(0, Q_connector(Paw = PEEP))` using the current absolute regional volumes and thoracic pressure, tissue stress, airway patency, directional resistance and optional tube. This is an instantaneous reference with proximal pressure clamped to set PEEP. It adds no volume or pressure terms to the live solve. With active effort and a connected sensor, `shortfall = Q_demand − Q_measured`. A shortfall of at least 5 L/min for 0.10 s marks a sustained mismatch. These thresholds define the diagnostic flag. The displayed pressure scoop comes from the live patient effort and flow-limited delivery.
- Double triggering requires two consecutive sensor-triggered inspirations within the same effort and an open expiratory gap `0 < t_second − t_first_expiration ≤ 0.5 s`. Holds disqualify the attempt from pairing. Retained volume is `ΣV(second trigger) − ΣV(first trigger)`. Pair excursion is `max(ΣV(t)) − ΣV(first trigger)` from the first trigger through the end of the second inspiration. The sandbox volume waveform uses a fixed passive reference at initial set PEEP, so the trace retains volume between breaths. Connector flow and anatomical lung volume remain independent when a leak is present.
- An effort that overlaps expiratory detector observations and ends without a breath associated during that effort is classified as ineffective. Samples above threshold during a confirmation attempt that ends before acceptance are reported as too brief. Signals that only exceed threshold during detector re-arming are reported as re-arming. Otherwise the signal stayed below threshold. Unavailable sensors alone, intentional holds, and intervals without effort cannot generate missed-effort events.

The assessment has four required encounters. The first three use the existing flow-starvation, double-triggering and ineffective-triggering mechanics. Bed 4 uses the existing cardiac pressure oscillator alongside genuine patient effort. Pattern identification and waveform evidence are scored separately from the physiological response. Cardiac breaths retain their origin even if an unrelated muscle effort starts while they are being delivered.

Let `s_j` be the simulated onset time of patient effort `j`. Verification uses three complete consecutive intervals `[s_j, s_(j+3))` after the final settings are active. It requires exactly one sensor-triggered assisted breath per effort. Timed or backup breaths and sensor triggers without a patient effort are counted separately. A sustained flow shortfall, extra assistance on the same effort, a pressure cutoff, or a breath volume outside the case bounds blocks verification.

The case uses delivered lung volume between 0.24 and 0.48 L and estimated inspired minute ventilation of at least 3 L/min. If `V_T,b` is delivered lung volume at end inspiration for breath `b`, estimated inspired ventilation is `60 × Σ V_T,b / (s_(j+3) − s_j)` in L/min. The sum includes breaths started in the window whose inspirations finish by its end. Settings that affect delivery restart the observation window. The severe pressure backstop remains active.

Sandbox scoring is disabled. The selected physiology, traces and equipment alarms continue to run.

## Analytical limits and regression models

Reduced configurations remain useful for testing the coupled solver. With an imposed net flow and all linear branches, the storage-free junction is `Paw = (Qtotal + ΣPalv,ᵢ/Rᵢ)/Σ(1/Rᵢ)`. A finite expiratory circuit adds the root `Paw − Pset + Rc Σqᵢ = 0`. With one linear compartment and a series circuit, `τ = C(Rexp + Rc)`, `X(t) = X(0)e^(−t/τ)`, `Q = −X/τ`, and `Paw = Pset − Rc Q`. From passive equilibrium an ideal pressure step produces `Q = (Pcontrol/Rinsp)e^(−t/(Rinsp C))` and `ΔV = C Pcontrol [1 − e^(−t/(Rinsp C))]`.

[respiratoryMechanics.ts](../src/engine/respiratoryMechanics.ts) uses `Palv = Pset + V/C` and `Paw = Palv + Rinsp Q` for the linear single-compartment model. During inspiration `V(x) = Vstart + Qpeak Ti F(x)`. Peak pressure occurs at fraction 1 for square flow, `max(0, 1 − Rinsp C/Ti)` for full ramp, `clamp(2 − Rinsp C/Ti, 0, 1)` for half ramp, and `1 − atan2(π Rinsp C, Ti)/π` for sine. With a finite rise, use `Tcore` in the peak formula and map core fraction `y` to `Tr/Ti + (1 − Tr/Ti)y`. Zero-flow holds are isovolumetric in this reduced case.

Here `V` is the single compartment volume relative to the passive equilibrium at set PEEP.

- `τexp = Rexp × C`. When the scenario provides one resistance, `Rexp = Rinsp`.
- `V_end = V_start × exp(−Δt/τexp)` for each passive expiratory segment. At the resulting volume, `Qexp = −V_end/τexp`. During open expiration, the airway trace is `Paw = Pset`. The mechanics helper computes the equivalent `Paw = Palv + Rexp × Qexp = Pset`.
- End-expiratory recurrence at constant settings: `V_EE,next = (V_EE,previous + VT) × exp(−Te/τexp)`. The periodic solution is `V_EE,steady = VT/expm1(Te/τexp)`, where `expm1(z) = exp(z) − 1`. Regression configurations can use this solution for initialization and forecasts. Severe Asthma computes its periodic state with the coupled solver above.
- `AutoPEEP = max(0, V_EE)/C`. The live internal value uses current volume during expiration and expiratory hold and breath-start volume otherwise. Trend and safety comparisons use values at the end of expiration.
- At a PEEP change, `V_new = V_old − C × (Pset,new − Pset,old)`. This preserves `V + C × Pset`. With initial PEEP `Pref`, the safety and forecast comparison uses `AutoPEEP_ref(V) = max(0, V + C × (Pset − Pref))/C`.

### Single-compartment tracer

Let `D` denote effective dead space in L, `M` CO₂ production in mL/min, `W` effective CO₂ distribution volume in L, and `P` modelled alveolar CO₂ in mmHg.

- Forecast alveolar ventilation: `VA_forecast = max(0, VT − D) × RR` in L/min. Forecast equilibrium: `P_eq = 0.863 × M/VA_forecast`. Zero ventilation or a nonfinite quotient produces an unavailable forecast. The ventilation needed at a target pressure is `VA_required = 0.863 × M/P_target`.
- For cumulative expired volume `E = V_EI − V`, effective expired volume is `A(E) = max(0, E − D)`. An expiratory segment contributes `ΔA = A(E_end) − A(E_previous)` when `E` increases, and zero otherwise. The completed breath measurement is `VA_observed = 60 × A(E_end)/(t_breath_end − t_breath_start)`, including hold time. A zero duration yields zero observed ventilation.
- With time in minutes and mean ventilation over the interval, `dP/dt = (0.863 × M − VA × P)/W`, where `VA = 60 × ΔA/Δt_seconds`. The engine advances analytically with `s = 0.863 × M × Δt_seconds/(60 × W)` and `u = ΔA/W`. When `u = 0`, `P_new = P_old + s`. Otherwise, `P_new = P_old × exp(−u) + s × [−expm1(−u)/u]`.
- The capnography sample is `P_new` when `ΔA > 0`, and zero during inspiration, dead-space washout, or no flow. At the end of expiration, `EtCO₂ = P` when `E > D + 10⁻⁹ L`; otherwise that breath has no valid EtCO₂. The breath maximum is updated as `P_max,new = max(P_max,old, P_new)`, starting with the breath-start value.

### Reduced regional integration

The storage-free solver treats a prescribed inspiratory volume increment as a mean flow over the step. For linear regions, use `R*ᵢ = Rᵢ + θΔt/C0,ᵢ`, `P* = (Qmean + ΣPalv,ᵢ/R*ᵢ)/Σ(1/R*ᵢ)`, and `ΔVᵢ = Δt(P* − Palv,ᵢ)/R*ᵢ`. The linear solver uses midpoint unless `Δt > Rᵢ C0,ᵢ` for any branch. With linear independent expiration the exact increment is `Xᵢ expm1[−Δt/(Rexp,ᵢ C0,ᵢ)]`.

For nonlinear reduced configurations, RK4 proposes the interval transfer using `a = f(V)`, `b = f(V + Δta/2)`, `c = f(V + Δtb/2)`, `d = f(V + Δtc)`, and `ΔV = Δt(a + 2b + 2c + d)/6`. Each stage reevaluates pressures and resistances. Explicit coupled expiration screens `Δt × rate ≤ 0.2` using `rate = Eᵢ/(K1ᵢ + 2K2ᵢ|qᵢ|)` when uncapped or `βᵢ Qmax,ᵢ/Gᵢ` when capped, with `Eᵢ = 1/Cᵢ`. A stiff or inadmissible stage uses a bracketed implicit update. At a prescribed common pressure, its uncapped residual is `Pel(Vnext) + K1 q + K2 q|q| − Paw` with `q = (Vnext − Vold)/Δt` and the step-start resistance. For a flow ceiling solve `Vnext − Vold + Δt Qmax(Vnext) = 0` and use the larger of the capped and uncapped volume candidates. The outer root enforces prescribed total volume change or the expiratory circuit pressure relation.
