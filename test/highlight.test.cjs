const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const test = require('node:test');
const { Controller } = require('../src/controller.cjs');

const SCREEN = { x: 0, y: 0, width: 1000, height: 1000 };
const control = (name, x, y, more) => ({ name, kind: 'button', x, y, width: 100, height: 20, hidden: false, ...more });
const line = (x, y, width = 200, height = 20) => ({ x, y, width, height });

// words: what each text of the page covers, one area per line. below: the same for text that has to be scrolled to first.
function desktop(t, { mode = 'control', controls = [], words = {}, below = {}, bounds = SCREEN } = {}) {
  const log = [];
  const native = Object.assign(new EventEmitter(), {
    arm() {},
    page: { controls, words },
    front: { foreground: '1', process: 10, own: false, title: 'Page', app: 'app', here: true, bounds },
    async request(method, fields) {
      if (['locate', 'reveal', 'action'].includes(method)) log.push([method, fields]);
      switch (method) {
        case 'state': return this.front;
        case 'controls': return { ...this.front, controls: this.page.controls, text: '' };
        case 'locate':
          if (fields.scroll && below[fields.text]) this.page.words = { ...this.page.words, [fields.text]: below[fields.text] };
          return { foreground: this.front.foreground, areas: this.page.words[fields.text] ?? [] };
        case 'reveal':
          this.page.controls = this.page.controls.map((item) => item.name === fields.name ? { ...item, hidden: false } : item);
          return true;
        case 'idle': return 60000;
        default: return true;
      }
    },
  });
  const controller = new Controller(native, { speed: 'fast' });
  controller.display = 'D';
  controller.pump = async () => {};
  const session = controller.start('Test', 'Test', mode);
  // Without marks nothing keeps looking at the page, so the test can end.
  t.after(() => controller.stop());
  const mark = async (...items) => (await controller.runTool(session, 'highlight', { items: items.map((item) => typeof item === 'string' ? { text: item } : item) })).text;
  return { controller, session, native, log, mark };
}

async function until(check, what) {
  for (const end = Date.now() + 3000; Date.now() < end; await delay(20)) if (check()) return;
  assert.fail('This did not happen in time: ' + what);
}
const place = ({ x, y, toX, toY }) => [x, y, toX, toY];

test('A control gets a box and words get a marker with one area per line', async (t) => {
  const run = desktop(t, { controls: [control('Sign in', 100, 200)], words: { 'free for thirty days': [line(400, 500, 300), line(50, 530, 120)] } });
  assert.deepEqual(await run.mark('sign in', { text: 'free for thirty days', note: 'The offer', color: '#ff8800' }), { performed: true, marked: 2 });
  const [button, words] = run.controller.markings;
  assert.equal(button.shape, 'box');
  assert.deepEqual(button.areas.map(place), [[100, 200, 200, 220]]);
  assert.equal(words.shape, 'marker');
  assert.deepEqual(words.areas.map(place), [[400, 500, 700, 520], [50, 530, 170, 550]]);
  assert.deepEqual(place(words), [50, 500, 700, 550], 'The mark as a whole covers all of its lines');
  assert.deepEqual([words.text, words.color], ['The offer', '#ff8800']);
});

test('The style that was asked for is used', async (t) => {
  const run = desktop(t, { controls: [control('Sign in', 100, 200)], words: { price: [line(10, 10)] } });
  await run.mark({ text: 'Sign in', style: 'marker' }, { text: 'price', style: 'box' });
  assert.deepEqual(run.controller.markings.map(({ shape }) => shape), ['marker', 'box']);
  assert.deepEqual(place(run.controller.markings[0]), [100, 200, 200, 220], 'A name that is not text on the page is marked at its control');
});

test('Places are parts of the display that shows the window, wherever that display is', async (t) => {
  const bounds = { x: -1920, y: 200, width: 1920, height: 1080 };
  const run = desktop(t, { bounds, controls: [control('Sign in', -960, 740, { width: 192, height: 108 })], words: { price: [line(-1920, 200, 480, 270)] } });
  await run.mark('Sign in', 'price');
  assert.deepEqual(run.controller.markings.map(place), [[500, 500, 600, 600], [0, 0, 250, 250]]);
});

test('Only the first thing is scrolled to, and only in control mode', async (t) => {
  const below = { first: [line(0, 300)], second: [line(0, 900)] };
  const run = desktop(t, { below });
  assert.deepEqual(await run.mark('first', 'second'), { performed: true, marked: 1, warning: 'Not found: second' });
  assert.deepEqual(run.log.map(([, { text, scroll }]) => [text, scroll]), [['first', true], ['second', false]]);
  const guide = desktop(t, { below, mode: 'guide', controls: [control('Hidden', 0, 2000, { hidden: true })] });
  assert.equal((await guide.mark('first', 'Hidden')).performed, false);
  assert.ok(guide.log.every(([method, { scroll }]) => method === 'locate' && scroll === false));
});

test('A control that is out of view is brought into view', async (t) => {
  const run = desktop(t, { controls: [control('Privacy', 100, 700, { hidden: true })] });
  assert.equal((await run.mark('Privacy')).performed, true);
  assert.deepEqual(run.log.filter(([method]) => method === 'reveal'), [['reveal', { name: 'Privacy' }]]);
  assert.deepEqual([run.controller.markings[0].shape, ...place(run.controller.markings[0])], ['box', 100, 700, 200, 720]);
});

test('What is not found is reported, and leaves earlier marks alone when there is nothing new', async (t) => {
  const run = desktop(t, { words: { price: [line(10, 10)] } });
  assert.deepEqual(await run.mark('nowhere', 'price'), { performed: true, marked: 1, warning: 'Not found: nowhere' });
  const before = run.controller.markings;
  const none = await run.mark('nowhere', 'no place');
  assert.equal(none.performed, false);
  assert.match(none.reason, /“nowhere”, “no place”/);
  assert.equal(run.controller.markings, before);
});

test('A new highlight replaces the earlier one and keeps what was drawn by position', async (t) => {
  const run = desktop(t, { words: { one: [line(0, 0)], two: [line(0, 100)] } });
  await run.mark('one');
  run.session.frame = { id: 'f', time: Date.now(), foreground: '1', bounds: SCREEN };
  await run.controller.runTool(run.session, 'annotate', { frameId: 'f', x: 5, y: 5, shape: 'circle' });
  await run.mark('two');
  assert.deepEqual(run.controller.markings.map(({ shape, follow }) => [shape, follow?.text]), [['circle', undefined], ['marker', 'two']]);
});

test('Marks move with the page, and are away while another window is in front', async (t) => {
  const run = desktop(t, { words: { price: [line(0, 500)] } }), { controller, native } = run;
  await run.mark({ text: 'price', note: 'Here' });
  const [{ id }] = controller.markings;
  let shown = 0;
  controller.on('marks', () => shown++);
  native.page.words = { price: [line(0, 300)] };
  await until(() => controller.markings[0].y === 300, 'the mark moved');
  assert.deepEqual([controller.markings[0].id, controller.markings[0].text, controller.markings[0].shape], [id, 'Here', 'marker']);
  assert.equal(shown, 1, 'It is drawn again only when something changed');
  native.front = { ...native.front, foreground: '2', process: 20 };
  await until(() => controller.markings[0].away, 'the mark was hidden');
  native.front = { ...native.front, foreground: '1', process: 10 };
  await until(() => !controller.markings[0].away, 'the mark came back');
  assert.equal(controller.markings[0].y, 300);
});

test('Highlights work in guide mode and follow there too', async (t) => {
  const run = desktop(t, { mode: 'guide', controls: [control('Sign in', 100, 200)] });
  assert.equal((await run.mark('Sign in')).performed, true);
  run.native.page.controls = [control('Sign in', 100, 400)];
  await until(() => run.controller.markings[0].y === 400, 'the mark moved');
  assert.ok(!run.log.some(([method]) => ['action', 'reveal'].includes(method)));
});

test('Marks stay when a task is finished and go when the next one starts', async (t) => {
  const run = desktop(t, { words: { price: [line(0, 500)] } }), { controller } = run;
  await run.mark('price');
  controller.end(run.session, 'Finished', true);
  assert.equal(controller.markings.length, 1);
  controller.start('Test', 'Next', 'control');
  assert.deepEqual(controller.markings, []);
  // A look at the page that was still running does not bring them back.
  await delay(600);
  assert.deepEqual(controller.markings, []);
  assert.equal(controller.following, false);
});
