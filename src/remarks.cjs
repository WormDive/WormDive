// What the user says while the AI works, for a conversation that WormDive keeps itself. The AI hears it as the next message, so it still
// knows everything it has seen and done. Work under way stops at once.
class Remarks {
  constructor() {
    this.said = [];
    this.waiting = [];
    this.open = false;
  }

  // False when no conversation is running that could take it.
  add(remark) {
    if (!this.open) return false;
    this.said.push(remark.text);
    this.waiting.push(remark);
    this.stop?.abort();
    return true;
  }

  // work(signal): goes on with the conversation until its answer. hear(remarks, answer): puts them into it. answer: what the AI had just said at its end.
  async follow(signal, work, hear) {
    this.open = true;
    try {
      for (;;) {
        this.stop = new AbortController();
        let answer;
        try { answer = await work(AbortSignal.any([signal, this.stop.signal])); }
        catch (error) { if (signal.aborted || !this.waiting.length) throw error; }
        if (!this.waiting.length) return answer;
        // More can be said while these are put in.
        while (this.waiting.length) { await hear(this.waiting.splice(0), answer); answer = undefined; }
      }
    } finally { this.open = false; }
  }
}

module.exports = { Remarks };
