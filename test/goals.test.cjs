const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Goals, takesLong, safe, TOOL } = require('../src/goals.cjs');
const { Meaning } = require('../src/meaning.cjs');
const sayings = require('./fixtures/goal-sayings.cjs');
const { useSense } = require('../src/nearest.cjs');

const built = path.join(__dirname, '..', 'build', 'meaning'), skip = !fs.existsSync(path.join(built, 'deeds.bin')) && 'Run "npm run setup:voice" first.';
const DAY = 86_400_000, WEB = { app: 'msedge.exe', title: 'Travel costs - Tax portal - Microsoft Edge', url: 'https://tax.example.org/form?user=77&token=abc' }, GAME = { app: 'madeup.exe', title: 'Made Up 3' };
function setup(t, { meaning = false } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-goals-')), file = path.join(folder, 'deep', 'goals.json');
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  let time = Date.parse('2027-01-02T10:00:00Z');
  const make = (more) => new Goals(file, { now: () => time, ...more }), model = meaning ? new Meaning(built, path.join(folder, 'meaning.json')) : null;
  if (model) { useSense(model.sense); t.after(() => useSense(null)); }
  return { goals: make(), make, file, later: (days) => { time += days * DAY; }, nearer: model ? (...args) => model.nearer(...args) : undefined, saved: () => fs.readFileSync(file, 'utf8') };
}
const fill = (goals) => {
  const tax = goals.note({ what: 'File the tax return for 2026', done: ['Collected the wage slips'], next: 'Enter the travel costs', proof: 'The portal shows a receipt' }, WEB);
  const move = goals.note({ what: 'Move to the new apartment', next: 'Book a truck' });
  const photos = goals.note({ what: 'Sort the family photos from 2010 to 2020', next: 'The folder of 2014' }, { app: 'explorer.exe', title: '2014' });
  const quest = goals.note({ what: 'Find the three lost crowns for the old king', next: 'Talk to the ferryman', state: 'One crown is in the bag' }, GAME);
  goals.talked = null;
  return { tax, move, photos, quest };
};

test('a goal is kept with what was done, what comes next, and where it was, and is there after a restart', (t) => {
  const { goals, make, later } = setup(t), { tax } = fill(goals);
  later(2);
  goals.note({ goal: tax.id, done: ['Enter the travel costs'], failed: { step: 'Upload the receipts', why: 'The file was too large' }, next: 'Make the files smaller', state: 'Page 3 of 7 is open' }, WEB);
  const again = make(), goal = again.get(tax.id);
  assert.deepEqual([goal.done.map(({ text }) => text), goal.next, goal.proof, goal.state], [['Collected the wage slips', 'Enter the travel costs'], 'Make the files smaller', 'The portal shows a receipt', 'Page 3 of 7 is open']);
  assert.deepEqual([goal.where.app, goal.where.site, goal.where.page], ['msedge', 'tax.example.org', 'travel costs - tax portal']);
  const told = again.forAi(goal);
  for (const part of [/Upload the receipts \(The file was too large\)/, /done when: The portal shows a receipt/, /January 4/, /can be out of date/, /Look at the app first/]) assert.match(told, part);
  // What works after all is no longer a warning.
  again.note({ goal: tax.id, done: ['Upload the receipts'] });
  assert.deepEqual(again.get(tax.id).failed, []);
  assert.equal(again.note({ what: 'file the tax return for 2026.' }).id, tax.id, 'The same goal is not kept twice');
});

test('it is only done with a proof, or when the user says so', (t) => {
  const { goals } = setup(t), { tax, move } = fill(goals);
  assert.throws(() => goals.note({ goal: tax.id, finished: ' ' }), /The portal shows a receipt/);
  goals.note({ goal: tax.id, finished: 'The portal shows the receipt' });
  goals.finish(move.id);
  assert.deepEqual(goals.open.map(({ id }) => id).sort(), [3, 4]);
  assert.deepEqual(goals.list().filter(({ finished }) => finished).map(({ id }) => id).sort(), [1, 2]);
  goals.reopen(move.id);
  assert.equal(goals.open.length, 3);
  assert.throws(() => goals.note({ goal: 99, next: 'x' }), /no goal/);
  assert.throws(() => goals.note({ next: 'x' }), /what the goal is/);
});

// The same with the word model and without it, where only the words count.
const SAYINGS = {
  continue: { tax: ['Continue my taxes', 'go on with the taxes', 'hey, can we pick up the tax return again?', 'let’s tackle the taxes again'], photos: ['let’s get back to sorting photos', 'resume the photos project', 'can we do some more of the photo sorting', 'on with the photos'], move: ['time to work on the apartment move again', 'carry on with moving'], quest: ['back to the crowns', 'carry on with the ferryman quest', 'return to the old king’s crowns'] },
  tell: { tax: ['what’s still missing for the tax return?', 'how is the tax return going', 'what is next on the tax list'], photos: ['Where were we with the photos?', 'bring me up to speed on the photos'], move: ['what is left for the move?', 'how far are we with moving house', 'what do I still have to do for the move', 'how’s the move coming along'], quest: ['remind me where we left off with the crowns', 'progress on the crowns?'] },
  done: { tax: ['I’m done with the taxes', 'the tax return is finished'] },
  drop: { move: ['forget the goal about moving'], photos: ['delete the photos project'] },
};
const MORE = {
  continue: { tax: ['ok now let us continue with that tax return', 'I want to keep working on my taxes', 'could you go back to doing the taxes', 'let’s finally get the tax return over with', 'tax return, next part', 'let’s knock out some more of my tax return', 'I have time for some more tax stuff now'], photos: ['let’s do another round of the photos', 'pick the family photos back up', 'I’d like to spend a little more time on the photos', 'maybe another hour for the photos tonight', 'get the photos finished today'], quest: ['keep looking for the crowns, where we left off', 'let’s go on hunting for the crowns', 'help the king some more', 'I’m ready to get on with the king’s crowns'], move: ['get back to the apartment stuff'] },
  tell: { tax: ['how much is left on my taxes', 'where did we stop with the tax return'], photos: ['what’s the status of the photos', 'how far did we get with sorting the photos', 'alright, photos, where did we end up'], move: ['what’s next for the move', 'is anything still open for the move', 'did we already finish everything for the move', 'remind me what the next thing for the move was', 'what have we done for the apartment so far', 'is the move complete yet', 'how much of the move remains'] },
  done: { photos: ['we have finished the photos'], move: ['I finally finished moving'] },
};
const OTHERS = ['continue the video', 'go back to the last page', 'how much battery is left', 'continue the article about bees', 'resume the song', 'finish the email to Bob', 'open the browser', 'the download is finished', 'delete my photos', 'go on with the presentation', 'go back to the browser', 'go back', 'go back to the folder', 'back to edge', 'return to the portal', 'which tab is left of this one', 'do that again', 'play it again',
  'how are you doing', 'how is it going', 'get some more coffee', 'take another look at this', 'any news about the election', 'look for more photos of cats', 'turn left', 'what is next on my calendar', 'update my drivers', 'move this window to the left', 'forget it', 'never mind', 'what is the capital of France', ''];
const MORE_OTHERS = ['keep the window open', 'return to the desktop', 'what is left in the fridge', 'continue as guest', 'finish setting up the printer', 'work faster', 'the meeting is over', 'go on, tell me more about whales', 'pick a color', 'how is the weather looking', 'carry this folder to the desktop', 'remove the background', 'where are we meeting tomorrow', 'tell me when the move is done', 'let me know once the tax return is finished', 'is there much space before the move is done', 'print the photos again', 'send Ann the photos again', 'open the tax portal again', 'move it a bit further', 'move further left', 'move back', 'what did the king say again', 'return', 'show me more photos', 'is there another king in this game', 'next photo', 'what time is the next train', 'move on to the next song'];
const goalsOf = { tax: 1, move: 2, photos: 3, quest: 4 };
// Taken up, or told to the AI in a few words. Missed is what comes back as nothing or as another goal, and taken is what was none of this.
function judge(goals, say) {
  const count = { took: 0, hint: 0 }, missed = [], taken = [];
  for (const [words, id, how] of say) {
    goals.talked = null;
    const found = goals.pick(words), ids = found ? found.several?.map((goal) => goal.id) ?? [found.goal?.id] : [];
    if (!id) { if (found && found.how !== 'hint') taken.push(words); }
    else if (!ids.includes(id) || how && found.how !== 'hint' && found.how !== how) missed.push(words + ' -> ' + found?.how + ' ' + ids);
    else count[found.how === 'hint' ? 'hint' : 'took']++;
  }
  return { ...count, missed, taken };
}
const flatSay = (all) => Object.entries(all).flatMap(([how, by]) => Object.entries(by).flatMap(([name, sayings]) => sayings.map((words) => [words, goalsOf[name], how])));

for (const meaning of [true, false]) test('a goal is picked up in any wording' + (meaning ? '' : ', also without the word model'), { skip: meaning && skip }, (t) => {
  const { goals } = setup(t, { meaning });
  fill(goals);
  const all = [...flatSay(SAYINGS), ...flatSay(MORE), ...[...OTHERS, ...MORE_OTHERS].map((words) => [words, 0])], { took, missed, taken } = judge(goals, all);
  assert.deepEqual([missed, taken], [[], []]);
  assert.ok(took >= (meaning ? 35 : 20), String(took));
  assert.equal(goals.pick('what are my goals?').how, 'list');
});

test('without a name it is what was just talked about, what belongs to the window in front, or the only one', (t) => {
  const { goals, later } = setup(t), { tax, quest } = fill(goals);
  assert.equal(goals.pick('let us pick up where we left off').several.length, 4);
  // One bare word can be about a song, unless the window in front belongs to a goal.
  assert.equal(goals.pick('continue'), null);
  assert.equal(goals.pick('continue', { front: { ...GAME, title: 'Made Up 3 - Level 9' } }).goal.id, quest.id);
  assert.equal(goals.pick('where were we', { front: { ...GAME, title: 'Made Up 3 - Level 9' } }).goal.id, quest.id);
  assert.match(goals.words(tax), /Next: Enter the travel costs\. Say “go on”, and I check/);
  assert.equal(goals.pick('go on').goal.id, tax.id);
  // Something else runs or is talked about.
  assert.equal(goals.pick('go on', { busy: true }), null);
  later(1);
  assert.equal(goals.pick('where were we', { talking: true, front: GAME }), null);
  for (const { id } of goals.open.slice(1)) goals.remove(id);
  assert.equal(goals.pick('let’s continue where we left off').goal.id, goals.open[0].id);
  goals.clear();
  assert.equal(goals.pick('continue'), null);
});

// Loose speech, half sentences, misheard words, and several languages. In the blind run of both sets, 48 of 48 came back as the goal, 27 of them taken up
// and 21 as a hint, and none of 36 others was taken over. From now on they only guard what works.
for (const [name, { goals: known, say }] of Object.entries(sayings)) for (const meaning of [true, false]) test('loose speech: ' + name + (meaning ? '' : ', without the word model'), { skip: meaning && skip }, (t) => {
  const { goals } = setup(t, { meaning });
  for (const one of known) goals.note(one);
  const { missed, taken, took } = judge(goals, say), wanted = say.filter(([, id]) => id).length;
  assert.deepEqual(taken, []);
  if (meaning) assert.ok(missed.length * 10 <= wanted && took >= wanted / 2, took + ' ' + missed.join('; '));
});

test('a request that may belong to a goal gives a hint of a few words, and the notes can be read', { skip }, (t) => {
  const { goals, later } = setup(t, { meaning: true }), { tax } = fill(goals), before = goals.list().length + ' ' + goals.get(tax.id).seen;
  const found = goals.pick('can we knock out the tax thingy');
  assert.deepEqual([found.how, found.goal.id], ['hint', tax.id]);
  assert.ok(goals.forAi(tax, { brief: true }).split(' ').length <= 16);
  later(1);
  assert.equal(goals.note({ goal: tax.id }), tax);
  assert.equal(goals.list().length + ' ' + goals.get(tax.id).seen, before, 'Reading changes nothing');
  for (const say of ['open the browser', 'turn it up', 'open the tax folder', 'print my tax return']) assert.equal(goals.pick(say), null, say);
});

test('with the only goal that belongs to what is in front, less is enough', { skip }, (t) => {
  const { goals } = setup(t, { meaning: true });
  goals.note({ what: 'File the tax return for 2026' }, WEB);
  goals.talked = null;
  assert.equal(goals.pick('can we knock out the tax thingy').how, 'hint');
  assert.equal(goals.pick('can we knock out the tax thingy', { front: WEB }).how, 'continue');
  assert.equal(goals.pick('open the tax folder', { front: WEB }), null);
});

test('of a hidden window or another PC nothing is noted', (t) => {
  const { goals, saved } = setup(t);
  for (const front of [{ ...WEB, hidden: true }, { ...WEB, remote: true }, { app: 'viewer.exe', title: 'office-7 - Remote Desktop' }]) assert.equal(goals.note({ what: 'File the tax return for 2026', next: 'x ' + Math.random() }, front).where, null);
  assert.doesNotMatch(saved(), /portal|office-7/);
});

test('the tool comes only with what takes more than one sitting, and it is small', { skip }, (t) => {
  const { nearer } = setup(t, { meaning: true });
  const long = ['help me relocate to Hamburg', 'let’s do my taxes', 'I want to digitize all our old family videos', 'we should restore the whole village in this game', 'sort my photos, a few every evening', 'this will take several days'];
  const held = ['help me study for the bar exam over the next weeks', 'I need to clean out ten years of emails', 'we’ll need several evenings for this', 'get my character to the maximum level'];
  const shorts = ['open notepad', 'what is the capital of France', 'rename these three files', 'play a round', 'send Bob the photo', 'write an email to my landlord', 'close the game', 'compare these two laptops', 'restart the router', 'make a folder called Work', 'look up flights to Rome', 'fix the typo in this sentence'];
  for (const say of [...long, ...held]) assert.ok(takesLong(say, nearer), say);
  for (const say of shorts) assert.ok(!takesLong(say, nearer), say);
  assert.ok(JSON.stringify(TOOL).length < 1500 && TOOL.now);
});

test('no password, number of an account, address, or link with more than its site is kept', (t) => {
  const { goals, saved } = setup(t);
  const goal = goals.note({ what: 'Close my old bank accounts', done: ['Logged in, the password is hunter2', 'Entered IBAN DE89 3704 0044 0532 0130 00', 'Wrote to bob@example.com', 'hunter2 is my Passwort'], next: 'Call +49 170 1234567 on 2027-01-09', state: 'Account number 44721, see https://bank.example.com/me?id=9', failed: { step: 'Sign in with the PIN 4471', why: 'Customer 8841223 is unknown' } }, WEB);
  assert.doesNotMatch(saved(), /hunter2|3704|bob@|1234567|44721|me\?id|4471|8841223|token|user=/);
  assert.match(saved(), /2027-01-09/);
  assert.match(goal.state, /bank\.example\.com/);
  assert.throws(() => goals.note({ what: 'my password is hunter2' }), /does not keep/);
  assert.throws(() => goals.change(goal.id, { next: 'PIN code 4471' }), /does not keep/);
  // Numbers that say how far somebody is stay.
  for (const text of ['Level 12, 3 of 7 crowns', 'gold 1,250,000', 'tax year 2025-2026', '12500 photos sorted']) assert.equal(safe(text, 200), text);
});

test('the user sees, changes, and deletes goals, and the AI does not change their words back', (t) => {
  const { goals } = setup(t), { tax, move } = fill(goals);
  goals.change(tax.id, { text: 'Taxes, only mine', proof: 'I have the letter' });
  goals.note({ goal: tax.id, what: 'File everything', proof: 'Something else', next: 'Sign it' });
  assert.deepEqual([tax.text, tax.proof, tax.next], ['Taxes, only mine', 'I have the letter', 'Sign it']);
  assert.throws(() => goals.change(tax.id, { text: ' ' }), /needs a name/);
  goals.removeStep(tax.id, 'done', 0);
  assert.deepEqual(goals.list().find(({ id }) => id === tax.id).done, []);
  goals.remove(move.id);
  assert.equal(goals.list().length, 3);
  assert.match(goals.summary(), /^You have 3 open goals: /);
});

test('old goals are asked about once, then rest, and are never lost by themselves', (t) => {
  const { goals, later, make } = setup(t), { quest } = fill(goals);
  assert.equal(goals.due(), null);
  later(22);
  goals.note({ goal: quest.id, done: ['Found the second crown'] });
  const offer = goals.due();
  assert.match(offer.words, /22 days ago\. Should I keep it\?/);
  assert.notEqual(goals.due((key) => key !== offer.key).goal, offer.goal, 'What may not be offered now holds up no other');
  goals.answered(offer.goal, null);
  assert.notEqual(goals.due()?.goal, offer.goal, 'Once is enough');
  goals.answered(goals.due().goal, 'Keep it');
  goals.answered(goals.due().goal, 'Delete it');
  assert.equal(goals.open.length, 3);
  later(61);
  assert.equal(make().open.length, 3);
  assert.ok(goals.list().every(({ rests }) => rests));
  assert.equal(goals.pick('continue'), null);
  assert.equal(goals.pick('go on with the crowns').goal.id, quest.id, 'By its name it is still there');
  goals.finish(quest.id);
  later(31);
  goals.save();
  assert.equal(goals.items.length, 2, 'What is done goes after a while');
});

test('when there is no room, nothing is pushed out in silence, and a damaged file is put aside', (t) => {
  const { goals, make, file } = setup(t);
  for (let i = 0; i < 40; i++) goals.note({ what: 'Build house ' + (100 + i) });
  assert.throws(() => goals.note({ what: 'One more thing' }), /Ask the user which one/);
  assert.equal(goals.open.length, 40);
  for (let i = 0; i < 45; i++) goals.note({ goal: 1, done: ['Step ' + i] });
  assert.match(goals.forAi(goals.get(1)), /and 37 before/);
  assert.ok(goals.forAi(goals.get(1)).length < 900);
  fs.writeFileSync(file, '[{"id":1,"text":"half');
  assert.equal(make().open.length, 0);
  assert.match(fs.readFileSync(file + '.damaged', 'utf8'), /half/);
  fs.writeFileSync(file, JSON.stringify([null, { id: 'x' }, { id: 2, text: 'Fine', done: 'no', failed: [3], where: 5 }, { id: 2, text: 'Twice' }]));
  assert.deepEqual(make().open.map(({ text }) => text), ['Fine']);
});

test('turned off, nothing is kept or brought up', (t) => {
  const { goals, make } = setup(t);
  fill(goals);
  const off = make({ on: () => false });
  assert.deepEqual([off.pick('continue my taxes'), off.due()], [null, null]);
  assert.throws(() => off.note({ what: 'x y' }), /does not want/);
  assert.equal(off.list().length, 4, 'What is there can still be seen and deleted');
});
