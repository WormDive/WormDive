// "Why is it taking so long?" while a task runs. That is a question about the work and no change to it, so WormDive answers by itself
// and the AI goes on undisturbed. It is told by its meaning. When in doubt, it is for the AI.
const ASKS = [
  'why is this taking so long', 'what is taking you so long', 'this is taking forever', 'it takes ages', 'what is the holdup', 'are you still working on it', 'are you still there', 'still going', 'still busy with it',
  'how much longer will it take', 'how long will you need', 'how long until you finish', 'what are you doing right now', 'what are you up to', 'what is happening', 'is anything happening', 'are you doing anything', 'what are you waiting for',
  'is it done yet', 'is it nearly ready', 'did you get stuck', 'did you freeze', 'are you stuck', 'are you almost finished', 'almost there', 'how far are you', 'how is it going with that', 'any progress', 'any news', 'have you finished', 'why are you so slow', 'what is your status', 'where are you with this',
];
// They sound alike and are about something else, or want something changed.
const OTHER = [
  'how much longer is the movie', 'how long is the video', 'how long does the drive take', 'what is happening in this video', 'what is going on in this photo', 'what does this say', 'what is this window doing', 'is he still awake', 'are they done', 'are they ready', 'why is my computer so slow', 'what is taking up my disk space', 'is the shop still open',
  'is the download done', 'why did you do that', 'why did you click there', 'what are you talking about', 'are you sure', 'did you save it', 'did you send it', 'what did you change', 'why is it blue', 'why is it so big',
  'stop doing that', 'do it faster', 'make it simpler', 'you forgot something', 'it is still wrong', 'it is not done yet', 'that is not finished', 'you missed a spot', 'that is taking up too much space', 'go on with the next one', 'leave it like that',
];

// A thing or a name in it makes it a question about that: "Is my upload finished?", "How far is Berlin?"
const PLAIN = /\bthe (?:hold.?up|delay|status|matter|problem|progress)\b|\b(?:on|at|with) (?:it|this|that)\b(?!\s+\p{L})|\bat the moment\b/giu, THING = /\b(?:my|our|the|an?|in|on|from|about|of)\b/i, NAME = /\S\s+(?!I\b)\p{Lu}/u;
// meaning: understands words, or null. Without it, nothing is taken for such a question.
const asksProgress = (text, meaning) => !!meaning && text.trim().split(/\s+/).length <= 10 && !/\b(?:but|just|so that|instead|he|she|they|him|her|them|make|draw|use|don.?t|do not|should|try|stop|skip|open|click|add|remove|change)\b/i.test(text) && !THING.test(text.replace(PLAIN, '')) && !NAME.test(text.trim().split(/[.!?,]\s+/).at(-1)) && meaning.nearer(text, ASKS, OTHER);

const time = (seconds) => seconds < 50 ? Math.max(5, Math.round(seconds / 5) * 5) + ' seconds' : Math.round(seconds / 60) <= 1 ? 'about a minute' : 'about ' + Math.round(seconds / 60) + ' minutes';

// status: what the bar shows. seconds: how long the task has run. last: the last step that was done.
function progress({ status = '', seconds = 0, last = '', ai = 'the AI' }) {
  const thinks = !status || /^(?:thinking|working|sharing|ready)/i.test(status);
  const now = thinks ? 'I’m waiting for ' + ai + ' to say what comes next' : 'Right now: ' + status[0].toLowerCase() + status.slice(1).replace(/[.\s]+$/, '');
  return 'Still on it, for ' + time(seconds) + ' now. ' + now + '.' + (last ? ' Last step: ' + last.replace(/[.\s]+$/, '') + '.' : '');
}

module.exports = { asksProgress, progress };
