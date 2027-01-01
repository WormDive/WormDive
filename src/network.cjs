const { rank } = require('./match.cjs');

// The network of this PC: Wi-Fi in reach, joining one that Windows knows, and where the way to the internet ends.
// A password is never asked for, read, or typed here. For a new network the panel of Windows opens, and the user types it there.
const NONE = 'This PC has no Wi-Fi, or it is turned off in the device settings.';
const strength = (signal) => signal >= 75 ? 'strong' : signal >= 50 ? 'good' : signal >= 30 ? 'weak' : 'very weak';
const quoted = (name) => '“' + name.replace(/[“”"]/g, '') + '”';
const listed = (parts) => parts.length < 2 ? parts.join('') : parts.slice(0, -1).join(', ') + (parts.length > 2 ? ',' : '') + ' and ' + parts.at(-1);
const took = (time) => time === null || time === undefined ? '' : time < 1 ? ' in less than 1 ms' : ' in ' + time + ' ms';
const HOST = /^(?=.{1,253}$)(?:[\p{L}\p{N}_](?:[\p{L}\p{N}_-]{0,61}[\p{L}\p{N}])?\.?)+$|^[\da-f]*:[\da-f:.]+$/iu;

class Network {
  // pc: has native, open, which opens an address of Windows, and radio, which switches Wi-Fi.
  constructor(pc, pause = (time) => new Promise((resolve) => setTimeout(resolve, time))) { Object.assign(this, { pc, pause, left: null }); }

  wifi(what, more) { return this.pc.native.request('machine', { act: 'wireless', what, ...more }); }
  line(what, more) { return this.pc.native.request('machine', { act: 'line', what, ...more }); }

  do(target, text = '') {
    switch (target) {
      case 'networks': return this.list();
      case 'join wifi': return this.join(text.trim());
      case 'leave wifi': return this.leave();
      case 'internet': return this.check();
      case 'ping': return this.ping(text.trim());
      case 'clear dns': return this.line('forget').then(() => 'Cleared. Windows looks up the address of every website again.');
      default: throw new Error('Unknown request to the network.');
    }
  }

  // What Windows remembers can be a minute old, and while it is on a network it knows only that one.
  async around() {
    await this.wifi('scan');
    await this.pause(3000);
    return this.wifi('list');
  }

  async list() {
    const first = await this.wifi('state');
    if (!first.adapter) return NONE;
    if (!first.on) return 'Wi-Fi is turned off. Say “turn on Wi-Fi” to see the networks.';
    const { networks, hidden } = await this.around();
    if (hidden) return 'Windows shows the Wi-Fi networks to apps only while location is on. You can turn it on in Windows Settings, under Privacy, Location.';
    const here = networks.find(({ connected }) => connected), others = networks.filter((one) => one !== here), shown = others.slice(0, 10);
    const now = here ? 'You’re on ' + quoted(here.name) + ' with a ' + strength(here.signal) + ' signal (' + here.signal + '%).' : 'You’re not on a Wi-Fi network.';
    if (!others.length) return now + ' No other network is in reach.';
    return now + ' In reach ' + (shown.length === 1 ? 'is ' : 'are ') + listed([...shown.map((one) => quoted(one.name) + ' (' + strength(one.signal) + (one.profile ? ', known' : one.secure ? '' : ', no password') + ')'), ...(others.length > 10 ? [others.length - 10 + ' more'] : [])]) + '.';
  }

  async panel(why) {
    await Promise.resolve(this.pc.open('ms-availablenetworks:')).catch(() => this.pc.open('ms-settings:network-wifi'));
    return why + ' I opened the networks of Windows. Choose it there, and type the password there yourself if it needs one.';
  }

  async join(wanted) {
    let now = await this.wifi('state');
    if (!now.adapter) return NONE;
    if (!now.on) { await this.pc.radio('wifi', 'On'); await this.pause(2000); now = await this.wifi('state'); }
    if (!wanted && now.state === 'connected') return 'You’re already on Wi-Fi' + (now.profile ? ', on ' + quoted(now.profile) : '') + '.';
    let found = await this.wifi('list'), pick = this.pick(found, wanted);
    if (!pick.sure && !found.hidden) { found = await this.around(); pick = this.pick(found, wanted); }
    if (pick.unclear) throw new Error('It is not clear which Wi-Fi network is meant: ' + pick.unclear.map(quoted).join(' or ') + '.');
    if (!pick.profile) return this.panel(pick.name ? quoted(pick.name) + ' is new to this PC.' : wanted ? 'This PC knows no Wi-Fi network called ' + quoted(wanted.slice(0, 60)) + '.' : 'No Wi-Fi network that this PC knows is in reach.');
    const { profile } = pick;
    if (now.state === 'connected' && now.profile === profile) return 'You’re already on ' + quoted(profile) + '.';
    if (!(await this.wifi('join', { profile })).started) return this.panel(quoted(profile) + ' is new to this PC.');
    let moved = now.state !== 'connected', tried = false;
    for (let i = 0; i < 30; i++) {
      await this.pause(500);
      const { state, profile: on } = await this.wifi('state');
      if (state !== 'connected') moved = true;
      // Windows does not always tell which network it is on. Then it has to have left the old one.
      if (state === 'connected' && (on === profile || !on && moved)) { this.left = null; return 'You’re on ' + quoted(profile) + ' now.'; }
      if (state === 'joining') tried = true;
      // It tried and gave up.
      else if (tried && i > 3) break;
    }
    throw new Error('Windows could not join ' + quoted(profile) + '. ' + (pick.near ? 'Its password may have changed. Choose it in the networks of Windows to type the new one.' : 'It does not seem to be in reach.'));
  }

  // profile: known to Windows. near: in reach. name without profile: in reach, but new. sure: no need to look around again.
  pick({ networks, known, hidden }, wanted) {
    const near = networks.filter(({ profile }) => profile);
    if (!wanted) {
      // The one that was left last, and then in the order that Windows prefers.
      const order = [...(this.left ? [this.left] : []), ...known], profile = order.find((name) => hidden || near.some((one) => one.profile === name));
      return { profile, near: !hidden && !!profile, sure: !!profile };
    }
    const all = [...networks.map(({ name, profile }) => ({ name, profile, near: true })), ...known.filter((name) => !near.some(({ profile }) => profile === name)).map((name) => ({ name, profile: name, near: false }))];
    const fits = rank(wanted, all).filter(({ score }) => score >= 70), [first] = fits, same = fits.filter(({ score }) => score === first.score);
    // Of two that fit equally well, one that is known and in reach is the likely one.
    const best = [({ item }) => item.near && item.profile, ({ item }) => item.near, () => true].map((rule) => same.filter(rule)).find(({ length }) => length);
    if (!best) return {};
    return best.length > 1 ? { unclear: best.map(({ item }) => item.name) } : { ...best[0].item, sure: best[0].item.near };
  }

  async leave() {
    const now = await this.wifi('state');
    if (!now.adapter) return NONE;
    if (now.state === 'apart') return 'This PC is not on Wi-Fi.';
    await this.wifi('leave');
    this.left = now.profile;
    return 'Left ' + (now.profile ? quoted(now.profile) : 'the Wi-Fi network') + '. Say “connect to the Wi-Fi” to go back.';
  }

  // From the PC outwards. The first thing that fails is the answer, because nothing behind it can work.
  async check() {
    const way = await this.line('adapter'), fine = [];
    const wrong = (what, help) => what + ' ' + help + (fine.length ? ' This much is fine: ' + listed(fine) + '.' : '');
    if (!way.devices && !way.linked) return wrong('This PC has no network adapter that is switched on.', 'It may be turned off in the device settings, or its driver is missing.');
    if (!way.linked) {
      const wifi = await this.wifi('state').catch(() => ({}));
      return wrong('This PC is not connected to any network.', !wifi.adapter ? 'Check that the network cable is plugged in at both ends and the router is on.' : !wifi.on ? 'Wi-Fi is turned off. Say “turn on Wi-Fi”, or plug in a cable.' : 'Say “connect to the Wi-Fi”, or plug in a cable.');
    }
    const signal = way.wireless ? (await this.wifi('state').catch(() => ({}))).signal : 0, weak = signal > 0 && signal < 40 ? ' The Wi-Fi signal is ' + strength(signal) + ' (' + signal + '%), so move closer to the router.' : '';
    fine.push(way.wireless ? 'you’re on Wi-Fi' : 'the cable is connected');
    if (!way.address) return wrong('The router gave this PC no address.', 'Restart the router and wait two minutes' + (way.wireless ? ', or leave the Wi-Fi and join it again.' : ', or unplug the cable and plug it in again.') + weak);
    fine.push('this PC has an address');
    if (!way.router) return wrong('This PC knows no router that leads to the internet.', 'If its address was set by hand, set it back to automatic in the network settings.');
    // Side by side, because each one that fails takes seconds.
    const ask = (what, more) => this.line(what, more).catch(() => ({}));
    const [router, name, outside, web] = await Promise.all([ask('router', { address: way.router }), ask('name'), ask('outside'), ask('web')]);
    const around = way.around ? ' A VPN or a similar program is in between, so turn that off and try again.' : '';
    if (router.answers) fine.push('the router answers' + took(router.time));
    if (web.state === 'portal') return wrong('This network wants you to sign in first.', 'Open any website in your browser, and its sign-in page should appear.');
    if (web.state === 'ok') {
      if (name.found) fine.push('names of websites are found');
      fine.push('the internet answers' + took(outside.time));
      return 'The internet works. I checked from this PC outwards: ' + listed(fine) + '.' + weak + ' If one page does not open, it is that page or your browser.';
    }
    if (!router.answers && !outside.answers) return wrong('The router does not answer.', 'Turn it off for ten seconds and on again, and wait two minutes.' + weak + around);
    if (!outside.answers) return wrong('The router works, but the internet behind it does not.', 'It is most likely the modem or your internet provider. Restart the modem and the router, and if that does not help, ask your provider whether there is an outage.' + around);
    fine.push('the internet answers' + took(outside.time));
    if (!name.found) return wrong('Names of websites are not found, so no page opens.', 'Say “clear the DNS cache”. If that does not help, restart the router.' + around);
    fine.push('names of websites are found');
    return wrong('The internet is there, but websites do not answer.', 'A firewall, a security program, or a proxy setting may block them.' + around);
  }

  async ping(said) {
    let host = said.replace(/\s+dot\s+/gi, '.').replace(/^[a-z]+:\/\//i, '').replace(/[/?#].*$/, '').replace(/(\.[^.:]+):\d+$/, '$1'), name = host;
    if (/^(?:the |my )?(?:router|gateway|modem)$/i.test(host)) {
      host = (await this.line('adapter')).router;
      if (!host) return 'This PC has no router right now. Ask “why is my internet not working?” to see why.';
      name = 'The router';
    }
    if (host && !HOST.test(host)) throw new Error('Name a website or an address to ping, such as example.com.');
    const { known, sent, times } = await this.line('ping', { host });
    name ||= 'The internet';
    if (!known) return 'No address was found for ' + name + '. Check the name, or ask “why is my internet not working?”.';
    if (!times.length) return name + ' did not answer.' + (host && name === host ? ' Many websites ignore pings, so that alone does not mean it is down.' : ' Ask “why is my internet not working?” to see why.');
    const mean = Math.round(times.reduce((sum, time) => sum + time, 0) / times.length), least = Math.min(...times), most = Math.max(...times), lost = sent - times.length;
    return name + ' answers' + took(mean) + (most > least ? ' on average (' + least + ' to ' + most + ')' : '') + '. ' + (lost ? lost + ' of ' + sent + ' tries got no answer, so the connection is unsteady.' : mean < 50 ? 'That is quick.' : mean < 120 ? 'That is fine for most things, but fast games may lag a little.' : 'That is slow. Calls and games will lag.');
  }
}

module.exports = { Network };
