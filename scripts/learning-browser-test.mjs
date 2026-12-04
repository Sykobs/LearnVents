import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { preview } from 'vite';

const chrome = process.env.LEARNVENTS_CHROME;
if (!chrome) throw new Error('Set LEARNVENTS_CHROME to the path to a Chromium browser.');
const chromeArgs = JSON.parse(process.env.LEARNVENTS_CHROME_ARGS ?? '[]');
if (!Array.isArray(chromeArgs) || chromeArgs.some((argument) => typeof argument !== 'string')) {
  throw new Error('LEARNVENTS_CHROME_ARGS must be a JSON array of browser arguments.');
}
const temp = resolve(tmpdir());
const profile = await mkdtemp(join(temp, 'learnvents-browser-'));
const server = await preview({ configFile: false, logLevel: 'silent', preview: { host: '127.0.0.1', port: 0 } });
const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
const browser = spawn(chrome, [
  '--headless', '--no-first-run', '--no-proxy-server', '--disable-extensions', '--disable-gpu',
  '--disable-background-networking', '--no-default-browser-check', '--remote-debugging-port=0',
  ...chromeArgs, '--user-data-dir=' + profile, 'about:blank',
], { stdio: 'ignore', windowsHide: true });
let socket;
let launchError;
browser.once('error', (error) => { launchError = error; });

async function until(check, message, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await wait(100);
  }
  throw new Error(message);
}

try {
  const port = await until(async () => {
    if (launchError) throw launchError;
    try { return (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\s/)[0]; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }, 'Chromium did not start.');
  const target = await fetch('http://127.0.0.1:' + port + '/json/new?' + encodeURIComponent(origin + '/learnvents'),
    { method: 'PUT', signal: AbortSignal.timeout(5000) });
  const { webSocketDebuggerUrl } = await target.json();
  socket = new WebSocket(webSocketDebuggerUrl);
  let sequence = 0;
  const pending = new Map();
  await Promise.race([
    new Promise((done, reject) => { socket.onopen = done; socket.onerror = reject; }),
    wait(5000, undefined, { ref: false }).then(() => { throw new Error('Could not connect to Chromium.'); }),
  ]);
  socket.onmessage = ({ data }) => {
    const response = JSON.parse(data);
    pending.get(response.id)?.(response);
  };
  const command = (method, params = {}) => new Promise((done, reject) => {
    const id = ++sequence;
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error('Timed out in ' + method)); }, 8000);
    pending.set(id, (response) => {
      clearTimeout(timeout);
      pending.delete(id);
      if (response.error) reject(new Error(response.error.message));
      else done(response.result);
    });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await command('Runtime.evaluate', { expression, returnByValue: true })
      .catch((error) => { throw new Error(error.message + ' while evaluating ' + expression, { cause: error }); });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  const waitFor = (expression) => until(() => evaluate('Boolean(' + expression + ')'), 'Missing ' + expression);
  const click = async (text) => {
    const button = "[...document.querySelectorAll('button')].find(node => node.textContent.trim().includes(" + JSON.stringify(text) + "))";
    await waitFor(button + ' && !' + button + '.disabled');
    await evaluate(button + '.click()');
  };
  const heading = (text) => "[...document.querySelectorAll('h2')].some(node => node.textContent === " + JSON.stringify(text) + ")";

  await command('Runtime.enable');
  await command('Emulation.setDeviceMetricsOverride', { width: 375, height: 850, deviceScaleFactor: 1, mobile: false });
  await waitFor('document.querySelectorAll(".scenario-track").length === 3');
  assert.equal(await evaluate('document.documentElement.clientWidth === document.documentElement.scrollWidth'), true);
  await waitFor('!document.querySelector(".track-tutorial button:last-child").disabled');
  await evaluate('document.querySelector(".track-tutorial button:last-child").click()');
  await waitFor('document.querySelector(".track-tutorial ol").scrollLeft > 20');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".track-tutorial li"), "::after").borderTopStyle'), 'dotted');

  await evaluate('document.querySelector(".track-tutorial a").click()');
  await click('Release the hold immediately');
  await waitFor('document.querySelector(".tutorial-feedback")?.textContent.includes("before a settled")');
  await click('Hold until pressure settles');
  await click('Continue');
  await command('Page.reload');
  await waitFor(heading('Make a prediction'));
  await click('Restart tutorial');
  await waitFor(heading('Measure the baseline'));

  await command('Page.navigate', { url: origin + '/learnvents/assessed/ards' });
  await waitFor('document.querySelector("dialog[open]")');
  for (let index = 0; index < 6; index++) {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await command('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    }
    assert.equal(await evaluate('document.activeElement === document.body || Boolean(document.activeElement.closest("dialog[open]"))'), true);
  }
  assert.match(await evaluate('document.querySelector(".run-state").textContent'), /Ready/);
  await click('Begin simulation');
  await waitFor('document.querySelector(".run-state")?.textContent.includes("Running")');
  await waitFor('document.activeElement.classList.contains("button-pause")');

  await command('Page.navigate', { url: origin + '/learnvents' });
  await waitFor('document.querySelector(".track-sandbox + .demonstrator-catalogue a")');
  await evaluate('document.querySelector(".demonstrator-catalogue a").click()');
  await waitFor('document.querySelector("h1")?.textContent === "Sandbox"');
  assert.equal(await evaluate('Boolean(document.querySelector("dialog[open]"))'), false);
  for (const title of ['Patient mechanics', 'Ventilator controls', 'Ventilator view', 'Patient monitor']) {
    await waitFor(heading(title));
  }
  await click('Start simulation');
  await click('Draw ABG');
  await waitFor('document.querySelector("dialog[open] #abg-dialog-title")');
  await click('Close results');
  const peep = '[...document.querySelectorAll(".demonstrator-controls label")].find(label => label.textContent.trim().startsWith("PEEP")).querySelector("input")';
  await evaluate(peep + '.focus()');
  for (const type of ['rawKeyDown', 'keyUp']) {
    await command('Input.dispatchKeyEvent', { type, key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 });
  }
  await waitFor(peep + '.value !== "5"');
  await evaluate(peep + '.blur()');
  const selectedPeep = await evaluate(peep + '.value');
  await evaluate(`(() => {
    const select = document.querySelector(".demonstrator-patient select");
    select.value = "recruitable";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await waitFor('document.querySelectorAll(".demonstrator-region").length === 2');
  await click('Apply patient and restart');
  await waitFor('document.querySelector(".demonstrator-apply [role=status]")?.textContent.includes("restarted")');
  assert.equal(await evaluate(peep + '.value'), selectedPeep);
  assert.match(await evaluate('document.querySelector(".run-state").textContent'), /Running/);
  assert.equal(await evaluate('document.documentElement.clientWidth === document.documentElement.scrollWidth'), true);
  await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await evaluate('window.scrollTo(0, 0)');
  assert.equal(await evaluate(`(() => {
    const boxes = [...document.querySelector(".demonstrator-layout").children].map(panel => panel.getBoundingClientRect());
    return boxes.length === 4 && boxes.every((box, index) => box.top < innerHeight && (!index || box.left >= boxes[index - 1].right));
  })()`), true);
  await command('Browser.close');
  console.log('Catalogue, tutorial, assessed briefing and educator demonstrator checks passed.');
} finally {
  socket?.close();
  if (browser.exitCode === null) browser.kill();
  server.httpServer.closeAllConnections();
  await server.close();
  if (dirname(resolve(profile)) === temp) await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
