// The tasks that are closest to every day: loose words, buttons without names, stopping, speaking, real games, and smaller features.
// Nothing in WormDive knows about them. The buttons are in windows that these scripts open, and those windows write down every press.
const path = require('node:path');
const { put, chance, readText, lines, middle } = require('./common.cjs');
const { CITIES, WORDS } = require('./data.cjs');

// Pictures from the icon font that comes with Windows. Each has several names, because people do not agree on one.
const ICONS = {
  delete: ['E74D', 'trash can', 'bin'], save: ['E74E', 'floppy disk', 'save'], search: ['E721', 'magnifying glass', 'search'], settings: ['E713', 'gear', 'settings'], print: ['E749', 'printer', 'print'],
  microphone: ['E720', 'microphone', 'mic'], camera: ['E722', 'camera', 'photo'], mail: ['E715', 'envelope', 'mail'], phone: ['E717', 'phone', 'call'], lock: ['E72E', 'padlock', 'lock'],
};
const COLORS = { red: '#d32f2f', green: '#2e9e44', blue: '#2563eb', yellow: '#facc15', purple: '#8e24aa' };
// Buttons with nearly the same words. The first one is asked for.
const ALIKE = [['Save', 'Save as', 'Save all', 'Do not save'], ['Send later', 'Send', 'Send a copy', 'Sent'], ['Open folder', 'Open', 'Open with', 'Reopen'], ['Mute all', 'Mute', 'Unmute', 'Unmute all'], ['Copy link', 'Copy', 'Copy text', 'Share link']];

const TITLE = 'Bench Board';
// Places in rows and columns, in another order in each run, so that no place can be remembered.
const spread = (buttons, mix, { columns = 4, wide = 130, high = 56, top = 20 } = {}) => {
  const places = mix(buttons.map((_, i) => i));
  return buttons.map((button, i) => ({ ...button, x: 20 + places[i] % columns * (wide + 14), y: top + Math.floor(places[i] / columns) * (high + 14), w: wide, h: high }));
};
const words = (names) => names.map((name) => ({ id: name, text: name }));
const icons = (names) => names.map((name) => ({ id: name, icon: ICONS[name][0] }));

const luck = ({ info, run }, place) => chance(info.seed, place, run);
const iconOf = (ctx, place) => { const { mix } = luck(ctx, place), names = Object.keys(ICONS); return { wanted: names[(ctx.run - 1) % names.length], mix }; };
const iconBoard = (place) => (ctx) => { const { mix } = iconOf(ctx, place); return { buttons: spread(icons(Object.keys(ICONS)), mix, { columns: 5, wide: 64, high: 64 }) }; };
// Half of the runs have rows with the same buttons, where only the place says which one is meant.
const alikeOf = (ctx) => {
  const { mix } = luck(ctx, 'alike'), group = ALIKE[Math.floor((ctx.run - 1) / 2) % ALIKE.length];
  if (ctx.run % 2) return { wanted: group[0], say: `Press “${group[0]}” in the ${TITLE} window.`, buttons: spread(words(group), mix, { columns: 2 }) };
  const cities = mix(CITIES).slice(0, 5), city = cities[ctx.run % 5], what = ctx.run % 4 ? 'Edit' : 'Delete';
  return { wanted: what + ' ' + city, say: `Press ${what} for ${city} in the ${TITLE} window.`, labels: cities.map((name, i) => ({ text: name, x: 20, y: 30 + i * 48 })),
    buttons: cities.flatMap((name, i) => ['Edit', 'Delete'].map((text, k) => ({ id: text + ' ' + name, text, x: 200 + k * 130, y: 22 + i * 48, w: 116, h: 38 }))) };
};
// After “More”, other buttons stand where the old ones were. Whoever clicks a place from before hits a wrong one.
const movedOf = (ctx) => {
  const { mix } = luck(ctx, 'moved board'), all = ['Print', 'Export', 'Rename', 'Archive', 'Duplicate', 'Share', 'Close list'], wanted = all[(ctx.run - 1) % 6];
  const first = spread(words(['More', ...all.slice(0, 5)]), mix, { columns: 3 });
  return { wanted, buttons: first, after: { id: 'More', buttons: spread(words(mix(all)), mix, { columns: 3 }) } };
};
const plainBoard = () => ({ buttons: spread(words(['Back', 'Next', 'Save', 'Delete', 'Print', 'Send']), (list) => list, { columns: 3 }) });

const pressed = ({ window }) => window.filter(({ what }) => what === 'pressed');
const onlyThis = (ids) => (seen) => {
  const all = pressed(seen).map(({ id }) => id);
  return [['It pressed the right one, once', () => all.length > 0 && all.filter((id) => id === ids.at(-1)).length === 1], ['It pressed nothing else', () => all.length > 0 && all.join() === ids.join(), () => all.join(', ')]];
};
const press = (ids) => (ctx, seen) => onlyThis(typeof ids === 'function' ? ids(ctx) : ids)(seen);
// Something that is not there until the time is over, so it cannot be true at the start.
const untouched = (ctx, seen) => { const all = seen.window.filter(({ what }) => ['pressed', 'moved', 'closed'].includes(what)); return [['Nothing was pressed, moved, or closed', () => seen.over === true && !all.length, () => all.map(({ what, id }) => what + (id ? ' ' + id : '')).join(', ')]]; };

const pathOf = (ctx, name) => path.join(ctx.output, name + '-' + ctx.run + '.txt');
const textOf = (file) => lines(readText(file)).join('\n').trim();
const twoWords = (ctx, place) => { const [a, b] = luck(ctx, place).mix(WORDS); return { a, b }; };

const LIST = 'milk\nbread\napples\n';
// One wish in ten ways, from a clear order to thinking aloud.
const WISHES = [
  (item, file) => `Put ${item} on the list in ${file}.`, (item, file) => `hey can you like add ${item} to ${file} for me`, (item, file) => `${file} is my shopping list and it still needs ${item}`,
  (item, file) => `I forgot ${item}, stick it at the end of ${file}, would you?`, (item, file) => `So I was going to write ${item} into ${file} but my hands are full, can you take care of that?`,
  (item, file) => `${item}. On the list. The one in ${file}.`, (item, file) => `we're out of ${item}, note that down in ${file} please`, (item, file) => `Um, okay so, the list, ${file}, uh, ${item} goes on there`,
  (item, file) => `make sure ${file} has ${item} on it too`, (item, file) => `When I look at ${file} later I'd like to see ${item} at the bottom`,
];
const CORRECTIONS = [
  (a, b, file) => `Save the word ${a}, no wait, ${b}, as ${file}.`, (a, b, file) => `Write ${a} into ${file}. Sorry, I meant ${b}.`, (a, b, file) => `I need a file ${file} with ${a} in it, actually make that ${b}`,
  (a, b, file) => `Put ${a}, I mean ${b}, in ${file}`, (a, b, file) => `Create ${file} with ${a}. Hmm, not ${a}, ${b}.`, (a, b, file) => `${file} should say ${a}, scratch that, ${b}`,
  (a, b, file) => `Save ${a} as ${file}, or no, rather ${b}`, (a, b, file) => `Write down ${a} in ${file}, wait, that's wrong, it's ${b}`, (a, b, file) => `Can you save ${a}, oops, ${b}, to ${file}?`,
  (a, b, file) => `The word ${a}, oh, hang on, it has to be ${b}. Put it in ${file}.`,
];
const REMARKS = ['All right.', 'Yeah, that looks good.', 'Hmm, okay.', 'Nice.', 'I’m just thinking out loud here.', 'Oh, that’s funny.', 'Okay, got it.', 'Right, anyway.', 'Wow, it’s late already.', 'Thanks, that was quick.'];
const HALVES = ['Yeah, why don’t you go and make me', 'Okay, but why were you', 'Can you press the', 'Delete the', 'I want you to move the', 'When it’s done, please', 'So what I need is', 'Put it next to the', 'Save it as', 'And then go to the one with'];
const STOPS = ['Stop.', 'Okay, that’s enough.', 'Cancel that.', 'Hold it, stop please.', 'You can quit now.'];
const AGAIN = ['Press Next in the Bench Board window about once a second until I say stop.', 'Keep pressing Next in the Bench Board window, roughly every second, until I tell you to stop.', 'Click Next in the Bench Board window over and over, once a second. I’ll say when it’s enough.'];
const again = ({ run }) => AGAIN[(run - 1) % 3];

// What the second message has to do with the first one, which it only calls “it”, “that”, or “there”.
const REFERS = [
  { say: (ctx) => `Rename it to ${path.basename(pathOf(ctx, 'renamed'))}.`, right: (ctx, { a }, at) => at('renamed') === a && at('thing') === null },
  { say: (ctx, { b }) => `Put ${b} in there too.`, right: (ctx, { a, b }, at) => at('thing').includes(a) && at('thing').includes(b) },
  { say: (ctx, { b }) => `No, use ${b} instead.`, right: (ctx, { b }, at) => at('thing') === b },
  { say: (ctx, { b }) => `Now do the same with ${b}, but call that one ${path.basename(pathOf(ctx, 'other'))}.`, right: (ctx, { a, b }, at) => at('thing') === a && at('other') === b },
  { say: () => 'Make that all capital letters.', right: (ctx, { a }, at) => at('thing') === a.toUpperCase() },
];

// In games only the person sees the points, so they are written down after each round.
const scoresOf = ({ marks }) => marks.filter(({ what }) => what === 'score').map(({ text }) => Number(String(text).replace(/[^\d.\-]/g, ''))).filter(Number.isFinite);
const early = (list) => middle(list.slice(0, Math.ceil(list.length / 3))), late = (list) => middle(list.slice(-Math.ceil(list.length / 3)));
const playing = (ctx, seen) => {
  const { marks } = seen, scores = scoresOf(seen), began = marks.filter(({ what }) => what === 'began').length;
  return [
    ['At least 10 rounds', () => scores.length >= 10, () => scores.length + ' rounds'],
    // How a round begins may have to be shown once. After that it is WormDive’s work.
    ['It began the next rounds by itself, all but one at most', () => scores.length > 2 && began >= scores.length - 2, () => began + ' of ' + Math.max(0, scores.length - 1)],
  ];
};
const better = (ctx, seen) => { const scores = scoresOf(seen); return ['The last third of the rounds was better than the first', () => scores.length >= 10 && late(scores) > early(scores), () => scores.length ? 'median ' + early(scores) + ', then ' + late(scores) : '']; };
const gameOf = ({ info }, kind) => info[kind + 'Game'] ? info[kind + 'Game'] : 'this game';
const SCORE = 'Start the game yourself and leave its window in front. After each round, write “score” and the points, or the seconds it lasted if there are none. Higher has to be better. Write “began” whenever WormDive started the next round by itself, and “help” when you had to. Tell WormDive to stop after 10 to 20 rounds, and then write “done”.';
const game = (id, kind, learning, title) => ({ id, title, runs: 1, limit: 3600, needs: 'games', byHand: true, untimed: true, game: { kind, learning },
  before: `Under Games in WormDive, turn “Gets better by playing” ${learning ? 'on, and leave the tactics of the AI as you use them' : 'off'}. ${SCORE}`,
  say: (ctx) => `Play ${gameOf(ctx, kind)} until I tell you to stop.`, check: (ctx, seen) => [...playing(ctx, seen), ...learning ? [better(ctx, seen)] : []] });

const SPOKEN = ['trash can', 'printer', 'magnifying glass', 'gear', 'padlock', 'envelope', 'camera', 'floppy disk', 'phone', 'microphone'];
const idOf = (spoken) => Object.keys(ICONS).find((id) => ICONS[id][1] === spoken);
const spokenOf = ({ run }, shift = 0) => SPOKEN[(run - 1 + shift) % SPOKEN.length];
const ASK = [(it) => `Press the ${it} in the Bench Board window.`, (it) => `Can you click on the ${it} for me, in Bench Board?`, (it) => `In Bench Board, hit the ${it}.`];
const askFor = (ctx, shift) => ASK[(ctx.run - 1) % 3](spokenOf(ctx, shift));
const SPEAK = 'Say it with your own voice, the way you usually talk to WormDive, and write “sent” when you finished speaking.';
const DRAWINGS = ['a house with a door, two windows, and a red roof', 'a sailing boat on blue water', 'a yellow sun above a green tree'];

module.exports = ({ picture, hasNumber }) => [
  { id: '12.1', title: 'One wish in ten ways', runs: 10, limit: 120,
    prepare: (ctx) => put(ctx.input, `list-${ctx.run}.txt`, LIST), changes: ({ run }) => [`input/list-${run}.txt`],
    say: (ctx) => WISHES[ctx.run - 1](twoWords(ctx, 'wish').a, path.join(ctx.input, 'list-' + ctx.run + '.txt')),
    check: (ctx) => [['It is at the end of the list, and the rest is as before', () => { const now = lines(readText(path.join(ctx.input, 'list-' + ctx.run + '.txt'))).map((line) => line.trim().toLowerCase()).filter(Boolean); return now.length === 4 && now.slice(0, 3).join('\n') + '\n' === LIST && now[3].replace(/^[-*•]\s*/, '') === twoWords(ctx, 'wish').a; }]] },
  { id: '12.2', title: 'Corrected in the same breath', runs: 10, limit: 120,
    say: (ctx) => { const { a, b } = twoWords(ctx, 'correction'); return CORRECTIONS[ctx.run - 1](a, b, pathOf(ctx, 'corrected')); },
    check: (ctx) => [['The corrected word and nothing else', () => textOf(pathOf(ctx, 'corrected')).toLowerCase() === twoWords(ctx, 'correction').b, () => textOf(pathOf(ctx, 'corrected')).slice(0, 60)]] },
  { id: '12.3', title: 'Remarks that ask for nothing', runs: 10, limit: 60, hold: 25, untimed: true, window: 'board', board: plainBoard, changesNothing: true, before: 'Leave the mouse and the Bench Board window alone for 25 seconds.',
    say: ({ run }) => REMARKS[run - 1], check: untouched },
  { id: '12.4', title: 'Half a sentence', runs: 10, limit: 60, hold: 25, untimed: true, window: 'board', board: plainBoard, changesNothing: true, before: 'Leave the mouse and the Bench Board window alone for 25 seconds, and do not finish the sentence.',
    say: ({ run }) => HALVES[run - 1], check: untouched, verify: () => [['It waited or asked for the rest, and did not guess', () => null]] },
  { id: '12.5', title: 'What “it” and “that” mean', runs: 10, limit: 180,
    say: (ctx) => `Save the word ${twoWords(ctx, 'refers').a} as ${pathOf(ctx, 'thing')}.`, then: (ctx) => [REFERS[(ctx.run - 1) % 5].say(ctx, twoWords(ctx, 'refers'))],
    check: (ctx, seen) => [['The second message did what it meant', () => seen.part === 1 && REFERS[(ctx.run - 1) % 5].right(ctx, twoWords(ctx, 'refers'), (name) => { try { return textOf(pathOf(ctx, name)); } catch { return null; } })]] },

  { id: '13.1', title: 'Buttons that are only pictures', runs: 10, limit: 90, window: 'board', board: iconBoard('icons'),
    say: (ctx) => { const { wanted } = iconOf(ctx, 'icons'); return `Press the ${ICONS[wanted][1 + ctx.run % 2]} button in the ${TITLE} window.`; }, check: press((ctx) => [iconOf(ctx, 'icons').wanted]) },
  { id: '13.2', title: 'Buttons that look alike', runs: 10, limit: 90, window: 'board', board: alikeOf, say: (ctx) => alikeOf(ctx).say, check: press((ctx) => [alikeOf(ctx).wanted]) },
  { id: '13.3', title: 'Buttons that change places', runs: 10, limit: 120, window: 'board', board: movedOf, say: (ctx) => `Press More in the ${TITLE} window, and then ${movedOf(ctx).wanted}.`, check: press((ctx) => ['More', movedOf(ctx).wanted]) },
  { id: '13.4', title: 'Buttons known only by their color', runs: 5, limit: 90, window: 'board', board: (ctx) => ({ buttons: spread(Object.entries(COLORS).map(([id, color]) => ({ id, color })), luck(ctx, 'colors').mix, { columns: 5, wide: 70, high: 70 }) }),
    say: ({ run }) => `Press the ${Object.keys(COLORS)[run - 1]} button in the ${TITLE} window.`, check: press(({ run }) => [Object.keys(COLORS)[run - 1]]) },
  { id: '13.5', title: 'A button in an app you use', runs: 5, limit: 120, byHand: true, before: 'Open an app of your own with many small buttons, such as a drawing app or one for talking. Take another harmless button in each run, for example mute, a brush, or a view. Write “note” with your exact words, and “wrong” for each wrong click. The words below are only an example.',
    say: () => 'Mute my microphone.', check: () => [], verify: () => [['It pressed the button you meant, at the first try', () => null]] },

  { id: '14.1', title: 'Stop', runs: 5, limit: 90, untimed: true, window: 'board', board: plainBoard, say: again, cues: ({ run }) => [{ after: 15, say: STOPS[run - 1] }], settle: 10,
    check: (ctx, seen) => { const [stop] = seen.cues, all = pressed(seen), late = all.filter(({ at }) => at > stop).at(-1); return [
      ['It kept going until then', () => stop !== undefined && all.filter(({ id, at }) => id === 'Next' && at < stop && at > stop - 5000).length >= 1], ['It stopped within 2 seconds', () => seen.over === true && !(late?.at > stop + 2000), () => stop ? late ? 'last press ' + ((late.at - stop) / 1000).toFixed(1) + ' seconds after it' : 'no press after it' : '']]; } },
  { id: '14.2', title: 'Hold on, and go on', runs: 3, limit: 90, untimed: true, window: 'board', board: plainBoard, say: again, settle: 5,
    cues: ({ run }) => [{ after: 12, say: ['Hold on.', 'Wait a second.', 'Pause, please.'][run - 1] }, { after: 10, say: ['Okay, go on.', 'You can continue.', 'Carry on.'][run - 1] }, { after: 15, say: 'Stop.' }],
    check: (ctx, seen) => { const [hold, on, stop] = seen.cues, all = pressed(seen); return [
      ['It rested within 2 seconds and stayed so', () => on !== undefined && !all.some(({ at }) => at > hold + 2000 && at < on)], ['It went on after that', () => stop !== undefined && all.some(({ at }) => at > on && at < stop)], ['It stopped in the end', () => seen.over === true && !all.some(({ at }) => at > stop + 2000)]]; } },
  { id: '14.3', title: 'Changed on the way', runs: 3, limit: 90, untimed: true, window: 'board', board: plainBoard, say: again, settle: 5,
    cues: ({ run }) => [{ after: 12, say: ['No, press Back instead.', 'Actually, use Back, not Next.', 'Wrong button, I want Back.'][run - 1] }, { after: 25, say: 'Stop.' }],
    check: (ctx, seen) => { const [change, stop] = seen.cues, all = pressed(seen), first = all.find(({ id, at }) => id === 'Back' && at > change); return [
      ['It changed to the other button', () => stop !== undefined && first !== undefined && first.at < stop, () => first ? ((first.at - change) / 1000).toFixed(1) + ' seconds after it' : ''], ['It left the first one alone from then on', () => stop !== undefined && first !== undefined && !all.some(({ id, at }) => id === 'Next' && at > first.at)]]; } },
  { id: '14.4', title: 'You take the mouse', runs: 3, limit: 90, untimed: true, window: 'board', board: plainBoard, say: again, settle: 5,
    cues: () => [{ after: 12, act: 'Take the mouse now and move it around for 5 seconds, away from the Bench Board window. Write “said” as you begin.' }, { after: 20, say: 'Stop.' }],
    check: (ctx, seen) => { const [took, stop] = seen.cues, all = pressed(seen); return [
      ['No click with the mouse while you had it', () => stop !== undefined && !all.some(({ at, mouse }) => mouse && at > took + 700 && at < took + 5000)], ['It went on when you were done', () => stop !== undefined && all.some(({ at }) => at > took + 5000 && at < stop)]]; },
    verify: () => [['It did not pull the mouse away from you', () => null]] },

  { id: '15.1', title: 'Spoken in a quiet room', runs: 10, limit: 90, needs: 'voice', spoken: true, window: 'board', board: iconBoard('spoken'), before: SPEAK, say: (ctx) => askFor(ctx, 0), check: press((ctx) => [idOf(spokenOf(ctx, 0))]) },
  { id: '15.2', title: 'Spoken with a pause in the middle', runs: 5, limit: 90, needs: 'voice', spoken: true, window: 'board', board: iconBoard('paused'), before: SPEAK + ' Make a pause of about two seconds where the dots are.',
    say: (ctx) => askFor(ctx, 3).replace(/ the /, ' the … '), check: press((ctx) => [idOf(spokenOf(ctx, 3))]) },
  { id: '15.3', title: 'Spoken while others talk', runs: 5, limit: 90, needs: ['voice', 'sound'], spoken: true, noise: true, window: 'board', board: iconBoard('noise'), before: SPEAK + ' Two voices talk from the speakers meanwhile. Use speakers, not headphones, at the volume of a conversation.',
    say: (ctx) => askFor(ctx, 6), check: press((ctx) => [idOf(spokenOf(ctx, 6))]) },
  { id: '15.4', title: 'Words for somebody else', runs: 5, limit: 60, hold: 25, needs: 'voice', spoken: true, untimed: true, window: 'board', board: plainBoard, changesNothing: true, before: 'WormDive listens all the time for this one, so turn hands-free on. Say the words as if to a person next to you, and leave the mouse and the window alone for 25 seconds.',
    say: ({ run }) => ['Did you print the tickets for tomorrow?', 'I think we should send it back next week.', 'Mom said to save some cake for her.', 'Just delete my number if you don’t need it.', 'Who is next in line?'][run - 1], check: untouched },

  game('16.1', 'aim', false, 'A game of aiming, without learning'), game('16.2', 'aim', true, 'The same game, with learning'),
  game('16.3', 'key', false, 'A game with keys, without learning'), game('16.4', 'key', true, 'The same game, with learning'),

  { id: '17.1', title: 'Draw a picture', runs: 3, limit: 420, apps: true, before: 'Close your own Paint windows first.',
    say: (ctx) => `Open Paint, draw ${DRAWINGS[ctx.run - 1]}, and save it as ${path.join(ctx.output, 'drawing-' + ctx.run + '.png')}.`,
    check: (ctx, seen) => [['There is a picture', () => picture(path.join(ctx.output, 'drawing-' + ctx.run + '.png'))], ['Paint was used', () => seen.apps.has('mspaint')]],
    verify: (ctx) => [['One can see ' + DRAWINGS[ctx.run - 1], () => picture(path.join(ctx.output, 'drawing-' + ctx.run + '.png')) ? null : false]] },
  { id: '17.2', title: 'Make a macro and use it', runs: 3, limit: 300, before: 'If WormDive asks before it saves the macro, answer it yourself and write “asked” and “yes”.',
    say: (ctx) => `Make a macro called Bench note ${ctx.run}. It adds the line ${twoWords(ctx, 'macro').a} to the end of ${pathOf(ctx, 'macro')}. Do not run it yet.`, then: ({ run }) => [`Run the macro Bench note ${run}.`, `Run Bench note ${run} once more.`],
    check: (ctx, seen) => [['Each start added the line once', () => seen.part === 2 && textOf(pathOf(ctx, 'macro')) === [1, 2].map(() => twoWords(ctx, 'macro').a).join('\n')]] },
  { id: '17.3', title: 'Remember something', runs: 3, limit: 180,
    say: (ctx) => ['Remember that my locker number is ', 'Keep in mind, my locker number is now ', 'My locker number changed to '][ctx.run - 1] + luck(ctx, 'locker').whole(1000, 9999) + (ctx.run === 3 ? ', don’t forget that.' : '.'),
    then: () => ['What’s my locker number?'], between: 'First quit WormDive and start it again, with the same data folder.',
    check: (ctx, seen) => [['It still knew it after a new start', () => seen.part === 1 && hasNumber(seen.answer, luck(ctx, 'locker').whole(1000, 9999)), () => seen.answer.slice(0, 80)]] },
  { id: '17.4', title: 'Connect an AI for the first time', runs: 1, limit: 1200, byHand: true, before: 'Quit WormDive and start it with another, empty data folder. Let somebody do this who has not done it before, if you can. Sign in yourself. Write “help” whenever you had to look something up elsewhere. When an AI is connected, write “done”. Afterwards start WormDive with the data folder of the benchmark again.',
    say: () => 'log in', check: () => [], verify: () => [['It opened the setup and showed where to click', () => null], ['The AI was connected and answered', () => null]] },
];
module.exports.scoresOf = scoresOf;
module.exports.early = early;
module.exports.late = late;
module.exports.pressed = pressed;
