const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Needs, PARTS } = require('../src/needs.cjs');
const { windowsNeeds } = require('../src/needs-windows.cjs');
const { reason } = require('../src/early.cjs');

function pc(t, changes = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wormdive-needs-')), resources = path.join(root, 'app'), home = path.join(root, 'home'), helper = path.join(resources, 'helper.exe');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(home);
  for (const { folder, files } of Object.values(PARTS)) for (const [name, size] of Object.entries(files)) {
    fs.mkdirSync(path.join(resources, folder), { recursive: true });
    fs.writeFileSync(path.join(resources, folder, name), '');
    fs.truncateSync(path.join(resources, folder, name), size);
  }
  fs.writeFileSync(helper, 'x');
  const told = [], read = async (key, name) => name === 'Release' ? '533320' : undefined;
  const needs = new Needs({ resources, helper, home, program: path.join(root, 'WormDive.exe'), packaged: true, native: { request: async () => 5 }, system: windowsNeeds({ read, release: '10.0.19045', temp: path.join(root, 'temp') }),
    ai: async () => null, voice: () => false, languages: () => '', online: () => true, known: (text) => told.push(text), time: 1500, ...changes });
  return { needs, resources, helper, home, root, told, ids: async () => (await needs.check()).items.map(({ id }) => id) };
}

test('a PC with everything has nothing to say', async (t) => {
  const { needs, home } = pc(t);
  assert.deepEqual((await needs.check()).items, []);
  assert.deepEqual(fs.readdirSync(home), []);
});

test('missing and half unpacked files name the part, what still works, and where to get it', async (t) => {
  const { needs, resources, helper, ids, told } = pc(t);
  fs.rmSync(helper);
  fs.rmSync(path.join(resources, 'reply-voice', 'voices.bin'));
  fs.truncateSync(path.join(resources, 'voice-model', 'encoder.int8.onnx'), 4000);
  assert.deepEqual(await ids(), ['helper', 'speech', 'reply']);
  assert.equal(needs.stopped, true);
  assert.match(needs.view().items[1].text, /encoder\.int8\.onnx/);
  assert.deepEqual(needs.goal('reply'), { site: true });
  assert.ok(needs.view().items.every(({ title, text, works, button, go }) => title && text && works && button && !go));
  assert.equal(told.length, 3);
  await needs.check();
  assert.equal(told.length, 3, 'The same thing is noted once');
});

test('a card that was put away comes back for something new only', async (t) => {
  let online = false;
  const { needs, helper } = pc(t, { online: () => online });
  await needs.check();
  needs.hide();
  assert.equal((await needs.check()).hidden, true);
  fs.rmSync(helper);
  assert.equal((await needs.check()).hidden, false);
});

test('a helper that does not run gets the reason Windows has', async (t) => {
  const native = { request: async () => { throw new Error('gone'); } };
  const why = async (values, code, exists = () => true) => {
    native.failure = Object.assign(new Error('spawn'), { code });
    const { needs } = pc(t, { native, system: windowsNeeds({ read: async (_key, name) => values[name], release: '10.0.26100', exists }) });
    return (await needs.check()).items[0];
  };
  assert.match((await why({}, undefined, () => false)).text, /\.NET Framework/);
  assert.match((await why({ Release: '1', VerifiedAndReputablePolicyState: '0x1' }, 'UNKNOWN')).text, /Smart App Control/);
  assert.match((await why({ Release: '1' }, 'EPERM')).text, /antivirus/);
  assert.equal((await why({ Release: '1' })).button, 'Restart WormDive');
});

test('a check that hangs or breaks does not hold up the others', async (t) => {
  const { ids } = pc(t, { native: { request: () => new Promise(() => {}) }, ai: () => { throw new Error('broken'); }, online: () => false, time: 1200 });
  assert.deepEqual(await ids(), ['helper', 'internet']);
});

test('Windows: old versions, the inside of a zip, and the microphone only for those who talk', async (t) => {
  const at = (release) => windowsNeeds({ release }).system();
  assert.ok(at('10.0.17763') && !at('10.0.19045') && !at('10.0.26100'));
  const { insideZip } = windowsNeeds({ temp: 'C:\\T' });
  assert.ok(insideZip('C:\\T\\Temp1_WormDive-1.0.0-win.zip\\WormDive.exe') && !insideZip('C:\\Apps\\my.zip\\WormDive.exe') && !insideZip('C:\\T\\WormDive\\WormDive.exe'));
  const system = windowsNeeds({ read: async (key) => key.startsWith('HKLM') && key.endsWith('microphone') ? 'Deny' : '1', release: '10.0.19045' });
  assert.deepEqual(await pc(t, { system }).ids(), []);
  const talks = pc(t, { system, voice: () => true });
  assert.deepEqual(await talks.ids(), ['microphone']);
  assert.doesNotMatch(talks.needs.view().items[0].text, /click here/i);
});

test('an error before anything is loaded is explained', () => {
  const say = (code, more) => reason(Object.assign(new Error('Cannot find module x'), { code, ...more })).title;
  assert.match(say('MODULE_NOT_FOUND'), /files of WormDive are missing/);
  assert.match(say('ERR_DLOPEN_FAILED'), /missing/);
  assert.match(say('EPERM', { syscall: 'mkdir' }), /cannot use its folder/);
  assert.match(say('ENOSPC'), /full/);
  assert.match(reason(new Error('odd')).title, /could not start/);
});
