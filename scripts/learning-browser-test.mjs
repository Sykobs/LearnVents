import { checkTour } from './tour-browser-checks.mjs';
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
    const result = await command('Runtime.evaluate', { expression, returnByValue: true, userGesture: true })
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
  await waitFor('document.querySelectorAll("[role=tab]").length === 3');
  const visibleCards = (count) => waitFor('document.querySelectorAll(".catalogue-grid .scenario-card").length === ' + count);
  const gridColumns = () => evaluate('getComputedStyle(document.querySelector(".catalogue-grid")).gridTemplateColumns.split(" ").length');
  const filter = (level) => evaluate(`(() => {
    const control = document.querySelector('.catalogue-filter select');
    control.value = ${JSON.stringify(level)};
    control.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  assert.deepEqual(await evaluate('[...document.querySelectorAll("[role=tab]")].map(tab => tab.textContent.trim())'),
    ['Simulations (4)', 'Quizzes (6)', 'Sandbox (12)']);
  await visibleCards(6);
  assert.equal(await gridColumns(), 1);
  assert.equal(await evaluate('document.documentElement.clientWidth === document.documentElement.scrollWidth'), true);
  await command('Emulation.setDeviceMetricsOverride', { width: 768, height: 900, deviceScaleFactor: 1, mobile: false });
  assert.equal(await gridColumns(), 2);
  await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  assert.equal(await gridColumns(), 3);
  for (const [level, count] of [['Foundational', 1], ['Intermediate', 3], ['Advanced', 1], ['Beginner', 1]]) {
    await filter(level);
    await visibleCards(count);
    assert.equal(await evaluate(`[...document.querySelectorAll(".scenario-card-difficulty")].every(badge => badge.textContent === ${JSON.stringify(level)})`), true);
  }
  await evaluate('document.querySelector("#tutorial-tab").focus()');
  await command('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
  await waitFor('document.activeElement.id === "assessed-tab" && document.activeElement.getAttribute("aria-selected") === "true"');
  await waitFor('document.querySelector(".catalogue-empty")');
  await click('Show all levels');
  await visibleCards(4);
  await filter('Advanced');
  await visibleCards(3);
  await click('Sandbox (12)');
  await visibleCards(12);
  assert.equal(await evaluate('Boolean(document.querySelector(".catalogue-filter"))'), false);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('#sandbox-catalogue .catalogue-group')].map(group => [
    group.querySelector('h2').textContent, group.querySelectorAll('.scenario-card').length,
  ])`), [['For Educator Use', 1], ['Focused Simulations', 11]]);
  await waitFor('document.querySelector("#educator-group-title + ul a[href$=demonstrator]")');

  await click('Quizzes');
  await filter('');
  await visibleCards(6);
  await command('Emulation.setDeviceMetricsOverride', { width: 375, height: 850, deviceScaleFactor: 1, mobile: false });
  assert.deepEqual(await evaluate('[...document.querySelectorAll("#tutorial-catalogue .scenario-card-difficulty")].map(badge => badge.textContent)'),
    ['Beginner', 'Foundational', 'Intermediate', 'Intermediate', 'Intermediate', 'Advanced']);
  await evaluate('document.querySelector("#tutorial-catalogue a[href$=peak-and-plateau]").click()');
  await click('Release the hold immediately');
  await waitFor('document.querySelector(".tutorial-feedback")?.textContent.includes("before a settled")');
  await click('Hold until pressure settles');
  const recordedTrace = 'document.querySelector(".tutorial-evidence .waveform-cursor-active")';
  await waitFor(recordedTrace);
  await evaluate(recordedTrace + '.focus()');
  await command('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
  await command('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await waitFor(recordedTrace + '.querySelector(".waveform-guide-pinned")');
  await click('Continue');
  await command('Page.reload');
  await waitFor(heading('Make a prediction'));
  await click('Restart tutorial');
  await waitFor(heading('Measure the baseline'));

  await command('Page.navigate', { url: origin + '/learnvents/tutorial/capnography-phases' });
  await waitFor(heading('Identify segment A'));
  assert.equal(await evaluate('[...document.querySelectorAll(".capnography-quiz-marker")].map(marker => marker.textContent).join("")'), 'ABCD');
  assert.equal(await evaluate('document.documentElement.clientWidth === document.documentElement.scrollWidth'), true);
  await click('The inspiratory downstroke. Fresh gas');
  await waitFor('document.querySelector(".tutorial-feedback")?.textContent.includes("gas leaving the patient")');
  for (const answer of ['CO₂-poor gas in the conducting airways', 'Increasing amounts of CO₂-rich alveolar gas',
    'successive regions contributing', 'Fresh gas with little CO₂ washed past', 'At the end of C']) {
    await click(answer);
    await click('Continue');
  }
  await waitFor(heading('Explain the shark fin'));
  await waitFor('document.querySelector(".capnography-evidence figcaption").textContent === "Recording 1"');
  await click('Reference breath');
  await waitFor('document.querySelector(".capnography-quiz-marker")');
  await command('Page.reload');
  await waitFor(heading('Explain the shark fin'));
  await waitFor('document.querySelector(".capnography-evidence figcaption").textContent === "Recording 1"');
  for (const answer of ['Expiratory obstruction slows', 'The kink can restrict flow', 'Some expired gas exits around the cuff']) {
    await click(answer);
    await click('Continue');
  }
  await waitFor('document.querySelector(".capnography-quiz-missing")?.textContent === "No signal"');
  await click('There is no valid CO₂ signal');
  await click('Finish tutorial');
  await waitFor(heading('Tutorial complete'));
  await click('Restart tutorial');
  await waitFor(heading('Identify segment A'));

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
  await waitFor('document.querySelector(".wave-card .co2-trend svg polyline")');
  const pressureTrace = 'document.querySelector(\'[aria-label="Pressure trace"]\')';
  await waitFor(pressureTrace + '?.classList.contains("waveform-cursor-active")');
  await waitFor('document.querySelector(".elapsed-time").textContent.includes("00:01")');
  await evaluate(pressureTrace + '.scrollIntoView({block:"center"})');
  const point = await evaluate(`(() => {
    const plot = ${pressureTrace};
    const box = plot.getBoundingClientRect();
    return { x: Math.floor(box.right) - 2, y: Math.round(box.top + box.height / 2) };
  })()`);
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  await waitFor(pressureTrace + '.querySelector(".waveform-reading-preview")');
  assert.match(await evaluate(pressureTrace + '.querySelector(".waveform-reading-preview").textContent'), /\d+\.\d{2} s · \d+\.\d cmH₂O/);
  await command('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
  await command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  const pinnedGuide = pressureTrace + '.querySelector(".waveform-guide-pinned")';
  const pinnedReadout = pressureTrace + '.querySelector(".waveform-reading-pin [role=status]")';
  await waitFor(pinnedGuide);
  const readout = await evaluate(pinnedReadout + '.textContent');
  const pinX = Number.parseFloat(await evaluate(pinnedGuide + '.style.getPropertyValue("--guide-x")'));
  await waitFor(`parseFloat(${pinnedGuide}?.style.getPropertyValue("--guide-x")) < ${pinX - 1}`);
  assert.equal(await evaluate(pinnedReadout + '.textContent'), readout);
  await evaluate(pressureTrace + '.querySelector(".waveform-reading-pin button").click()');
  await waitFor('!' + pinnedGuide);
  await evaluate('window.scrollTo(0, 0)');
  assert.equal(await evaluate('[...document.querySelectorAll("button")].some(button => /^(Show|Hide) CO2 trend$/.test(button.textContent.trim()))'), false);
  assert.equal(await evaluate('document.querySelector(".button-reset").nextElementSibling.textContent'), 'View simulation briefing');
  await click('View simulation briefing');
  await waitFor('document.querySelector("dialog[open] .briefing-pause-status")?.textContent === "Simulation paused"');
  await waitFor('document.querySelector(".run-state")?.textContent.includes("Paused")');
  const pausedTime = await evaluate('document.querySelector(".elapsed-time").textContent');
  await wait(1100);
  assert.equal(await evaluate('document.querySelector(".elapsed-time").textContent'), pausedTime);
  await click('Resume simulation');
  await waitFor('!document.querySelector("dialog[open]") && document.querySelector(".run-state")?.textContent.includes("Running")');

  await command('Page.navigate', { url: origin + '/learnvents' });
  await click('Sandbox (12)');
  await waitFor('document.querySelector("#sandbox-catalogue a[href$=demonstrator]")');
  await evaluate('document.querySelector("#sandbox-catalogue a[href$=demonstrator]").click()');
  await waitFor('document.querySelector("h1")?.textContent === "Demonstrator Model"');
  assert.equal(await evaluate('Boolean(document.querySelector("dialog[open]"))'), false);
  await evaluate("window.testPopups = []; window.originalOpen = window.open.bind(window); window.open = (...args) => { const popup = window.originalOpen(...args); if (popup) window.testPopups.push(popup); return popup; };");
  const views = ['Patient settings', 'Ventilator settings', 'Ventilator waveforms', 'Patient monitor'];
  const query = (selector) => 'document.querySelector(' + JSON.stringify(selector) + ')';
  const popup = (index, selector) => 'window.testPopups[' + index + ']?.' + query(selector);
  await evaluate(query('.equipment-alarm-heading [aria-label="Pop out alarm settings"]') + '.click()');
  await waitFor(popup(0, 'h1') + '?.textContent === "Alarm settings"');
  assert.equal(await evaluate('window.testPopups[0].document.querySelectorAll(".alarm-scale").length'), 5);
  assert.equal(await evaluate('window.testPopups[0].document.querySelectorAll(".alarm-scale-track:has(.alarm-scale-slider--low):has(.alarm-scale-slider--high)").length'), 4);
  const lowMap = popup(0, '[aria-label="Low MAP in mmHg"]');
  const lowMapSlider = popup(0, '[aria-label="Low MAP slider"]');
  await evaluate(popup(0, '[aria-label="Increase Low MAP"]') + '.click()');
  await waitFor(lowMap + '?.value === "66" && ' + lowMapSlider + '?.ariaValueNow === "66"');
  await evaluate('(() => { const input = ' + lowMap + "; const win = input.ownerDocument.defaultView; input.focus(); Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(input, '72'); input.dispatchEvent(new win.Event('input', { bubbles: true })); input.blur(); })()");
  await waitFor(lowMapSlider + '?.ariaValueNow === "72"');
  await evaluate(popup(0, 'header button') + '.click()');
  await waitFor('window.testPopups[0].closed');
  await evaluate('window.testPopups.length = 0');
  await evaluate('window.captureOpen = window.open; window.open = () => null');
  await evaluate(query('.equipment-alarm-heading [aria-label="Pop out alarm settings"]') + '.click()');
  const inlineLowMap = query('#inline-alarm-settings ~ fieldset [aria-label="Low MAP slider"]');
  await waitFor(inlineLowMap + '?.ariaValueNow === "72"');
  const dragSlider = async (slider, offset) => {
    const thumb = await evaluate(`(() => {
      const button = ${slider};
      button.scrollIntoView({ block: 'center' });
      const bounds = button.getBoundingClientRect();
      return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
    })()`);
    const end = { x: thumb.x, y: thumb.y + offset };
    await command('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...thumb });
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', buttons: 1, ...end });
    await command('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...end });
  };
  await dragSlider(inlineLowMap, -18);
  await waitFor(inlineLowMap + '?.ariaValueNow > 72');
  const inlineHighMap = query('#inline-alarm-settings ~ fieldset [aria-label="High MAP slider"]');
  await dragSlider(inlineHighMap, 9);
  await waitFor(inlineHighMap + '?.ariaValueNow < 110');
  assert.equal(await evaluate('Number(' + inlineHighMap + '.ariaValueNow) > Number(' + inlineLowMap + '.ariaValueNow)'), true);
  await evaluate(query('.equipment-alarm-heading [aria-label="Hide alarm settings"]') + '.click()');
  await evaluate('window.open = window.captureOpen');
  for (const title of views) await evaluate(query('[aria-label="Pop out ' + title.toLowerCase() + '"]') + '.click()');
  for (const [index, title] of views.entries()) {
    await waitFor(popup(index, 'h1') + '?.textContent === ' + JSON.stringify(title));
    assert.equal(await evaluate('window.testPopups[' + index + '].document.styleSheets.length > 0'), true);
  }
  assert.equal(await evaluate('Boolean(' + popup(1, '.alarm-scale') + ')'), false);
  await waitFor(popup(2, '.equipment-alarm-heading [aria-label="Pop out alarm settings"]'));
  await click('Start simulation');
  await evaluate("Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange'));");
  await waitFor(popup(2, '.elapsed-time') + '?.textContent.includes("00:01")');
  await evaluate("delete document.hidden; document.dispatchEvent(new Event('visibilitychange'));");

  await evaluate(popup(3, '.abg-controls button') + '.click()');
  await waitFor(popup(3, 'dialog[open] #abg-dialog-title'));
  await evaluate(popup(3, 'dialog[open] button') + '.click()');

  await waitFor(popup(3, '.oxygenation-panel [aria-label="Simulated pulse oximetry pleth waveform"] path') + '?.getAttribute("d").includes("L")');
  const pleth = popup(3, '[aria-label="Pulse oximetry pleth trace"]');
  await evaluate(`(() => {
    const plot = ${pleth};
    const box = plot.getBoundingClientRect();
    const PopupMouseEvent = plot.ownerDocument.defaultView.MouseEvent;
    plot.dispatchEvent(new PopupMouseEvent('click', { bubbles: true, clientX: box.right - 2, clientY: box.top + 15 }));
  })()`);
  await waitFor(pleth + '.querySelector(".waveform-reading-pin")?.textContent.includes("a.u.")');
  const mode = popup(1, 'select[aria-label="Ventilation mode"]');
  assert.equal(await evaluate('window.testPopups[1].document.querySelector(".workspace-settings-fields").firstElementChild.querySelector("select")?.ariaLabel'), 'Ventilation mode');
  const setMode = (value) => evaluate(`(() => {
    const control = ${mode};
    control.value = ${JSON.stringify(value)};
    control.dispatchEvent(new control.ownerDocument.defaultView.Event('change', { bubbles: true }));
  })()`);
  const ramp = popup(1, 'input[aria-label="P-ramp slider"]');
  await waitFor(ramp + '?.value === "50"');
  await evaluate(`(() => {
    const control = document.querySelector('.case-mode select');
    control.value = 'PCV';
    control.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor(ramp + '?.value === "0.15"');
  assert.equal(await evaluate('Boolean(' + popup(1, 'input[aria-label="Inspiratory time slider"]') + ')'), true);
  await setMode('PSV');
  await waitFor(popup(1, 'input[aria-label="Expiratory trigger (ETS) slider"]'));
  assert.equal(await evaluate('Boolean(' + popup(1, 'input[aria-label="Backup respiratory rate slider"]') + ')'), true);
  await setMode('VCV');
  await waitFor(ramp + '?.value === "50"');

  const peep = popup(1, 'input[aria-label="PEEP"]');
  const peepSlider = popup(1, 'input[aria-label="PEEP slider"]');
  await evaluate(popup(1, 'button[aria-label="Increase PEEP"]') + '.click()');
  await waitFor(peep + '.value === "6" && ' + peepSlider + '.value === "6"');
  await evaluate(popup(1, 'button[aria-label="Decrease PEEP"]') + '.click()');
  await waitFor(peep + '.value === "5" && ' + peepSlider + '.value === "5"');
  await evaluate('(() => { const input = ' + peep + "; const win = input.ownerDocument.defaultView; input.focus(); Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(input, '7'); input.dispatchEvent(new win.Event('input', { bubbles: true })); input.blur(); })()");
  await waitFor(peep + '.value === "7" && ' + peepSlider + '.value === "7"');
  const loadPatientPreset = (preset) => evaluate(`(() => {
    const select = ${popup(0, '.demonstrator-patient select')};
    select.value = ${JSON.stringify(preset)};
    select.dispatchEvent(new select.ownerDocument.defaultView.Event('change', { bubbles: true }));
  })()`);
  const patientOptions = await evaluate('[...' + popup(0, '.demonstrator-patient select') + '.options].map(option => option.text)');
  for (const label of ['Healthy patient', 'ARDS lung', 'Pneumothorax', 'Severe Asthma']) assert.ok(patientOptions.includes(label));
  await loadPatientPreset('pneumothorax');
  await waitFor('window.testPopups[0].document.querySelectorAll(".demonstrator-region").length === 5');
  assert.equal(await evaluate('[...window.testPopups[0].document.querySelectorAll(".demonstrator-region > summary")].filter(row => row.textContent.includes("unavailable")).length'), 2);
  await evaluate(popup(0, '.demonstrator-apply button') + '.click()');
  await waitFor(popup(0, '.demonstrator-apply [role=status]') + '?.textContent.includes("restarted")');
  assert.equal(await evaluate(peep + '.value'), '7');
  await loadPatientPreset('recruitable');
  await waitFor('window.testPopups[0].document.querySelectorAll(".demonstrator-region").length === 2');
  await evaluate(popup(0, '.demonstrator-apply button') + '.click()');
  await waitFor(popup(0, '.demonstrator-apply [role=status]') + '?.textContent.includes("restarted")');
  assert.equal(await evaluate(peep + '.value'), '7');
  assert.equal(await evaluate('window.testPopups.length'), 4);

  await evaluate('window.testPopups[2].close()');
  await waitFor('document.querySelector(".sandbox-display .waveforms-panel")');
  await evaluate(popup(3, '.sandbox-floating-header button') + '.click()');
  await waitFor('document.querySelector(".sandbox-display .demonstrator-monitor")');
  assert.equal(await evaluate('document.documentElement.clientWidth === document.documentElement.scrollWidth'), true);
  await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await evaluate('window.scrollTo(0, 0)');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".sandbox-displays")).gridTemplateColumns.split(" ").length'), 2);
  await evaluate('window.open = () => null');
  await evaluate(query('[aria-label="Pop out ventilator waveforms"]') + '.click()');
  await waitFor('document.querySelector(".sandbox-popout-notice")?.textContent.includes("blocked")');
  assert.equal(await evaluate('Boolean(document.querySelector(".sandbox-display .waveforms-panel"))'), true);

  await command('Page.navigate', { url: origin + '/learnvents' });
  await waitFor('document.querySelector("#tutorial-tab[aria-selected=true]")');
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  assert.equal(targets.some(target => target.title.endsWith('LearnVents Sandbox')), false);
  await checkTour({ command, origin, evaluate, until, click, waitFor });
  await command('Browser.close');
  console.log('Catalogue, tutorial, assessed briefing and Sandbox pop-out checks passed.');
} finally {
  socket?.close();
  if (browser.exitCode === null) browser.kill();
  server.httpServer.closeAllConnections();
  await server.close();
  if (dirname(resolve(profile)) === temp) await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
