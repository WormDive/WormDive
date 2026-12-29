const assert = require('node:assert/strict');
const test = require('node:test');
const { ChatMemory } = require('../src/chat-memory.cjs');
const { SECRET } = require('../src/memory.cjs');

// What src/main.cjs gives an AI without this class.
const lastEight = (messages) => messages.filter(({ role, secret }) => role !== 'event' && !secret).slice(-8)
  .map(({ role, text }) => role + ': ' + text).join('\n').slice(-7000);
const chatOf = (pairs) => pairs.flatMap(([user, model]) => [{ role: 'user', text: user }, { role: 'model', text: model }]);
const filled = (messages, options) => { const memory = new ChatMemory(options); for (const message of messages) memory.add(message); return memory; };

// The same numbers in every run.
const dice = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

// One afternoon with WormDive. The last four exchanges are about the volume and a timer.
const AFTERNOON = chatOf([
  ['Open the budget spreadsheet for the garden project', 'Opened Garden Budget 2025.xlsx in Excel.'],
  ['Put 1450 in the cell for the fence', 'The fence is now 1450 in cell C7.'],
  ['And add a row for gravel, 320 euros', 'Added a row for gravel with 320 euros in row 12.'],
  ['Who is the contractor again? It should be in the sheet.', 'The sheet names Marek Dvorak as the contractor, with the phone number 0676 555 0143.'],
  ['Save it as a copy in my Projects folder', 'Saved as D:\\Projects\\garden\\Garden Budget copy.xlsx.'],
  ['Open Spotify and play something calm', 'Playing the playlist Quiet Evenings in Spotify.'],
  ['Too loud', 'Turned the volume down to 30.'],
  ['I need to write an email to Priya about the kickoff', 'A new message to Priya Raman is open in Outlook. What should it say?'],
  ['Say the kickoff is on Tuesday at 10 in room Birch', 'Wrote: The kickoff is on Tuesday at 10 in room Birch. It has not been sent.'],
  ['Send it', 'Sent to Priya Raman.'],
  ['Find a birthday present for my sister, she likes pottery', 'Found three pottery courses. The one at Studio Lehm costs 85 euros and starts in March.'],
  ['Is there something cheaper?', 'A starter set with clay and tools costs 39 euros at Bastelwelt.'],
  ['I like the starter set, keep that in mind', 'All right. The starter set from Bastelwelt is your favourite so far.'],
  ['Open Paint and draw a red lighthouse', 'Drew a red lighthouse on a cliff in Paint.'],
  ['Make the roof dark green', 'The roof of the lighthouse is dark green now.'],
  ['Add some seagulls', 'Added four seagulls to the left of the tower.'],
  ['Save the picture to the desktop', 'Saved it as C:\\Users\\sam\\Desktop\\lighthouse-v2.png.'],
  ['The kickoff has moved, it is Thursday at 14:30 now', 'Shall I tell Priya?'],
  ['Yes, and it is in room Maple', 'Sent Priya a message: The kickoff is now on Thursday at 14:30 in room Maple.'],
  ['What is the weather in Graz on the weekend?', 'Saturday is sunny with 19 degrees. Sunday brings rain in the afternoon.'],
  ['Then we go hiking on Saturday, to the Schöckl', 'Good choice. The cable car to the Schöckl runs from 9 to 17.'],
  ['Open Visual Studio Code with the invoice tool', 'Opened the folder invoice-tool in Visual Studio Code.'],
  ['Run the tests', 'Two of 48 tests failed, both in rounding.test.js: a total of 10.005 was rounded to 10.00 instead of 10.01.'],
  ['Fix that', 'Changed src/money.js to round with whole cents. All 48 tests pass.'],
  ['Which branch are we on?', 'You are on the branch fix/vat-rounding.'],
  ['Commit it but do not push yet', 'Committed as 9f3c2ab. Nothing was pushed.'],
  ['Open Discord and tell Lukas I will be ten minutes late', 'Sent Lukas: I will be ten minutes late.'],
  ['Mute the general channel', 'The channel general is muted.'],
  ['Look up how long to boil an artichoke', 'Between 25 and 40 minutes, until a leaf comes off easily.'],
  ['Add artichokes and lemons to my shopping list in Notepad', 'Added artichokes and lemons to shopping.txt.'],
  ['And oat milk', 'Added oat milk.'],
  ['I am reading a book called The Salt Path, who wrote it?', 'The Salt Path was written by Raynor Winn.'],
  ['The fence will cost 1720 after all, change it', 'The fence is now 1720 in cell C7. The total is 6835 euros.'],
  ['Make a folder for the tax papers', 'Made the folder D:\\Papers\\Tax 2025.'],
  ['Move all PDFs from Downloads into it', 'Moved 17 PDF files into Tax 2025.'],
  ['Set the wallpaper to something with mountains', 'The wallpaper shows the Dolomites now.'],
  ['My favourite font for letters is Garamond, by the way', 'Good to know. I will use Garamond for letters.'],
  ['Write a letter to the landlord about the broken heating', 'Wrote a letter to the landlord in Word about the broken heating, in Garamond.'],
  ['Mention that it has been cold since the 4th of December', 'Added that the heating has not worked since the 4th of December.'],
  ['Print it', 'Sent to the printer Brother HL-L2350.'],
  ['Open the browser and find a train to Vienna on Friday morning', 'The best one leaves Graz at 7:26 and arrives in Vienna at 10:02. It costs 29.90 euros.'],
  ['Is there a later one?', 'Yes, one leaves at 8:26 and arrives at 11:02 for 34.90 euros.'],
  ['The later one is better', 'The page for the train at 8:26 is open. You can book it there.'],
  ['Close all browser tabs except the train', 'Closed 11 tabs. The train page is still open.'],
  ['Turn on the night light', 'The night light is on.'],
  ['Pause the music', 'Paused.'],
  ['Set a timer for the pasta, 9 minutes', 'The timer runs for 9 minutes.'],
  ['Turn the volume up a bit', 'The volume is at 45 now.'],
  ['And play the music again', 'Playing again.'],
]);

// Written before the class was tuned. Each needs every one of its answers in the context.
const QUESTIONS = [
  ['How much was the fence in the end?', ['1720']],
  ["What's the contractor's phone number?", ['0676 555 0143']],
  ['Where did you save the lighthouse picture?', ['lighthouse-v2.png']],
  ['When is the kickoff and in which room?', ['Thursday at 14:30', 'Maple']],
  ['What did I say about the present for my sister?', ['starter set']],
  ['Open the budget copy you made earlier', ['Garden Budget copy.xlsx']],
  ['Push the commit from before', ['9f3c2ab']],
  ['Which branch was that fix on?', ['fix/vat-rounding']],
  ['Who wrote the book I mentioned?', ['Raynor Winn']],
  ['Use my favourite font for this', ['Garamond']],
  ['what time does the train i picked leave', ['8:26']],
  ['Read me the shopping list', ['oat milk', 'lemons']],
  ['Where are the tax documents?', ['Tax 2025']],
  ['Which tests were failing?', ['rounding.test.js']],
  ['Until when does the cable car run?', ['9 to 17']],
  ['Tell Lukas I made it', ['Lukas']],
  ['How loud is it now?', ['45']],
  ['How long is the timer?', ['9 minutes']],
  ['What was the first thing I asked you to do?', ['budget spreadsheet']],
  ['How much did I plan for the stones?', ['320']],
  ['Which mountain did we want to climb?', ['Schöckl']],
  ['Who am I having the meeting with?', ['Priya']],
];
const answers = (context, wanted) => wanted.every((part) => context.includes(part));


// Nothing may be sent twice, so the newest messages end every context.
const older = (memory, request, options) => memory.context(request, options).split('\nNewest messages:\n')[0];
const talk = (count, about = (i) => 'Task number' + i + ' in folder' + i) => chatOf(Array.from({ length: count }, (_, i) => [about(i), 'Finished it.']));

test('A short chat is given exactly as before', () => {
  assert.equal(new ChatMemory().context('hello'), '');
  for (const count of [1, 2, 3, 4]) {
    const chat = talk(count);
    assert.equal(filled(chat).context('What did I say earlier about folder1?'), lastEight(chat));
  }
  const odd = [{ role: 'model', text: 'Hello.\n\nTwo lines, "quotes" ' }, { role: 'event', text: 'Used 2 model calls' }, { role: 'user', text: '  spaces  ' }];
  assert.equal(filled(odd).context('x'), lastEight(odd));
  const full = [{ role: 'user', text: 'a'.repeat(3000) }, { role: 'model', text: 'b'.repeat(3986) }];
  assert.equal(filled(full).context('x').length, 7000);
  assert.ok(filled(full).context('x') === lastEight(full));
});

test('The budget is never exceeded, whatever the chat looks like', () => {
  const random = dice(7), pick = (list) => list[Math.floor(random() * list.length)];
  const words = 'garden fence budget Priya 14:30 Schöckl 図書館で本を読む напомни мне 😀😀 C:\\a\\b.txt no actually it again before kitchen . ! \n'.split(' ');
  const say = (most) => Array.from({ length: 1 + Math.floor(random() ** 3 * most) }, () => pick(words)).join(pick([' ', ' ', '']));
  for (let round = 0; round < 250; round++) {
    const chat = Array.from({ length: Math.floor(random() * 70) }, () => ({ role: pick(['user', 'model', 'model', 'event']), text: say(pick([10, 60, 2500])), at: pick([undefined, 1000]) }));
    const memory = filled(chat);
    for (const budget of [0, 1, 7, 40, 150, 599, 600, 900, 2000, 7000]) {
      const context = memory.context(pick(['', say(12), 'what did I say before', 'the first thing']), { budget, recent: pick([1, 3, 8]) });
      assert.ok(context.length <= budget, round + ': ' + context.length + ' of ' + budget);
      if (budget && memory.items.length) assert.ok(context.length);
      assert.ok(context.isWellFormed(), 'half of an emoji in round ' + round);
    }
    const kept = chat.filter(({ role }) => role !== 'event').slice(-8), plain = kept.map(({ role, text }) => role + ': ' + text).join('\n');
    if (plain.length < 4000) assert.ok(memory.context(say(12)).endsWith(plain), 'the newest messages are word for word');
  }
});

test('A detail from 60 messages ago comes back with its question', () => {
  const chat = [...talk(5), ...chatOf([
    ['Which plumber did Oksana recommend?', 'Oksana recommended Hartl & Sons, phone 0316 77 41 20.'],
    ['Export the quarterly report', 'Exported to E:\\Reports\\q3-final_v7.pdf.'],
  ]), ...talk(30, (i) => 'Unrelated chore' + i)];
  const memory = filled(chat);
  assert.match(older(memory, 'Call the plumber'), /user: Which plumber did Oksana recommend\?\nmodel: .*0316 77 41 20/);
  assert.match(older(memory, 'where is that quarterly report'), /q3-final_v7\.pdf/);
  assert.match(older(memory, 'What was in q3-final_v7.pdf?'), /q3-final_v7\.pdf/);
  assert.match(older(memory, 'What did I say about Oksana?'), /Hartl/);
  assert.match(older(memory, 'the quartely reports'), /q3-final/, 'one wrong letter');
});

test('A correction is there together with what it changed', () => {
  const said = (memory, request, old, now) => { const text = older(memory, request); assert.ok(text.includes(now), text); if (text.includes(old)) assert.ok(text.indexOf(old) < text.lastIndexOf(now), text); };
  said(filled([...chatOf([['Book the table at Nonna for Friday', 'Done.'], ['No, make it Saturday', 'Changed.']]), ...talk(30)]), 'When is the table at Nonna?', 'Friday', 'Saturday');
  // Many statements about one thing, and the last one is far from the others.
  const prices = Array.from({ length: 12 }, (_, i) => ['The offer for the boat is ' + (5000 + i * 100) + ' now', 'Noted.']);
  said(filled([...chatOf(prices), ...talk(10), ...chatOf([['Boat offer went up, 7777', 'Noted.']]), ...talk(20)]), 'What is the offer for the boat?', '5000', '7777');
});

test('An unrelated request pays little for the older part', () => {
  const memory = filled(AFTERNOON), newest = lastEight(AFTERNOON).length;
  for (const text of ['Restart the computer', 'ok', '', 'Sort my stamps by country']) {
    const context = memory.context(text);
    assert.ok(!context.includes('Earlier in this conversation'), text);
    assert.ok(context.length - newest <= 480, text + ': ' + (context.length - newest));
  }
  // One word that happens to be in both (the page of the train) brings that part along, and no more.
  assert.ok(memory.context('Translate this page into Japanese').length - newest <= 900);
  // It does not grow with the chat.
  assert.ok(older(filled(talk(900)), 'Restart the computer').length <= 480);
});

test('Follow-up questions find more than the last eight messages do', () => {
  const memory = filled(AFTERNOON), before = lastEight(AFTERNOON);
  const failed = QUESTIONS.filter(([question, wanted]) => !answers(memory.context(question), wanted)).map(([question]) => question);
  assert.equal(QUESTIONS.filter(([, wanted]) => answers(before, wanted)).length, 2);
  // These use another word than the chat did (stones for gravel, climb for hiking, meeting for kickoff).
  assert.deepEqual(failed, ['How much did I plan for the stones?', 'Which mountain did we want to climb?', 'Who am I having the meeting with?']);
});

test('Secrets are never kept or returned', () => {
  const memory = filled([
    { role: 'user', text: 'My router password is Tulip-4711' }, { role: 'model', text: 'I typed Tulip-4711 for the router.' },
    { role: 'user', text: 'Pay with 4111 1111 1111 1111' }, { role: 'model', text: 'I cannot do that.' },
    { role: 'user', text: 'What does the router say?' }, { role: 'model', text: 'The code word is zebra', secret: true },
    ...talk(20),
  ]);
  const all = JSON.stringify(memory) + memory.context('What did I say about the router before?') + memory.context('Tulip-4711');
  for (const part of ['4711', '4111', 'zebra']) assert.ok(!all.includes(part), part);
  assert.ok(!SECRET.test(all));
  const back = ChatMemory.from({ version: 1, items: [{ id: 1, role: 'user', text: 'my pin is 1234' }], summaries: [{ from: 1, to: 1, text: 'the password is x' }] });
  assert.equal(back.context('pin'), '');
  assert.deepEqual(back.summaries, []);
});

test('Other languages work too', () => {
  const memory = filled([...chatOf([
    ['Напомни мне позвонить Наталье в четверг', 'Хорошо, в четверг.'],
    ['明日の会議は京都駅で十時です', 'わかりました。'],
    ['회의실은 삼층입니다', '알겠습니다.'],
    ['Der Zahnärztetermin ist am Montag', 'Notiert.'],
    ['موعد الطبيب يوم الاثنين', 'حسنا'],
  ]), ...talk(30)]);
  for (const [request, part] of [['Когда позвонить Наталье?', 'четверг'], ['京都駅の会議は何時？', '十時'], ['회의실은 어디', '삼층'], ['Wann ist der Zahnarztetermin?', 'Montag'], ['متى موعد الطبيب', 'الاثنين']])
    assert.ok(older(memory, request).includes(part), request);
});

test('A huge message is shortened in the middle and pushes nothing else out', () => {
  const filler = 'The quick brown fox walks over the meadow and looks at the sky. '.repeat(1500);
  const pasted = 'START of the contract. ' + filler + 'The notice period is eleven weeks. ' + filler.slice(0, 20_000) + ' END of the contract.';
  const chat = [...talk(3), { role: 'user', text: pasted }, { role: 'model', text: 'I have read it.' }];
  const context = filled(chat).context('Is it long?');
  assert.ok(context.length <= 7000);
  assert.ok(context.startsWith('user: Task number0 in folder0\n') && context.endsWith('END of the contract.\nmodel: I have read it.'));
  assert.ok(context.includes('START of the contract.') && context.includes(' … '));
  // Near its end the pasted text is still there, and the sentence that fits is picked out, also much later.
  const later = [{ role: 'user', text: filler.slice(0, 30_000) + 'The notice period is eleven weeks. ' + filler.slice(0, 20_000) }, { role: 'model', text: 'I have read it.' }];
  assert.ok(filled(later).context('What is the notice period?').includes('eleven weeks'));
  const much = older(filled([...later, ...talk(30)]), 'What is the notice period?');
  assert.ok(much.includes('eleven weeks') && much.length < 1900, String(much.length));
});

test('A stretch is condensed in the background, and only its outline is replaced', async () => {
  const settle = () => new Promise((resolve) => { setTimeout(resolve, 20); });
  const asked = [];
  const memory = filled(talk(20), { summarize: async (text) => { asked.push(text); return 'The user sorted\nmany folders.'; } });
  assert.equal(asked.length, 0, 'nothing runs while messages are added');
  assert.ok(!memory.context('Restart').includes('sorted'));
  await settle();
  assert.equal(asked.length, 1);
  const context = memory.context('What about folder1?');
  assert.ok(context.includes('The user sorted many folders.') && context.includes('user: Task number1 in folder1'), context);
  assert.ok(context.length <= 7000);
  assert.ok(ChatMemory.from(JSON.stringify(memory)).context('Restart').includes('The user sorted many folders.'));

  for (const summarize of [async () => { throw new Error('offline'); }, () => { throw new Error('at once'); }, async () => '', async () => 42, async () => 'The password is x', () => new Promise(() => {})]) {
    const other = filled(talk(20), { summarize });
    await settle();
    assert.equal(other.context('Restart'), filled(talk(20)).context('Restart'));
  }
  // A cleared chat does not get the summary of the old one.
  let answer;
  const cleared = filled(talk(20), { summarize: () => new Promise((resolve) => { answer = resolve; }) });
  await settle();
  cleared.clear();
  answer('old things');
  await settle();
  assert.deepEqual(cleared.summaries, []);
  assert.equal(cleared.context('Restart'), '');
});

test('A chat can be kept and read back, and damaged data does no harm', () => {
  const memory = filled(AFTERNOON), again = ChatMemory.from(JSON.stringify(memory));
  for (const [question] of QUESTIONS) assert.equal(again.context(question), memory.context(question));
  for (const bad of [null, undefined, 5, '', '{', '[]', {}, { version: 2, items: [] }, { version: 1, items: 'x' }, { version: 1, items: [null, 1, { id: 'a' }, { id: 3, role: 'system', text: 'x' }, { id: 4, role: 'user', text: 7 }], summaries: [null, { from: 9, to: 1 }] }]) {
    const read = ChatMemory.from(bad);
    assert.equal(read.context('x'), '');
    read.add({ role: 'user', text: 'Hello' });
    assert.equal(read.context('x'), 'user: Hello');
  }
});

test('What was not meant for WormDive can be taken out again, and old messages make way', () => {
  const memory = filled([...talk(2), { role: 'user', text: 'Dinner is ready' }]);
  assert.equal(memory.remove('Dinner is ready'), true);
  assert.equal(memory.remove('Dinner is ready'), false);
  assert.equal(memory.context('Dinner'), lastEight(talk(2)));
  const long = filled(talk(1500));
  assert.equal(long.items.length, 2000);
  assert.ok(!older(long, 'What about folder3?').includes('folder3\n'));
  assert.ok(older(long, 'What about folder600?').includes('user: Task number600 in folder600'));
});

test('It says how long ago something was, once that is worth knowing', () => {
  const at = 1_700_000_000_000, memory = filled(talk(20).map((message) => ({ ...message, at })));
  assert.match(memory.context('folder2', { now: at + 3 * 3_600_000 }), /\n\(3 hours ago\) user: Task number2/);
  assert.ok(!memory.context('folder2', { now: at + 60_000 }).includes('ago)'));
});

test('It is fast with 2000 messages', () => {
  const random = dice(3), words = Array.from({ length: 9000 }, () => Array.from({ length: 3 + Math.floor(random() * 8) }, () => String.fromCharCode(97 + Math.floor(random() * 26))).join(''));
  const say = (count) => Array.from({ length: count }, () => words[Math.floor(random() ** 3 * 9000)]).join(' ') + '.';
  const memory = filled(Array.from({ length: 2000 }, (_, i) => ({ role: i % 2 ? 'model' : 'user', text: say(i % 2 ? 40 : 12) })));
  const times = Array.from({ length: 60 }, () => { const request = say(8), start = performance.now(); memory.context(request); return performance.now() - start; }).sort((a, b) => a - b);
  // The median, because other programs on the PC can hold up a single one.
  assert.ok(times[30] < 5, times[30].toFixed(2) + ' ms');
});
