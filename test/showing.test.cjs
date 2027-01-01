const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { showingWords, during, again, fill } = require('../src/watch-words.cjs');
const { Showing, IDLE, LONGEST, KEPT } = require('../src/showing.cjs');
const { parseCommand } = require('../src/local-commands.cjs');
const { quiet, needsName } = require('../src/pc-words.cjs');

const act = (said) => during(said)?.act ?? null;

test('Showing a task begins with many wordings, and a name in them is kept', () => {
  for (const said of ['watch me', 'Watch me do this.', 'can you watch me do this once?', 'watch what I do', 'learn this', 'Learn this task', 'let me show you how', 'I’ll show you how to do it', 'I want to show you something', 'let me teach you a new task', 'watch and learn', 'record my steps', 'record a macro', 'start watching me', 'look at how I do it', 'memorize what I do', 'follow along', 'lemme show you', 'remember how I do this'])
    assert.deepEqual(showingWords(said), { do: 'pc', target: 'showing', act: 'start' }, said);
  for (const [said, name] of [['watch me send the weekly report', 'send the weekly report'], ['Let me show you how to send the weekly report', 'send the weekly report'], ['watch how I file an invoice', 'file an invoice'], ['okay, watch me. This is how I send the report.', 'send the report'], ['learn to file invoices by watching me', 'file invoices'], ['watch me while I rename these files', 'rename these files'], ['Watch me fill in this form so you can do it next time', 'fill in this form']])
    assert.equal(showingWords(said)?.name, name, said);
});

test('It is not mistaken for watching, clips, the screen diary, recordings, memory, games, or objects', () => {
  const others = ['watch me play', 'watch this video', 'watch for a new message', 'watch this page', 'watch the download and tell me when it is done', 'tell me when the battery is low', 'let me show you a photo', 'show me how to do this', 'record this', 'record my screen', 'record this call', 'record my voice', 'clip that', 'learn this object', 'learn this word', 'learn French', 'learn how to cook', 'teach me how to draw', 'remember this', 'remember that I like tea', 'copy this', 'watch me and tell me if I slouch', 'keep an eye on the render', 'stop watching', 'turn on the screen diary', 'this is how I do it', 'watch him do it', 'start the meeting', 'write down this', 'when I say lab, I mean Blender', 'forget it', 'delete the task buy milk', 'what are you watching for'];
  for (const said of others) assert.equal(showingWords(said), undefined, said);
  const { deeds, other } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'training', 'requests.json'), 'utf8')), wordings = require('./fixtures/wordings.json');
  // A macro that is recorded is a task that is shown.
  const own = new Set(['watch me do a task', 'what have I shown you', 'record a macro']);
  const wrong = [...other, ...wordings.others, ...deeds.filter((deed) => !own.has(deed.do)).flatMap((deed) => [deed.do, ...deed.like]), ...wordings.requests.filter(({ deed }) => !own.has(deed)).map(({ say }) => say)].filter((said) => !own.has(said) && showingWords(said));
  assert.deepEqual(wrong, []);
});

test('It is a request that needs no AI and no window, and by voice it needs the name', () => {
  const steps = parseCommand('Watch me send the weekly report.');
  assert.deepEqual(steps, [{ do: 'pc', target: 'showing', act: 'start', name: 'send the weekly report' }]);
  assert.ok(quiet(steps) && needsName(steps));
  // Deleting asks first, so it is no quiet one.
  assert.equal(quiet(parseCommand('forget how to send the weekly report')), false);
});

test('While it watches, the end, a new start, and looking away are understood', () => {
  const cases = {
    done: ['done', 'I’m done', 'That’s it!', 'got it?', 'Did you get that?', 'okay, that’s it, you got it?', 'that’s all', 'that’s how it’s done', 'stop watching', 'stop', 'finished', 'there you go', 'you can stop now', 'now you know how', 'see?', 'do you understand?'],
    drop: ['never mind', 'forget it', 'cancel', 'throw it away', 'scrap that', 'don’t save it', 'I messed up', 'that was wrong'],
    over: ['start over', 'let me start over', 'let me show you again', 'from the top'], shut: ['don’t look', 'hold on', 'this part is private', 'pause'], open: ['continue', 'you can look again', 'keep watching'],
  };
  for (const [wanted, list] of Object.entries(cases)) for (const said of list) assert.equal(act(said), wanted, said);
  for (const said of ['open Notepad', 'what time is it', 'save it', 'click it', 'over there', 'got a minute', 'do you have my keys', 'I am done with school for today', 'call it a day', 'delete the file']) assert.equal(act(said), null, said);
  assert.equal(during('done, call it weekly report').name, 'weekly report');
  assert.equal(during('That’s how you send the report.').name, 'send the report');
});

test('Other values go where they belong, or nowhere', () => {
  assert.equal(again('do it again with Bob', true).with, 'Bob');
  assert.equal(again('same for March', true).with, 'March');
  assert.equal(again('do it again with Bob', false), null);
  assert.equal(again('do what I showed you with Bob and 500', false).with, 'Bob and 500');
  assert.deepEqual(fill('500 and Bob', ['Anna', '300']), ['Bob', '500']);
  assert.deepEqual(fill('Bob instead of Anna', ['Anna', 'Title']), ['Bob', 'Title']);
  assert.deepEqual(fill('the title to News', [{ name: 'Title', text: 'Old' }, { name: 'Name', text: 'Anna' }]), ['News', 'Anna']);
  assert.deepEqual(fill('salt and pepper', ['sugar']), ['salt and pepper']);
  for (const said of ['Bob', 'Bob and Carl', 'him', 'the next one']) assert.equal(fill(said, ['Anna', 'Title']), null, said);
});

function setup(t, more) {
  let now = 1e6;
  const kept = [], told = [], switched = [], removed = [];
  const showing = new Showing({
    now: () => now, record: async (on) => { switched.push(on); }, tell: (text) => told.push(text), shown: () => kept, remove: async (id) => { removed.push(id); kept.splice(kept.findIndex((item) => item.id === id), 1); }, quick: (text) => /what time/.test(text),
    watchMe: {
      read: (events) => { const steps = events.filter(({ what }) => what !== 'window'); return steps.length ? { steps: steps.length, lines: steps.map(({ what, text }) => what + (text ? ' ' + text : '')), values: steps.filter(({ what }) => what === 'type').map(({ text }) => ({ name: '', text })), missed: '' } : null; },
      keep: async (events, name) => { const item = { id: kept.length + 1, name, steps: events.length, events: [...events] }; kept.push(item); return item; },
      values: (id) => kept.find((item) => item.id === id).events.filter(({ what }) => what === 'type').map(({ text }) => ({ name: '', text })), again: (id, texts) => ({ id, steps: texts, names: [] }), note: () => 'steps',
    }, ...more,
  });
  t.after(() => clearInterval(showing.timer));
  return { showing, kept, told, switched, removed, later: (ms) => { now += ms; return showing.check(); } };
}
const click = { what: 'click' }, type = (text) => ({ what: 'type', text });

test('A task is shown, gets its name, and is done again with another word', async (t) => {
  const { showing, kept, switched } = setup(t);
  await showing.start();
  showing.event(click); showing.event(type('Anna'));
  assert.deepEqual([showing.view.steps, showing.view.paused], [2, '']);
  assert.match(await showing.say('got it?', { named: false }), /2 steps\. Nothing is kept yet\. What should I call it\?[^]*\n\n1\. click\n2\. type Anna$/);
  assert.deepEqual([showing.view.ended, kept.length], [true, 0]);
  // Somebody else in the room cannot keep it.
  assert.equal(await showing.say('yes', { named: false }), null);
  // A question in between is no name.
  assert.equal(await showing.say('what time is it?'), null);
  assert.match(await showing.say('Send the weekly report.'), /“Send the weekly report”/);
  assert.equal(kept[0].name, 'Send the weekly report');
  assert.deepEqual(switched, [true, false]);
  assert.deepEqual(showing.again('do it again with Bob').steps, ['Bob']);
  assert.deepEqual(showing.again('do it again with him'), { note: 'steps' });
  // After another task, "it" is that one.
  assert.equal(showing.again('do it again with Bob', 1e6 + 60_000), null);
  assert.deepEqual(showing.again('do what I showed you with Bob', 1e6 + 60_000).steps, ['Bob']);
  assert.equal(await showing.say('done'), null);
});

test('A name from the beginning is not asked for again', async (t) => {
  const { showing, kept } = setup(t);
  await showing.start('send my report');
  showing.event(click);
  assert.match(await showing.say('done'), /keep it as “send my report”\?/);
  assert.equal(kept.length, 0);
  await showing.say('yes');
  assert.equal(kept[0].name, 'send my report');
  await showing.start('sort the mail');
  showing.event(click);
  await showing.say('done');
  await showing.say('no');
  assert.deepEqual([kept.length, showing.view], [1, null]);
});

test('What was seen is gone after "never mind", which somebody else in the room cannot say', async (t) => {
  const { showing, kept, switched } = setup(t);
  await showing.start();
  showing.event(click);
  const { events } = showing.on;
  assert.equal(await showing.say('forget it', { named: false }), null);
  assert.equal(showing.view.steps, 1);
  assert.match(await showing.say('never mind'), /forgot/);
  assert.deepEqual([events.length, showing.on, showing.held, kept.length, switched.at(-1)], [0, null, null, 0, false]);
});

test('It ends by itself without input, and then keeps nothing unless the user says so', async (t) => {
  const { showing, kept, told, later } = setup(t);
  await showing.start('sort the mail');
  showing.event(click);
  await later(IDLE - 1);
  assert.ok(showing.on);
  await later(1);
  assert.equal(showing.on, null);
  assert.match(told[0], /3 minutes.*done/);
  // Its steps were not shown yet, so this only shows them.
  assert.match(await showing.say('keep it'), /\n\n1\. click/);
  assert.equal(kept.length, 0);
  await showing.say('keep it');
  assert.equal(kept[0].name, 'sort the mail');
  await showing.start();
  showing.event(click);
  await later(IDLE);
  await later(KEPT);
  assert.equal(showing.held, null);
  assert.equal(kept.length, 1);
  await showing.start();
  for (let spent = 0; spent < LONGEST; spent += 60_000) { showing.event(click); await later(60_000); }
  assert.match(told.at(-1), /20 minutes/);
});

test('Without an answer nothing is kept, and a name that does not matter is made up', async (t) => {
  const { showing, kept, later } = setup(t);
  await showing.start();
  showing.event(click);
  await showing.say('done');
  await later(KEPT);
  assert.deepEqual([kept.length, showing.view], [0, null]);
  await showing.start();
  showing.event(click);
  await showing.say('done');
  assert.match(await showing.say('keep it'), /call it/);
  await showing.say('keep it');
  assert.match(kept[0].name, /^what you showed me on /);
});

test('The sign is there before the first click is seen, and until the helper has stopped', async (t) => {
  const seen = [];
  const { showing } = setup(t, { record: async (on) => { seen.push(on, !!showing.view && !showing.view.ended); } });
  await showing.start();
  showing.event(click);
  await showing.say('never mind');
  assert.deepEqual(seen, [true, true, false, true]);
  assert.equal(showing.view, null);
});

test('When the helper stops or starts again, watching is over and the user hears it', async (t) => {
  const { showing, told, switched, kept } = setup(t);
  await showing.late(true);
  assert.deepEqual(told, []);
  await showing.start();
  showing.event(click);
  await showing.late(true);
  await showing.late(true);
  assert.equal(told.length, 1);
  assert.match(told[0], /^I stopped watching, because the part/);
  assert.deepEqual([showing.on, switched, kept.length], [null, [true], 0]);
});

test('If it cannot be switched off, the sign stays and the user hears it', async (t) => {
  const { showing } = setup(t, { record: async (on) => { if (!on) throw new Error('no answer'); } });
  await showing.start();
  await assert.rejects(showing.say('done'), /could not stop watching/);
  assert.ok(showing.view && !showing.view.ended);
  // The helper is gone: then it is over.
  await showing.late(true);
  assert.equal(showing.view, null);
});

test('Private browser windows are left out', async (t) => {
  const { showing } = setup(t, { hides: async ({ title }) => { if (title === 'odd') throw new Error('gone'); return title === 'Bank'; } });
  await showing.start();
  const { on } = showing;
  showing.event({ ...type('x'), window: { id: '1', title: 'Bank' } });
  showing.event({ ...type('y'), window: { id: '2', title: 'odd' } });
  await Promise.all([...on.windows.values()].map(({ known }) => known));
  assert.deepEqual([showing.view.paused, showing.on.events.length], ['private', 0]);
  showing.event({ ...click, window: { id: '3', title: 'Notes' } });
  assert.deepEqual([showing.view.paused, showing.view.steps], ['', 1]);
});

test('It looks away when asked, while WormDive works, and while the PC is locked, and says so for passwords', async (t) => {
  const { showing } = setup(t);
  await showing.start();
  showing.event({ what: 'secret' });
  assert.deepEqual([showing.view.paused, showing.view.steps], ['secret', 0]);
  showing.event(click);
  assert.equal(showing.view.paused, '');
  await showing.say('don’t look');
  showing.pause('task');
  showing.event(type('private'));
  assert.equal(showing.view.paused, 'shut');
  await showing.say('continue');
  assert.equal(showing.view.paused, 'task');
  showing.event(type('private'));
  showing.pause('task', false);
  assert.deepEqual([showing.view.steps, showing.view.paused, JSON.stringify(showing.on.events).includes('private')], [1, '', false]);
});

test('When the helper cannot watch, nothing stays on', async (t) => {
  const { showing } = setup(t, { record: async (on) => { if (on) throw new Error('no'); } });
  await assert.rejects(showing.start(), /no/);
  assert.equal(showing.view, null);
});

test('Tasks are listed, and deleted only after a yes', async (t) => {
  const { showing, kept, removed } = setup(t);
  for (const name of ['send the weekly report', 'sort the mail']) { await showing.start(name); showing.event(click); await showing.say('done'); await showing.say('yes'); }
  assert.match(showing.do({ target: 'showing', act: 'list' }), /2 tasks/);
  await assert.rejects(showing.do({ target: 'unlearn', text: 'send the weekly report' }, async () => false), { declined: true });
  assert.equal(kept.length, 2);
  await showing.do({ target: 'unlearn', text: 'send the weekly report' }, async () => true);
  assert.deepEqual(removed, [1]);
  assert.match(await showing.do({ target: 'unlearn', text: 'paint the house' }, async () => true), /don’t know/);
  // An AI can name the target, but not begin.
  assert.throws(() => showing.do({ target: 'showing' }), /Only the user/);
});

test('The sign is there only while it watches, says when it looks away, and ends it', async () => {
  const made = () => ({ hidden: true, title: '', listeners: {}, span: { textContent: '' }, classes: new Set(), setAttribute(name, value) { this[name] = value; }, querySelector() { return this.span; }, addEventListener(name, run) { this.listeners[name] = run; }, classList: { toggle() {} } });
  const nodes = { 'hud-showing': made(), 'hud-showing-drop': made() }, calls = [];
  let show;
  const window = { wormdive: { call: async (...call) => { calls.push(call); return {}; }, on: (_name, listener) => { show = listener; } } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'showing.js'), 'utf8'), { window, document: { getElementById: (id) => nodes[id] } });
  const done = nodes['hud-showing'];
  show({ showing: null });
  assert.equal(done.hidden, true);
  show({ showing: { steps: 1, paused: '' } });
  assert.deepEqual([done.hidden, done.span.textContent], [false, 'Watching · 1 · Stop']);
  assert.match(done.title, /1 step so far/);
  show({ showing: { steps: 1, paused: 'secret' } });
  assert.match(done.title, /password/);
  show({ showing: { steps: 2, paused: '', ended: true } });
  assert.deepEqual([done.span.textContent, done['aria-pressed']], ['Keep 2 steps', false]);
  await done.listeners.click();
  await nodes['hud-showing-drop'].listeners.click();
  assert.deepEqual(JSON.parse(JSON.stringify(calls.slice(1))), [['showing', { what: 'done' }], ['showing', { what: 'drop' }]]);
});
