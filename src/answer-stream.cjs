// Reads an answer while the model is still writing it, so the first steps of a plan can start before the last ones are known.
const { desktopTools } = require('./protocol.cjs');

const STEP = desktopTools.run_plan.schema.shape.steps.element, MOST = 20;

async function* events(body) {
  const decoder = new TextDecoder();
  let rest = '';
  const read = (block) => {
    const data = block.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
    if (!data) return null;
    if (data === '[DONE]') return { done: true };
    try { return { value: JSON.parse(data) }; } catch { return null; }
  };
  for await (const chunk of body) {
    rest += decoder.decode(chunk, { stream: true });
    const blocks = rest.split(/\r?\n\r?\n/);
    rest = blocks.pop();
    for (const block of blocks) { const event = read(block); if (event) yield event; }
  }
  const last = read(rest + decoder.decode());
  if (last) yield last;
}

const STATUS = { overloaded_error: 529, api_error: 500, server_error: 500, timeout_error: 504, rate_limit_error: 429, rate_limit_exceeded: 429, authentication_error: 401 };
const failed = (error) => ({ status: Number(error?.status) || (typeof error?.code === 'number' && error.code) || STATUS[error?.type] || STATUS[error?.code] || 500, payload: { error: typeof error === 'object' && error ? error : { message: String(error ?? '') } } });

// Each reader rebuilds the answer as it would have come in one piece. onCall gets the arguments of a tool so far.
const readers = {
  responses(onCall) {
    const items = [], texts = [];
    let whole;
    const tell = (index) => onCall({ index: items.slice(0, index).filter((item) => item?.type === 'function_call').length, name: items[index].name, text: texts[index], said: items.slice(0, index).flatMap((item) => item?.type === 'message' ? item.content ?? [] : []).map((part) => part.text ?? '').join('\n').trim() });
    return {
      take(event) {
        const { type, output_index: at, item } = event;
        if (type === 'error') return failed(event.error ?? event);
        if (type === 'response.failed') return failed(event.response?.error);
        if (type === 'response.output_item.added' || type === 'response.output_item.done') {
          items[at] = item;
          if (item?.type === 'function_call') { if (item.arguments) texts[at] = item.arguments; texts[at] ??= ''; tell(at); }
        } else if (type === 'response.function_call_arguments.delta' && items[at]) { texts[at] += event.delta; tell(at); }
        else if (type === 'response.completed' || type === 'response.incomplete') whole = event.response;
      },
      result: () => whole && { ...whole, output: whole.output?.length ? whole.output : items.filter(Boolean) },
    };
  },
  messages(onCall) {
    let message, ended = false;
    const texts = [];
    return {
      take(event) {
        const { type, index } = event;
        if (type === 'error') return failed(event.error);
        if (type === 'message_start') message = { ...event.message, content: [] };
        else if (!message) return;
        else if (type === 'content_block_start') { message.content[index] = { ...event.content_block }; texts[index] = ''; }
        else if (type === 'content_block_delta') {
          const block = message.content[index], { delta } = event;
          if (delta.type === 'text_delta') block.text = (block.text ?? '') + delta.text;
          else if (delta.type === 'thinking_delta') block.thinking = (block.thinking ?? '') + delta.thinking;
          else if (delta.type === 'signature_delta') block.signature = (block.signature ?? '') + delta.signature;
          else if (delta.type === 'citations_delta') (block.citations ??= []).push(delta.citation);
          else if (delta.type === 'input_json_delta') {
            texts[index] += delta.partial_json;
            const before = message.content.slice(0, index);
            if (block.type === 'tool_use') onCall({ index: before.filter((entry) => entry.type === 'tool_use').length, name: block.name, text: texts[index], said: before.filter((entry) => entry.type === 'text').map((entry) => entry.text).join('\n').trim() });
          }
        } else if (type === 'content_block_stop' && texts[index]) {
          // What cannot be read goes back to the model as it came.
          try { message.content[index].input = JSON.parse(texts[index]); } catch { message.content[index].input = { INVALID_JSON: texts[index] }; }
        } else if (type === 'message_delta') { Object.assign(message, event.delta); message.usage = { ...message.usage, ...event.usage }; }
        else if (type === 'message_stop') ended = true;
      },
      result: () => ended && message,
    };
  },
  chat(onCall) {
    const message = { role: 'assistant', content: null }, calls = [];
    let usage, finish, ended = false;
    return {
      take(event) {
        if (event.error) return failed(event.error);
        usage = event.usage ?? usage;
        const choice = event.choices?.[0];
        if (!choice) return;
        finish = choice.finish_reason ?? finish;
        const { content, reasoning_content: thought, reasoning_details: details, tool_calls: parts } = choice.delta ?? choice.message ?? {};
        if (typeof content === 'string') message.content = (message.content ?? '') + content;
        if (typeof thought === 'string') message.reasoning_content = (message.reasoning_content ?? '') + thought;
        for (const detail of details ?? []) {
          const last = message.reasoning_details?.at(-1), field = ['text', 'summary'].find((name) => typeof detail[name] === 'string');
          if (field && last && last.type === detail.type && last.index === detail.index && typeof last[field] === 'string') Object.assign(last, { ...detail, [field]: last[field] + detail[field], signature: detail.signature ?? last.signature });
          else (message.reasoning_details ??= []).push({ ...detail });
        }
        for (const { index, function: made, ...more } of parts ?? []) {
          // Some servers leave the number out, or use the same one for every call.
          let place = index ?? (more.id ? calls.findIndex(({ id }) => id === more.id) : calls.length - 1);
          if (place < 0 || (more.id && calls[place]?.id && calls[place].id !== more.id && made?.name)) place = calls.length;
          const call = calls[place] ??= { type: 'function', function: { name: '', arguments: '' } };
          for (const [name, value] of Object.entries(more)) if (value !== null && value !== undefined && value !== '') call[name] = value;
          if (made?.name) call.function.name = made.name;
          if (made?.arguments) call.function.arguments += typeof made.arguments === 'string' ? made.arguments : JSON.stringify(made.arguments);
          onCall({ index: place, name: call.function.name, text: call.function.arguments, said: (message.content ?? '').trim() });
        }
      },
      end() { ended = true; },
      result: () => (finish || ended) && { choices: [{ message: { ...message, ...(calls.length && { tool_calls: calls.filter(Boolean) }) }, finish_reason: finish }], usage },
    };
  },
};

// The answer as one piece, or the error that came in the middle of it. Null when it broke off.
async function readAnswer(format, body, onCall) {
  const reader = readers[format](onCall);
  for await (const { value, done } of events(body)) {
    if (done) { reader.end?.(); break; }
    const error = reader.take(value);
    if (error) return error;
  }
  const payload = reader.result();
  return payload ? { status: 200, payload } : null;
}

// Whether a step is done differently depending on what follows it.
const needsNext = ({ do: kind, change }) => kind === 'open_app' || (kind === 'window' && change === 'close');

// The steps of a plan whose text is still arriving.
class PlanFeed {
  constructor() {
    this.steps = [];
    this.taken = 0;
    this.text = '';
    this.at = 0;
    this.depth = 0;
    this.quoted = this.inside = this.complete = false;
    this.problem = '';
    this.whole = new Promise((resolve) => { this.settle = resolve; });
    this.wake = () => {};
  }

  // text: everything that has arrived so far.
  push(text) {
    this.text = text;
    for (; this.at < text.length && !this.complete; this.at++) {
      const char = text[this.at];
      if (this.quoted) {
        // An escape that is cut in half is read when the rest is there.
        if (char === '\\') { if (this.at + 1 >= text.length) break; this.at++; }
        else if (char === '"') { this.quoted = false; if (this.depth === 1) this.word = text.slice(this.from + 1, this.at); }
      } else if (char === '"') { this.quoted = true; this.from = this.at; }
      else if (char === ':' && this.depth === 1) this.key = this.word;
      else if (char === '{' || char === '[') {
        this.depth++;
        if (char === '[' && this.depth === 2 && this.key === 'steps') this.inside = true;
        if (char === '{' && this.depth === 3 && this.inside) this.start = this.at;
      } else if (char === '}' || char === ']') {
        this.depth--;
        if (char === '}' && this.depth === 2 && this.inside) this.add(text.slice(this.start, this.at + 1));
        if (char === ']' && this.depth === 1 && this.inside) this.complete = true;
      }
    }
    this.wake();
  }

  add(text) {
    this.start = undefined;
    if (this.problem) return;
    let step;
    try { step = STEP.safeParse(JSON.parse(text)); } catch (error) { step = { error }; }
    if (step.success && this.steps.length < MOST) return this.steps.push(step.data);
    this.problem = step.success ? 'A plan has at most ' + MOST + ' steps.' : 'It is not valid, so it did not run. ' + step.error.message.slice(0, 300);
    this.complete = true;
  }

  // All is there. args: the whole call, or null when the answer broke off.
  close(args) {
    this.complete = true;
    this.settle(args);
    this.wake();
  }

  // What the step after the last complete one is, as soon as that is certain.
  peek() {
    if (this.start === undefined) return null;
    const part = this.text.slice(this.start), kind = /"do"\s*:\s*"(\w+)"/.exec(part)?.[1], target = /"target"\s*:/.test(part);
    return kind && (kind !== 'type' || target || /"text"\s*:/.test(part)) ? { do: kind, ...(target && { target: '…' }) } : null;
  }

  // The steps that can start now. have: how many are waiting already. Nothing means that no more will come.
  async take(have, signals) {
    const signal = AbortSignal.any(signals.filter(Boolean));
    for (;;) {
      signal.throwIfAborted();
      const waiting = this.steps.length - this.taken, total = have + waiting, last = this.steps.at(-1);
      if (this.complete || total > 1 || (total === 1 && (!needsNext(last) || this.peek()))) {
        const ready = this.steps.slice(this.taken);
        this.taken = this.steps.length;
        return ready;
      }
      await new Promise((resolve) => {
        const done = () => { signal.removeEventListener('abort', done); resolve(); };
        this.wake = done;
        signal.addEventListener('abort', done, { once: true });
      });
    }
  }
}

// Starts a plan while it is still being written. perform runs one tool, as for a finished answer.
class EarlyPlan {
  constructor(perform, onStart) {
    this.perform = perform;
    this.onStart = onStart;
  }

  get started() { return !!this.outcome; }

  // Only the first tool of an answer, so nothing runs out of order.
  take({ index, name, text, said }) {
    if (index || name !== 'run_plan') return;
    this.feed ??= new PlanFeed();
    this.feed.push(text);
    if (this.outcome || !this.feed.steps.length) return;
    this.onStart?.(said);
    const [first] = this.feed.steps;
    this.outcome = this.perform(name, () => ({ steps: [first] }), this.feed);
    // Whoever waits for it gets the error. Until then it must not count as unhandled.
    this.outcome.catch(() => {});
  }

  finish(args) {
    this.feed?.close(args);
    return this.outcome;
  }
}

// For a program that passes on the events of its own requests to Claude.
const followMessages = (onCall) => readers.messages(onCall).take;

module.exports = { followMessages, readAnswer, PlanFeed, EarlyPlan };
