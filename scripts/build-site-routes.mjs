import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const html = await readFile(join(dist, 'index.html'), 'utf8');
const server = await createServer({ configFile: false, appType: 'custom',
  server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } });

try {
  const { libraryPath, scenarioPath } = await server.ssrLoadModule('/src/siteRoutes.ts');
  const { assessedScenarios } = await server.ssrLoadModule('/src/suiteCatalog.ts');
  const { sandboxModels } = await server.ssrLoadModule('/src/scenarios/sandboxes.ts');
  const routes = [
    [libraryPath, 'LearnVents — ICU ventilator simulation'],
    ...assessedScenarios.map(({ id, title }) => [scenarioPath('assessed', id), title + ' — LearnVents']),
    ...sandboxModels.map(({ id, scenario }) => [scenarioPath('sandbox', id), scenario.title + ' — LearnVents Sandbox']),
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
