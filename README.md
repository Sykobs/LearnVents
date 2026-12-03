# LearnCCRN

LearnCCRN is an educational site for bedside nurses. **LearnVents** is the interactive ICU ventilator simulation suite. **LearnPacing** is a coming-soon homepage preview.

## Run locally

Use Node.js 22.13 or later with npm. From the project root:

```sh
npm ci
npm run dev
```

Use the address printed by Vite. Run `npm test` for the Vitest suite, `npm run build` for the production build, and `npm run preview` to check the built site locally.

## LearnVents

The menu has four assessed simulations in ascending difficulty order.

| Assessment | What the learner practises |
| --- | --- |
| Troubleshooting Ventilator Dyssynchrony | Identify waveform evidence and verify corrections across four required bedside encounters |
| Haemodynamic Deterioration | Recognise low perfusion after a PEEP increase, escalate and restore circulation while maintaining gas exchange |
| ARDS Following Pneumonia | Balance lung protection, oxygenation and perfusion, then confirm the result with an inspiratory hold and ABG |
| Severe Asthma | Reduce dynamic hyperinflation while keeping effective ventilation within the case objectives |

Sandbox models cover chest wall mechanics, regional recruitment and airway closure, circulation, low V/Q and shunt, and unscored versions of the assessments. Each sandbox briefing describes the model and offers compatible circuit, patient and equipment options. The dyssynchrony sandbox supports selected combinations of interaction patterns, including cardiac auto-triggering.

The workspace includes live waveforms, pressure holds, pressure–volume and flow–volume loops, and model-specific equipment alarms. Where the scenario enables them, the workspace also shows circulation, capnography, pulse oximetry and timestamped ABGs.

## Project structure

| Location | Responsibility |
| --- | --- |
| `src/siteRoutes.ts` and `src/suiteCatalog.ts` | Site routes and assessed case order |
| `src/components/` | Homepage, scenario menus and React simulation workspace |
| `src/domain.ts` and `src/scenarios/` | Model types, scenario inputs, scripted findings and initial state |
| `src/engine/` | Deterministic simulation, controller, mechanics, gas exchange, measurements and assessment |
| `scripts/` | Static entry-page generation, checkpoint generation and targeted validation |

The [engine architecture and equations](docs/engine-equations.md) follows the engine from breath timing and circuit mechanics through gas transport, circulation, measurements, forecasts and scoring. It is the reference for quantities, units and mathematical limits.

## Routes and deployment

- `/` opens LearnCCRN.
- `/learnvents` opens the LearnVents menu.
- `/learnvents/assessed/<scenario-id>` and `/learnvents/sandbox/<model-id>` open fresh briefings.

Deploy `dist/` with directory indexes or an SPA fallback to support direct links and refreshes. The production build emits a directory index for each known route and a fallback `404.html`.

## Reproduce model assets and validation

The homepage replays a captured ARDS breath without advancing a live model. Regenerate its asset with `node scripts/capture-home-waveform.mjs`. Initial state generation uses `node scripts/asthma-checkpoint.mjs` for Severe Asthma, `node scripts/sprint12-prehistory.mjs` for ARDS, and `node scripts/sprint12-prehistory.mjs preload` for Haemodynamic Deterioration. Run the matching generator after changing its model inputs.

The automated suite covers analytical limits, regional mechanics, gas and blood conservation, sensors, equipment faults, holds, alarms, patient triggering, scenario outcomes and routes. The validation scripts `sprint12-validation.mjs`, `sprint13-validation.mjs` and `sprint14-validation.mjs` in `scripts/` replay the ARDS assessment and benchmark spontaneous breathing and dyssynchrony presets.
