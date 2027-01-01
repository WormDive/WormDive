const { meant, closenessOf, theSense } = require('./nearest.cjs');

// What the user says while the AI works, for a conversation that WormDive keeps itself. The AI hears it as the next message, so it still
// knows everything it has seen and done. Work under way stops at once.
class Remarks {
  constructor() {
    this.said = [];
    this.waiting = [];
    this.open = false;
    // What the request that this began with says about the work before it, as from toneOf.
    this.first = '';
  }

  // False when no conversation is running that could take it.
  add(remark) {
    if (!this.open) return false;
    this.said.push(remark.text);
    this.waiting.push(remark);
    this.stop?.abort();
    return true;
  }

  // doubt(answer, tone): what is wrong with an answer, in words for the AI, or ''. It is asked once more then, and only once for each remark.
  // work(signal): goes on with the conversation until its answer. hear(remarks, answer): puts them into it. answer: what the AI had just said at its end.
  async follow(signal, work, hear, doubt = () => '') {
    let tone = this.first, asked = false;
    this.open = true;
    try {
      for (;;) {
        this.stop = new AbortController();
        let answer;
        try { answer = await work(AbortSignal.any([signal, this.stop.signal])); }
        catch (error) { if (signal.aborted || !this.waiting.length) throw error; }
        if (!this.waiting.length) {
          const why = asked ? '' : doubt(answer, tone);
          if (!why) return answer;
          asked = true;
          await hear([{ text: why, check: true }], answer);
          if (!this.waiting.length) continue;
          answer = undefined;
        }
        asked = false;
        tone = this.waiting.map((remark) => remark.tone).findLast(Boolean) ?? '';
        // More can be said while these are put in.
        while (this.waiting.length) { await hear(this.waiting.splice(0), answer); answer = undefined; }
      }
    } finally { this.open = false; }
  }
}

// What people say when something is not as WormDive told it, when they want the running work different, and when they only talk.
const LIKE = {
  wrong: ['no you didn’t', 'that did not work', 'you are not doing it', 'nothing happened', 'that is not what I asked for', 'that’s the wrong one', 'wrong tab', 'it is still not open', 'you didn’t click it', 'you only say that you did it', 'you are not actually playing',
    'it didn’t send', 'the file is not there', 'you missed some of it', 'why are you not moving', 'why did you stop', 'you never pressed save', 'I don’t see it', 'it is not finished yet', 'you forgot the last part', 'why is nothing happening', 'that is the wrong window', 'it’s still the old one', 'you didn’t do anything'],
  change: ['always take the closest first', 'you have to press that again', 'do it faster', 'use the other one instead', 'don’t touch the sidebar', 'you need to scroll down more', 'keep going', 'slow down a bit', 'stay on the left side', 'go back and try again', 'make it bigger', 'skip the first one',
    'you gotta hit the start button', 'try to hit every one', 'look up and search for it', 'put it below the title', 'stop doing that', 'only use the blue ones', 'write it shorter', 'why do you keep clicking the same spot', 'you should wait until it loads', 'move further over', 'avoid the red ones', 'never go over the line'],
  talk: ['that looks good', 'thank you', 'nice work', 'perfect', 'how long will it take', 'what are you doing', 'I like this song', 'is that hard for you', 'how does that work', 'I am just watching', 'that was close', 'do you understand', 'what is the score', 'good job so far', 'are you sure', 'can you hear me', 'wow that is fast', 'never mind', 'I see', 'what color are they'],
};
const DENIED = /\b(?:you|it|that|this|there|nothing|they|he|she)(?:.re| are| is|.s| was| were)? ?(?:(?:still|just|only|even|actually|really) )*(?:didn.?t|did not|don.?t|do not|doesn.?t|does not|isn.?t|is not|aren.?t|wasn.?t|weren.?t|haven.?t|have not|hasn.?t|has not|never|not)\b(?! (?:have|need|want) to| gotta| want)|\bwrong (?:one|\w+)\b|\bnot (?:that|this|the right) ?one\b/i;
const ORDERS = /\b(?:you|you.ve|you.re) (?:(?:just|really|also|still|then) )*(?:have to|got to|gotta|need to|should|must|gonna|going to|supposed to|better)\b|^(?:(?:no|nope|yeah|okay|ok|and|but|so|well|uh|um|please|also|now|just|like|come on|remember)[\s,.]+)*(?:do not|don.?t|always|never|keep|try|stop|use|go|hit|press|click|move|make|put|take|look|wait|turn|add|remove|change|skip|start|again|only|instead)\b/i;
// A wish, a thought, or something about the speaker is no judgement about the work.
const ABOUT_ME = /^(?:(?:no|yeah|well|okay|so|and|but|uh|um|oh)[\s,.]+)*i(?:.m| am| was| have| had|.ve| like| love)\b/i;
const same = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// How words about work go that runs or was just done: 'wrong' (it is not so, or did not work), 'change' (do it another way), 'again' (asked for
// before), or '' for talk. earlier: what the user asked for just before.
function toneOf(text, earlier = []) {
  const said = String(text ?? '').trim();
  if (!said) return '';
  const sense = theSense(), close = (a, b) => sense ? closenessOf(meant(a), meant(b)) : 0;
  if (said.split(/\s+/).length > 2 && earlier.some((one) => same(one) === same(said) || said.split(/\s+/).length > 3 && close(one, said) > 0.95)) return 'again';
  const parts = said.split(/(?<=[.!?…])\s+/).slice(-6), best = { wrong: 0, change: 0, talk: 0 };
  for (const part of parts) for (const kind of Object.keys(LIKE)) for (const one of LIKE[kind]) best[kind] = Math.max(best[kind], close(part, one));
  const orders = parts.some((part) => ORDERS.test(part));
  if (parts.some((part) => DENIED.test(part) && !ABOUT_ME.test(part) && !/^(?:what|who|when|where|how|is|are|do|does|did|can|could)\b/i.test(part)) || !orders && best.wrong > (earlier.length ? 0.78 : 0.85) && best.wrong > best.talk && best.wrong >= best.change) return 'wrong';
  if (orders || best.change > 0.72 && best.change > best.talk) return 'change';
  return '';
}

// What the AI hears with such a remark.
const TELLS = {
  wrong: 'The user says that something is not as you told them, or did not work. So whatever you said about it before counts as wrong, even if a result said that it worked. Look at what is there now, find what is missing, do it in another way than before, and say only what you then see.',
  change: 'If this is about how to do the work, carry it out now with a tool, also in what is already running. Words alone change nothing.',
  again: 'The user asked for the same before, so the last try did not do it for them. Look at what is there now, and do not go the same way again.',
};
const ONCE_MORE = {
  wrong: 'You only answered, but the user says that something is not as it should be. Check it on the screen and put it right now.',
  change: 'You only answered, and nothing has changed because of it. Do now what the user said.',
  again: 'You only answered, but the user has asked for this twice. Do it now.',
};

// “I opened it.” Finding out and trying are no claims, and who says what did not work tells the truth.
const CLAIMS = /(?:^|[.!?—–]\s+|\b(?:done|okay|ok|alright|sure|yes|right)[,.—–]? )(?:i(?:.ve| have)? (?:now |just |also )?(?!(?:look|check|tri|search|notic|want|need|us|mention|learn|understand|found|review|explain|assum|believ|expect|misunder)\w*\b)(?:\w+ed|put|sent|set|hit|shut|made|wrote|drew|took|began|cut|got|did|ran)\b|(?:it|that|the \w+|everything)(?:.s| is| are) (?:now )?(?:done|open|running|playing|sent|saved|closed|finished|ready|on|off)\b)/i;
const HONEST = /\b(?:but|not|couldn.?t|can.?t|didn.?t|don.?t|isn.?t|won.?t|haven.?t|hasn.?t|fail\w*|unable|unfortunately|without success|before|earlier|last time|already)\b|n['’]t\b/i;
const claims = (answer) => CLAIMS.test(answer ?? '') && !HONEST.test(answer);

// What is wrong with the last answer of the AI, as the next words to it, or ''. did: the steps carried out since the remark, and in the whole task.
function doubtIn(answer, tone, { since, ever, trouble = '' }) {
  if (!answer || /\?\s*$|NOT_FOR_ME/.test(answer)) return '';
  const rest = ' If there is really nothing to do, give your answer again.';
  if (trouble && claims(answer)) return 'Your answer says that it worked, but your last step did not: ' + trouble.slice(0, 300) + '\nFinish it, or say what did not work.';
  if (!ever && claims(answer)) return 'Your answer says that something was done, but you have not done anything for this request. Do it now, or say how it really is.' + rest;
  return tone && !since ? ONCE_MORE[tone] + rest : '';
}

module.exports = { Remarks, toneOf, doubtIn, claims, TELLS };
