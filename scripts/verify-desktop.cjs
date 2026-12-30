const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const { mkdir, mkdtemp, rm, readFile, readdir, stat, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createServer } = require('node:http');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

const testWindows = require('./test-windows.cjs');

const root = resolve(__dirname, '..');
const csc = join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const children = [];
const endpoints = [];
const tools = new Client({ name: 'wormdive-verification', version: '1.0.0' });

async function eventually(label, check, timeout = 10_000) {
  const until = Date.now() + timeout;
  let failure;
  while (Date.now() < until) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) { failure = error; }
    await delay(100);
  }
  throw new Error(label + ' timed out' + (failure ? ': ' + failure.message : ''));
}

async function listen(handler) {
  const server = createServer((request, response) => {
    if (request.method !== 'GET' || !request.url.endsWith('/models')) return handler(request, response);
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ data: [{ id: 'fixture', reasoning_efforts: ['low', 'high'] }] }));
  });
  endpoints.push(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

function start(command, args, env, stdio = 'ignore') {
  const child = spawn(command, args, { cwd: root, env, windowsHide: true, stdio });
  children.push(child);
  return child;
}

let replyPage;
let answerQuestion, clickQuestion, pictureOfCard;
const replyText = () => replyPage.evaluate('document.querySelector("#text").textContent');
const replyPlace = () => replyPage.evaluate('({ spot: document.querySelector("#reply").dataset.spot, x: screenX, y: screenY, width: innerWidth, height: innerHeight, needed: document.querySelector("#reply").scrollHeight })');

async function inspect(base, name) {
  const target = await eventually('Electron target ' + name, async () => {
    const entries = await fetch(base + '/json/list').then((response) => response.json());
    return entries.find((entry) => entry.url.endsWith('/' + name));
  });
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let id = 0;
  const pending = new Map();
  socket.addEventListener('message', (event) => {
    const reply = JSON.parse(event.data);
    const handle = pending.get(reply.id);
    if (handle) { pending.delete(reply.id); handle(reply); }
  });
  async function send(method, params = {}) {
    const request = ++id;
    const message = await new Promise((resolve) => {
      pending.set(request, resolve);
      socket.send(JSON.stringify({ id: request, method, params }));
    });
    if (message.error) throw new Error(message.error.message);
    return message.result;
  }
  return {
    close: () => socket.close(),
    send,
    async evaluate(expression) {
      const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? expression);
      return result.result.value;
    },
  };
}

async function mcp(name, args = {}, mustPass = true) {
  const result = await tools.callTool({ name, arguments: args }, undefined, { timeout: 65_000 });
  if (mustPass && result.isError) throw new Error(name + ': ' + result.content[0].text);
  if (result.isError) return result.content[0].text;
  return { ...JSON.parse(result.content[0].text), image: result.content.find((part) => part.type === 'image') };
}

function imageCheck(request, response, body) {
  assert.equal(request.headers.authorization, 'Bearer wormdive-qa-key');
  assert.match(body.messages[1].content[1].image_url.url, /^data:image\/png;base64,/);
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ choices: [{ message: { tool_calls: [{
    id: 'check-1', type: 'function', function: { name: 'check_image', arguments: '{"color":"blue"}' },
  }] } }] }));
}

async function verifyAccountSetup(panel, home, base) {
  const saved = {
    provider: 'compatible', model: 'fixture', base,
    accountId: 'default', accountName: 'Primary', priority: 10, includeInFallback: true, fallbackEnabled: true,
    key: 'wormdive-qa-key', removeKey: false, speed: 'balanced', shortcut: 'Control+Alt+Shift+F11', 
    approvals: 'important', localFirst: false, autoSend: false, followUps: false, speakReplies: false,
  };
  await eventually('The page is ready', () => panel.evaluate('document.readyState === "complete"'));
  await panel.evaluate('window.wormdive.call("save",' + JSON.stringify(saved) + ')');
  await panel.evaluate('document.querySelector("#open-ai").click(); true');
  await eventually('Settings opens with primary account', () => panel.evaluate('!document.querySelector("#preferences-form").hidden && document.querySelector("#account-name").value === "Primary"'));
  await panel.evaluate(`(() => {
    document.querySelector("#add-account").click();
    document.querySelector("#account-name").value = "Backup";
    document.querySelector("#base").value = ${JSON.stringify(saved.base)};
    document.querySelector("#key").value = "wormdive-backup-qa-key";
    document.querySelector("#key").dispatchEvent(new Event("change"));
    return true;
  })()`);
  await eventually('The models of the account appear', () => panel.evaluate('document.querySelector("#model").value === "fixture" && document.querySelector("#model-note").textContent === ""'));
  assert.deepEqual(await panel.evaluate('[...document.querySelector("#effort").options].map((o) => o.value)'), ['', 'low', 'high']);
  await panel.evaluate(`(() => {
    document.querySelector("#effort").value = "low";
    document.querySelector("#preferences-form").requestSubmit();
    return true;
  })()`);
  await eventually('Backup account is saved and selected', () => panel.evaluate(`window.wormdive.call("settings").then((v) => {
    const profile = v.profiles.compatible;
    return profile.accounts.find((a) => a.id === profile.active && a.effort === "low" && a.model === "fixture")?.name === "Backup" && profile.accounts.length === 2;
  })`));
  await panel.evaluate('document.querySelector("#open-ai").click(); true');
  await eventually('Settings opens with backup account', () => panel.evaluate('!document.querySelector("#preferences-form").hidden && document.querySelector("#account-name").value === "Backup"'));
  await panel.evaluate(`(() => {
    const account = document.querySelector("#account");
    account.value = "default";
    account.dispatchEvent(new Event("change"));
    document.querySelector("#preferences-form").requestSubmit();
    return true;
  })()`);
  await eventually('Primary is active after manual switch', () => panel.evaluate('window.wormdive.call("settings").then((v) => v.profiles.compatible.active === "default")'));
  const preferences = await readFile(join(home, 'preferences.json'), 'utf8');
  assert.ok(!preferences.includes(saved.key) && !preferences.includes('wormdive-backup-qa-key') &&
    JSON.parse(preferences).profiles.compatible.accounts.every(({ secret }) => secret));
  assert.match(await panel.evaluate('window.wormdive.call("test", "compatible")'), /can see the screen/);
  console.log('Named accounts, manual switching, encrypted API key storage, and Settings image/tool checks passed.');
}

async function createSpeechSample(folder, phrases = []) {
  const assemblyRoot = join(process.env.SystemRoot, 'Microsoft.NET', 'assembly', 'GAC_MSIL', 'System.Speech');
  const [version] = await readdir(assemblyRoot);
  const assembly = join(assemblyRoot, version, 'System.Speech.dll');
  const executable = join(folder, 'SpeechSample.exe');
  execFileSync(csc, ['/nologo', '/target:exe', '/r:' + assembly, '/out:' + executable,
    join(root, 'test', 'fixtures', 'SpeechSample.cs')]);
  const audio = join(folder, 'speech.wav');
  execFileSync(executable, [audio, ...phrases], { windowsHide: true });
  return { audio, duration: (await stat(audio)).size / 32 };
}

const unique = (folder) => folder.split(/[\\/]/).at(-1).split('-').at(-1);
const SPOKEN_TASK = 'Switch to Voice Verification and type voice test complete.';

// A loud fan next to the microphone. It goes on after the words, so only the voice tells when someone has finished.
const addFan = (hud) => hud.evaluate(`(() => {
  const { openMicrophone } = window.wormdiveSound;
  window.wormdiveSound.openMicrophone = async () => {
    const stream = await openMicrophone();
    const context = new AudioContext(), out = context.createMediaStreamDestination(), fan = context.createBufferSource();
    fan.buffer = context.createBuffer(1, context.sampleRate * 3, context.sampleRate);
    const samples = fan.buffer.getChannelData(0);
    for (let i = 0, value = 0; i < samples.length; i++) samples[i] = 0.35 * (value = 0.97 * value + 0.03 * (Math.random() * 2 - 1));
    fan.loop = true;
    fan.connect(out);
    fan.start();
    context.createMediaStreamSource(stream).connect(out);
    return out.stream;
  };
  return true;
})()`);

// The microphone button in the bar takes one request, instead of turning hands-free on.
const pushToTalk = (panel) => panel.evaluate(`window.wormdive.call('settings').then((now) => {
  const { accounts, active, fallbackEnabled } = now.profiles[now.provider], account = accounts.find(({ id }) => id === active);
  return window.wormdive.call('save', { provider: now.provider, model: account.model, base: account.base, accountId: account.id, accountName: account.name, priority: account.priority, includeInFallback: account.fallback !== false,
    fallbackEnabled, key: '', removeKey: false, speed: now.speed, shortcut: now.shortcut, approvals: now.approvals, pushToTalk: true });
}).then(() => true)`);

// tap: one short press, so the mouse and keyboard stay free, and the end is found by itself.
async function verifyVoice(hud, sample, tap = false) {
  const readState = () => hud.evaluate('window.wormdive.call("state")');
  await delay(650);
  const initial = await readState();
  assert.equal(initial.voicePhase, 'idle');
  const point = await hud.evaluate(`(() => {
    const r = document.querySelector("#hud-mic").getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  const release = () => hud.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', buttons: 0, clickCount: 1 });
  await hud.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', buttons: 1, clickCount: 1 });
  const pressed = Date.now();
  if (tap) await release();
  await eventually('Push-to-talk is recording', async () => (await readState()).voicePhase === 'recording');
  await eventually('The live mic meter sees the speech sample', () => hud.evaluate(
    'Number(document.querySelector(".mic-monitor canvas").getAttribute("aria-valuenow")) > 2',
  ));
  if (!tap) {
    await delay(sample.duration);
    const held = await readState();
    assert.equal(held.session, null);
    assert.equal(held.voicePhase, 'recording');
    await release();
  } else {
    await eventually('Talk ends by itself although a fan is running', async () => (await readState()).voicePhase !== 'recording', 20_000);
    const seconds = (Date.now() - pressed - sample.duration) / 1000;
    assert.ok(seconds < 3, 'Talk ended ' + seconds.toFixed(1) + ' s after the recording');
    console.log('With a loud fan, Talk ended ' + ((Date.now() - pressed) / 1000).toFixed(1) + ' s after the press. The sample lasts ' + (sample.duration / 1000).toFixed(1) + ' s, with 2.2 s of silence at its end.');
  }
  const draft = await eventually('Released speech becomes a local transcript', async () => {
    const current = await readState();
    if (current.error && current.voicePhase === 'idle') throw new Error(current.error);
    return hud.evaluate('document.querySelector("#hud-prompt").value || null');
  }, 35_000);
  assert.match(draft, /voice verification.*type voice test complete/i);
  const released = await readState();
  assert.equal(released.voicePhase, 'idle');
  assert.equal(released.session, null);
  assert.equal(released.messages.filter(({ role }) => role === 'user').length,
    initial.messages.filter(({ role }) => role === 'user').length);
  console.log((tap ? 'One press to talk' : 'Push-to-talk') + ', live mic levels, local speech recognition, and no task on release passed.');
  return draft;
}

async function click(view, selector) {
  const point = await view.evaluate(`(() => {
    const target = document.querySelector(${JSON.stringify(selector)});
    if (!target || target.disabled || !target.getClientRects().length) return null;
    const box = target.getBoundingClientRect();
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
  })()`);
  assert.ok(point, 'Expected a visible, enabled control ' + selector);
  await view.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', buttons: 1, clickCount: 1 });
  await view.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', buttons: 0, clickCount: 1 });
}

async function verifyVoiceTask({ folder, panel, hud, voice, appPid }) {
  const readState = () => panel.evaluate('window.wormdive.call("state")');
  // A new Notepad is the target. A second one covers it, so WormDive has to find the right window itself.
  const target = await testWindows.openNotepad(folder, 'Voice Verification ' + unique(folder));
  const cover = await testWindows.openNotepad(folder, 'Cover ' + unique(folder), 'Leave this text alone.');
  const title = target.title;
  await cover.focus();
  assert.equal(target.focused, false);

  let calls = 0;
  let focusChecked = false;
  const fake = await listen(async (request, response) => {
    try {
      let source = '';
      for await (const chunk of request) source += chunk;
      const body = JSON.parse(source);
      assert.equal(request.url, '/v1/chat/completions');
      calls++;
      if (calls === 1) {
        response.writeHead(401, { 'Content-Type': 'application/json' });
        return response.end(JSON.stringify({ error: { message: 'QA preflight rejection' } }));
      }
      const content = body.messages.filter((message) => message.role === 'tool').at(-1)?.content;
      const result = content ? JSON.parse(content) : null;
      let name, parameters, reply;
      switch (calls) {
        case 2: {
          const intent = body.messages.find((message) => message.role === 'user').content;
          assert.equal(typeof intent, 'string', 'A named-window task starts with the text while the bubble still owns focus');
          assert.match(intent, /voice verification.*type voice test complete/i);
          assert.match(intent, /transcribed from speech/);
          assert.match(body.tools.find((tool) => tool.function.name === 'more_tools').function.description, /focus_window/);
          assert.equal(testWindows.foregroundProcess(), appPid, 'WormDive kept foreground until the named-window handoff');
          name = 'find_windows';
          parameters = { query: title };
          break;
        }
        case 3:
          assert.equal(result.windows.length, 1);
          assert.equal(result.windows[0].focused, false);
          name = 'focus_window';
          parameters = { windowId: result.windows[0].windowId };
          break;
        case 4:
          assert.equal(result.performed, true, JSON.stringify(result));
          await eventually('The named target became foreground', () => target.focused);
          focusChecked = true;
          name = 'observe';
          parameters = {};
          break;
        case 5: {
          assert.equal(result.targetWindowFocused, true);
          const box = target.area;
          const state = await readState();
          const display = state.displays.find(({ id }) => id === state.display).bounds;
          name = 'click';
          parameters = {
            frameId: result.frameId,
            x: Math.round((box.x + box.width / 2 - display.x) * 1000 / (display.width - 1)),
            y: Math.round((box.y + box.height / 2 - display.y) * 1000 / (display.height - 1)),
          };
          break;
        }
        case 6:
          assert.equal(result.performed, true, JSON.stringify(result));
          assert.ok(Math.abs(testWindows.cursor().x - target.area.x - target.area.width / 2) < 4, 'The click landed in the text box');
          name = 'observe';
          parameters = {};
          break;
        case 7:
          assert.equal(result.targetWindowFocused, true);
          name = 'type_text';
          parameters = { frameId: result.frameId, text: 'voice test complete' };
          break;
        case 8:
          assert.equal(result.performed, true, JSON.stringify(result));
          await eventually('The target contains the exact text', () => target.text === 'voice test complete');
          reply = { content: 'Voice command verified.' };
          break;
        default:
          throw new Error('Unexpected duplicate provider request.');
      }
      reply ??= { tool_calls: [{ id: 'qa-' + calls, type: 'function', function: { name, arguments: JSON.stringify(parameters) } }] };
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ message: reply }] }));
    } catch (error) {
      response.writeHead(400, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: error.message } }));
    }
  });
  const preferences = {
    provider: 'compatible', model: 'voice-task-qa', base: 'http://127.0.0.1:' + fake.address().port + '/v1',
    accountId: 'default', accountName: 'Default', priority: 10, includeInFallback: false, fallbackEnabled: false,
    key: '', removeKey: false, speed: 'balanced', shortcut: 'Control+Alt+Shift+F11', approvals: 'important',
    localFirst: false, autoSend: false, followUps: false, speakReplies: false,
  };
  await panel.evaluate('window.wormdive.call("save",' + JSON.stringify(preferences) + ')');
  assert.equal(await hud.evaluate('document.querySelector("#hud-composer button[type=submit]").disabled'), true);
  await pushToTalk(panel);
  const transcript = await verifyVoice(hud, voice);
  assert.equal(calls, 0, 'Releasing the microphone must not call the provider');

  await hud.evaluate('window.wormdive.call("close-compose")');
  await eventually('The bubble collapsed', () => hud.evaluate('document.querySelector("#hud-composer").classList.contains("compact")'));
  await click(hud, '#hud-prompt');
  await eventually('The collapsed draft is recoverable', () => hud.evaluate('!document.querySelector("#hud-composer").classList.contains("compact")'));
  assert.equal(await hud.evaluate('document.querySelector("#hud-prompt").value'), transcript);
  await click(hud, '#hud-control');
  await click(hud, '#hud-composer button[type=submit]');
  await eventually('The provider rejection is visible', async () => /did not accept your API key/.test((await readState()).error));
  assert.equal(calls, 1);
  assert.equal((await readState()).voiceDraft.text, transcript);
  await eventually('The draft can be sent again', async () => (await readState()).voiceDraft.sending === false, 1500);
  assert.equal(target.text, '', 'Nothing was typed before the task ran');

  await panel.evaluate('window.wormdive.call("show")');
  await panel.evaluate('window.wormdive.call("hide")');
  await click(hud, '#hud-prompt');
  await eventually('The bubble can retry the draft after switching windows', () => hud.evaluate(
    '!document.querySelector("#hud-composer").classList.contains("compact") && !document.querySelector("#hud-composer button[type=submit]").disabled',
  ));
  await cover.focus();
  const spot = await hudSpot(hud);
  assert.ok(testWindows.clickOn(appPid, ...spot), 'The bubble is where the mouse clicks');
  await eventually('The control bubble owns Windows focus before Send', () => testWindows.foregroundProcess() === appPid);
  await delay(750);
  await click(hud, '#hud-composer button[type=submit]');
  await eventually('The spoken task finished', async () => {
    const current = await readState();
    if (current.error) throw new Error(current.error);
    return current.status === 'Finished' && current.messages.some(({ text }) => text === 'Voice command verified.');
  }, 30_000);
  assert.equal(focusChecked, true);
  assert.equal(calls, 8);
  assert.equal((await readState()).voiceDraft, null);
  assert.equal(target.text, 'voice test complete');
  assert.equal(cover.text, 'Leave this text alone.');
  console.log('Shared draft, Control Send, provider error, retry, named-window focus, one mouse click, and exact typing passed.');
}

// The middle of the input box of the bubble, in screen pixels.
const hudSpot = (hud) => hud.evaluate(`(() => {
  const rect = document.querySelector("#hud-prompt").getBoundingClientRect();
  return [Math.round((screenX + rect.x + rect.width / 2) * devicePixelRatio),
    Math.round((screenY + rect.y + rect.height / 2) * devicePixelRatio)];
})()`);

async function verifyHandsFree({ folder, panel, hud, appPid }) {
  const readState = () => panel.evaluate('window.wormdive.call("state")');
  const target = await testWindows.openNotepad(folder, 'Voice Verification ' + unique(folder));
  const title = target.title;
  const inputBox = () => hud.evaluate('document.querySelector("#hud-composer").hidden ? null : document.querySelector("#hud-prompt").placeholder');
  const prompts = [];
  const names = [];
  let problem;
  const fake = await listen(async (request, response) => {
    try {
      let source = '';
      for await (const chunk of request) source += chunk;
      const body = JSON.parse(source);
      const content = body.messages.findLast(({ role }) => role === 'tool')?.content;
      const result = content && JSON.parse(content);
      let name, parameters;
      if (!result && prompts.length) {
        prompts.push(JSON.stringify(body.messages.find(({ role }) => role === 'user').content));
        if (prompts.length === 2) await delay(4000);
      } else if (!result) {
        prompts.push(JSON.stringify(body.messages.find(({ role }) => role === 'user').content));
        name = 'find_windows';
        parameters = { query: title };
      } else if (result.windows) {
        assert.equal(result.windows.length, 1);
        name = 'focus_window';
        parameters = { windowId: result.windows[0].windowId };
      } else if (names.at(-1) === 'focus_window') {
        assert.equal(result.performed, true, content);
        assert.equal(result.screen.targetWindowFocused, true, 'The result of an input carries the next screen');
        assert.equal(await inputBox(), 'Add to or change this task…', 'The input box stays open during a task');
        assert.equal(target.focused, true);
        const box = target.area;
        const state = await readState();
        const display = state.displays.find(({ id }) => id === state.display).bounds;
        name = 'perform_steps';
        parameters = { frameId: result.screen.frameId, steps: [
          { action: 'click', x: Math.round((box.x + box.width / 2 - display.x) * 1000 / (display.width - 1)),
            y: Math.round((box.y + box.height / 2 - display.y) * 1000 / (display.height - 1)) },
          { action: 'type', text: 'hands free' },
          { action: 'type', text: ' works' },
        ] };
      } else assert.equal(result.performed, true, content);
      names.push(name ?? 'reply');
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({
        choices: [{ message: name ? { tool_calls: [{ id: 'qa-' + names.length, type: 'function', function: { name, arguments: JSON.stringify(parameters) } }] }
          : { content: prompts.length > 1 ? 'Follow-up ' + prompts.length + ' done.' : 'Hands-free command verified.' } }],
        usage: { prompt_tokens: 1000, completion_tokens: 20 },
      }));
    } catch (error) {
      problem = error;
      response.writeHead(400, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: error.message } }));
    }
  });
  await panel.evaluate('window.wormdive.call("save",' + JSON.stringify({
    provider: 'compatible', model: 'hands-free-qa', base: 'http://127.0.0.1:' + fake.address().port + '/v1',
    accountId: 'default', accountName: 'Default', priority: 10, includeInFallback: false, fallbackEnabled: false,
    key: '', removeKey: false, speed: 'balanced', shortcut: 'Control+Alt+Shift+F11', approvals: 'important',
    localFirst: false, autoSend: false, followUps: false, speakReplies: false,
  }) + ')');
  assert.equal((await readState()).handsFree, false, 'Listening is off until the user turns it on');
  await addFan(hud);
  await hud.evaluate('window.wormdive.voiceMode("control")');
  await click(hud, '#hud-mic');
  await eventually('The bubble shows that it is listening', () => hud.evaluate(
    'document.querySelector("#hud-mic").getAttribute("aria-pressed") === "true" && !document.querySelector(".mic-monitor").hidden'));
  const bubble = testWindows.windowOf(appPid, 'WormDive controls');
  assert.ok(bubble && testWindows.isVisible(bubble));
  let hidden = 0;
  const watch = setInterval(() => { if (!testWindows.isVisible(bubble)) hidden++; }, 5);
  await eventually('The spoken task finished', async () => {
    const current = await readState();
    if (problem) throw problem;
    return !current.session && current.messages.some(({ text }) => text === 'Hands-free command verified.');
  }, 40_000).catch(async (error) => {
    const { session, messages, voicePhase, heard, review, waiting, status, handsFree } = await readState();
    throw new Error(error.message + ' ' + JSON.stringify({ session: !!session, messages, voicePhase, heard, review: !!review, waiting: !!waiting, status, handsFree, prompts, names }));
  });
  assert.equal(prompts.length, 1, 'Only the phrase addressed to WormDive starts a task');
  assert.match(prompts[0], /type hands.free works/i);
  assert.doesNotMatch(prompts[0], /weather/i);
  assert.deepEqual(names, ['find_windows', 'focus_window', 'perform_steps', 'reply']);
  assert.equal(target.text, 'hands free works');
  assert.ok((await readState()).messages.some(({ text }) => /Used 4 model calls/.test(text)));
  assert.equal((await readState()).handsFree, true, 'Listening continues for the next command');
  assert.equal(await inputBox(), 'What next?', 'The input box stays open after a task');
  const write = async (text) => {
    await click(hud, '#hud-prompt');
    await eventually('The input box is ready to type in', () => hud.evaluate(
      '!document.querySelector("#hud-composer").classList.contains("compact") && document.activeElement.id === "hud-prompt"'));
    await hud.send('Input.insertText', { text });
    await click(hud, '#hud-composer button[type=submit]');
  };
  await write('Now do a second thing');
  await eventually('The follow-up started', () => prompts.length === 2);
  await write('Actually make it blue');
  await eventually('The adjusted task finished', async () => {
    if (problem) throw problem;
    return (await readState()).messages.some(({ text }) => text === 'Follow-up 3 done.');
  });
  clearInterval(watch);
  assert.match(prompts[1], /type hands.free works/i, 'A new task knows about the previous one');
  assert.match(prompts[2], /second thing[^]*make it blue/, 'An adjustment keeps the original instruction');
  assert.equal(hidden, 0, 'The bubble never disappears');
  if (process.env.WORMDIVE_QA_CAPTURE) {
    const { data } = await hud.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(process.env.WORMDIVE_QA_CAPTURE, Buffer.from(data, 'base64'));
  }
  await click(hud, '.mic-stop');
  await eventually('Stop mic ends listening', async () => !(await readState()).handsFree);
  console.log('Hands-free: background speech ignored, wake phrase, window focus, and click plus typing in one step list passed.\nThe bubble stayed visible with its input box open, and took a follow-up and a mid-task change.');
}

// The app opens at the first pause, while the sentence is still being spoken.
async function verifyEarlyStart({ hud, voice }) {
  const { NativeDesktop } = require('../src/native.cjs');
  const readState = () => hud.evaluate('window.wormdive.call("state")');
  const native = new NativeDesktop(join(root, 'build', 'WormDiveNative.exe'));
  await new Promise((done) => native.once('ready', done));
  const display = (await native.request('displays')).find(({ primary }) => primary).id;
  const windows = () => native.request('findWindows', { display, query: 'mspaint' });
  const before = new Set((await windows()).map(({ handle }) => handle));
  const mine = async () => (await windows()).filter(({ handle }) => !before.has(handle));
  try {
    await click(hud, '#hud-mic');
    await eventually('Listening', async () => (await readState()).handsFree);
    const began = Date.now();
    await eventually('Paint opened', async () => (await mine()).length, 15_000).catch(async (error) => {
      const { messages, error: shown, status, handsFree } = await readState();
      throw new Error(error.message + JSON.stringify({ messages, shown, status, handsFree }));
    });
    const opened = Date.now() - began;
    await eventually('The rest of the sentence ran', async () => {
      const current = await readState();
      if (current.error) throw new Error(current.error);
      return !current.session && current.messages.some(({ role }) => role === 'model');
    }, 25_000);
    const finished = Date.now() - began;
    const { messages } = await readState();
    assert.equal(messages.filter(({ role }) => role === 'user').length, 1, JSON.stringify(messages));
    assert.equal((await mine()).length, 1, 'Only one window was opened');
    assert.match(messages.findLast(({ role }) => role === 'model').text, /opened Paint.*maximized/i, JSON.stringify(messages));
    // The sample ends with 2.2 s of silence.
    const spoken = voice.duration - 2200;
    assert.ok(opened < spoken, 'Opened at ' + opened + ' ms, speech ended at ' + spoken + ' ms');
    console.log('Early start: Paint opened ' + ((spoken - opened) / 1000).toFixed(1) + ' s before the sentence ended, and everything was done ' + ((finished - spoken) / 1000).toFixed(1) + ' s after it. ' + messages.at(-2).text);
  } finally {
    for (const { process: id } of await mine()) execFileSync('taskkill', ['/f', '/pid', String(id)]);
    native.close();
  }
}

// Choosing and testing a microphone and speakers, with stand-in devices from the browser engine.
async function verifyAudioSettings(panel) {
  // A covered window draws nothing, so its picture never comes.
  const picture = async (name) => {
    if (!process.env.WORMDIVE_QA_CAPTURE) return;
    const shot = await Promise.race([panel.send('Page.captureScreenshot'), delay(3000)]);
    if (shot) await writeFile(process.env.WORMDIVE_QA_CAPTURE + name + '.png', Buffer.from(shot.data, 'base64'));
  };
  const note = () => panel.evaluate('document.querySelector("#sound-note").textContent');
  const press = (id) => panel.evaluate('document.querySelector("#' + id + '").click()');
  await panel.evaluate('document.querySelector("#open-ai").click()');
  await press('open-voice');
  const names = (id) => panel.evaluate('[...document.querySelector("#' + id + '").options].map((option) => option.textContent)');
  await eventually('Microphones and speakers are listed', async () => (await names('microphone-device')).length > 1 && (await names('speaker-device')).length > 1);
  const listen = 'navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => { stream.getTracks()[0].stop(); return "open"; }, (error) => error.name)';
  assert.equal(await panel.evaluate(listen), 'NotAllowedError', 'Settings can only listen during a test');
  await panel.evaluate('document.querySelector("#microphone-device").selectedIndex = 1; document.querySelector("#speaker-device").selectedIndex = 1; true');
  await press('test-microphone');
  await eventually('Beeps are sound, but not a voice', async () => /^There is sound, but no voice/.test(await note()), 9000);
  await press('test-microphone');
  await panel.evaluate(`(async () => {
    const { samples, rate } = await window.wormdive.call('voice-audio', { text: 'Hello there, can you hear me well today?' });
    const { openMicrophone } = window.wormdiveSound;
    window.wormdiveSound.openMicrophone = async () => {
      window.wormdiveSound.openMicrophone = openMicrophone;
      const context = new AudioContext(), out = context.createMediaStreamDestination(), voice = context.createBufferSource();
      voice.buffer = context.createBuffer(1, samples.length, rate);
      voice.buffer.copyToChannel(samples, 0);
      voice.loop = true;
      voice.connect(out);
      voice.start();
      return out.stream;
    };
    return true;
  })()`);
  await press('test-microphone');
  await eventually('The microphone test hears a voice', async () => await note() === 'WormDive hears you.', 9000);
  await picture('-audio');
  await press('test-microphone');
  assert.equal(await panel.evaluate(listen), 'NotAllowedError', 'Listening ends with the test');
  await press('test-speaker');
  await eventually('The speaker test plays to its end', async () => /^Did you hear it/.test(await note()), 25_000);
  const chosen = await panel.evaluate('audioPage.chosen');
  await press('open-personal');
  await delay(300);
  await picture('-personality');
  await panel.evaluate('document.querySelector("#personality").value = "- Call me Sam."; true');
  await panel.evaluate('window.wormdive.call("report", "The printer is out of worms.")');
  await panel.evaluate('setTimeout(() => { throw new Error("A mistake in a window"); }, 0); true');
  await press('open-about');
  const entries = () => panel.evaluate('[...document.querySelectorAll("#problem-list li")].map((row) => row.innerText)');
  await eventually('Errors are listed with their time', async () => {
    const rows = await entries();
    return rows.some((row) => /\d{4}.*\d:\d\d[^]*The printer is out of worms\./.test(row)) && rows.some((row) => /Window[^]*A mistake in a window/.test(row));
  }, 5000);
  await picture('-developer');
  await panel.evaluate('window.wormdive.call("report", "It is listed at once.")');
  await eventually('A new error appears by itself', async () => /It is listed at once/.test((await entries())[0]), 5000);
  await panel.evaluate('document.querySelector("#problem-area [data-area=plugins]").click(); true');
  await eventually('Plugins have a list of their own', async () => !(await entries()).length && await panel.evaluate('!document.querySelector("#problem-empty").hidden'));
  await panel.evaluate('window.confirm = () => true; document.querySelector("#problem-area [data-area=app]").click(); true');
  // It can hold more, such as a shortcut that another copy of WormDive already uses.
  await eventually('The list of the app is back', async () => (await entries()).some((row) => /out of worms/.test(row)));
  await panel.evaluate('document.querySelector("#clear-problems").click(); true');
  await delay(300);
  await panel.evaluate('window.wormdive.call("report", "")');
  assert.deepEqual(await panel.evaluate('window.wormdive.call("problems", { what: "list", area: "app" })'), []);
  console.log('The About page lists errors of the app and of plugins with their time.');
  assert.ok(chosen.microphone.id && chosen.speaker.id);
  await panel.evaluate('document.querySelector("#preferences-form").requestSubmit(); true');
  await eventually('Settings are saved', () => panel.evaluate('document.querySelector("#settings-result").textContent === "Saved."'));
  assert.deepEqual(await panel.evaluate('window.wormdive.call("audio-devices")'), chosen);
  assert.equal(await panel.evaluate('window.wormdive.call("personality")'), '- Call me Sam.');
  await panel.evaluate('window.wormdive.call("prompt", { text: "From now on, talk like a surfer", mode: "control" })');
  assert.match(await panel.evaluate('window.wormdive.call("personality")'), /- Call me Sam\.\n- Talk like a surfer\.\n$/);
  console.log('WORMDIVE.md is saved from the window and from a plain request.');
  console.log('Microphone and speaker choice, both sound tests, and saving passed.');
}

// The AI must never see WormDive's own bar, replies, and glow in its pictures.
function checkUnseen() {
  const user32 = require('koffi').load('user32.dll');
  const find = user32.func('uintptr_t __stdcall FindWindowW(const char16_t *type, const char16_t *title)');
  const visible = user32.func('int __stdcall IsWindowVisible(uintptr_t window)');
  const affinity = user32.func('int __stdcall GetWindowDisplayAffinity(uintptr_t window, _Out_ uint32_t *affinity)');
  let checked = 0;
  for (const title of ['WormDive', 'WormDive controls', 'WormDive reply', 'WormDive annotation']) {
    const window = find(null, title), value = [0];
    if (!window || !visible(window)) continue;
    affinity(window, value);
    assert.equal(value[0], 0x11, title + ' can be seen in pictures of the screen');
    checked++;
  }
  assert.ok(checked >= 2, 'The bar and the glow are shown while a task works');
  console.log(checked + ' windows of WormDive are shown, and none is in its pictures.');
}

// The same basic tools in real Windows apps: files, folders, drag and drop, and drawing.
async function verifyGeneral(approve, readState) {
  const { access } = require('node:fs/promises');
  const { homedir } = require('node:os');
  const paints = () => execFileSync('tasklist', ['/fi', 'imagename eq mspaint.exe', '/fo', 'csv', '/nh'], { encoding: 'utf8' })
    .split('\n').filter((line) => /^"mspaint/i.test(line)).map((line) => line.split('","')[1]);
  const before = new Set(paints());
  const work = await mkdtemp(join(homedir(), 'wormdive-qa-'));
  const label = work.split(/[\\/]/).at(-1);
  let explorer = false;
  const step = async (steps) => {
    const result = await mcp('run_plan', { steps });
    assert.ok(!result.stopped && !result.declined, JSON.stringify(result));
    return result;
  };
  try {
    await mkdir(join(work, 'Archive box'));
    await writeFile(join(work, 'quarterly zebra.txt'), 'A note about marmalade.');
    await approve('control', false);
    await delay(700);
    const started = Date.now();
    const search = await mcp('find_files', { query: 'zebra quarterly', kind: 'file' });
    assert.equal(search.files[0]?.path, join(work, 'quarterly zebra.txt'), JSON.stringify(search));
    console.log('Found a new file by two words in ' + (Date.now() - started) + ' ms.');
    await mcp('open_item', { path: work });
    explorer = true;
    await step([{ do: 'wait', target: 'quarterly zebra' }, { do: 'drag', target: 'quarterly zebra', onto: 'Archive box' }]);
    try { await eventually('The file was dropped into the folder', () => access(join(work, 'Archive box', 'quarterly zebra.txt')).then(() => true, () => false), 5000); } catch (error) {
      await writeFile(join(root, 'build', 'drag-check.jpg'), Buffer.from((await mcp('observe')).image.data, 'base64'));
      console.log(JSON.stringify((await mcp('read_controls', {})).controls?.filter((item) => /zebra|archive/i.test(JSON.stringify(item)))));
      throw error;
    }
    console.log('Dragged a file onto a folder in File Explorer.');
    await step([{ do: 'window', change: 'close', target: label }]);
    explorer = false;
    await step([{ do: 'open_app', target: 'Paint', new: true }, { do: 'window', change: 'maximize' }]);
    await delay(500);
    const blank = await mcp('observe');
    checkUnseen();
    // The long part is only for changes to drawing: --general --paint
    if (!process.argv.includes('--paint')) await mcp('draw', { frameId: blank.frameId, strokes: [{ points: [{ x: 200, y: 400 }, { x: 300, y: 450 }] }] });
    else {
      const circle = (x, y, r) => ({ smooth: true, closed: true, points: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({
        x: Math.round(x + r * 0.5625 * Math.cos(i * Math.PI / 4)), y: Math.round(y + r * Math.sin(i * Math.PI / 4)) })) });
      const drawing = Date.now();
      await mcp('draw', { frameId: blank.frameId, strokes: [
        circle(250, 420, 150), circle(222, 380, 18), circle(278, 380, 18),
        { smooth: true, points: [{ x: 205, y: 470 }, { x: 250, y: 515 }, { x: 295, y: 470 }] },
        { points: [{ x: 190, y: 290 }, { x: 180, y: 200 }, { x: 220, y: 275 }] }, { points: [{ x: 310, y: 290 }, { x: 320, y: 200 }, { x: 280, y: 275 }] },
      ] });
      const took = Date.now() - drawing;
      const picture = await mcp('observe');
      if (process.env.WORMDIVE_QA_CAPTURE) await writeFile(process.env.WORMDIVE_QA_CAPTURE + '-paint.jpg', Buffer.from(picture.image.data, 'base64'));
      console.log('Drew six strokes in Paint in ' + took + ' ms.');
      // A picture with exact colors and fills. The names are those of Paint in English on Windows 10 and 11.
      const { controls } = await mcp('read_controls', {});
      const button = (...names) => names.find((name) => controls.some((line) => line.toLowerCase().includes('“' + name.toLowerCase() + '”')));
      const painting = Date.now();
      const painted = await mcp('draw_picture', {
        frameId: picture.frameId, area: { x: 380, y: 300, toX: 480, toY: 478 }, width: 100, height: 100,
        pencil: button('Pencil'), brush: button('Brushes'), bucket: button('Fill with color', 'Fill'), mixer: button('Edit colors', 'Edit color'),
        shapes: [{ path: 'M0 0H100V100H0Z', color: '#24407a', fill: true }, { path: 'M85 50A35 35 0 1 1 15 50A35 35 0 1 1 85 50Z', color: '#f2b84b', fill: true }],
      });
      assert.equal(painted.shapes, 2);
      checkUnseen();
      console.log('Painted two filled shapes in exact colors in ' + (Date.now() - painting) + ' ms.');
      // One step sets an exact color. A window for colors that is already open is used as it is.
      const coloring = Date.now();
      await step([{ do: 'color', text: '#ff1493' }]);
      const oneStep = Date.now() - coloring;
      if (button('Edit colors', 'Edit color')) {
        await step([{ do: 'click', target: button('Edit colors', 'Edit color') }, { do: 'color', text: '#1e90ff' }]);
        const { controls: after } = await mcp('read_controls', {});
        assert.ok(!after.some((line) => /field “Red/.test(line)), 'The window for colors is closed again');
      }
      console.log('Set an exact color in one step in ' + oneStep + ' ms.');
      const lettering = Date.now(), canvas = await mcp('observe');
      const card = await mcp('draw_picture', {
        frameId: canvas.frameId, area: { x: 345, y: 490, toX: 595, toY: 725 }, width: 400, height: 340,
        pencil: button('Pencil'), brush: button('Brushes'), bucket: button('Fill with color', 'Fill'), mixer: button('Edit colors', 'Edit color'),
        shapes: [
          { path: 'M0 0H400V340H0Z', color: '#fff0f5', fill: true },
          { path: 'M200 225C80 145 95 30 160 30C185 30 200 50 200 65C200 50 215 30 240 30C305 30 320 145 200 225Z', color: '#e0245e', fill: true },
          { text: 'I love you baby', box: { x: 30, y: 245, toX: 370, toY: 325 }, font: 'Comic Sans MS', bold: true, color: '#7a1fa2' },
        ],
      });
      assert.equal(card.shapes, 3);
      console.log('Drew a heart with words under it in ' + (Date.now() - lettering) + ' ms.');
      if (process.env.WORMDIVE_QA_CAPTURE) await writeFile(process.env.WORMDIVE_QA_CAPTURE + '-picture.jpg', Buffer.from((await mcp('observe')).image.data, 'base64'));
      // The whole picture is taken back with one step, and closing asks about the rest instead of leaving the app open.
      const undoing = Date.now();
      const undone = await step([{ do: 'undo' }]);
      console.log('Took a picture back in ' + (Date.now() - undoing) + ' ms: ' + undone.completed[0]);
      if (process.env.WORMDIVE_QA_CAPTURE) await writeFile(process.env.WORMDIVE_QA_CAPTURE + '-undone.jpg', Buffer.from((await mcp('observe')).image.data, 'base64'));
    }
    // Closing asks about unsaved work.
    const mine = () => paints().filter((id) => !before.has(id)).length;
    const running = mine();
    const asked = mcp('run_plan', { steps: [{ do: 'window', change: 'close', target: 'Paint' }] });
    // A failure below must be the one that is reported.
    asked.catch(() => {});
    await eventually('A card asks what to do with the picture', async () => (await readState()).review?.choices?.length === 3, 10_000);
    if (process.env.WORMDIVE_QA_CAPTURE) await pictureOfCard();
    await answerQuestion('Cancel');
    assert.match((await asked).question, /left it open/);
    assert.equal(mine(), running, 'Nothing is lost before the user decides');
    const again = mcp('run_plan', { steps: [{ do: 'window', change: 'close', target: 'Paint' }] });
    await eventually('The card asks again', async () => (await readState()).review?.choices, 10_000);
    await answerQuestion('Don’t save');
    assert.match((await again).completed[0], /^closed “/);
    await eventually('Paint is closed', () => mine() < running, 5000);
    console.log('Paint asked about the unsaved picture, waited for the answer, and closed.');
    await mcp('finish_session', { summary: 'General tools verified.' });
  } finally {
    if (explorer) await mcp('run_plan', { steps: [{ do: 'window', change: 'close', target: label }] }, false).catch(() => {});
    for (const id of paints()) if (!before.has(id)) execFileSync('taskkill', ['/f', '/pid', id]);
    await rm(work, { recursive: true, force: true });
  }
}

// A new user: no settings saved, no switches changed, a spoken sentence, and the real Notepad.
async function verifyFirstUse({ hud, voice, folder }) {
  const { NativeDesktop } = require('../src/native.cjs');
  const readState = () => hud.evaluate('window.wormdive.call("state")');
  const notepads = () => execFileSync('tasklist', ['/fi', 'imagename eq notepad.exe', '/fo', 'csv', '/nh'], { encoding: 'utf8' })
    .split('\n').filter((line) => /^"notepad/i.test(line)).map((line) => line.split('","')[1]);
  const before = new Set(notepads());
  const mine = () => notepads().filter((id) => !before.has(id));
  const native = new NativeDesktop(join(root, 'build', 'WormDiveNative.exe'));
  await new Promise((done) => native.once('ready', done));
  const display = (await native.request('displays')).find(({ primary }) => primary).id;
  const written = async () => (await native.request('controls', { display, text: true })).text;
  const answer = (count) => eventually('Reply ' + count, async () => {
    const current = await readState();
    if (current.error) throw new Error(current.error + ' ' + JSON.stringify(current.messages));
    const replies = current.messages.filter(({ role }) => role === 'model');
    return !current.session && replies.length === count && replies.at(-1).text;
  }, 25_000);
  try {
    await delay(650);
    // Real key presses, as from the keyboard.
    const user32 = require('koffi').load('user32.dll');
    const keybd = user32.func('void __stdcall keybd_event(uint8_t key, uint8_t scan, uint32_t flags, uintptr_t extra)');
    const own = () => readState().then(({ bubbleShown }) => bubbleShown);
    const down = (...keys) => { for (const key of keys) keybd(key, 0, 0, 0); };
    const up = (...keys) => { for (const key of keys.reverse()) keybd(key, 0, 2, 0); };
    down(17, 18, 87); up(17, 18, 87);
    await eventually('The key hides the bubble', async () => !await own(), 3000);
    down(17, 18, 87); up(17, 18, 87);
    await eventually('The key shows the bubble again', own, 3000);
    down(17, 18, 32);
    await eventually('Recording', async () => (await readState()).voicePhase === 'recording');
    await delay(voice.duration);
    // The sample would play again for the next microphone that opens.
    await hud.evaluate('window.wormdiveSound.openMicrophone = async () => new AudioContext().createMediaStreamDestination().stream; true');
    up(17, 18, 32);
    const released = Date.now();
    console.log('Hide, show, and hold to talk worked from the keyboard. Reply: ' + await answer(1) + ' (' + ((Date.now() - released) / 1000).toFixed(1) + ' s after release)');
    assert.equal(mine().length, 1, 'A new Notepad opened');
    assert.equal((await written())?.trim().toLowerCase(), 'good morning');
    let count = 1;
    const say = async (text) => {
      await delay(700);
      await hud.evaluate('window.wormdive.call("prompt",' + JSON.stringify({ text, mode: 'control' }) + ').then(() => true)');
      const reply = answer(++count);
      if (/don't save/.test(text)) {
        await eventually('Asks before discarding', async () => (await readState()).review, 12_000);
        await answerQuestion('Allow');
      }
      console.log(text + ' -> ' + await reply);
    };
    await say('maximize it');
    await say('scroll to the bottom');
    await say('select all and copy it');
    // The user moves the mouse and switches to another window while WormDive is typing.
    const other = await testWindows.openCharacterMap();
    await say('press backspace');
    const long = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike '.repeat(5).trim();
    const typing = say('type ' + long);
    await eventually('Typing began', async () => (await written())?.includes('bravo charlie'), 6000);
    for (let i = 0; i < 4; i++) { testWindows.nudge(); await delay(60); }
    await other.focus();
    for (let i = 0; i < 6; i++) { testWindows.nudge(); await delay(120); }
    assert.equal(other.focused, true, 'WormDive does not take the screen back while the mouse is in use');
    await eventually('It shows that it is paused', async () => (await readState()).status === 'Paused while you use the PC', 3000);
    await typing;
    const after = (await written()).trim().toLowerCase();
    assert.equal(after, long, 'Every character once: ' + after);
    assert.equal(other.text, '', 'Nothing was typed into the window the user opened');
    other.close();
    // "Hold on" stops in the middle of the text until "continue", however long that takes.
    await say('select all');
    const slow = say('type ' + long);
    await eventually('Typing began again', async () => { const text = await written(); return text?.length > 30 && text.length < 200; }, 6000);
    const tell = (text) => hud.evaluate('window.wormdive.call("prompt", ' + JSON.stringify({ text, mode: 'control' }) + ')');
    await tell('hold on a second');
    await delay(250);
    const held = await written();
    await delay(2500);
    assert.equal(await written(), held, 'Nothing is typed while paused');
    assert.match((await readState()).status, /^Paused/);
    await tell('okay, continue');
    await slow;
    assert.equal((await written()).trim().toLowerCase(), long);
    console.log('Pause and continue: stopped after ' + held.length + ' characters, then finished the rest.');
    // "Stop" ends the task wherever it was typed or said.
    await say('select all');
    const messages = (await readState()).messages.filter(({ role }) => role === 'model').length;
    await tell('type ' + long);
    await eventually('Typing began once more', async () => { const text = await written(); return text?.length > 10 && text.length < 200; }, 6000);
    await tell('stop');
    await eventually('Stop ended the task', async () => !(await readState()).session, 2000);
    const left = await written();
    await delay(700);
    assert.equal(await written(), left, 'Nothing is typed after "stop"');
    count += (await readState()).messages.filter(({ role }) => role === 'model').length - messages;
    await say('select all');
    await say('type hi');
    const note = join(folder, 'worm notes.txt');
    await say('save it as ' + note);
    assert.equal((await readFile(note, 'utf8')).trim().toLowerCase(), 'hi');
    await say('type again and save it');
    // Separate commands read like normal writing.
    assert.equal((await readFile(note, 'utf8')).trim().toLowerCase(), 'hi again');
    await say('type unsaved');
    await say("close this window and click don't save");
    assert.equal(mine().length, 0, 'The new Notepad closed');
    assert.deepEqual(notepads().filter((id) => before.has(id)).length, before.size, 'Notepad windows the user already had are untouched');
    console.log('First use: a spoken sentence with default settings opened the real Notepad and typed into it.');
  } finally {
    for (const id of mine()) execFileSync('taskkill', ['/f', '/pid', id]);
    native.close();
  }
}

// One command with the name, ordinary talk, then a change without the name. A plain command needs no provider.
async function verifyFollowUp({ folder, panel, hud }) {
  const readState = () => panel.evaluate('window.wormdive.call("state")');
  const target = await testWindows.openNotepad(folder, 'Voice Verification');
  await panel.evaluate('window.wormdive.call("save",' + JSON.stringify({
    provider: 'compatible', model: 'unused', base: 'http://127.0.0.1:9/v1',
    accountId: 'default', accountName: 'Default', priority: 10, includeInFallback: false, fallbackEnabled: false,
    key: '', removeKey: false, speed: 'fast', shortcut: 'Control+Alt+Shift+F11', approvals: 'important',
  }) + ')');
  // Record the natural voice instead of playing it. The Windows voice must not be needed.
  await hud.evaluate(`window.said = []; window.basicVoice = 0; window.speechSynthesis.speak = () => { window.basicVoice++; };
    AudioBufferSourceNode.prototype.start = function () {
      const samples = this.buffer.getChannelData(0);
      window.said.push({ seconds: this.buffer.duration, peak: samples.reduce((top, value) => Math.max(top, Math.abs(value)), 0), at: Date.now() });
      setTimeout(() => this.dispatchEvent(new Event('ended')), 50);
    }; true`);
  await hud.evaluate('window.wormdive.voiceMode("control")');
  await click(hud, '#hud-mic');
  await eventually('The first command and the unnamed change both ran', async () => {
    const current = await readState();
    if (current.error) throw new Error(current.error + ' ' + JSON.stringify(current.messages));
    return !current.session && current.messages.filter(({ role }) => role === 'model').length === 2;
  }, 35_000).catch(async (error) => {
    const { messages, status, session, handsFree, voicePhase } = await readState();
    throw new Error(error.message + ' ' + JSON.stringify({ messages, status, session, handsFree, voicePhase, typed: target.text, label: await hud.evaluate('document.querySelector(".mic-state").textContent') }));
  });
  const { messages } = await readState();
  const asked = messages.filter(({ role }) => role === 'user').map(({ text }) => text);
  assert.equal(asked.length, 2, asked.join(' | '));
  assert.doesNotMatch(asked.join(' '), /weather/i);
  assert.match(target.text, /^hands.free works\.?$/i);
  assert.equal(target.selection.text, target.text, 'The spoken change selected everything');
  await eventually('Both replies were spoken', () => hud.evaluate('window.said.length >= 2'), 8000);
  const said = await hud.evaluate('window.said');
  assert.ok(said.every(({ seconds, peak }) => seconds > 0.5 && peak > 0.05), JSON.stringify(said));
  assert.equal(await hud.evaluate('window.basicVoice'), 0);
  await delay(400);
  assert.equal(await replyPage.evaluate('getComputedStyle(document.querySelector("#reply")).opacity'), '1');
  if (process.env.WORMDIVE_QA_CAPTURE) await writeFile(process.env.WORMDIVE_QA_CAPTURE, Buffer.from((await replyPage.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  await click(hud, '.mic-stop');
  console.log('A change spoken without the name ran after ordinary talk was ignored, both replies were spoken by the natural voice, and no provider was called.');
}

// Real apps and a real page in the default browser. Plain commands must not reach the provider at all.
// Windows, text, the mouse, and scrolling in real windows, in everyday words and without any AI.
async function verifyEveryday({ folder, panel, hud }) {
  const { NativeDesktop } = require('../src/native.cjs');
  const readState = () => panel.evaluate('window.wormdive.call("state")');
  const one = await testWindows.openNotepad(folder, 'Everyday One ' + unique(folder), 'first line');
  const two = await testWindows.openNotepad(folder, 'Everyday Two ' + unique(folder), 'other text');
  const native = new NativeDesktop(join(root, 'build', 'WormDiveNative.exe'));
  await new Promise((done) => native.once('ready', done));
  // No request may get this far. When one does, the answer says why.
  const fake = await listen(async (request, response) => {
    let source = '';
    for await (const chunk of request) source += chunk;
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ choices: [{ message: { content: 'NEEDED THE AI: ' + JSON.stringify([JSON.parse(source).messages.at(-1).content].flat().map((part) => part.text ?? part).filter((part) => typeof part === 'string')).slice(-900) } }] }));
  });
  await panel.evaluate('window.wormdive.call("save",' + JSON.stringify({
    provider: 'compatible', model: 'everyday-qa', base: 'http://127.0.0.1:' + fake.address().port + '/v1', accountId: 'default', accountName: 'Default', priority: 10,
    includeInFallback: false, fallbackEnabled: false, key: '', removeKey: false, speed: 'fast', shortcut: 'Control+Alt+Shift+F11', approvals: 'important', speakReplies: false,
  }) + ')');
  const window = async (target) => (await native.request('findWindows', { query: '' })).find(({ handle }) => handle === String(target.handle));
  const shown = (await native.request('displays')).find(({ primary }) => primary).bounds;
  const say = async (text, pattern) => {
    await delay(500);
    // Somebody who starts to use the PC must not lose text to this check.
    if (/^(?:delete|select everything|type|paste)/i.test(text)) assert.equal(String(testWindows.front()), String(two.handle), 'Another window came to the front, so “' + text + '” was not sent');
    const began = Date.now(), states = [];
    await hud.evaluate('window.wormdive.call("prompt",' + JSON.stringify({ text, mode: 'control' }) + ').then(() => true)');
    const reply = await eventually('Finished: ' + text, async () => {
      const current = await readState();
      if (states.at(-1)?.status !== current.status) states.push({ at: ((Date.now() - began) / 1000).toFixed(1), status: current.status });
      if (current.error) throw new Error(current.error);
      // Only the latest messages are kept, so their number says nothing.
      const asked = current.messages.findLastIndex(({ role }) => role === 'user');
      return !current.session && current.messages[asked]?.text === text && current.messages.slice(asked).findLast(({ role }) => role === 'model')?.text;
    // Several shapes take their time, and more when the user moves the mouse in between.
    }, /^draw|gradient/i.test(text) ? 40_000 : 15_000).catch((error) => { throw new Error(error.message + '. Shown: ' + states.map(({ at, status }) => at + ' s ' + status).join(' | ')); });
    if (Date.now() - began > 14_000) console.log('Slow. Shown: ' + states.map(({ at, status }) => at + ' s ' + status).join(' | '));
    assert.doesNotMatch(reply, /NEEDED THE AI/, text);
    if (pattern) assert.match(reply, pattern, text);
    console.log(((Date.now() - began) / 1000).toFixed(1) + ' s  ' + text + '  ->  ' + reply);
    await delay(150);
    return reply;
  };
  const shapes = async () => {
    // A plain shape, with friendly words in front and no app named.
    const paints = () => execFileSync('tasklist', ['/fi', 'imagename eq mspaint.exe', '/fo', 'csv', '/nh'], { encoding: 'utf8' }).split('\n').filter((line) => /^"mspaint/i.test(line)).map((line) => line.split('","')[1]);
    const painting = new Set(paints());
    try {
      await say('Yo, what’s up? Draw a heart.', /drew a red heart in Paint/);
      if (!['turns', 'text'].includes(process.env.WORMDIVE_QA_ONLY)) {
      await say('Draw a small blue star', /drew a blue star in Paint/);
      await say('Draw a lightning bolt, a green octagon and two left arrows', /drew a gold lightning, a green octagon and two blue left arrows in Paint/);
      }
      if (process.env.WORMDIVE_QA_ONLY !== 'text') {
      await say('Draw an upside-down purple triangle', /drew an upside-down purple triangle in Paint/);
      await say('Make it bigger', /changed the drawing to an upside-down purple triangle/);
      await say('Rotate it 45 degrees to the left', /changed the drawing to a tilted purple triangle/);
      }
      const written = async (text, pattern) => {
        const reply = await say(text, pattern);
        if (process.env.WORMDIVE_QA_CAPTURE) await writeFile(process.env.WORMDIVE_QA_CAPTURE + '-text' + ++texts + '.jpg', Buffer.from((await native.request('capture', { display: (await native.request('displays')).find(({ primary }) => primary).id, maxWidth: 1400, pixels: 1_100_000 })).data, 'base64'));
        return reply;
      };
      let texts = 0;
      await written('Write "Hello Worms" in bold italic red Comic Sans in Paint', /drew the text “Hello Worms” in red in Paint/);
      await written('Change the font to Impact', /changed the drawing/);
      await written('Make it size 40', /changed the drawing/);
      await written('Make it underlined and blue', /in blue in Paint/);
      await written('Make it say Bye', /the text “Bye”/);
      await written('Move the text up', /changed the drawing/);
      await written('Make it a gradient from red to blue', /in red to blue/);
      if (process.env.WORMDIVE_QA_ONLY !== 'text') {
      await say('Flip the picture horizontally', /flipped the picture horizontally/);
      await say('Resize the picture to 600 by 400', /resized the picture to 600 by 400/);
      }
      if (process.env.WORMDIVE_QA_CAPTURE) execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location,[Drawing.Point]::Empty,$b.Size); $i.Save("' + process.env.WORMDIVE_QA_CAPTURE + '-shapes.png")']);
    } finally { for (const id of paints()) if (!painting.has(id)) execFileSync('taskkill', ['/f', '/pid', id]); }
  };
  try {
    if (['shapes', 'turns', 'text'].includes(process.env.WORMDIVE_QA_ONLY)) return await shapes();
    const names = [one, two].map(({ title }) => title.replace(/\.txt.*/, ''));
    await say('Put ' + names[0] + ' on the left and ' + names[1] + ' on the right', /left.*right/);
    const [a, b] = [(await window(one)).area, (await window(two)).area];
    assert.ok(Math.abs(a.width - b.width) < 6 && Math.abs(a.x + a.width - b.x) < 24 && Math.abs(a.width * 2 - shown.width) < 60, JSON.stringify({ a, b, shown }));
    await say('Make the window smaller', /smaller/);
    const small = (await window(two)).area;
    assert.ok(small.width < b.width && small.height < b.height, 'It got smaller');
    await say('Center the window', /centered/);
    const middle = (await window(two)).area;
    assert.ok(Math.abs(middle.x + middle.width / 2 - shown.x - shown.width / 2) < 40, JSON.stringify({ middle, shown }));
    await say('Move this window to the left a little', /moved/);
    assert.ok((await window(two)).area.x < middle.x - 20);
    await say("Why don't you hide this for me?", /minimized/);
    assert.equal((await window(two)).minimized, true);
    await say('Bring it back', /brought back/);
    assert.equal((await window(two)).minimized, false);
    await say('Maximize ' + names[1], /maximized/);
    await say('un-maximize this', /restored/);
    assert.ok((await window(two)).area.width < shown.width - 20);
    await say('Put it in the top right corner', /top right corner/);
    const corner = (await window(two)).area;
    assert.ok(corner.x > shown.x + shown.width / 3 && corner.height < shown.height * .6, JSON.stringify(corner));

    await two.focus();
    await say('Delete everything');
    await eventually('The text is gone', () => two.text === '', 3000);
    await say('Type good morning my friend');
    await say('Delete the last word');
    await eventually('One word less', () => two.text.trim() === 'good morning my', 3000);
    await say('Undo that');
    await say('Select everything and cut it');
    await eventually('The text was cut', () => two.text === '', 3000);
    await say('Paste it here');
    await eventually('The text is back', () => /good morning/.test(two.text), 3000);
    await say('Go to the end');
    await say('New line');
    await say('Type second');
    await eventually('A second line', () => /good morning[^]*\n[^]*second/.test(two.text), 3000);
    await say('Save my work', /saved/);
    await eventually('The file on the disk has it', async () => /second/.test(await readFile(two.file, 'utf8')), 3000);
    await say('Snap this window left', /left/);
    // What only tells something or keeps a note
    await say('What time is it?', /^It’s \d+:\d\d [AP]M\.$/);
    await say('What’s 15% of 80?', /^That’s 12\.$/);
    await say('How much space is left?', /GB free/);
    await say('Remind me in 3 hours to check the oven and close the door', /^I’ll remind you at .* to check the oven and close the door\.$/);
    await say('Set a timer for 4 seconds', /timer is running/);
    await eventually('The timer rings', async () => (await readState()).messages.some(({ text }) => text === 'Time’s up.'), 8000);
    await say('What reminders do I have?', /one: reminder to check the oven/);
    await say('Cancel my reminder', /cancelled the reminder/);
    // The PC is never restarted without a yes.
    await hud.evaluate('window.wormdive.call("prompt",' + JSON.stringify({ text: 'Restart my computer', mode: 'control' }) + ').then(() => true)');
    assert.match((await eventually('It asks before a restart', async () => (await readState()).review, 5000)).reason, /Restart the PC now/);
    await answerQuestion('Decline');
    await eventually('Nothing was restarted', async () => !(await readState()).session, 5000);
    await say('Go to the top');
    await say('Move the mouse to the middle', /moved the mouse/);
    const mouse = await native.request('cursor');
    assert.ok(Math.abs(mouse.x - shown.x - shown.width / 2) < 4, JSON.stringify(mouse));
    await say('Hover over Format', /pointed at/);
    await say('Click here', /clicked there/);
    testWindows.press(27); testWindows.press(27);

    // The answers next to a question work with the mouse. The file was saved above, so it needs a change to ask about.
    await two.focus();
    await say('Type more');
    for (const answer of ['Cancel', 'Don’t save']) {
      await delay(600);
      await hud.evaluate('window.wormdive.call("prompt",' + JSON.stringify({ text: 'Close this window', mode: 'control' }) + ').then(() => true)');
      const review = await eventually('It asks about the text', async () => (await readState()).review, 8000);
      const clicked = await clickQuestion(answer);
      console.log('Clicked “' + answer + '” ' + JSON.stringify({ placed: review.placed, ...clicked }));
      await eventually('The click on “' + answer + '” counts', async () => !(await readState()).review, 3000);
      await eventually('Finished', async () => !(await readState()).session, 8000);
      assert.equal(two.open, answer === 'Cancel');
    }

    // The buttons of the bar too, after it was hidden.
    for (let turn = 0; turn < 2; turn++) {
      await hud.evaluate('window.wormdive.call("hide-bubble").then(() => true)');
      await eventually('The bar is hidden', async () => !(await readState()).bubbleShown, 3000);
      await delay(300);
      testWindows.press(17, 18, 87);
      await eventually('The bar is back', async () => (await readState()).bubbleShown, 3000);
      await delay(500);
      const before = (await readState()).handsFree;
      const spot = await hud.evaluate(`(() => { const box = document.querySelector('#hud-mic').getBoundingClientRect();
        return { x: Math.round((screenX + box.x + box.width / 2) * devicePixelRatio), y: Math.round((screenY + box.y + box.height / 2) * devicePixelRatio) }; })()`);
      await testWindows.pressAt(spot.x, spot.y);
      await eventually('The microphone in the bar reacts to the mouse', async () => (await readState()).handsFree !== before, 4000);
    }
    console.log('The bar reacts to the mouse after it was hidden.');

    await shapes();

    // Files, in a folder of this test.
    const place = join(folder, 'Everyday Files');
    await mkdir(join(place, 'Papers'), { recursive: true });
    await writeFile(join(place, 'Budget.txt'), 'numbers');
    const there = (path) => stat(join(place, path)).then(() => true, () => false);
    spawn(join(process.env.SystemRoot, 'explorer.exe'), [place], { stdio: 'ignore' });
    const folderInFront = () => /(?:^|\\)Everyday Files$/.test(testWindows.titleOf(testWindows.front()));
    try {
      await eventually('The folder is open', async () => (await native.request('findWindows', { query: 'Everyday Files' })).length, 10_000);
      await delay(900);
      if (!folderInFront()) await say('Go to Everyday Files');
      assert.ok(folderInFront(), testWindows.titleOf(testWindows.front()));
      await say('Make a new folder called Work');
      await eventually('The new folder', () => there('Work'), 4000);
      await say('Rename Budget to Summary');
      await eventually('The new name', () => there('Summary.txt'), 4000);
      await say('Drag Summary into Papers', /dragged/);
      await eventually('The file is in the other folder', () => there('Papers/Summary.txt'), 5000);
    } finally { if (folderInFront()) testWindows.press(18, 115); }
  } finally { native.close?.(); native.child?.kill(); }
}

// Paint is open, large, and in view before the AI is asked anything, so its first answer can already draw.
// A chat on a page of its own, in a browser with its own empty profile. Nobody receives anything.
const CHAT_PAGE = `<!doctype html><meta charset="utf-8"><title>@Dan - Test Chat</title><style>body{font:18px Segoe UI;margin:40px}#box{border:1px solid #888;padding:12px;min-height:26px;white-space:pre-wrap}li{white-space:pre-wrap}</style>
<h1>Dan</h1><ul id="list"><li>Are you there?</li></ul><div id="box" contenteditable="plaintext-only" role="textbox" aria-multiline="true" aria-label="Message @Dan"></div>
<script>const box = document.querySelector('#box'), say = () => fetch('/state', { method: 'POST', body: JSON.stringify({ lines: [...document.querySelectorAll('li')].map((line) => line.textContent), draft: box.innerText }) });
box.addEventListener('keydown', (event) => { if (event.key !== 'Enter' || event.shiftKey) return; event.preventDefault(); const text = box.innerText.trim(); if (!text) return; box.textContent = '';
if (/^stuck/i.test(text)) { box.textContent = text; return say(); }
setTimeout(() => { const line = document.createElement('li'); line.textContent = text; list.append(line); say(); }, 400); });
box.addEventListener('input', say); say(); box.focus();</script>`;

async function verifyMessages({ panel, hud, folder }) {
  const readState = () => panel.evaluate('window.wormdive.call("state")');
  let chat = null, answer;
  const page = await listen(async (request, response) => {
    let source = '';
    for await (const chunk of request) source += chunk;
    if (request.method === 'POST') chat = JSON.parse(source);
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(request.method === 'POST' ? 'ok' : CHAT_PAGE);
  });
  const asked = [];
  const fake = await listen(async (request, response) => {
    let source = '';
    for await (const chunk of request) source += chunk;
    const { messages } = JSON.parse(source), result = messages.findLast(({ role }) => role === 'tool')?.content ?? null;
    asked.push({ result, request: JSON.stringify(messages.filter(({ role }) => role === 'user').map(({ content }) => typeof content === 'string' ? content : content.filter(({ text }) => text).map(({ text }) => text).join(' '))).slice(0, 3000) });
    const message = result ? { content: /could not|still in the field|did not want/.test(result) ? 'It was not sent.' : 'NOT EXPECTED' }
      : { content: null, tool_calls: [{ id: 'send-' + asked.length, type: 'function', function: { name: 'run_plan', arguments: JSON.stringify({ steps: [{ do: 'open_app', target: 'Test Chat', new: false }, { do: 'send', person: 'Dan', text: answer }], reply: 'I sent it to Dan.' }) } }] };
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ choices: [{ message }] }));
  });
  await panel.evaluate('window.wormdive.call("save",' + JSON.stringify({
    provider: 'compatible', model: 'message-qa', base: 'http://127.0.0.1:' + fake.address().port + '/v1', accountId: 'default', accountName: 'Default', priority: 10,
    includeInFallback: false, fallbackEnabled: false, key: '', removeKey: false, speed: 'fast', shortcut: 'Control+Alt+Shift+F11', approvals: 'important', speakReplies: false,
  }) + ')');
  const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].map((base) => join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find((file) => require('node:fs').existsSync(file));
  assert.ok(edge, 'This check needs Microsoft Edge');
  // Not with start(), which hides the window.
  const browser = spawn(edge, ['--user-data-dir=' + join(folder, 'edge'), '--no-first-run', '--no-default-browser-check', '--window-size=1000,800', '--app=http://127.0.0.1:' + page.address().port + '/chat'], { stdio: 'ignore' });
  children.push(browser);
  try {
    await eventually('The chat is open', () => chat, 20_000);
    const { NativeDesktop } = require('../src/native.cjs'), native = new NativeDesktop(join(root, 'build', 'WormDiveNative.exe'));
    await eventually('The chat is listed', async () => (await native.request('findWindows', { query: '' })).some(({ title }) => /Test Chat$/.test(title)), 8_000).catch(async (error) => { throw new Error(error.message + ' ' + JSON.stringify((await native.request('findWindows', { query: 'msedge' }).catch((problem) => problem.message)))); }).finally(() => native.close());
    await delay(1000);
    const review = (words) => eventually('The wording is shown', async () => {
      const { review, error } = await readState();
      if (error) throw new Error(error);
      return review?.reason.includes(words) && review;
    }, 20_000).catch(async (error) => { throw new Error(error.message + ' ' + JSON.stringify({ results: asked.map(({ result }) => result?.slice(0, 400)), last: asked.at(-1)?.request.slice(-300), chat, state: (await readState()).messages.slice(-5), status: (await readState()).status })); });
    const over = async () => { await eventually('The task ended', async () => !(await readState()).session, 20_000); return (await readState()).messages.findLast(({ role }) => role === 'model').text; };
    const type = (text) => hud.evaluate('window.wormdive.call("prompt",' + JSON.stringify({ text, mode: 'control' }) + ').then(() => true)');

    answer = 'Skydive is cooked, and I will tell you why later.\nSee you at 5 :)';
    let began = Date.now();
    await type('Tell Dan that Skydive is cooked');
    const shown = await review('Skydive is cooked');
    assert.equal(shown.reason.replace(/\s+/g, ' '), 'Send this to Dan? “' + answer.replace('\n', ' ') + '”');
    assert.deepEqual(chat.lines, ['Are you there?'], 'Nothing goes out before the answer');
    if (process.env.WORMDIVE_QA_CAPTURE) await pictureOfCard();
    const waited = Date.now();
    await clickQuestion('Send');
    assert.equal(await over(), 'I sent it to Dan.');
    assert.equal(chat.lines.length, 2, JSON.stringify(chat));
    assert.equal(chat.lines[1].replace(/\s+/g, ' '), answer.replace('\n', ' '));
    assert.equal(asked.length, 1, 'One AI call is enough');
    console.log('Typed request: shown after ' + ((waited - began) / 1000).toFixed(1) + ' s, sent and confirmed ' + ((Date.now() - waited) / 1000).toFixed(1) + ' s after the answer began.');

    // The AI works a task out once. The next time WormDive does the same steps with the new words by itself.
    answer = 'We leave at nine';
    began = Date.now();
    await type('Tell Dan that we leave at nine');
    await review(answer);
    const slow = Date.now() - began;
    await clickQuestion('Send');
    await over();
    const known = asked.length;
    began = Date.now();
    await type('Tell Dan that the soup is hot');
    await review('The soup is hot');
    const fast = Date.now() - began;
    await clickQuestion('Send');
    await over();
    assert.equal(asked.length, known, 'The second time needs no AI');
    assert.equal(chat.lines.at(-1), 'The soup is hot');
    console.log('Recipe: the question came after ' + (slow / 1000).toFixed(1) + ' s with an instant stand-in AI, and after ' + (fast / 1000).toFixed(1) + ' s without any AI.');
    const lines = chat.lines.length;

    answer = 'Do not send this';
    await type('Tell Dan something else');
    await review(answer);
    await clickQuestion('Don’t send');
    await over();
    assert.equal(chat.lines.length, lines, 'A declined message stays out of the chat');

    // The app keeps it in the field: this must not be reported as sent.
    answer = 'Stuck in traffic';
    await type('Tell Dan I am stuck in traffic');
    // The declined words are still in the field. They are WormDive's own, so they make way.
    await review(answer);
    await clickQuestion('Send');
    assert.equal(await over(), 'It was not sent.');
    assert.match(asked.at(-1).result, /still in the field, so it was not sent/);

    answer = 'The boat is ready, and we leave at seven.';
    const calls = asked.length;
    began = Date.now();
    await click(hud, '#hud-mic');
    await eventually('It asks for the words', async () => (await readState()).messages.some(({ text }) => text === 'What should it say?'), 25_000);
    assert.equal(asked.length, calls, 'Half a message is not sent to the AI');
    await review(answer);
    assert.equal(asked.length, calls + 1);
    assert.match(asked.at(-1).request, /send Dan a message.*boat is ready.*(?:seven|7)/i);
    await clickQuestion('Send');
    await over();
    assert.equal(chat.lines.at(-1), answer, JSON.stringify({ chat, result: asked.at(-1).result?.slice(0, 500), said: (await readState()).messages.slice(-7) }));
    console.log('Dictated with two pauses: collected whole, shown, sent, and seen in the chat. ' + asked.at(-1).request.slice(-120));
  } finally {
    browser.kill();
  }
}

// Icons without a name, drawn on a canvas, which are somewhere else after every reload.
const ICON_PAGE = `<!doctype html><meta charset="utf-8"><title>Test Icons</title><style>body{margin:0;background:#dde}canvas{display:block}</style><canvas id="c" width="1000" height="700"></canvas>
<script>const c = document.querySelector('#c'), g = c.getContext('2d'), n = Number(new URLSearchParams(location.search).get('n') || 0);
const spots = { star: [150 + n * 210, 200 + n * 90], ring: [600 - n * 130, 420 - n * 60], empty: [500, 640] }, hits = [];
function draw() { g.clearRect(0, 0, 1000, 700); const [sx, sy] = spots.star, [rx, ry] = spots.ring; g.fillStyle = '#c22'; g.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 9 : 24, a = i * Math.PI / 5; g.lineTo(sx + r * Math.sin(a), sy - r * Math.cos(a)); } g.fill(); g.strokeStyle = '#237'; g.lineWidth = 9; g.beginPath(); g.arc(rx, ry, 18, 0, 7); g.stroke(); }
const say = () => fetch('/state', { method: 'POST', body: JSON.stringify({ n, hits, places: Object.fromEntries(Object.entries(spots).map(([name, [x, y]]) => [name, [(screenX + (outerWidth - innerWidth) / 2 + x) * devicePixelRatio, (screenY + outerHeight - innerHeight - (outerWidth - innerWidth) / 2 + y) * devicePixelRatio]])) }) });
c.addEventListener('click', ({ offsetX, offsetY }) => { hits.push(['star', 'ring'].find((name) => Math.hypot(spots[name][0] - offsetX, spots[name][1] - offsetY) < 25) || 'nothing'); say(); }); const path = []; let down = false; addEventListener('mousedown', (e) => { down = true; path.length = 0; path.push([e.clientX, e.clientY]); }); addEventListener('mousemove', (e) => down && path.push([e.clientX, e.clientY])); addEventListener('mouseup', () => { down = false; if (path.length > 5) { hits.push([path[0], path.at(-1), path.length].join()); say(); } });
draw(); setTimeout(say, 600);</script>`;

async function verifyRecipes({ panel, hud, folder }) {
  const readState = () => panel.evaluate('window.wormdive.call("state")');
  let icons = null, calls = 0;
  const page = await listen(async (request, response) => {
    let source = '';
    for await (const chunk of request) source += chunk;
    if (request.method === 'POST') icons = JSON.parse(source);
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(request.method === 'POST' ? 'ok' : ICON_PAGE);
  });
  const { NativeDesktop } = require('../src/native.cjs'), native = new NativeDesktop(join(root, 'build', 'WormDiveNative.exe'));
  await new Promise((done) => native.once('ready', done));
  const { bounds } = (await native.request('displays')).find(({ primary }) => primary);
  const results = [];
  const fake = await listen(async (request, response) => {
    let source = '';
    for await (const chunk of request) source += chunk;
    calls++;
    const { messages } = JSON.parse(source), used = messages.filter(({ role }) => role === 'tool');
    results.push(used.at(-1)?.content?.slice(0, 300) ?? /could not finish on its own[^"]{0,300}/.exec(source)?.[0] ?? 'asked at once');
    const frameId = [...source.matchAll(/frameId[\\":]+([0-9a-f-]{36})/g)].at(-1)?.[1], names = ['star', 'ring'];
    const call = (name, args) => ({ content: null, tool_calls: [{ id: 'call-' + calls, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
    let spot = icons.places[names[used.length - 1]];
    // This stand-in cannot see. It never clicks when something of the user lies over the page.
    if (spot && testWindows.under(...spot.map(Math.round)) !== 'Test Icons') spot = null;
    const line = /zigzag/.test(JSON.stringify(messages.filter(({ role }) => role === 'user').at(used.length ? 0 : -1)));
    const message = line && used.length === 1 ? call('draw', { frameId, strokes: [{ points: [{ x: 100, y: 600 }, { x: 200, y: 640 }, { x: 300, y: 600 }] }] }) : line && used.length ? { content: 'Done.' } : !used.length ? call('run_plan', { steps: [{ do: 'open_app', target: 'Test Icons', new: false }], look: true })
      : spot ? call('click', { frameId, x: Math.round((spot[0] - bounds.x) * 1000 / (bounds.width - 1)), y: Math.round((spot[1] - bounds.y) * 1000 / (bounds.height - 1)) }) : { content: 'Done.' };
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ choices: [{ message }] }));
  });
  await panel.evaluate('window.wormdive.call("save",' + JSON.stringify({
    provider: 'compatible', model: 'recipe-qa', base: 'http://127.0.0.1:' + fake.address().port + '/v1', accountId: 'default', accountName: 'Default', priority: 10,
    includeInFallback: false, fallbackEnabled: false, key: '', removeKey: false, speed: 'fast', shortcut: 'Control+Alt+Shift+F11', approvals: 'important', speakReplies: false,
  }) + ')');
  const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].map((base) => join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find((file) => require('node:fs').existsSync(file));
  let browser;
  const show = async (n) => {
    icons = null;
    browser?.kill();
    browser = spawn(edge, ['--user-data-dir=' + join(folder, 'icons' + n), '--no-first-run', '--no-default-browser-check', '--window-size=1000,760', '--app=http://127.0.0.1:' + page.address().port + '/icons?n=' + n], { stdio: 'ignore' });
    children.push(browser);
    await eventually('The icons are shown', () => icons?.n === n, 20_000);
    // A browser with a new profile takes no clicks at first. Only clicks that land in the test window are tried.
    const [x, y] = icons.places.empty.map(Math.round);
    const above = [];
    for (const until = Date.now() + 15_000; !icons.hits.length && Date.now() < until; await delay(500)) {
      const [window] = (await native.request('findWindows', { query: 'Test Icons' })) ?? [];
      if (window && !window.focused) await testWindows.bring(Number(window.handle));
      await delay(400);
      above.push(testWindows.under(x, y));
      if (above.at(-1) === 'Test Icons') await testWindows.pressAt(x, y);
    }
    assert.equal(icons.hits[0], 'nothing', 'The page answers clicks. Above it: ' + [...new Set(above)] + ' ' + JSON.stringify([x, y, testWindows.foregroundProcess(), browser.pid]));
    // Those clicks may not count as the person using the PC.
    await delay(1500);
  };
  const ask = async (text = 'Press the star and the ring in the test icons') => {
    const began = Date.now();
    await hud.evaluate('window.wormdive.call("prompt",' + JSON.stringify({ text, mode: 'control' }) + ').then(() => true)');
    await eventually('The task ended', async () => !(await readState()).session, 25_000).catch(async (error) => { const { messages, status, review } = await readState(); throw new Error(text + ': ' + error.message + JSON.stringify({ icons, calls, results: results.slice(-3), status, review, messages: messages.slice(-6) })); });
    await delay(300);
    return ((Date.now() - began) / 1000).toFixed(1);
  };
  try {
    await show(0);
    const first = await ask();
    const details = async () => JSON.stringify({ icons, calls, results, messages: (await readState()).messages.slice(-6) });
    assert.deepEqual(icons.hits.filter((hit) => hit !== 'nothing'), ['star', 'ring'], await details());
    const known = calls;
    await show(1);
    const second = await ask();
    assert.deepEqual(icons.hits.filter((hit) => hit !== 'nothing'), ['star', 'ring'], 'Found where they are now. ' + await details());
    assert.equal(calls, known, 'Without the AI');
    await ask('Draw a zigzag in the test icons');
    const drawn = icons.hits.findLast((hit) => /,/.test(hit)), asked = calls;
    assert.match(String(drawn), /,/, 'It was drawn. ' + await details());
    await ask('Please draw a zigzag in the test icons');
    assert.equal(calls, asked, 'The drawing is repeated without the AI');
    const [a, b] = [drawn, icons.hits.findLast((hit) => /,/.test(hit))].map((text) => text.split(',').slice(0, 4).map(Number));
    assert.ok(icons.hits.filter((hit) => /,/.test(hit)).length === 2 && a.every((value, i) => Math.abs(value - b[i]) <= 2), await details());
    console.log('A drawing was repeated at the same place without the AI.');
    console.log('Two icons without a name: ' + known + ' calls to an instant stand-in AI and ' + first + ' s the first time. In another place, no AI and ' + second + ' s the second time.');
  } finally { browser?.kill(); native.close(); }
}

async function verifyDrawing({ panel, hud, folder }) {
  const paints = () => execFileSync('tasklist', ['/fi', 'imagename eq mspaint.exe', '/fo', 'csv', '/nh'], { encoding: 'utf8' })
    .split('\n').filter((line) => /^"mspaint/i.test(line)).map((line) => line.split('","')[1]);
  const before = new Set(paints());
  const readState = () => panel.evaluate('window.wormdive.call("state")');
  const asked = [], statuses = new Map();
  let began, touched = false;
  const fake = await listen(async (request, response) => {
    let source = '';
    for await (const chunk of request) source += chunk;
    asked.push({ at: Date.now() - began, source });
    // Meanwhile the user goes on with something else, in a window that covers the picture.
    if (asked.length === 1) { await delay(300); await testWindows.openNotepad(folder, 'Something else', 'typing'); testWindows.nudge(); }
    await delay(600);
    const frameId = /frameId[\\":]+([0-9a-f-]{36})/.exec(source)?.[1];
    const draw = { frameId, reply: 'Here is your house.', area: { x: 60, y: 250, toX: 400, toY: 650 }, width: 400, height: 300, mixer: 'Edit colors', pencil: 'Pencil', bucket: 'Fill with color', shapes: [
      { path: 'M80 140H280V280H80Z', color: '#d9a066', fill: true }, { path: 'M60 140L180 40L300 140Z', color: '#a03020', fill: true }, { path: 'M160 200H200V280H160Z', color: '#5a3018', fill: true },
    ] };
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ choices: [{ message: asked.length > 1 ? { content: 'NOT EXPECTED' } : { content: null, tool_calls: [{ id: 'draw', type: 'function', function: { name: 'draw_picture', arguments: JSON.stringify(draw) } }] } }] }));
  });
  await panel.evaluate('window.wormdive.call("save",' + JSON.stringify({
    provider: 'compatible', model: 'draw-qa', base: 'http://127.0.0.1:' + fake.address().port + '/v1', accountId: 'default', accountName: 'Default', priority: 10,
    includeInFallback: false, fallbackEnabled: false, key: '', removeKey: false, speed: 'fast', shortcut: 'Control+Alt+Shift+F11', approvals: 'important', speakReplies: false,
  }) + ')');
  try {
    began = Date.now();
    // A hand on the mouse does not hold up opening and enlarging Paint.
    let moves = 0;
    const moving = setInterval(() => asked.length || ++moves > 40 ? clearInterval(moving) : testWindows.nudge(moves % 2 ? 9 : -9), 120);
    // "New" keeps a picture that is already open out of this.
    const text = before.size ? 'Skydive, open a new Paint, draw me a house.' : 'Skydive, open paint, draw me a house.';
    await hud.evaluate('window.wormdive.call("prompt",' + JSON.stringify({ text, mode: 'control' }) + ').then(() => true)');
    const reply = await eventually('The house is drawn', async () => {
      const current = await readState();
      // Somebody touches the mouse while a color is being mixed. The picture must be finished all the same.
      if (!touched && current.status === 'Drawing, 33%') { touched = true; await delay(200); testWindows.nudge(); }
      // A desk that shakes is nobody at the mouse, so this must not pause anything.
      if (current.status === 'Drawing, 67%') { testWindows.nudge(1); testWindows.nudge(-1); }
      if (current.status.startsWith('Paused') && statuses.has('Drawing, 67%')) throw new Error('A shaking mouse paused the task.');
      if (!statuses.has(current.status)) statuses.set(current.status, ((Date.now() - began) / 1000).toFixed(1) + ' s ' + current.status);
      if (current.error) throw new Error(current.error + ' ' + JSON.stringify(asked.map(({ source }) => source.slice(-1500))));
      return !current.session && current.messages.findLast(({ role }) => role === 'model')?.text;
    }, 45_000);
    const took = Date.now() - began;
    assert.equal(asked.length, 1, 'One request is enough: ' + JSON.stringify(JSON.parse(asked.at(-1).source).messages.filter(({ role }) => role === 'tool')).slice(0, 1500));
    assert.equal(reply, 'Here is your house.');
    // The wall, the roof, and the door have exactly the colors that were asked for.
    const { NativeDesktop } = require('../src/native.cjs');
    const native = new NativeDesktop(join(root, 'build', 'WormDiveNative.exe'));
    await new Promise((done) => native.once('ready', done));
    const { id: display, bounds } = (await native.request('displays')).find(({ primary }) => primary);
    const [across, down] = [bounds.width - 1, bounds.height - 1], room = { x: .06 * across, y: .25 * down, width: .34 * across, height: .4 * down };
    const scale = Math.min(room.width / 400, room.height / 300);
    const points = [[110, 250], [180, 90], [180, 240]].map(([x, y]) => ({ x: Math.round(room.x + (room.width - 400 * scale) / 2 + x * scale), y: Math.round(room.y + (room.height - 300 * scale) / 2 + y * scale) }));
    const painted = await native.request('colors', { display, points }).finally(() => native.close());
    assert.deepEqual(painted.map((color) => color.toLowerCase()), ['#d9a066', '#a03020', '#5a3018']);
    const [{ at, source }] = asked;
    assert.ok(at < 8000, 'Paint was ready only after ' + at + ' ms');
    assert.equal((source.match(/data:image/g) ?? []).length, 1, 'It shows the canvas');
    for (const name of ['Pencil', 'Fill with color', 'Edit colors']) assert.ok(source.includes(name), name);
    console.log('Paint was open, maximized, and in view ' + (at / 1000).toFixed(1) + ' s after the request. One AI call drew the house. Everything took ' + (took / 1000).toFixed(1) + ' s.\nShown meanwhile: ' + [...statuses.values()].join(' | '));
  } finally { for (const id of paints()) if (!before.has(id)) execFileSync('taskkill', ['/f', '/pid', id]); }
}

async function verifyLocalTools({ folder, panel, hud }) {
  const readState = () => panel.evaluate('window.wormdive.call("state")');
  const target = await testWindows.openNotepad(folder, 'Local Tools ' + unique(folder), 'Old words that go away.');
  let calls = 0, problem, plan, results = [], written = 0;
  const fake = await listen(async (request, response) => {
    try {
      let source = '';
      for await (const chunk of request) source += chunk;
      const body = JSON.parse(source);
      calls++;
      const last = body.messages.at(-1).role === 'user' && calls % 2 === 1 ? null : body.messages.findLast(({ role }) => role === 'tool')?.content;
      if (last) results.push(JSON.parse(last.split('\n').at(-1)), ...(last.includes('\n') ? [JSON.parse(last.split('\n')[0])] : []));
      else {
        // This model writes slowly, as real ones do.
        assert.equal(body.stream, true);
        response.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const send = (value) => response.write('data: ' + JSON.stringify(value) + '\n\n');
        const part = (made, more) => send({ choices: [{ delta: { tool_calls: [{ index: 0, ...more, function: made }] } }] });
        part({ name: 'run_plan', arguments: '' }, { id: 'p' + calls, type: 'function' });
        for (const text of JSON.stringify({ steps: plan }).match(/[^]{1,12}/g)) { part({ arguments: text }); await delay(150); }
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        written = Date.now();
        return response.end('data: [DONE]\n\n');
      }
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ message: { content: 'Plan finished.' } }] }));
    } catch (error) {
      problem = error;
      response.writeHead(400);
      response.end('{}');
    }
  });
  await panel.evaluate('window.wormdive.call("save",' + JSON.stringify({
    provider: 'compatible', model: 'local-tools-qa', base: 'http://127.0.0.1:' + fake.address().port + '/v1',
    accountId: 'default', accountName: 'Default', priority: 10, includeInFallback: false, fallbackEnabled: false,
    key: '', removeKey: false, speed: 'fast', shortcut: 'Control+Alt+Shift+F11', approvals: 'important', speakReplies: false,
  }) + ')');
  async function ask(text, during) {
    await delay(700);
    const seen = (await readState()).messages.length;
    await hud.evaluate('window.wormdive.call("prompt",' + JSON.stringify({ text, mode: 'control' }) + ').then(() => true)');
    await during?.();
    return eventually('Finished: ' + text, async () => {
      const current = await readState();
      if (problem) throw problem;
      if (current.error) throw new Error(current.error);
      const replies = current.messages.slice(seen).filter(({ role }) => role === 'model');
      return !current.session && replies.length && replies.at(-1).text;
    }, 45_000);
  }

  let began = Date.now();
  let reply = await ask('In ' + target.title.replace(/\.txt.*/, '') + ', click Edit, click Select All and type local tools work.');
  assert.match(reply, /switched to .*clicked “Edit”.*clicked “Select All.*typed/i, reply);
  assert.equal(target.text.replace(/\.$/, ''), 'local tools work', 'The menu selected the old text and typing replaced it');
  assert.equal(calls, 0);
  console.log('A spoken-style command in a named window ran in ' + ((Date.now() - began) / 1000).toFixed(1) + ' s with no model call.');

  // "Go to" can mean a place in the app, and people ask for things in roundabout ways.
  const named = target.title.replace(/\.txt.*/, '');
  began = Date.now();
  reply = await ask("Hey, why don't you go ahead and uh bring up " + named + ' for me? Um and then why don\'t you go to Format?');
  assert.match(reply, /switched to .*clicked “Format”/i, reply);
  assert.equal(calls, 0);
  console.log('A roundabout request ran in ' + ((Date.now() - began) / 1000).toFixed(1) + ' s with no model call.');
  testWindows.press(27); testWindows.press(27);

  // Use an app the user does not have open, because this check closes it again.
  const choices = [['Calculator', 'Seven', 'Calculator'], ['Character Map', 'Select', 'charmap']];
  const processes = (name) => execFileSync('tasklist', ['/fo', 'csv', '/nh'], { encoding: 'utf8' }).split('\n')
    .filter((line) => line.toLowerCase().startsWith('"' + name.toLowerCase())).map((line) => line.split('","')[1]);
  const choice = choices.find(([, , name]) => !processes(name).length);
  if (!choice) console.log('Skipped opening an installed app, because each sample app is already running.');
  else {
    const [name, control, process] = choice;
    const running = () => processes(process);
    began = Date.now();
    try {
      reply = await ask('Open the ' + name.toLowerCase() + ' and click ' + control.toLowerCase());
      assert.ok(reply.startsWith('Done. I opened ' + name) && reply.includes('clicked “' + control), reply);
    } finally { for (const id of running()) execFileSync('taskkill', ['/f', '/pid', id]); }
    assert.equal(calls, 0);
    console.log('An installed app was opened and used in ' + ((Date.now() - began) / 1000).toFixed(1) + ' s with no model call.');
  }

  // A public page in a new tab of the default browser. Only that tab is closed, and only while its page is in front.
  began = Date.now();
  plan = [{ do: 'open_site', target: 'https://en.wikipedia.org/wiki/Main_Page' }, { do: 'type', target: 'Search Wikipedia', text: 'Lumbricus terrestris' },
    { do: 'press', keys: ['Return'] }, { do: 'wait', target: 'Lumbricus terrestris - Wikipedia' }];
  // The front window shows a Wikipedia page only when it is the tab opened here, because it was opened last.
  const closePage = async () => {
    await delay(700);
    if (/ - Wikipedia\b|^Wikipedia, the free/.test(testWindows.titleOf(testWindows.front()))) testWindows.press(17, 87);
  };
  assert.doesNotMatch(testWindows.titleOf(testWindows.front()), /Wikipedia/);
  try {
    let opened;
    await ask('Look that up for me', async () => {
      await eventually('The page opened', () => /Wikipedia/.test(testWindows.titleOf(testWindows.front())), 20_000);
      opened = Date.now();
      assert.equal(written, 0, 'The page is open before the plan is written');
    });
    console.log('The page was in front ' + ((opened - began) / 1000).toFixed(1) + ' s after the request, and the plan was written ' + ((written - opened) / 1000).toFixed(1) + ' s later.');
    assert.ok(results[0].performed && !results[0].stopped, JSON.stringify(results[0]).slice(0, 600));
    assert.equal(calls, 2);
    assert.match(testWindows.titleOf(testWindows.front()), /^Lumbricus terrestris - Wikipedia/);
    console.log('A whole browser task ran from one plan in ' + ((Date.now() - began) / 1000).toFixed(1) + ' s: open a site, fill a field, press Enter, and wait for the result.');
  } finally { await closePage(); }
  await delay(900);

  // The browser searches with its own search engine. Only a tab that shows this search is closed.
  const words = 'Lumbricus rubellus';
  const front = () => testWindows.titleOf(testWindows.front());
  assert.ok(!front().includes(words));
  const asked = calls;
  reply = await ask('Search the web for ' + words);
  assert.match(reply, /searched the web for “Lumbricus rubellus”/i);
  assert.equal(calls, asked);
  try {
    await eventually('The search is in front', () => /rubellus|\/search/i.test(front()), 8000);
    console.log('A web search opened in the default browser: ' + front());
  } finally { if (/rubellus|\/search/i.test(front())) testWindows.press(17, 87); }
  await delay(900);

  // Everything up to the part that needs the AI happens while the AI is still writing.
  plan = [{ do: 'press', keys: ['Escape'] }];
  await ask('Go to ' + named + ', go to Format and tidy it up a bit');
  assert.match(JSON.stringify(results.at(-1)), /clicked “Format”/, 'The AI hears what is already done');
  console.log('Two steps ran while the AI was thinking about the third.');
  testWindows.press(27);

  // The model asks for nothing. WormDive itself stops before unsaved work is thrown away.
  await target.focus();
  await delay(700);
  plan = [{ do: 'type', text: 'Sam Worm' }, { do: 'window', change: 'close' }, { do: 'click', target: "Don't Save" }];
  await ask('Finish up here', async () => {
    const review = await eventually('The PC asks before discarding', async () => (await readState()).review, 15_000);
    assert.match(review.reason, /Don.t Save/);
    assert.match(target.text, /Sam Worm/, 'Nothing is lost before the user allows it');
    assert.equal(target.open, true);
    await answerQuestion('Allow');
  });
  assert.ok(results.at(-1).performed && !results.at(-1).stopped, JSON.stringify(results.at(-1)).slice(0, 600));
  await eventually('The Notepad closed', () => !target.open);
  assert.equal(await readFile(target.file, 'utf8'), 'Old words that go away.');
  console.log('Discarding unsaved text waited for approval although the model never asked for it.');

  if (process.env.WORMDIVE_QA_CAPTURE) {
    const shot = async (suffix) => {
      const { data } = await hud.send('Page.captureScreenshot', { format: 'png' });
      await writeFile(process.env.WORMDIVE_QA_CAPTURE.replace(/\.png$/, suffix + '.png'), Buffer.from(data, 'base64'));
    };
    await shot('-reply');
    await replyPage.evaluate('document.querySelector("#dismiss").click(); true');
    await delay(400);
    await shot('-rest');
  }
  const history = await panel.evaluate('window.wormdive.call("history")');
  assert.ok(history.length >= 3 && history.at(-1).calls === 0 && history.at(-1).steps.length === 4, JSON.stringify(history.at(-1)));
  assert.ok(!/Sam Worm/.test(JSON.stringify(history)), 'Typed text is not saved');
  console.log('Task history was saved without the typed text.');
}

// Two people talk. They take the place of the sound of the PC, because whoever uses it may be playing something.
const encode = ({ samples, rate }) => ({ rate, audio: Buffer.from(Int16Array.from(samples, (value) => Math.max(-1, Math.min(1, value)) * 32767).buffer).toString('base64') });

// The hardest case: loud speakers next to the microphone, and no echo cancellation at all.
// The microphone hears what window.user(name) says, and WormDive's own voice from the speakers.
async function standInMicrophone(hud, lines) {
  await hud.evaluate('window.lines = ' + JSON.stringify(lines) + `;
    const room = new AudioContext(), microphone = room.createMediaStreamDestination();
    window.wormdiveSound.openMicrophone = async () => microphone.stream.clone();
    const real = AudioBufferSourceNode.prototype.start;
    const heard = (buffer, volume) => {
      const source = new AudioBufferSourceNode(room, { buffer }), gain = new GainNode(room, { gain: volume });
      source.connect(gain).connect(microphone);
      real.call(source);
      return source;
    };
    AudioBufferSourceNode.prototype.start = function (...rest) {
      const echo = heard(this.buffer, 0.3);
      this.addEventListener('ended', () => echo.stop());
      return real.apply(this, rest);
    };
    window.user = (name) => {
      const { rate, audio } = window.lines[name];
      const values = new Int16Array(Uint8Array.from(atob(audio), (letter) => letter.charCodeAt(0)).buffer);
      const buffer = room.createBuffer(1, values.length, rate);
      buffer.copyToChannel(Float32Array.from(values, (value) => value / 32768), 0);
      heard(buffer, 1);
      return buffer.duration;
    };
    room.resume().then(() => true)`);
}

async function sayings(phrases) {
  const { ReplyVoice } = require('../src/reply-voice.cjs');
  const voices = new ReplyVoice(join(root, 'build', 'reply-voice')), lines = {};
  for (const [name, text] of Object.entries(phrases)) lines[name] = encode(await voices.say(text, 'adam'));
  voices.close();
  return lines;
}

// After a finished task, an opinion about it is the next request, with the microphone button and without.
async function verifyAgain({ panel, hud }) {
  const lines = await sayings({ first: 'What do you remember?', better: 'Hey, you can do better than that.', nicer: 'The quality could be a lot better.', weather: 'The weather is very nice today.' });
  const readState = () => panel.evaluate('window.wormdive.call("state")');
  const asked = [];
  const fake = await listen(async (request, response) => {
    let source = '';
    for await (const chunk of request) source += chunk;
    asked.push(source);
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'I made it nicer.' } }] }));
  });
  await panel.evaluate('window.wormdive.call("save",' + JSON.stringify({
    provider: 'compatible', model: 'again-qa', base: 'http://127.0.0.1:' + fake.address().port + '/v1', accountId: 'default', accountName: 'Default', priority: 10,
    includeInFallback: false, fallbackEnabled: false, key: '', removeKey: false, speed: 'fast', shortcut: 'Control+Alt+Shift+F11', approvals: 'important', pushToTalk: true,
  }) + ')');
  await standInMicrophone(hud, lines);
  await hud.evaluate('window.wormdive.voiceMode("control")');
  const label = () => hud.evaluate('document.querySelector(".mic-monitor").hidden ? "" : document.querySelector(".mic-state").textContent');
  const replies = async () => (await readState()).messages.filter(({ role }) => role === 'model').length;
  const talk = async (name) => {
    await click(hud, '#hud-mic');
    await eventually('Recording', async () => (await readState()).voicePhase === 'recording');
    await delay(300);
    const length = await hud.evaluate('window.user("' + name + '")'), began = Date.now();
    await eventually('Talk ends', async () => (await readState()).voicePhase !== 'recording', 20_000);
    return (Date.now() - began) / 1000 - length;
  };
  const arrives = (count, what) => eventually(what, async () => asked.length === count && await replies() === count + 1 && !(await readState()).session, 15_000)
    .catch(async (error) => { const { messages, error: shown, voicePhase, handsFree } = await readState(); throw new Error(error.message + ' ' + JSON.stringify({ label: await label(), messages, shown, voicePhase, handsFree, asked: asked.length })); });
  await talk('first');
  await eventually('The first answer', async () => await replies() === 1, 15_000);
  const late = await talk('better');
  await arrives(1, 'With the microphone button, the opinion reaches the AI');
  assert.match(asked[0], /you can do better than that/i);
  await eventually('It is quiet again', () => hud.evaluate('!window.wormdiveSpeech.active'), 8000);
  await delay(600);
  assert.match(await label(), /^Say a change \(\d+ s\)$/);
  if (process.env.WORMDIVE_QA_CAPTURE) await writeFile(process.env.WORMDIVE_QA_CAPTURE + '-again.png', Buffer.from((await hud.send('Page.captureScreenshot')).data, 'base64'));
  console.log('Pressed again after a task, Talk ended ' + late.toFixed(1) + ' s after the words. The bar then says: ' + await label());
  await hud.evaluate('window.user("weather")');
  await delay(4000);
  assert.equal(asked.length, 1, 'Talk in the room stays private');
  assert.match(await label(), /^Start with/, 'The bar says why nothing happened');
  await hud.evaluate('window.user("nicer")');
  await arrives(2, 'Without a button, the opinion reaches the AI');
  assert.match(asked[1], /quality could be a lot better/i);
  console.log('An opinion about the last task became the next request, and talk about the weather did not.');
}

// Spoken corrections reach the AI without the name, talk to others changes nothing, and the name can be turned off.
async function verifyCorrections({ panel, hud }) {
  const lines = await sayings({
    first: 'Hey WormDive, what is a good name for a cat?', person: 'I said John, not Josh.', hold: 'Hold on.', other: 'No, I meant the other Sam.', door: 'Open the door please.',
    sister: 'My sister called him about the car.', free: 'What is the capital of France?',
  });
  const readState = () => panel.evaluate('window.wormdive.call("state")');
  const asked = [];
  let slow = true;
  const fake = await listen(async (request, response) => {
    let source = '';
    for await (const chunk of request) source += chunk;
    const said = JSON.stringify(JSON.parse(source).messages.findLast(({ role }) => role === 'user').content);
    asked.push(said);
    // The task is still running while the user corrects it.
    if (slow) await delay(20_000, undefined, { ref: false });
    if (response.destroyed) return;
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: /sister/i.test(said.split('Current')[0].slice(-900)) ? 'NOT_FOR_ME' : 'All right.' } }] }));
  });
  const save = (more) => panel.evaluate('window.wormdive.call("save",' + JSON.stringify({
    provider: 'compatible', model: 'again-qa', base: 'http://127.0.0.1:' + fake.address().port + '/v1', accountId: 'default', accountName: 'Default', priority: 10,
    includeInFallback: false, fallbackEnabled: false, key: '', removeKey: false, speed: 'fast', shortcut: 'Control+Alt+Shift+F11', approvals: 'important', ...more,
  }) + ')');
  await save({});
  await standInMicrophone(hud, lines);
  await hud.evaluate('window.wormdive.voiceMode("control")');
  await click(hud, '#hud-mic');
  await eventually('Hands-free is on', async () => (await readState()).handsFree);
  await delay(500);
  const say = (name) => hud.evaluate('window.user("' + name + '")');
  const reaches = (count, words) => eventually('The AI hears ' + words, () => asked.length === count && words.test(asked.at(-1)), 12_000)
    .catch(async (error) => { const { messages, error: shown, session } = await readState(); throw new Error(error.message + ' ' + JSON.stringify({ messages, shown, session, asked })); });
  const label = () => hud.evaluate('document.querySelector(".mic-state").textContent');
  const quiet = () => eventually('It is quiet again', async () => !(await readState()).session && await hud.evaluate('!window.wormdiveSpeech.active'), 12_000);

  await say('first');
  await reaches(1, /name for a cat/i);
  await say('person');
  await reaches(2, /name for a cat[^]*may have been said to someone else[^]*not Josh/i);
  await say('hold');
  await eventually('It is paused', async () => (await readState()).session?.paused, 8000);
  await say('door');
  await delay(3500);
  assert.equal(asked.length, 2, 'While paused, talk to someone else stays private');
  assert.equal((await readState()).session.paused, true);
  slow = false;
  await say('other');
  await reaches(3, /name for a cat[^]*not Josh[^]*the other Sam/i);
  await quiet();
  console.log('During a task, a correction about a person reached the AI at once, and after "hold on" a correction went on with the task, while other talk did not.');

  await delay(600);
  const before = (await readState()).messages.filter(({ role }) => role !== 'event');
  await say('sister');
  await reaches(4, /answer only NOT_FOR_ME[^]*my sister/i);
  await quiet();
  assert.deepEqual((await readState()).messages.filter(({ role }) => role !== 'event'), before, 'Talk to someone else leaves no trace');
  assert.equal((await readState()).error, '');

  await save({ needName: false });
  await eventually('It just listens', async () => await label() === 'Listening');
  await click(hud, '#hud-mic');
  await click(hud, '#hud-mic');
  await delay(700);
  await say('free');
  await reaches(5, /capital of France/i);
  await quiet();
  assert.equal((await readState()).messages.findLast(({ role }) => role === 'model').text, 'All right.');
  console.log('Talk to someone else left no trace. With the activation term off, a plain question was answered.');
}

async function verifyTalkOver({ panel, hud }) {
  const lines = await sayings({ quiet: 'Be quiet.', ask: 'Hey WormDive, what do you remember?' });
  const readState = () => panel.evaluate('window.wormdive.call("state")');
  await panel.evaluate('window.wormdive.call("save",' + JSON.stringify({
    provider: 'compatible', model: 'unused', base: 'http://127.0.0.1:9/v1', accountId: 'default', accountName: 'Default', priority: 10,
    includeInFallback: false, fallbackEnabled: false, key: '', removeKey: false, speed: 'fast', shortcut: 'Control+Alt+Shift+F11', approvals: 'important',
  }) + ')');
  await standInMicrophone(hud, lines);
  await click(hud, '#hud-mic');
  await eventually('Hands-free is on', async () => (await readState()).handsFree);
  await delay(500);
  const speaking = () => hud.evaluate('window.wormdiveSpeech.active');
  const say = (text) => hud.evaluate('window.wormdiveSpeech.say(' + JSON.stringify(text) + '); true');
  const reply = 'I opened the notes and wrote the list. Say WormDive, stop, whenever you want me to end this. You can also open Notepad and type something yourself. '
    + 'The other files are still where they were before, and nothing else on this computer has changed today.';

  const before = (await readState()).messages.length;
  let began = Date.now();
  await say(reply);
  await eventually('The reply was read to the end', async () => !await speaking(), 40_000);
  const whole = Date.now() - began;
  assert.ok(whole > 10_000, 'Its own voice must not interrupt it: ' + whole);
  await delay(3500);
  assert.equal((await readState()).messages.length, before, 'It never answers itself: ' + JSON.stringify((await readState()).messages));

  await say(reply);
  await delay(4000);
  assert.equal(await speaking(), true);
  const length = await hud.evaluate('window.user("quiet")');
  began = Date.now();
  await eventually('"Be quiet" silences it', async () => !await speaking(), 6000);
  const quiet = (Date.now() - began) / 1000 - length;
  await delay(2500);
  assert.equal((await readState()).messages.length, before);

  await say(reply);
  await delay(4000);
  await hud.evaluate('window.user("ask")');
  await eventually('A request over the reply is carried out', async () => (await readState()).messages.slice(before).some(({ role }) => role === 'model'), 12_000);
  const asked = (await readState()).messages.slice(before).filter(({ role }) => role === 'user');
  assert.equal(asked.length, 1);
  assert.match(asked[0].text, /what do you remember/i);
  console.log('With its own voice loud in the microphone, WormDive read a whole reply without answering itself, went quiet '
    + quiet.toFixed(1) + ' s after "be quiet", and took a request over the reply.');
}

async function verifyMeeting({ hud, source }) {
  const { ReplyVoice } = require('../src/reply-voice.cjs');
  const voices = new ReplyVoice(join(root, 'build', 'reply-voice'));
  const lines = [
    ['adam', 'Good morning everybody, we should ship the new version on Friday.', /ship the new version on friday/i],
    ['emma', 'That sounds good to me, but the budget is still a little tight.', /budget is still a little tight/i],
    ['adam', 'Then let us look at the numbers again before lunch tomorrow.', /numbers again before lunch/i],
  ];
  const parts = [];
  for (const [voice, text] of lines) {
    const { samples, rate } = await voices.say(text, voice);
    parts.push(encode({ samples, rate }));
  }
  voices.close();
  assert.equal(await hud.evaluate('document.querySelector("#hud-mic").nextElementSibling.id'), 'hud-meeting', 'The meeting button is right of the microphone');
  await hud.evaluate('window.played = ' + JSON.stringify(parts) + `;
    const real = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getDisplayMedia = async (options) => {
      const stream = await real(options);
      window.realSound = { label: stream.getAudioTracks()[0].getSettings().deviceId, pictures: stream.getVideoTracks().length };
      stream.getTracks().forEach((track) => track.stop());
      const context = new AudioContext(), out = context.createMediaStreamDestination();
      // Someone in the call has a noisy room.
      const room = context.createBufferSource();
      room.buffer = context.createBuffer(1, context.sampleRate * 3, context.sampleRate);
      const noise = room.buffer.getChannelData(0);
      for (let i = 0, value = 0; i < noise.length; i++) noise[i] = 0.15 * (value = 0.97 * value + 0.03 * (Math.random() * 2 - 1));
      room.loop = true;
      room.connect(out);
      room.start();
      window.playAll = () => {
        let at = context.currentTime + 0.5;
        for (const { rate, audio } of window.played) {
          const values = new Int16Array(Uint8Array.from(atob(audio), (letter) => letter.charCodeAt(0)).buffer);
          const buffer = context.createBuffer(1, values.length, rate);
          buffer.copyToChannel(Float32Array.from(values, (value) => value / 32768), 0);
          const source = new AudioBufferSourceNode(context, { buffer });
          source.connect(out);
          source.start(at);
          at += buffer.duration + 1.6;
        }
      };
      return out.stream;
    };
    document.querySelector("#hud-meeting").click(); true`);
  const pressed = () => hud.evaluate('document.querySelector("#hud-meeting").getAttribute("aria-pressed") === "true"');
  await eventually('The meeting started', pressed, 15_000);
  assert.deepEqual(await hud.evaluate('window.realSound'), { label: 'loopbackWithoutChrome', pictures: 0 }, 'The sound of the PC can be heard, without WormDive and without pictures');
  // Its window is made when the first meeting starts.
  const page = await inspect(source, 'meeting.html');
  await hud.evaluate('window.playAll(); true');
  const view = () => page.evaluate('window.wormdive.call("meeting", { what: "state" })');
  const spokenBy = (meeting, words) => meeting.turns.find(({ text }) => words.test(text))?.speaker;
  await eventually('All three sentences are written down', async () => { const now = await view(); return lines.every(([, , words]) => spokenBy(now, words)); }, 40_000);
  if (process.env.WORMDIVE_QA_CAPTURE) await writeFile(process.env.WORMDIVE_QA_CAPTURE + '-meeting.png', Buffer.from((await Promise.race([page.send('Page.captureScreenshot'), delay(3000)]))?.data ?? '', 'base64'));
  await page.evaluate('document.querySelector("#toggle").click(); true');
  await eventually('The meeting ended', async () => !await pressed(), 15_000);
  const [last] = await page.evaluate('window.wormdive.call("meeting", { what: "list" })');
  const kept = await page.evaluate('window.wormdive.call("meeting", { what: "read", id: ' + JSON.stringify(last.id) + ' })');
  const [first, second, third] = lines.map(([, , words]) => spokenBy(kept, words));
  assert.equal(first, third, 'The same voice is the same speaker');
  assert.notEqual(first, second, 'Two voices are two speakers');
  console.log('A meeting was written down, with each voice as its own speaker.');
}

async function verify(folder, sockets) {
  const env = { ...process.env, WORMDIVE_HOME: join(folder, 'app'), WORMDIVE_QUIET: '1' };
  // This check interrupts typing halfway, and a paste has no halfway.
  if (process.argv.includes('--first-use')) env.WORMDIVE_NO_PASTE = '1';
  const reserve = await listen((_request, response) => response.end());
  const port = reserve.address().port;
  await new Promise((done) => reserve.close(done));
  const packaged = process.argv.includes('--packaged');
  const executablePath = packaged ? process.env.WORMDIVE_QA_PACKAGE ?? join(root, 'dist', 'win-unpacked', 'WormDive.exe') : require('electron');
  const handsFree = process.argv.includes('--hands-free');
  const followUp = process.argv.includes('--follow-up');
  const voice = process.argv.includes('--messages') ? await createSpeechSample(folder, ['Hey WormDive, I want you to send Dan a message.', '~~~~The boat is ready, ~ and we leave at seven.'])
    : followUp ? await createSpeechSample(folder, [
    'Hey WormDive, switch to Voice Verification and type hands free works.',
    'The weather is very nice today, and the open door is letting the air in.',
    'Now press control A.',
  ]) : process.argv.includes('--early') ? await createSpeechSample(folder, ['Hey WormDive, open Paint | and wait for two seconds and then maximize this window.'])
    : process.argv.includes('--first-use') ? await createSpeechSample(folder, ['Open Notepad and type good morning.']) : handsFree || ['--voice', '--voice-only', '--voice-task'].some((option) => process.argv.includes(option))
    ? await createSpeechSample(folder, handsFree ? [
      'The weather is very nice today, and the open door is letting the air in.',
      'Hey WormDive, switch to Voice Verification and ~ type hands free works.',
    ] : [SPOKEN_TASK]) : undefined;
  // Test copies must not talk to whoever is using the PC.
  const args = ['--remote-debugging-port=' + port, '--mute-audio'];
  if (['--settings-only', '--meeting', '--talk-over', '--again', '--corrections'].some((option) => process.argv.includes(option))) args.push('--use-fake-device-for-media-stream');
  if (voice) args.push('--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + voice.audio + '%noloop');
  const appProcess = start(executablePath, [...(packaged ? [] : ['.']), ...args], env, ['ignore', 'ignore', 'pipe']);
  appProcess.stderr.on('data', (data) => {
    const value = data.toString();
    if (!value.startsWith('\nDevTools listening')) process.stderr.write(value);
  });
  const source = 'http://127.0.0.1:' + port;
  const panel = await inspect(source, 'index.html');
  const hud = await inspect(source, 'hud.html');
  replyPage = await inspect(source, 'reply.html');
  const cardPage = await inspect(source, 'card.html');
  const marksPage = await inspect(source, 'overlay.html');
  pictureOfCard = async () => {
    await delay(400);
    for (const [name, page] of [['card', cardPage], ['marks', marksPage]]) {
      const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
      await writeFile(process.env.WORMDIVE_QA_CAPTURE + '-' + name + '.png', Buffer.from(data, 'base64'));
    }
  };
  // With the real mouse, as a person does it: move there, press, hold for a moment, and let go.
  clickQuestion = async (words, wait = 700) => {
    const page = await hud.evaluate('window.wormdive.call("state").then(({ review }) => !!review?.placed)') ? cardPage : hud;
    const spot = await eventually('The answer “' + words + '” is there', () => page.evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find((button) => button.textContent === ${JSON.stringify(words)} && button.getClientRects().length);
      if (!button) return null;
      const box = button.getBoundingClientRect();
      window.seenEvents = [];
      for (const name of ['pointerdown', 'pointerup', 'click']) document.addEventListener(name, (event) => window.seenEvents.push(name + ' ' + event.target.tagName + ' ' + event.isTrusted), true);
      return { x: Math.round((screenX + box.x + box.width / 2) * devicePixelRatio), y: Math.round((screenY + box.y + box.height / 2) * devicePixelRatio), card: document.title };
    })()`));
    await delay(wait);
    await testWindows.pressAt(spot.x, spot.y);
    await delay(300);
    return { ...spot, on: testWindows.under(spot.x, spot.y), events: await page.evaluate('window.seenEvents') };
  };
  // A question about something on the screen has its card next to that thing, and other questions are in the bar.
  answerQuestion = async (words) => {
    const page = await hud.evaluate('window.wormdive.call("state").then(({ review }) => !!review?.placed)') ? cardPage : hud;
    await eventually('The answer “' + words + '” can be chosen', () => page.evaluate('[...document.querySelectorAll("button")].some((button) => button.textContent === ' + JSON.stringify(words) + ')'));
    // Buttons that have just appeared do not react yet.
    await delay(500);
    await page.evaluate('[...document.querySelectorAll("button")].find((button) => button.textContent === ' + JSON.stringify(words) + ').click(); true');
  };
  sockets.push(panel, hud);
  const readState = () => panel.evaluate('window.wormdive.call("state")');
  await eventually('Native display enumeration', async () => (await readState()).display);
  await eventually('MCP bridge startup', () => readFile(join(env.WORMDIVE_HOME, 'connection.json')));
  if (handsFree) {
    await verifyHandsFree({ folder, panel, hud, appPid: appProcess.pid });
    return;
  }
  if (followUp) {
    await verifyFollowUp({ folder, panel, hud });
    return;
  }
  if (process.argv.includes('--recipes')) {
    await verifyRecipes({ panel, hud, folder });
    return;
  }
  if (process.argv.includes('--messages')) {
    await verifyMessages({ panel, hud, folder });
    return;
  }
  if (process.argv.includes('--drawing')) {
    await verifyDrawing({ panel, hud, folder });
    return;
  }
  if (process.argv.includes('--everyday')) {
    await verifyEveryday({ folder, panel, hud });
    return;
  }
  if (process.argv.includes('--local-tools')) {
    await verifyLocalTools({ folder, panel, hud });
    return;
  }
  if (process.argv.includes('--voice-task')) {
    await verifyVoiceTask({ folder, panel, hud, voice, appPid: appProcess.pid });
    return;
  }
  if (process.argv.includes('--early')) {
    await verifyEarlyStart({ hud, voice });
    return;
  }
  if (process.argv.includes('--first-use')) {
    await verifyFirstUse({ hud, voice, folder });
    return;
  }
  if (process.argv.includes('--again')) {
    await verifyAgain({ panel, hud });
    return;
  }
  if (process.argv.includes('--corrections')) {
    await verifyCorrections({ panel, hud });
    return;
  }
  if (process.argv.includes('--talk-over')) {
    await verifyTalkOver({ panel, hud });
    return;
  }
  if (process.argv.includes('--meeting')) {
    await verifyMeeting({ hud, source });
    return;
  }
  if (process.argv.includes('--voice-only')) {
    await panel.evaluate('window.wormdive.call("save",' + JSON.stringify({
      provider: 'compatible', model: 'unused', base: 'http://127.0.0.1:9/v1', accountId: 'default', accountName: 'Default', priority: 10,
      includeInFallback: false, fallbackEnabled: false, key: '', removeKey: false, speed: 'balanced', shortcut: 'Control+Alt+Shift+F11',
      approvals: 'important', autoSend: false,
    }) + ')');
    await pushToTalk(panel);
    await verifyVoice(hud, voice);
    await hud.evaluate('window.wormdive.call("state").then((state) => window.wormdive.call("voice-discard", state.voiceDraft?.id))');
    await addFan(hud);
    await verifyVoice(hud, voice, true);
    return;
  }
  if (process.argv.includes('--settings-only')) {
    const fake = await listen(async (request, response) => {
      try {
        let text = '';
        for await (const chunk of request) text += chunk;
        imageCheck(request, response, JSON.parse(text));
      } catch (error) {
        response.writeHead(400, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ error: { message: error.message } }));
      }
    });
    await verifyAccountSetup(panel, env.WORMDIVE_HOME, 'http://127.0.0.1:' + fake.address().port + '/v1');
    await verifyAudioSettings(panel);
    return;
  }
  await panel.evaluate('window.wormdive.call("show")');
  await delay(900);
  // Another running copy can hold the shortcut. The warning is shown with the input box still there.
  if (/shortcut/i.test((await readState()).error)) {
    await eventually('The warning keeps the input box', () => hud.evaluate('!!document.querySelector("#hud-prompt").getClientRects().length'));
    await eventually('The warning is in the reply bubble', async () => /shortcut/i.test(await replyText()));
    await replyPage.evaluate('document.querySelector("#dismiss").click(); true');
    await delay(300);
  }
  const bubble = await hud.evaluate('({ y: screenY, height: innerHeight, width: innerWidth, text: document.body.innerText })');
  assert.ok(bubble.y < 90 && bubble.height <= 60 && bubble.width >= 300, 'Primary view is a compact top-of-screen bubble: ' + JSON.stringify({ bubble, error: (await readState()).error, showing: (await readState()).showingReply }));
  assert.equal(await hud.evaluate('document.querySelector("#hud-mic").getAttribute("aria-label")'), 'Hands-free');
  assert.equal(await hud.evaluate('document.querySelector("#hud-prompt").getClientRects().length'), 1, 'The input box is part of the resting bubble');
  if (process.env.WORMDIVE_QA_CAPTURE) {
    const screenshot = await hud.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(process.env.WORMDIVE_QA_CAPTURE, Buffer.from(screenshot.data, 'base64'));
  }

  const lines = Array.from({ length: 120 }, (_, i) => 'Line ' + (i + 1) + ' holds several ordinary words for the mouse to find').join('\r\n');
  const name = 'WormDive verification ' + unique(folder);
  const target = await testWindows.openNotepad(folder, name, lines);
  await target.focus();
  await panel.evaluate('window.frameEvents = 0; window.wormdive.on("frame", () => window.frameEvents++); 1');
  await panel.evaluate('window.wormdive.call("preview", true)');
  await eventually('Live preview image', async () => {
    const state = await readState();
    if (state.error && !/shortcut is in use/i.test(state.error)) throw new Error(state.error);
    const preview = await panel.evaluate('({ width: document.querySelector("#frame").naturalWidth, source: document.querySelector("#frame").src.length, events: window.frameEvents, status: document.querySelector("#preview-label").textContent, visibility: document.visibilityState })');
    if (preview.width > 300) return true;
    throw new Error(JSON.stringify({ ...preview, preview: state.preview, lastCapture: state.lastCapture, nativeStatus: state.status }));
  });
  console.log('Desktop panel rendered a live Windows image.');

  await tools.connect(new StdioClientTransport({
    command: packaged ? executablePath : process.execPath,
    args: [packaged ? join(dirname(executablePath), 'resources', 'app', 'src', 'mcp.cjs') : join(root, 'src', 'mcp.cjs')],
    env: packaged ? { ...env, ELECTRON_RUN_AS_NODE: '1' } : env,
  }));
  const { tools: discovered } = await tools.listTools();
  assert.ok(discovered.some((tool) => tool.name === 'begin_session'));
  assert.match(await mcp('observe', {}, false), /approved desktop session/i);

  async function approve(mode, regain = true) {
    const pending = mcp('begin_session', { task: 'Verify a harmless desktop control task', mode });
    await eventually('Approval shown', async () => (await readState()).waiting);
    await answerQuestion('Allow');
    assert.equal((await pending).mode, mode);
    if (!regain) return;
    await target.focus();
    await delay(720);
  }
  if (process.argv.includes('--general')) {
    await verifyGeneral(approve, readState);
    return;
  }
  await approve('guide');
  const guided = await mcp('observe');
  assert.ok(Buffer.from(guided.image.data, 'base64').subarray(0, 2).equals(Buffer.from([255, 216])));
  const mark = await mcp('annotate', { frameId: guided.frameId, shape: 'circle', x: 180, y: 180, text: 'Verify' });
  assert.ok((await readState()).marks.some(({ id }) => id === mark.id));
  assert.match(await mcp('click', { frameId: guided.frameId, x: 160, y: 160 }, false), /guidance only/);
  await mcp('clear_annotations', { id: mark.id });
  await mcp('say', { text: 'Open the File menu first.' });
  await eventually('The note drops from the bar', async () => await replyText() === 'Open the File menu first.' && (await replyPlace()).spot === 'top');
  const covering = await mcp('annotate', { frameId: guided.frameId, shape: 'circle', x: 500, y: 100 });
  await eventually('The bubble moves away from a mark', async () => (await replyPlace()).spot === 'bottom-right');
  await mcp('say', { text: 'A longer explanation. '.repeat(20).trim(), background: '#203040', color: '#ffffff' });
  await eventually('The bubble grows to fit', async () => { const place = await replyPlace(); return place.height >= place.needed && place.height > 120; });
  assert.equal(await replyPage.evaluate('getComputedStyle(document.querySelector("#reply")).backgroundColor'), 'rgb(32, 48, 64)');
  if (process.env.WORMDIVE_QA_CAPTURE) await writeFile(process.env.WORMDIVE_QA_CAPTURE, Buffer.from((await replyPage.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  await mcp('clear_annotations', { id: covering.id });
  console.log('Reply bubble: notes, moving out of the way, growing, and colors passed.');
  const guidanceWindows = await mcp('find_windows', { query: name });
  assert.match(await mcp('focus_window', { windowId: guidanceWindows.windows[0].windowId }, false), /guidance only/);
  await mcp('finish_session', { summary: 'Guidance verified.' });
  console.log('MCP approval, real JPEG capture, guidance overlay, guide-mode input denial, and mark removal passed.');

  await approve('control');
  const state = await readState();
  const display = state.displays.find(({ id }) => id === state.display);
  const point = (target, dx, dy) => ({
    x: Math.round((target.x + dx - display.bounds.x) * 1000 / (display.bounds.width - 1)),
    y: Math.round((target.y + dy - display.bounds.y) * 1000 / (display.bounds.height - 1)),
  });
  async function input(name, args) {
    const current = await mcp('observe');
    const result = await mcp(name, { frameId: current.frameId, ...args });
    assert.equal(result.performed, true);
    return current.frameId;
  }

  const spot = point(target.area, 220, 71);
  const original = await input('move', spot);
  assert.ok(Math.abs(testWindows.cursor().x - target.area.x - 220) <= 2 && Math.abs(testWindows.cursor().y - target.area.y - 71) <= 2, 'The mouse moved to the point');
  assert.match(await mcp('click', { frameId: original, ...spot }, false), /stale/);
  assert.equal(target.selection.start, 0);
  await input('click', spot);
  const caret = target.selection;
  assert.ok(caret.start > 0 && caret.start === caret.end, 'A left click placed the caret: ' + JSON.stringify(caret));
  await input('click', { ...spot, button: 'right' });
  await eventually('A right click opened the menu of Notepad', () => testWindows.contextMenuOf(target.process), 2000);
  await input('press_keys', { keys: ['Escape'] });
  await eventually('The menu closed', () => !testWindows.contextMenuOf(target.process), 2000);
  await delay(550);
  await input('click', { ...spot, count: 2 });
  assert.match(target.selection.text, /^\w+ ?$/, 'A double click selected one word');
  const destination = point(target.area, 420, 130);
  await input('drag', { ...spot, toX: destination.x, toY: destination.y });
  assert.match(target.selection.text, /\r\nLine \d+ /, 'A drag selected text across lines');
  await input('scroll', { ...spot, vertical: -2, horizontal: 0 });
  await eventually('The wheel scrolled down', () => target.firstLine > 0, 2000);
  await input('press_keys', { keys: ['ControlKey', 'A'] });
  assert.equal(target.selection.text, lines, 'Control+A selected everything');
  await input('type_text', { text: 'WormDive ✓' });
  assert.equal(target.text, 'WormDive ✓');
  await input('press_keys', { keys: ['ControlKey', 'A'] });
  await input('type_text', { text: 'Selected replacement ✓' });
  assert.equal(target.text, 'Selected replacement ✓');
  await input('press_keys', { keys: ['ControlKey', 'A'] });
  const clipboard = testWindows.clipboardChanges();
  await input('type_text', { text: 'Longer text goes in at once, like a paste ✓\nwith a second line\n' });
  assert.equal(target.text, 'Longer text goes in at once, like a paste ✓\r\nwith a second line\r\n');
  if (testWindows.clipboardChanges() === clipboard) console.log('Longer text was typed, because what is on the clipboard could not be put back exactly.');

  const review = mcp('confirm', { reason: 'Test denial' });
  await eventually('Review shown', async () => (await readState()).review);
  await answerQuestion('Decline');
  assert.equal((await review).approved, false);
  const freshFrame = await mcp('observe');
  testWindows.nudge();
  assert.match(await mcp('click', { frameId: freshFrame.frameId, ...spot }, false), /Paused for user input/);
  assert.equal(target.focused, true);
  testWindows.escape();
  await delay(80);
  testWindows.escape();
  await eventually('Escape releases permission', async () => !(await readState()).session);
  assert.match(await mcp('observe', {}, false), /approved desktop session/i);
  console.log('Windows cursor movement, left/right/double click, drag, wheel, Unicode typing, hotkeys, takeover, review denial, and double Escape passed.');

  // The one test window left: no real app reports how fast it was answered or how often it was hit.
  const executable = join(folder, 'Fixture.exe');
  execFileSync(csc, ['/nologo', '/target:winexe', '/r:System.Drawing.dll', '/r:System.Windows.Forms.dll',
    '/r:System.Web.Extensions.dll', '/out:' + executable, join(root, 'test', 'fixtures', 'Fixture.cs')]);
  const gameFolder = join(folder, 'game');
  await require('node:fs/promises').mkdir(gameFolder);
  const game = start(executable, [gameFolder, 'game', 'WormDive game QA'], env);
  const gameState = () => readFile(join(gameFolder, 'fixture.json'), 'utf8').then(JSON.parse);
  await eventually('Game ready', gameState);
  await approve('control', false);
  await delay(700);
  const [gameWindow] = (await mcp('find_windows', { query: 'WormDive game QA' })).windows;
  await mcp('focus_window', { windowId: gameWindow.windowId });
  const motion = await mcp('watch_motion', { gapMs: 100 });
  assert.ok(motion.image && motion.width === 1600);
  const gameFrame = await mcp('observe');
  const pad = (await gameState()).target;
  const corner = point(pad, 20, 20), opposite = point(pad, 200, 60);
  const played = await mcp('react', { frameId: gameFrame.frameId, seconds: 8, rules: [{
    when: 'color_appears', color: '#dc141e', x: corner.x, y: corner.y, toX: opposite.x, toY: opposite.y, share: 50, do: 'press', keys: ['Space'], holdMs: 20, cooldownMs: 60,
  }] });
  const { reactions, early } = await gameState();
  const middle = reactions.toSorted((a, b) => a - b)[reactions.length >> 1];
  assert.ok(reactions.length >= 6 && early <= 1, JSON.stringify({ played, reactions, early }));
  assert.ok(middle < 120, 'Reaction time ' + middle);
  game.kill();
  const chaseFolder = join(folder, 'chase');
  await require('node:fs/promises').mkdir(chaseFolder);
  const chase = start(executable, [chaseFolder, 'chase', 'WormDive chase QA'], env);
  const chaseState = () => readFile(join(chaseFolder, 'fixture.json'), 'utf8').then(JSON.parse);
  const field = (await eventually('Chase ready', chaseState)).target;
  await delay(500);
  const [chaseWindow] = (await mcp('find_windows', { query: 'WormDive chase QA' })).windows;
  await mcp('focus_window', { windowId: chaseWindow.windowId });
  const box = [point(field, 304, 204), point(field, 352, 252)];
  const whole = [point(field, 0, 0), point(field, field.width - 1, field.height - 1)];
  const chased = await mcp('react', { frameId: (await mcp('observe')).frameId, seconds: 7, rules: [{
    when: 'image_appears', imageX: box[0].x, imageY: box[0].y, imageToX: box[1].x, imageToY: box[1].y,
    x: whole[0].x, y: whole[0].y, toX: whole[1].x, toY: whole[1].y, do: 'click', cooldownMs: 100,
  }] });
  await delay(250);
  const caught = await chaseState();
  assert.ok(caught.hits >= 25 && caught.misses <= caught.hits * 0.12, JSON.stringify({ chased, caught }));
  chase.kill();
  console.log('Picture finding: a target that jumped ' + caught.hops + ' times was clicked ' + caught.hits + ' times with ' + caught.misses + ' misses, at ' + chased.checksPerSecond + ' searches a second.');
  const lookFolder = join(folder, 'look');
  await require('node:fs/promises').mkdir(lookFolder);
  const looking = start(executable, [lookFolder, 'look', 'WormDive look QA'], env);
  const lookState = () => readFile(join(lookFolder, 'fixture.json'), 'utf8').then(JSON.parse);
  await eventually('Look ready', lookState);
  await delay(500);
  const [lookWindow] = (await mcp('find_windows', { query: 'WormDive look QA' })).windows;
  await mcp('focus_window', { windowId: lookWindow.windowId });
  const turning = (seconds) => mcp('observe').then(({ frameId }) => mcp('react', { frameId, seconds, rules: [{ when: 'color_appears', color: '#dc143c', x: 150, y: 150, toX: 850, toY: 850, share: 0.01, do: 'turn' }] }));
  await turning(2);
  await delay(150);
  const { hits: hitsBefore, hops: hopsBefore } = await lookState();
  const followed = await turning(4);
  await delay(120);
  const seen = await lookState(), kept = (seen.hits - hitsBefore) / (seen.hops - hopsBefore);
  looking.kill();
  console.log('Camera: a walking target stayed in the middle ' + Math.round(kept * 100) + '% of the time, at ' + followed.checksPerSecond + ' looks a second.');
  assert.ok(kept > 0.75, JSON.stringify({ followed, seen }));
  await mcp('finish_session', { summary: 'Game verified.' });
  console.log('Fast reactions: ' + played.checksPerSecond + ' screen checks a second, ' + reactions.length + ' answers in 8 s, typical reaction ' + middle + ' ms.');
  if (process.argv.includes('--games')) return;

  await target.focus();
  await approve('control');
  await panel.evaluate('window.wormdive.call("show")');
  await eventually('Dashboard is in front of fixture', async () =>
    await panel.evaluate('document.hasFocus()') && !target.focused);
  const named = await mcp('find_windows', { query: name });
  assert.equal(named.windows.length, 1);
  assert.equal(named.windows[0].focused, false);
  assert.equal((await mcp('focus_window', { windowId: named.windows[0].windowId })).performed, true);
  await eventually('Named background window is activated', () => target.focused);
  target.minimize();
  await eventually('Target minimized', () => target.minimized && !target.focused);
  await panel.evaluate('window.wormdive.call("show")');
  await eventually('Dashboard is foreground after minimizing target', () => panel.evaluate('document.hasFocus()'));
  const minimized = await mcp('find_windows', { query: name });
  assert.equal(minimized.windows[0].minimized, true);
  assert.equal((await mcp('focus_window', { windowId: minimized.windows[0].windowId })).performed, true);
  await eventually('Minimized window is restored and activated', () => target.focused && !target.minimized);
  assert.equal((await mcp('observe')).targetWindowFocused, true);
  await mcp('finish_session', { summary: 'Window focus verified.' });
  console.log('Named background and minimized Windows were both brought to the foreground.');

  let apiCalls = 0;
  const routedKeys = [];
  const fake = await listen(async (request, response) => {
    try {
      let text = '';
      for await (const chunk of request) text += chunk;
      const body = JSON.parse(text);
      assert.equal(request.url, '/v1/chat/completions');
      if (body.tool_choice?.function?.name === 'check_image') {
        imageCheck(request, response, body);
        return;
      }
      apiCalls++;
      routedKeys.push(request.headers.authorization);
      if (request.headers.authorization === 'Bearer wormdive-qa-key') {
        response.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '60' });
        response.end(JSON.stringify({ error: { message: 'Test account quota exceeded', code: 'insufficient_quota' } }));
        return;
      }
      assert.equal(request.headers.authorization, 'Bearer wormdive-backup-qa-key');
      let message;
      if (apiCalls === 2) {
        message = { tool_calls: [{
          id: 'native-test-observe', type: 'function',
          function: { name: 'observe', arguments: '{}' },
        }] };
      } else if (apiCalls === 3) {
        assert.ok(target.focused, 'Original desktop focus was not restored');
        const input = body.messages.findLast((item) => Array.isArray(item.content));
        assert.match(input.content[1].image_url.url, /^data:image\/jpeg;base64,/);
        const observation = JSON.parse(body.messages.findLast((item) => item.role === 'tool').content);
        message = { tool_calls: [{
          id: 'native-test-1', type: 'function',
          function: { name: 'type_text', arguments: JSON.stringify({ frameId: observation.frameId, text: ' (typed by the WormDive test)' }) },
        }] };
      } else {
        const result = JSON.parse(body.messages.findLast((item) => item.role === 'tool').content);
        assert.ok(result.performed, JSON.stringify(result));
        message = { content: 'Provider tool loop completed.' };
      }
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ message }] }));
    } catch (error) {
      response.writeHead(400, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: error.message } }));
    }
  });
  await verifyAccountSetup(panel, env.WORMDIVE_HOME, 'http://127.0.0.1:' + fake.address().port + '/v1');
  await panel.evaluate('window.wormdive.call("hide")');
  await target.focus();
  testWindows.press(17, 35);
  await delay(780);
  assert.equal(target.focused, true, 'Notepad stays active under the bubble');
  const bubblePlace = await hudSpot(hud);
  assert.ok(testWindows.clickOn(appProcess.pid, ...bubblePlace), 'The bubble is where the mouse clicks, not a window of process ' + testWindows.ownerAt(...bubblePlace));
  await eventually('Bubble input opens with a Windows click', () => hud.evaluate('!document.querySelector("#hud-composer").classList.contains("compact")'));
  await hud.evaluate('document.querySelector("#hud-control").click(); true');
  await eventually('Control mode chosen from bubble', () => hud.evaluate('document.querySelector("#hud-control").getAttribute("aria-pressed") === "true"'));
  await hud.evaluate('document.querySelector("#hud-prompt").value = "Type the test suffix"; document.querySelector("#hud-composer").requestSubmit(); true');
  await eventually('Provider result', async () => {
    const current = await readState();
    if (current.error) throw new Error(current.error);
    return current.messages.some(({ text }) => text === 'Provider tool loop completed.');
  });
  await eventually('Text typed into the original app', () => target.text === 'Longer text goes in at once, like a paste ✓\r\nwith a second line\r\n (typed by the WormDive test)');
  await eventually('Reply is visible in the bubble', (async () => (await readState()).showingReply && (await replyText()).includes('Provider tool loop completed.')));
  assert.deepEqual(routedKeys, ['Bearer wormdive-qa-key', ...Array(3).fill('Bearer wormdive-backup-qa-key')]);
  assert.ok((await readState()).messages.some(({ text }) => /Switched from .*Primary.* to .*Backup.* after a quota limit/.test(text)));
  console.log('Named accounts, manual switching, quota fallback, real Windows typing, and bubble reply passed.');

  if (voice) { await pushToTalk(panel); await verifyVoice(hud, voice); }
}

(async () => {
  const folder = await mkdtemp(join(tmpdir(), 'wormdive-verify-'));
  const sockets = [];
  try { await verify(folder, sockets); }
  finally {
    for (const socket of sockets) socket.close();
    await tools.close().catch(() => {});
    testWindows.closeAll();
    for (const child of children.reverse()) child.kill();
    for (const server of endpoints) server.close();
    await delay(400);
    await rm(folder, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
