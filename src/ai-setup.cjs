const { setTimeout: pause } = require('node:timers/promises');

// Leads somebody through connecting an AI: what to do, where it is, and what comes next.
// The window shows each step and rings the place for it. While somebody signs in outside of WormDive, this looks whether
// it is done, highlights the button that is meant on the screen, and brings the window back at the end.

// Where an API key is made. A company that is not here gets no button.
const KEY_PAGES = {
  openai: 'https://platform.openai.com/api-keys', anthropic: 'https://platform.claude.com/settings/keys', google: 'https://aistudio.google.com/apikey',
  grok: 'https://console.x.ai/', deepseek: 'https://platform.deepseek.com/api_keys', nous: 'https://portal.nousresearch.com/',
};
// app: the name of its own app, which can bring the program along. apart: that app keeps its sign-in to itself, so the program needs
// one of its own, also for somebody who uses it in the app every day. tab: what to open there so that the program is installed. agree: the last button on the page of the browser.
const PROGRAMS = {
  claude: { page: 'https://claude.com/download', app: 'Claude', apart: true, tab: 'Code', agree: 'Authorize', plan: 'Claude', name: 'Claude Code' },
  codex: { page: 'https://openai.com/codex/', app: 'ChatGPT', agree: 'Continue', plan: 'ChatGPT', name: 'Codex' },
  opencode: { page: 'https://opencode.ai/', plan: 'OpenCode', name: 'OpenCode' },
};
const SIGN_IN_PAGE = /claude|anthropic|openai|chatgpt|codex|authori[sz]e|sign.?in|log.?in/i;

// “/login”, “sign me in to Claude”, “help me set up my AI”. A login somewhere else is a task like any other.
const HELP = String.raw`(?:(?:please|can you|could you|would you|help me(?: to)?|show me how to|how (?:do|can) i|i (?:want|need|would like) to|i.?d like to|let.?s|walk me through(?: how to)?|guide me through)[\s,]+)*`;
const AI = String.raw`(?:(?:my|the|an?|your|this)\s+)?(?:(?:claude|chatgpt|chat gpt|codex|openai|gemini|grok|deepseek)(?:\s+(?:code|plan|account|ai))?|ai|a\.i\.|ai (?:account|provider|model)|api key)`;
const WANTS = [
  new RegExp('^/(?:log-?in|sign-?in|setup|auth)$', 'i'),
  new RegExp('^' + HELP + String.raw`(?:(?:log|sign)(?:ging|ing)?(?: me)?[\s-]?in(?:to)?|connect(?:ing)?|link(?:ing)?|set(?:ting)?(?: me)?[\s-]?up|hook(?:ing)? up|add(?:ing)?|configur(?:e|ing))\s+(?:to\s+|with\s+)?` + AI + '(?: up| here| please)*$', 'i'),
  new RegExp('^' + HELP + String.raw`(?:set|hook)(?:ting|ing)? ` + AI + ' up$', 'i'),
  new RegExp('^' + HELP + String.raw`(?:the |your )?ai setup$`, 'i'),
];
// With no AI connected, there is hardly anything else to log in to, so fewer words are enough.
const FIRST = new RegExp('^' + HELP + String.raw`(?:(?:(?:let|get|have) (?:me|us|this|it|you) )?(?:(?:log|sign)(?:ged|ging|ing)?(?: me| you)?[\s-]?(?:in(?:to)?|on|up)|authenticate|get(?:ting)? (?:started|going|set up|connected)|connect(?: you| it| this)?|set(?:ting)?(?: (?:you|this|it|everything|things|wormdive))?[\s-]?up(?: (?:you|this|wormdive|everything|my account))?|(?:start|begin|do|run|open)(?: the)? (?:setup|set-up|login|log-in|sign-in|onboarding))|(?:login|setup|sign-in|onboarding))(?: (?:now|please|here|first|again|to (?:you|wormdive|my account|an? account)|my account|with (?:my|an?) account|my account))*$`, 'i');
const HAVE = new RegExp(String.raw`^(?:(?:i (?:have|.ve got|got|pay for|use)|i.ve got|use|with|here.s|let.s use|can (?:i|you) use|(?:how|where) do i (?:put|add|enter|use|connect|log in to|sign in to)) )` + AI.replace('ai|', '') + String.raw`(?: (?:subscription|login|plus|pro|max|key))?$`, 'i');
const WHY = /^(?:why (?:aren.t|are|isn.t|is|don.t|won.t|can.t) (?:you|it|this)(?: not)? (?:work(?:ing)?|connect(?:ed|ing)?|logged in|signed in|answer(?:ing)?|do(?:ing)? anything)|(?:it|this) (?:says|said) (?:i.m |i am |you.re |it.s )?not (?:logged|signed) in|(?:i.m|i am|you.re) not (?:logged|signed) in|what (?:do i do|now|should i do)(?: (?:first|now|next))?|where do i (?:log|sign) in|which ai (?:do i need|should i use))$/i;
// none: no AI is connected yet.
const wantsSetup = (text, none = false) => { const said = String(text).trim().replace(/[’‘]/g, "'").replace(/[.!?\s]+$/, '').replace(/^(?:(?:okay|ok|hey|hi|well|so|now|then|um+|uh+|alright|all right)[\s,]+)+/i, ''); return said.length < 90 && [...WANTS, ...(none ? [FIRST, HAVE, WHY] : [])].some((form) => form.test(said)); };
// The program that the words name, or null.
const named = (text) => /claude/i.test(text) ? 'claude' : /chat ?gpt|codex/i.test(text) ? 'codex' : null;

// What each step says. go: what its button does.
function words(step, { program: id, label = 'your AI', canOpen = false, keyPage = false, free = false } = {}) {
  const program = PROGRAMS[id];
  switch (step) {
    case 'choose': return { title: 'Set up your AI', text: 'Which of these do you have? I’ll take you through the rest.' };
    case 'company': return { title: 'Step 1 of 3: choose the company', text: 'In the yellow box, choose the company your API key is from.' };
    case 'key': return {
      title: free ? 'Get a free key' : 'Step 2 of 3: add your key',
      text: (free ? 'Google lets you use some models free, within limits. You need a Google account. Google may use what you send on the free tier, including screens, to improve its products. ' : '') +
        (keyPage ? 'Open the key page, sign in there, and create a key. Copy it and paste it into the yellow box.' : 'Create a key on the website of ' + label + '. Copy it and paste it into the yellow box.'),
      ...(keyPage && { button: 'Open the key page', go: 'key-page' }),
    };
    case 'test': return { title: 'Last step: test it', text: 'Choose “Save and test” in the yellow box. The test sends one short message to the AI.' };
    case 'look': return { title: 'One moment', text: 'Looking for ' + program.name + ' on this PC.' };
    case 'missing': return {
      title: program.name + ' is not on this PC yet',
      text: id === 'claude' ? canOpen ? 'You have the Claude app. Open it and choose Code at the top. That brings Claude Code to this PC. I’ll notice, and then you sign in for WormDive.'
        : 'Install the Claude app, open it, sign in, and choose Code at the top. That brings Claude Code to this PC. I’ll notice, and then you sign in for WormDive.'
        : 'Install ' + program.name + ', open it, and sign in' + (id === 'codex' ? ' with your ChatGPT account' : '') + '. I’ll notice and go on.',
      button: canOpen ? 'Open the ' + program.app + ' app' : 'Open the download page', go: canOpen ? 'open-app' : 'download', waits: true,
    };
    case 'signed-out': return { title: 'Sign in to ' + program.plan, text: (program.apart ? 'Being signed in to the ' + program.app + ' app is not enough, because the app keeps that to itself. ' : '') + 'Choose “Sign in” and your browser opens. Sign in there with your own ' + program.plan + ' account. Your password stays between you and ' + program.plan + '.', button: 'Sign in', go: 'sign-in' };
    case 'waiting': return {
      title: program.agree ? 'Finish in your browser' : 'Finish in the black window', text: !program.agree ? 'Follow what the small black window says.' : 'Sign in to ' + program.plan + ' there and choose “' + program.agree + '”. If the page shows a code, paste it into the small black window. I’ll go on by myself when you are signed in.',
      button: 'Open the sign-in again', go: 'sign-in', waits: true,
    };
    case 'late': return { title: 'Still not signed in', text: 'The sign-in did not arrive. Try it again, or choose another way to connect.', button: 'Sign in', go: 'sign-in' };
    case 'ready': return { title: 'You are signed in to ' + program.plan, text: 'Now I’ll save it and test it with one short message.' };
    case 'done': return { title: 'Your AI is ready', text: 'Try it: ask in the bar at the top of the screen, for example “What is on my screen?”' };
    case 'failed': return { title: 'The test did not work', text: 'The reason is at the bottom of this page. Change what it says and choose “Save and test” again.' };
    default: throw new Error('Unknown setup step.');
  }
}

class AiSetup {
  // state(program): 'missing', 'signed-out', or 'ready'. front(): the window in front. locate(name): the place of a control in it, or null.
  // mark(place | null): shows it on the screen. changed(program, state): something is different now, or 'late' when nothing came.
  constructor({ state, front, locate, mark, changed, wait = pause, limit = 600_000 }) { Object.assign(this, { state, front, locate, mark, changed, wait, limit }); }

  stop() { this.watching?.abort(); this.watching = null; this.mark(null); }

  // Looks whether somebody has installed the program or signed in meanwhile.
  async watch(program, from) {
    this.stop();
    const mine = this.watching = new AbortController(), until = Date.now() + this.limit;
    try {
      for (let round = 0; Date.now() < until; round++) {
        await this.wait(1000);
        if (mine.signal.aborted) return;
        const place = await this.point(program).catch(() => null);
        if (mine.signal.aborted) return;
        this.mark(place);
        const now = round % 3 ? from : await this.state(program);
        if (mine.signal.aborted) return;
        if (now === from) continue;
        this.stop();
        return this.changed(program, now);
      }
      this.stop();
      this.changed(program, 'late');
    } catch (error) { if (!mine.signal.aborted) { this.stop(); this.changed(program, 'late', error); } }
  }

  // The button that is meant now, when it is in the window in front. Only its place is used.
  async point(program) {
    const { app, tab, agree, plan } = PROGRAMS[program], front = await this.front();
    if (!front || front.own) return null;
    const inApp = tab && front.app?.toLowerCase() === app.toLowerCase();
    if (!inApp && !(agree && front.web && SIGN_IN_PAGE.test(front.title ?? ''))) return null;
    const place = await this.locate(inApp ? tab : agree);
    return place?.found === 'control' ? { ...place, text: inApp ? 'Choose “' + tab + '” here' : 'Choose this to connect ' + plan } : null;
  }
}

module.exports = { AiSetup, KEY_PAGES, PROGRAMS, wantsSetup, named, words };
