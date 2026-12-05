import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { prehistoryFingerprint } from './prehistory-fingerprint.mjs';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const html = await readFile(join(dist, 'index.html'), 'utf8');
const server = await createServer({ configFile: false, appType: 'custom',
  server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } });

try {
  const { tourPath, demonstratorPath, libraryPath, scenarioPath } = await server.ssrLoadModule('/src/siteRoutes.ts');
  const { catalogueSections, assessedCards, sandboxCards, tutorialCards, demonstratorCard } = await server.ssrLoadModule('/src/suiteCatalog.ts');
  const { assessedCases } = await server.ssrLoadModule('/src/scenarios/assessedCases.ts');
  const { sandboxModels } = await server.ssrLoadModule('/src/scenarios/sandboxes.ts');
  const { dyssynchronyEncounters } = await server.ssrLoadModule('/src/scenarios/dyssynchronyAssessment.ts');
  const { tutorials } = await server.ssrLoadModule('/src/scenarios/tutorials.ts');
  const { createDemonstrator, demonstratorPreset, demonstratorPresets } = await server.ssrLoadModule('/src/scenarios/demonstrator.ts');
  const { SimulationEngine } = await server.ssrLoadModule('/src/engine/simulationEngine.ts');
  const assertIds = (cards, actual) => {
    const ids = cards.map(({ id }) => id);
    if (actual.length !== ids.length || new Set(ids).size !== ids.length ||
        ids.some((id) => !/^[a-zA-Z][a-zA-Z0-9-]*$/.test(id) || !actual.includes(id))) {
      throw new Error('LearnVents catalogue IDs must be unique and match the available content.');
    }
  };
  assertIds(assessedCards, Object.keys(assessedCases));
  assertIds(sandboxCards, sandboxModels.map(({ id }) => id));
  assertIds(tutorialCards, Object.keys(tutorials));
  for (const { id } of assessedCards) {
    const scenario = await assessedCases[id]();
    if (scenario.id !== id) throw new Error('The assessment loader returned the wrong scenario for ' + id + '.');
    if (scenario.regionalInitialState && prehistoryFingerprint(scenario) !== scenario.regionalInitialState.fingerprint) {
      throw new Error(id + ' prehistory is stale. Run its checkpoint generator before building.');
    }
    new SimulationEngine(scenario);
  }
  for (const { scenario } of dyssynchronyEncounters.slice(1)) new SimulationEngine(scenario);
  for (const { scenario, presets } of sandboxModels) {
    new SimulationEngine(scenario, true);
    for (const preset of presets ?? []) new SimulationEngine(preset.scenario, true);
  }
  for (const tutorial of Object.values(tutorials)) {
    for (const { id } of tutorial.variants) tutorial.start(id);
  }
  for (const { id } of demonstratorPresets) createDemonstrator(demonstratorPreset(id));
  const routes = [
    [tourPath, 'Simulator tour - LearnVents'],
    [libraryPath, 'LearnVents — ICU ventilator simulation'],
    [demonstratorPath, demonstratorCard.title + ' - LearnVents'],
    ...catalogueSections.flatMap(({ suite, cards }) => cards.map(({ id, title }) => [scenarioPath(suite, id), title + ' - LearnVents'])),
  ];
  for (const [route, title] of routes) {
    const directory = join(dist, route.slice(1));
    await mkdir(directory, { recursive: true });
    const escapedTitle = title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    await writeFile(join(directory, 'index.html'), html.replace(/<title>.*?<\/title>/, () => '<title>' + escapedTitle + '</title>'));
  }
  await writeFile(join(dist, '404.html'), html);
  console.log('Prepared ' + routes.length + ' LearnVents entry pages.');
} finally {
  await server.close();
}
