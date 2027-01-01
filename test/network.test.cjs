const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { parseCommand } = require('../src/local-commands.cjs');
const { quiet, needsName } = require('../src/pc-words.cjs');
const { Pc } = require('../src/pc.cjs');
const { Network } = require('../src/network.cjs');

const said = (text) => { const [step, more] = parseCommand(text) ?? []; return step && !more && step.do === 'pc' ? step.target + (step.text ? ': ' + step.text : '') : null; };

test('Requests about the network are understood in many wordings', () => {
  const cases = {
    networks: ['show the wifi networks', 'list available Wi-Fi networks', 'what wifi networks are there?', 'which wireless networks are in range', 'are there any wifi networks nearby', 'scan for wifi networks', 'search for wifi networks', 'how strong is my wifi signal?', 'what’s my wifi signal', 'which wifi am I on?', 'show me all the open wifi hotspots around here'],
    'join wifi': ['connect to the wifi', 'connect to my wifi', 'reconnect to the wifi', 'connect me back to the wifi', 'reconnect the wifi', 'get back on the wifi', 'get me on the wifi', 'join our wifi again', 'hop on the wifi'],
    'join wifi: home': ['connect to the wifi Home', 'connect to the Home wifi', 'connect to home wifi', 'switch to the wifi network called Home', 'change the wifi to Home', 'get me on the wifi Home', 'join the wifi Home with the password hunter', 'connect this PC to the Home Wi-Fi network'],
    'join wifi: fritz 7590': ['connect to the wifi Fritz 7590', 'join the Fritz 7590 wifi network'],
    'leave wifi': ['disconnect from the wifi', 'disconnect the wifi', 'disconnect wifi', 'leave this wifi network', 'get off the wifi', 'disconnect me from the Wi-Fi'],
    internet: ['why is my internet not working?', 'why isn’t my internet working', 'why is the wifi down', 'why doesn’t my internet work?', 'why don’t I have internet?', 'why do I have no internet', 'why am I offline', 'why can’t I get online?', 'my internet is down', 'my internet isn’t working', 'the wifi stopped working', 'I have no internet', 'I don’t have internet',
      'check my internet connection', 'test my connection', 'troubleshoot the internet', 'what’s wrong with my internet?', 'is the internet down?', 'does my internet work?', 'why does my internet keep dropping?', 'my wifi is not working right now'],
    ping: ['what’s my ping?', 'how high is my ping', 'check my latency', 'run a ping test', 'how’s my ping right now', 'ping the internet'],
    'ping: example.com': ['ping example.com', 'ping example dot com', 'what’s the ping to example.com?', 'test the latency to example.com'], 'ping: 192.168.0.1': ['ping 192.168.0.1'], 'ping: my router': ['ping my router'],
    'clear dns': ['clear the DNS cache', 'flush dns', 'flush my dns cache', 'reset the DNS cache', 'ipconfig /flushdns'],
  };
  for (const [wanted, texts] of Object.entries(cases)) for (const text of texts) for (const one of [text, 'Um, okay, ' + text]) assert.equal(said(one)?.toLowerCase(), wanted, one);
});

test('Look-alikes are left alone', () => {
  for (const text of ['why is my wifi slow?', 'fix my wifi', 'connect to another wifi', 'connect to a different wifi network', 'connect to a new wifi', 'connect my printer to the wifi', 'connect my phone to the wifi', 'connect to the server', 'connect to the voice channel', 'connect to the bluetooth speaker', 'ping me when he answers', 'ping Sam', 'ping the team', 'what’s my ping in Valorant?',
    'what is the ping of a good connection', 'clear the cache', 'clear the browser cache', 'change my dns', 'look up the DNS records', 'what is dns', 'leave the meeting', 'disconnect from the call', 'disconnect my headphones', 'why is my code not working?', 'why is this website not working?', 'why is my internet bill so high', 'tell Sam my internet is down', 'the internet was down yesterday',
    'test my internet speed', 'who is on my wifi', 'what’s my wifi password', 'change my wifi password', 'change the wifi name', 'get wifi analyzer', 'put the wifi sticker in the document', 'switch wifi off', 'leave the wifi on', 'switch to wifi calling', 'why is the connection to the database not working', 'let me know when the wifi is back', 'connect to the wifi when I get home', 'show me the network tab', 'join the call'])
    assert.doesNotMatch(said(text) ?? '', /^(?:networks|join wifi|leave wifi|internet|ping|clear dns)/, text);
  assert.deepEqual(parseCommand('turn off wifi'), [{ do: 'pc', target: 'wifi', change: 'off' }]);
});

test('Only telling works next to a task, and none of it starts from talk in the room', () => {
  for (const text of ['show the wifi networks', 'why is my internet not working', 'what is my ping', 'flush dns']) assert.ok(quiet(parseCommand(text)) && needsName(parseCommand(text)), text);
  for (const text of ['connect to the wifi', 'disconnect from the wifi']) assert.ok(!quiet(parseCommand(text)) && needsName(parseCommand(text)), text);
});

// A PC with Wi-Fi that is made up here. Nothing real is joined or left.
function home(more = {}) {
  const calls = [], opened = [], world = { adapter: true, on: true, state: 'apart', profile: null, signal: 62, hidden: false, joins: true, fresh: true, line: {},
    known: ['Work', 'Home', 'Cabin'], networks: [{ name: 'Home', profile: 'Home', signal: 80, secure: true }, { name: 'Home Guest', profile: null, signal: 55, secure: false }, { name: 'Neighbor', profile: null, signal: 20, secure: true }], ...more };
  const answer = ({ act, what, profile, ...rest }) => {
    calls.push(what + (profile ? ' ' + profile : ''));
    if (act === 'line') { const found = world.line[what]; if (found === undefined) throw new Error('failed'); return typeof found === 'function' ? found(rest) : found; }
    if (!world.adapter) return { adapter: false };
    if (what === 'scan') { world.fresh = true; return { adapter: true, on: world.on }; }
    if (what === 'list') return { adapter: true, on: world.on, hidden: world.hidden, known: world.known, networks: world.hidden || !world.fresh ? [] : world.networks.map((one) => ({ ...one, connected: world.state === 'connected' && one.profile === world.profile })) };
    if (what === 'state') {
      const now = { adapter: true, on: world.on, state: world.state, profile: world.state === 'connected' && !world.untold ? world.profile : null, signal: world.signal };
      if (world.state === 'joining') world.state = world.joins ? 'connected' : 'apart';
      return now;
    }
    if (what === 'join') { if (!world.known.includes(profile)) return { adapter: true, started: false }; Object.assign(world, { state: 'joining', profile }); return { adapter: true, started: true }; }
    if (what === 'leave') { world.state = 'apart'; return { adapter: true, left: 1 }; }
    throw new Error(what);
  };
  const pc = { native: { request: async (method, fields) => { assert.equal(method, 'machine'); return answer(fields); } }, open: async (page) => { opened.push(page); if (world.old && /available/.test(page)) throw new Error('unknown'); }, radio: async (which, state) => { calls.push(which + ' ' + state); world.on = true; } };
  return { world, calls, opened, network: new Network(pc, async () => {}) };
}

test('The networks around are told with their signal, and every reason for none', async () => {
  assert.equal(await home().network.do('networks'), 'You’re not on a Wi-Fi network. In reach are “Home” (strong, known), “Home Guest” (good, no password), and “Neighbor” (very weak).');
  assert.match(await home({ state: 'connected', profile: 'Home' }).network.do('networks'), /^You’re on “Home” with a strong signal \(80%\)\. In reach are “Home Guest” \(good, no password\) and “Neighbor”/);
  assert.match(await home({ adapter: false }).network.do('networks'), /has no Wi-Fi/);
  assert.match(await home({ on: false }).network.do('networks'), /turned off/);
  assert.match(await home({ hidden: true }).network.do('networks'), /location/);
  assert.match(await home({ networks: [] }).network.do('networks'), /No other network/);
});

test('A known network is joined, and a new one is left to the panel of Windows', async () => {
  const plain = home();
  assert.equal(await plain.network.do('join wifi', 'home'), 'You’re on “Home” now.');
  assert.ok(!plain.calls.includes('scan'), 'A network that is in the list needs no search');
  assert.equal(await plain.network.do('join wifi', 'Home'), 'You’re already on “Home”.');
  assert.match(await plain.network.do('join wifi'), /already on Wi-Fi/);
  // The one that was just left, and else what Windows prefers of those in reach.
  assert.equal(await plain.network.do('leave wifi'), 'Left “Home”. Say “connect to the Wi-Fi” to go back.');
  assert.equal(await plain.network.do('join wifi'), 'You’re on “Home” now.');
  const late = home({ fresh: false });
  assert.equal(await late.network.do('join wifi'), 'You’re on “Home” now.');
  assert.ok(late.calls.includes('scan'));
  for (const [name, why] of [['neighbor', /“Neighbor” is new to this PC\./], ['hotel', /knows no Wi-Fi network called “hotel”/]]) {
    const other = home(), answer = await other.network.do('join wifi', name);
    assert.match(answer, why);
    assert.match(answer, /type the password there yourself/);
    assert.deepEqual(other.opened, ['ms-availablenetworks:']);
    assert.ok(!other.calls.some((call) => call.startsWith('join')));
  }
  const old = home({ old: true, networks: [] });
  assert.match(await old.network.do('join wifi'), /No Wi-Fi network that this PC knows is in reach/);
  assert.deepEqual(old.opened, ['ms-availablenetworks:', 'ms-settings:network-wifi']);
});

test('Joining is only called done when Windows is on that network', async () => {
  await assert.rejects(home({ joins: false }).network.do('join wifi', 'Home'), /could not join “Home”.*password may have changed/);
  await assert.rejects(home({ joins: false }).network.do('join wifi', 'Cabin'), /not seem to be in reach/);
  const off = home({ on: false });
  assert.equal(await off.network.do('join wifi'), 'You’re on “Home” now.');
  assert.ok(off.calls.includes('wifi On'));
  // Without location, Windows tells neither what is around nor which network this is.
  assert.equal(await home({ hidden: true, untold: true }).network.do('join wifi', 'work'), 'You’re on “Work” now.');
  const twice = home({ networks: [{ name: 'Attic A', profile: 'Attic A', signal: 50 }, { name: 'Attic B', profile: 'Attic B', signal: 50 }], known: ['Attic A', 'Attic B'] });
  await assert.rejects(twice.network.do('join wifi', 'attic'), /not clear.*“Attic A” or “Attic B”/);
  assert.match(await home({ adapter: false }).network.do('join wifi'), /has no Wi-Fi/);
  assert.match(await home({ adapter: false }).network.do('leave wifi'), /has no Wi-Fi/);
  assert.match(await home().network.do('leave wifi'), /not on Wi-Fi/);
});

test('The check names the first thing that fails on the way to the internet', async () => {
  const fine = { adapter: { devices: 1, linked: 1, wireless: false, address: true, router: '10.0.0.1', around: false }, router: { answers: true, time: 1 }, name: { found: true }, outside: { answers: true, time: 14 }, web: { state: 'ok' } };
  const check = (line, more) => home({ line: { ...fine, ...line }, ...more }).network.do('internet'), way = (more) => ({ adapter: { ...fine.adapter, ...more } });
  const none = { web: { state: 'none' } }, apart = { name: { found: false }, outside: { answers: false, time: null }, ...none };
  assert.equal(await check({}), 'The internet works. I checked from this PC outwards: the cable is connected, this PC has an address, the router answers in 1 ms, names of websites are found, and the internet answers in 14 ms. If one page does not open, it is that page or your browser.');
  assert.match(await check(way({ devices: 0, linked: 0 })), /^This PC has no network adapter/);
  assert.match(await check(way({ linked: 0 }), { adapter: false }), /^This PC is not connected to any network\. Check that the network cable/);
  assert.match(await check(way({ linked: 0 }), { on: false }), /Wi-Fi is turned off/);
  assert.match(await check(way({ address: false, router: null })), /^The router gave this PC no address.*This much is fine: the cable is connected\.$/);
  assert.match(await check(way({ router: null })), /^This PC knows no router/);
  assert.match(await check({ ...apart, router: { answers: false, time: null } }), /^The router does not answer/);
  assert.match(await check(apart), /^The router works, but the internet behind it does not.*the router answers in 1 ms\.$/);
  assert.match(await check({ ...none, name: { found: false } }), /^Names of websites are not found/);
  assert.match(await check(none), /^The internet is there, but websites do not answer/);
  assert.match(await check({ web: { state: 'portal' }, outside: { answers: false } }), /^This network wants you to sign in first/);
  assert.match(await check({ ...apart, ...way({ around: true }) }), /VPN/);
  assert.match(await check(way({ wireless: true }), { state: 'connected', profile: 'Home', signal: 22 }), /you’re on Wi-Fi.*signal is very weak \(22%\)/);
  // Some routers say nothing, and a part of the check can fail without an end for the rest.
  assert.match(await check({ router: { answers: false, time: null } }), /^The internet works/);
  assert.match(await check({ name: undefined }), /^The internet works/);
});

test('A ping says how long an answer takes, and nothing but names and addresses is asked', async () => {
  const asked = [], ping = (times, known = true, sent = 4) => home({ line: { adapter: { router: '10.0.0.1' }, ping: ({ host }) => { asked.push(host); return { known, sent, times }; } } }).network;
  assert.equal(await ping([12, 14, 16, 14]).do('ping'), 'The internet answers in 14 ms on average (12 to 16). That is quick.');
  assert.match(await ping([0, 0, 0, 0]).do('ping', 'my router'), /^The router answers in less than 1 ms\. /);
  assert.match(await ping([30, 40, 50]).do('ping', 'https://example.com/page?x=1'), /^example\.com answers in 40 ms.*1 of 4 tries/);
  assert.match(await ping([], false).do('ping', 'nope.invalid'), /No address was found for nope\.invalid/);
  assert.match(await ping([]).do('ping', 'example dot com'), /ignore pings/);
  assert.deepEqual(asked, ['', '10.0.0.1', 'example.com', 'nope.invalid', 'example.com']);
  for (const text of ['-t example.com', 'a b', 'x & y']) await assert.rejects(ping([1]).do('ping', text), /Name a website/, text);
});

test('The PC passes these on', async () => {
  const sent = [], pc = new Pc({ native: { request: async (method, fields) => { sent.push(fields); return true; } } });
  assert.match(await pc.do({ target: 'clear dns' }), /^Cleared/);
  assert.deepEqual(sent, [{ act: 'line', what: 'forget' }]);
});

test('The lists of Windows are read as they are laid out, and only known networks are joined', { skip: process.platform !== 'win32' }, (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-wifi-')), program = path.join(folder, 'world.exe'), root = path.resolve(__dirname, '..');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/r:System.Web.Extensions.dll', '/out:' + program, ...['native/Net.cs', 'test/fixtures/wifi-world.cs'].map((file) => path.join(root, file))], { encoding: 'utf8', windowsHide: true });
  assert.equal(built.status, 0, built.stdout);
  const all = Object.fromEntries(spawnSync(program, { encoding: 'utf8', windowsHide: true }).stdout.trim().split('\n').map(JSON.parse).map((one) => [one.kind, one]));
  assert.deepEqual(all.list.said.networks.map(({ name, profile, signal, secure, connected }) => [name, profile, signal, secure, connected]), [['Home', 'Home', 62, true, true], ['Caf\u00e9 Guest', null, 90, false, false], ['Work', 'Work 2', 35, true, false]]);
  assert.deepEqual(all.list.said.known, ['Work 2', 'Home', 'Far away']);
  assert.equal(all.hidden.said.hidden, true);
  assert.equal(all.off.said.on, false);
  assert.deepEqual([all.state.said.state, all.state.said.profile, all.state.said.signal, all.joining.said.state], ['connected', 'Home', 62, 'joining']);
  assert.deepEqual([all.join.done, all.join.said.started, all.stranger.done, all.stranger.said.started], ['join Home close', true, 'close', false]);
  assert.deepEqual([all.leave.done, all.idle.done], ['leave close', 'close']);
  assert.deepEqual([all.none.said.adapter, all.stopped.said.adapter], [false, false]);
  for (const { kind, leaked } of Object.values(all)) assert.equal(leaked, 0, kind);
});
