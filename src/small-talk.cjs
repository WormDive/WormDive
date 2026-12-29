// Short things a person says around the work: when it starts, when it takes a while, and when it is done.
// They are spoken on this PC and are never part of the conversation the AI sees.
const START = {
  question: ['Let me check.', 'Hmm, let me see.', 'Good question, one sec.', 'Let me have a look.'],
  make: ['Okay, give me a moment.', 'Alright, let me put that together.', 'Sure, I’ll get started.', 'Okay, working on it.'],
  change: ['Okay, let me fix that.', 'Got it, let me try again.', 'Fair enough, one sec.', 'Alright, let me work on that.'],
  task: ['Okay, on it.', 'Sure, one sec.', 'Alright, let me do that.', 'Got it.', 'Okay, just a second.'],
};
const MIDDLE = ['Still working on it.', 'Okay, still going.', 'This one takes a bit, bear with me.', 'Hang on, I’m still on it.'];
const END = ['Done.', 'Okay, done.', 'All set.', 'Alright, done.', 'There we go.'];
// When something was silent this long, in seconds.
const WAITS = [15, 35, 60];

const last = new Map();
// Never the same words twice in a row.
function pick(list, random = Math.random) {
  const choices = list.filter((text) => text !== last.get(list));
  const text = choices[Math.floor(random() * choices.length)] ?? list[0];
  last.set(list, text);
  return text;
}

function startWords(request, after = false, random) {
  const text = request.trim().replace(/^(?:(?:um+|uh+|so|like|well|okay|ok|hey|please)[\s,.]+)+/i, '');
  const kind = /^(?:who|what|when|where|why|which|how|is|are|do|does|did|was|were)\b/i.test(text) ? 'question'
    : /\b(?:draw|paint|sketch|write|make|create|design|build|compose|plan)\b/i.test(text) ? 'make'
    : after && !/^(?:open|close|go|search|find|play|launch|start|show)\b/i.test(text) ? 'change' : 'task';
  return pick(START[kind], random);
}

// "No small talk" or "be brief" in the user's own notes turns it off.
const wanted = (wishes = '') => !/\b(?:no|without|skip|stop|don.?t|less|avoid)\b[^.\n]{0,25}\b(?:small ?talk|fillers?|chit.?chat|chatter)\b|\b(?:be|keep it|talk) (?:very )?(?:brief|terse|short|quiet)\b/i.test(wishes);

module.exports = { startWords, middleWords: (random) => pick(MIDDLE, random), endWords: (random) => pick(END, random), wanted, WAITS };
