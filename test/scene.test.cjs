const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');
const { at } = require('../src/desktop-plan.cjs');
const { changes, nothing, told, AppWords } = require('../src/scene.cjs');

const box = (name, x, y, more) => ({ kind: 'button', name, x, y, width: 40, height: 30, hidden: false, on: null, ...more });
const bounds = { x: 0, y: 0, width: 1920, height: 1080 };
const look = (controls, title = 'App') => ({ foreground: '1', title, app: 'App', bounds, controls, rest: [] });

test('what is different between two looks is told, and nothing else', () => {
  const many = Array.from({ length: 30 }, (_, i) => box('Tool ' + i, i * 50, 10)), before = look([...many, box('Mute', 5, 500, { on: false }), box('Old', 90, 500), box('Delete', 5, 600), box('Delete', 5, 700)]);
  assert.ok(nothing(changes(before, structuredClone(before))));
  const after = look([...many, box('Mute', 5, 500, { on: true }), box('Leave', 300, 500), box('Delete', 5, 700)]), news = told(before, after, { at });
  assert.deepEqual([news.new.length, news.changed.length, news.gone], [1, 1, ['Old', 'Delete']]);
  assert.match(news.new[0], /^button “Leave” \d+,\d+/);
  assert.match(news.changed[0], /“Mute”.* on$/);
  // After scrolling, or on another page, the whole list is needed.
  assert.equal(told(before, look(before.controls.map((one) => ({ ...one, y: one.y + 200 }))), { at }), null);
  assert.equal(told(before, look(many.slice(0, 5).map((one) => ({ ...one, name: 'Page ' + one.name }))), { at }), null);
  assert.equal(nothing(changes(before, look(before.controls, 'App - saved'))), false);
});

// An app in which the mouse misses, or a control takes only what the app itself is asked to do.
function desktop({ deaf = true, offered = true, moves = false, app = 'App' } = {}) {
  const state = { on: false, page: 'main', language: 'English' }, clicks = [], used = [];
  const press = (name) => { if (name === 'Notifications') state.on = !state.on; if (name === 'Details') state.page = 'details'; };
  const controls = () => [box('Notifications', 50, 50, { kind: 'checkbox', on: state.on }), box('Details', 50, 100), box('Send', 50, 150), box('Language', 50, 200, { kind: 'dropdown', value: state.language }), ...(state.page === 'details' ? [box('Close', 300, 50)] : [])];
  const seen = () => ({ foreground: '1', process: 10, own: false, title: 'App', app, here: true, display: 'D', bounds });
  const native = Object.assign(new EventEmitter(), {
    arm() {},
    async request(method, fields = {}) {
      if (method === 'action') {
        const x = fields.action.x * 1919 / 1000, y = fields.action.y * 1079 / 1000, hit = controls().find((one) => x >= one.x && x <= one.x + one.width && y >= one.y && y <= one.y + one.height);
        clicks.push(hit?.name);
        if (!deaf) press(hit?.name);
      }
      if (method === 'operate') {
        used.push([fields.how, fields.name, ...('on' in fields ? [fields.on] : []), ...(fields.option ? [fields.option] : [])]);
        if (!offered) return { offered: false };
        if (fields.how === 'choose') { if (!['English', 'German'].includes(fields.option)) return { offered: true, sent: false, options: ['English', 'German'] }; state.language = fields.option; return { offered: true, sent: true, chosen: fields.option, on: true }; }
        press(fields.name);
        return { offered: true, sent: true, on: state.on };
      }
      if (method === 'calm') return { calm: true, changed: moves };
      if (method === 'table') return { name: 'People', rows: 2, columns: ['Name', 'Town'], lines: [['Ann', 'Rome'], ['Bo', 'Oslo']], next: null };
      if (method === 'state') return seen();
      if (method === 'controls') return { ...seen(), controls: controls(), rest: [], text: '' };
      return method === 'idle' ? 60_000 : ['focused', 'elementAt'].includes(method) ? null : ['findWindows', 'apps', 'browsers'].includes(method) ? [] : true;
    },
  });
  const controller = Object.assign(new Controller(native, { speed: 'fast', approvals: 'never' }), { display: 'D', pump: async () => {} });
  const session = controller.start('Test', 'Test', 'control');
  return { controller, session, state, clicks, used, run: (...steps) => controller.runTool(session, 'run_plan', { steps }, undefined, true).then(({ text }) => text) };
}

test('a click that did nothing is done once more without the mouse, and a silent failure is told', async () => {
  const missed = desktop();
  assert.equal((await missed.run({ do: 'click', target: 'Notifications' })).note, undefined);
  assert.deepEqual([missed.state.on, missed.clicks, missed.used], [true, ['Notifications'], [['switch', 'Notifications', true]]]);
  await missed.run({ do: 'click', target: 'Details' });
  assert.equal(missed.state.page, 'details');
  const stuck = desktop({ offered: false });
  assert.match((await stuck.run({ do: 'click', target: 'Notifications' })).note, /still off/);
  assert.match((await stuck.run({ do: 'click', target: 'Details' })).note, /nothing in the window changed/);
  assert.equal(stuck.clicks.length, 2);
});

test('a click that worked, one whose effect cannot be judged, and one that sends something are not repeated', async () => {
  const fine = desktop({ deaf: false });
  await fine.run({ do: 'click', target: 'Notifications' }, { do: 'click', target: 'Details' });
  assert.deepEqual([fine.used, fine.state.on, fine.state.page], [[], true, 'details']);
  // Something in the picture moved, so it may have worked although no control says so.
  const busy = desktop({ moves: true });
  await busy.run({ do: 'click', target: 'Details' });
  assert.deepEqual(busy.used, []);
  // A page may only be waiting for its server.
  const page = desktop({ app: 'chrome' });
  await page.run({ do: 'click', target: 'Details' });
  assert.match((await page.run({ do: 'click', target: 'Notifications' })).note, /still off/);
  assert.deepEqual(page.used, []);
  const sends = desktop();
  sends.controller.askReview = async () => true;
  await sends.run({ do: 'click', target: 'Send' });
  assert.deepEqual([sends.clicks, sends.used], [['Send'], []]);
});

test('turning on or off goes by how it is now, and a choice needs no open list', async () => {
  const task = desktop();
  assert.deepEqual((await task.run({ do: 'turn', target: 'Notifications', text: 'on' }, { do: 'turn', target: 'Notifications', text: 'on' })).completed, ['turned on “Notifications”', '“Notifications” was already on']);
  assert.equal(task.used.length, 1);
  assert.deepEqual((await task.run({ do: 'choose', target: 'Language', text: 'German' })).completed, ['chose “German” in “Language”']);
  assert.match((await task.run({ do: 'choose', target: 'Language', text: 'Klingon' })).stopped, /It has: “English”, “German”/);
  assert.deepEqual(task.clicks, []);
  const mouse = desktop({ deaf: false, offered: false });
  await mouse.run({ do: 'turn', target: 'Notifications', text: 'on' });
  assert.deepEqual([mouse.state.on, mouse.clicks], [true, ['Notifications']]);
  assert.match((await desktop().run({ do: 'turn', target: 'Details', text: 'on' })).stopped, /does not say whether it is on/);
  assert.equal((await task.controller.plan.read({ table: true })).table, 'Ann | Rome\nBo | Oslo');
});

test('the AI gets the whole list once and then only the difference', async () => {
  const task = desktop({ deaf: false }), { plan } = task.controller;
  const first = await plan.read({ brief: true, told: true });
  assert.ok(first.controls.length >= 4);
  await task.run({ do: 'click', target: 'Notifications' });
  const then = await plan.read({ brief: true, told: true });
  assert.equal(then.controls, undefined);
  assert.equal(then.sinceLastList.changed.length, 1);
  // A look that the AI does not get changes nothing about what it knows.
  assert.ok((await plan.read({ brief: true })).controls);
  task.controller.end(task.session, 'Finished');
  task.controller.start('Test', 'Another', 'control');
  assert.ok((await plan.read({ brief: true, told: true })).controls, 'Another task starts from nothing');
});

test('a correction teaches what the user calls something in that app', async (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-words-')), file = path.join(folder, 'words.json');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const words = new AppWords(file), inView = [box('User Settings', 10, 10), box('Wheel of names', 60, 10), box('Save', 90, 10), box('Cancel', 120, 10)], [settings, wheel, save, cancel] = inView;
  const click = (request, said, control, more) => { const task = { request }; words.clicked({ app: 'Chat', said, control, task, ...more }); return task; };
  const correct = (text, control, more) => { words.wrong(text); return click(text, 'other one', control, more); };
  click('open the wheel', 'wheel', wheel);
  correct('no, the other one', settings);
  assert.equal(words.find('chat', 'the wheel'.slice(4), inView), settings);
  assert.equal(words.find('Mail', 'wheel', inView), null, 'Only in that app');
  await words.queue;
  assert.equal(new AppWords(file).find('Chat', 'wheel', inView).name, 'User Settings');
  // Another correction takes it back.
  click('open the wheel', 'wheel', settings);
  words.wrong('not that one');
  assert.equal(words.find('Chat', 'wheel', inView), null);
  // Who names a button exactly and then wants another one has changed their mind.
  click('click Save', 'save', save);
  correct('no, click Cancel', cancel);
  assert.equal(words.find('Chat', 'save', inView), null);
  // A later request about something else, a task with several clicks, and a web page teach nothing.
  click('open the gear', 'gear', wheel);
  words.wrong('wrong one');
  click('open my settings', 'my settings', settings);
  assert.equal(words.find('Chat', 'gear', inView), null);
  click('open the gear', 'gear', wheel);
  const task = correct('no, the other one', settings);
  words.clicked({ app: 'Chat', said: 'x', control: save, task });
  assert.equal(words.find('Chat', 'gear', inView), null);
  click('open the gear', 'gear', wheel, { web: true });
  correct('no, the other one', settings, { web: true });
  assert.equal(words.find('Chat', 'gear', inView), null);
  const person = box('Sam Miller', 10, 90, { kind: 'item' });
  click('open the gear', 'gear', wheel);
  correct('no, the other one', person);
  assert.equal(words.find('Chat', 'gear', [person]), null, 'Names of people in a list are not kept');
  await words.clear();
  assert.equal(readFileSync(file, 'utf8'), '{}');
});
