// Tells a window only what is new since the last time. The preload puts it together again, so each page still gets the whole state.
// messages: this window shows the chat. The others do not get it.
class Feed {
  // send(news): returns false when the window cannot take anything yet.
  constructor(send, { messages = false } = {}) {
    this.send = send;
    this.messages = messages;
    this.reset();
  }

  // A page that was loaded again knows nothing.
  reset() {
    this.told = null;
    this.said = [];
  }

  tell({ messages = [], ...state }) {
    const told = new Map(Object.entries(state).map(([name, value]) => [name, JSON.stringify(value)])), news = {};
    for (const [name, text] of told) if (!this.told || !this.told.has(name) || this.told.get(name) !== text) news[name] = state[name];
    const chat = this.messages ? this.chat(messages) : null;
    if (chat) news.messages = chat;
    if (!Object.keys(news).length) return true;
    if (this.send({ whole: !this.told, news }) === false) return false;
    // Names that are gone for a moment, such as those of an optional part, are told again when they come back.
    this.told = told;
    if (this.messages) this.said = messages;
    return true;
  }

  // Only new messages are added at the end, and old ones leave at the beginning. Anything else is told as a whole.
  chat(now) {
    const before = this.said;
    if (now === before && this.told) return null;
    const start = now.length ? before.indexOf(now[0]) : -1, kept = start < 0 ? [] : before.slice(start);
    const same = kept.every((entry, index) => entry === now[index]);
    const drop = same ? before.length - kept.length : before.length, add = now.slice(same ? kept.length : 0);
    return drop || add.length || !this.told ? { drop: this.told ? drop : null, add: add.map(({ role, text }) => ({ role, text })) } : null;
  }
}

module.exports = { Feed };
