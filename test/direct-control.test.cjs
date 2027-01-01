const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { at } = require('../src/desktop-plan.cjs');
const { configFor, runProvider } = require('../src/providers.cjs');
const { losesWork, controlRisk } = require('../src/risk.cjs');
const { again, changes, nothing, told, AppWords } = require('../src/scene.cjs');

const box = (name, x, y, more) => ({ kind: 'button', name, x, y, width: 40, height: 30, hidden: false, on: null, ...more });
const bounds = { x: 0, y: 0, width: 1920, height: 1080 };
const look = (controls) => ({ foreground: '1', title: 'App', app: 'App', bounds, controls, rest: [] });

// An app whose controls do what on says: on(name, state, direct) with direct when the mouse was not used.
function desktop({ controls, on, operate, changed = false, under = null, own = false, approvals = 'never' }) {
  const clicks = [], used = [], asked = [];
  const seen = () => ({ foreground: '1', process: 10, own: false, title: 'App', app: 'App', here: true, display: 'D', bounds });
  const native = Object.assign(new EventEmitter(), {
    arm() {},
    async request(method, fields = {}) {
      if (method === 'action' && fields.action.type === 'click') {
        const x = fields.action.x * 1919 / 1000, y = fields.action.y * 1079 / 1000, hit = controls().find((one) => x >= one.x && x <= one.x + one.width && y >= one.y && y <= one.y + one.height);
        clicks.push(hit?.name);
        on?.(hit?.name, false);
      }
      if (method === 'operate') { used.push(fields); const answer = operate?.(fields, used.length); if (answer) return answer; on?.(fields.name, true); return { offered: true, sent: true }; }
      if (method === 'calm') return { calm: true, changed };
      if (method === 'state') return { ...seen(), own };
      if (method === 'controls') return { ...seen(), controls: controls(), rest: [], text: '' };
      if (method === 'elementAt') return under?.(fields) ?? null;
      return method === 'idle' ? 60_000 : method === 'focused' ? null : ['findWindows', 'apps', 'browsers'].includes(method) ? [] : true;
    },
  });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals }), { display: 'D', pump: async () => {} });
  controller.askReview = async (_, reason) => { asked.push(reason); return true; };
  const session = controller.start('Test', 'Test', 'control');
  return { controller, session, clicks, used, asked, run: (...steps) => controller.runTool(session, 'run_plan', { steps }, undefined, true).then(({ text }) => text) };
}

test('a button that was reached but shows nothing is not pressed again', async () => {
  let songs = 0;
  const controls = () => [box('Next song', 50, 50)];
  const task = desktop({ controls, on: () => { songs++; }, under: () => controls()[0] });
  const { note } = await task.run({ do: 'click', target: 'Next song' });
  assert.equal(songs, 1);
  assert.match(note, /nothing in the window changed/);
});

test('a switch whose app asks something first, or answers late, is not turned twice', async () => {
  let asks = false, turns = 0;
  const first = desktop({ changed: true, controls: () => [box('Sync', 50, 50, { kind: 'checkbox', on: false }), ...(asks ? [box('Continue', 300, 300)] : [])], on: () => { turns++; asks = true; } });
  await first.run({ do: 'click', target: 'Sync' });
  assert.equal(turns, 1);
  let on = false, presses = 0;
  const late = desktop({ changed: true, controls: () => [box('Sync', 50, 50, { kind: 'checkbox', on })], on: () => { presses++; setTimeout(() => { on = !on; }, 900); } });
  await late.run({ do: 'click', target: 'Sync' });
  assert.equal(presses, 1);
});

test('a switch that is right by the time it is used is left alone', async () => {
  let on = false;
  const task = desktop({ controls: () => [box('Sound', 50, 50, { kind: 'checkbox', on })], on: () => { on = !on; }, operate: () => { on = true; return { offered: true, sent: false, on: true }; } });
  assert.deepEqual((await task.run({ do: 'turn', target: 'Sound', text: 'on' })).completed, ['“Sound” was already on']);
  assert.deepEqual([on, task.clicks], [true, []]);
});

test('the whole name of an entry decides whether the user is asked, and a choice that did not take is told', async () => {
  const controls = () => [box('With these', 50, 50, { kind: 'dropdown', value: 'Keep' })];
  const task = desktop({ approvals: 'risky', controls, operate: ({ option }) => option === 'Remove' ? { offered: true, sent: false, like: 'Remove permanently' } : { offered: true, sent: true, chosen: option, on: true } });
  assert.deepEqual((await task.run({ do: 'choose', target: 'With these', text: 'Remove' })).completed, ['chose “Remove permanently” in “With these”']);
  assert.match(task.asked.join(), /Remove permanently/);
  const deaf = desktop({ controls, operate: () => ({ offered: true, sent: true, chosen: 'Move', on: false }) });
  assert.match((await deaf.run({ do: 'choose', target: 'With these', text: 'Move' })).note, /does not say that it is chosen/);
});

test('controls with the same name close together are told apart, and one that moved is told', () => {
  const rows = (...on) => look(on.map((on, row) => box('Enabled', 10, 100 + row * 20, { kind: 'checkbox', height: 18, on }))), before = rows(false, false, false), after = rows(false, true, false);
  assert.equal(again(before.controls[1], after).on, true);
  assert.deepEqual(changes(before, after).now.map(({ y }) => y), [120]);
  const many = Array.from({ length: 30 }, (_, i) => box('Tool ' + i, i * 50, 10)), there = look([...many, box('Delete', 5, 500), box('Save', 5, 540)]), moved = look([...many, box('Delete', 5, 540), box('Save', 5, 500)]);
  assert.equal(nothing(changes(there, moved)), false);
  assert.equal(told(there, moved, { at }).changed.length, 2, 'Else the AI would click Delete where Save was');
  // A short scroll makes every old place wrong too.
  assert.equal(told(there, look(there.controls.map((one) => ({ ...one, y: one.y + 20 }))), { at }), null);
});

test('a complaint with a new wish teaches nothing, and a real name beats a learned one', () => {
  const words = new AppWords(path.join(os.tmpdir(), 'wormdive-none-' + process.pid, 'words.json')), gear = box('User Settings', 10, 10), other = box('Export', 60, 10);
  words.save = () => {};
  words.clicked({ app: 'Chat', said: 'gear', control: gear, task: { request: 'open the gear' } });
  words.wrong('it did not save, click Export');
  words.clicked({ app: 'Chat', said: 'export', control: other, task: { request: 'it did not save, click Export' } });
  assert.equal(words.of('Chat', 'gear'), null);
  words.clicked({ app: 'Chat', said: 'gear', control: gear, task: { request: 'open the gear' } });
  words.wrong('no, I meant Export');
  words.clicked({ app: 'Chat', said: null, control: other, task: { request: 'no, I meant Export' } });
  assert.equal(words.find('Chat', 'gear', [gear, other]), other);
  assert.equal(words.find('Chat', 'gear', [gear, other, box('Gear', 100, 10)]), null);
});

test('risky names are known in other languages, and ordinary ones stay ordinary', () => {
  const kind = (name) => controlRisk({ kind: 'button', name })?.kind;
  for (const name of ['Senden', 'Envoyer', 'Enviar', 'Отправить', '送信', '发送']) assert.equal(kind(name), 'send', name);
  for (const name of ['Jetzt kaufen', 'Zahlungspflichtig bestellen', 'Acheter', 'Comprar', '購入']) assert.equal(kind(name), 'buy', name);
  for (const name of ['Discard', 'Don’t save', 'Nicht speichern', 'Verwerfen', 'No guardar', '不保存']) assert.equal(losesWork(name), true, name);
  for (const name of ['Save', 'Löschen', 'Speichern', 'Discarded items']) assert.equal(losesWork(name), false, name);
  for (const name of ['Löschen', 'Nicht speichern', 'Supprimer', 'Eliminar', 'Удалить', '删除']) assert.equal(kind(name), 'delete', name);
  for (const name of ['Speichern', 'Abbrechen', 'Gesendet', 'Annuler', 'Guardar', 'Einstellungen', 'Compras', 'Kupfer', '保存']) assert.equal(kind(name), undefined, name);
});

const config = configFor('openai', {}, 'test-key');
const done = () => Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'Done' }] }] });
const ask = async ({ controller, session }, replies) => {
  const requests = [];
  await runProvider({ config, controller, session, prompt: 'Press a button in this window', signal: new AbortController().signal, progress: { remaining: 48, effects: [] },
    fetcher: async (_, { body }) => { requests.push(body); return replies[Math.min(requests.length, replies.length) - 1](); } });
  return requests;
};

test('an AI hears only what changed when it has the list, and else gets all of it', async () => {
  const controls = () => Array.from({ length: 12 }, (_, i) => box('Tool ' + i, i * 60, 10)), task = desktop({ controls });
  assert.match((await ask(task, [done]))[0], /Tool 7/);
  // The first AI had reached its limit, and another one goes on with the same task.
  const [next] = await ask(task, [done]);
  assert.doesNotMatch(next, /sinceLastList/);
  assert.match(next, /Tool 7/);
  // WormDive itself was in front, so the list stayed here.
  const hidden = desktop({ controls, own: true });
  hidden.controller.observe = async () => ({ text: {}, image: 'picture' });
  await ask(hidden, [done]);
  assert.equal(hidden.controller.plan.told ?? null, null);
});

test('the same place is not clicked again when another button is there by then', async () => {
  let page = 'Next';
  const controls = () => [box(page, 500, 500)], task = desktop({ controls, on: () => { page = 'Install'; }, under: () => controls()[0] }), place = at(controls()[0], bounds);
  task.session.frame = { id: 'f', foreground: '1', process: 10, bounds, time: Date.now() };
  await assert.rejects(task.controller.runTool(task.session, 'click', { frameId: 'f', ...place, then: [{ action: 'click', ...place }] }), /“Install” now where “Next” was/);
  assert.deepEqual(task.clicks, ['Next']);
});

test('a wait that fails after the inputs does not make them count as undone', async () => {
  const task = desktop({ controls: () => [box('Load', 500, 500)] });
  task.session.frame = { id: 'f', foreground: '1', process: 10, bounds, time: Date.now() };
  task.controller.plan.waitFor = async () => { throw new Error('The app did not describe its controls in time.'); };
  const { text } = await task.controller.runTool(task.session, 'click', { frameId: 'f', ...at(box('Load', 500, 500), bounds), until: 'Inbox' });
  assert.equal(text.performed, true);
  assert.match(text.note, /do not do it again/);
});
