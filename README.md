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

The LearnVents menu has three horizontal tracks for Interactive Tutorials, Assessed Simulations and Focused Simulations.

The peak and plateau pressure tutorial asks learners to predict the effect of higher inspiratory flow, then perform and compare holds. The equipment tutorial presents two patients with different faults. Learners use the waveforms and bedside checks to choose an intervention and verify the response. Tutorial progress resumes on the same browser.

| Assessment | What the learner practises |
| --- | --- |
| Troubleshooting Ventilator Dyssynchrony | Identify waveform evidence and verify corrections across four required bedside encounters |
| Haemodynamic Deterioration | Recognise low perfusion after a PEEP increase, escalate and restore circulation while maintaining gas exchange |
| ARDS Following Pneumonia | Balance lung protection, oxygenation and perfusion, then confirm the result with an inspiratory hold and ABG |
| Severe Asthma | Reduce dynamic hyperinflation while keeping effective ventilation within the case objectives |

Sandbox models cover chest wall mechanics, regional recruitment and airway closure, circulation, low V/Q and shunt, and unscored versions of the assessments. Each sandbox briefing describes the model and offers compatible circuit, patient and equipment options. The dyssynchrony sandbox supports selected combinations of interaction patterns, including cardiac auto-triggering.

The **Sandbox** sits below the Focused Simulations track. It combines a configurable patient, live ventilator controls and holds, a ventilator display, and a separate patient monitor. Edits to the patient or circuit take effect when applied and start a fresh run using the selected ventilator settings. Ventilator settings and patient effort can be adjusted live.

The workspace includes live waveforms, pressure holds, pressure–volume and flow–volume loops, and model-specific equipment alarms. Where the scenario enables them, the workspace also shows circulation, capnography, pulse oximetry and timestamped ABGs.

## Project structure

| Location | Responsibility |
| --- | --- |
| `src/siteRoutes.ts` and `src/suiteCatalog.ts` | Site routes and cards for all three tracks |
| `src/scenarios/tutorials.ts` | Tutorial prompts, choices, simulation actions and evidence |
| `src/components/` | Homepage, scenario menus and React simulation workspace |
| `src/domain.ts` and `src/scenarios/` | Model types, scenario inputs, scripted findings and initial state |
| `src/engine/` | Deterministic simulation, controller, mechanics, gas exchange, measurements and assessment |
| `scripts/` | Static entry-page generation, checkpoint generation and targeted validation |

The [engine architecture and equations](docs/engine-equations.md) follows the engine from breath timing and circuit mechanics through gas transport, circulation, measurements, forecasts and scoring. It is the reference for quantities, units and mathematical limits.

## Routes and deployment

- `/` opens LearnCCRN.
- `/learnvents` opens the LearnVents menu.
- `/learnvents/tutorial/<tutorial-id>` opens a guided tutorial.
- `/learnvents/demonstrator` opens the Sandbox.

In the Sandbox, use **Pop out** to open patient settings, ventilator settings, ventilator waveforms or the patient monitor in a separate browser window. All panels share the same run. Use **Return to Sandbox** in a pop-out to dock it again.
- `/learnvents/assessed/<scenario-id>` and `/learnvents/sandbox/<model-id>` open fresh briefings.

Deploy `dist/` with directory indexes or an SPA fallback to support direct links and refreshes. The production build emits a directory index for each known route and a fallback `404.html`.

## Reproduce model assets and validation

The homepage replays a captured ARDS breath without advancing a live model. Regenerate its asset with `node scripts/capture-home-waveform.mjs`. Initial state generation uses `node scripts/asthma-checkpoint.mjs` for Severe Asthma, `node scripts/sprint12-prehistory.mjs` for ARDS, and `node scripts/sprint12-prehistory.mjs preload` for Haemodynamic Deterioration. Run the matching generator after changing its model inputs. The production build checks that the ARDS and haemodynamic prehistory fingerprints still match their current configuration.

The automated suite covers analytical limits, regional mechanics, gas and blood conservation, sensors, equipment faults, holds, alarms, patient triggering, scenario outcomes and routes. To check catalogue scrolling, tutorial resumption and briefing keyboard focus in Chromium, build the site, set `LEARNVENTS_CHROME` to the browser executable and run `npm run test:browser`. The validation scripts `sprint12-validation.mjs`, `sprint13-validation.mjs` and `sprint14-validation.mjs` in `scripts/` replay the ARDS assessment and benchmark spontaneous breathing and dyssynchrony presets.
