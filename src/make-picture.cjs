const fs = require('node:fs/promises');
const path = require('node:path');
const { NONE, Ways } = require('./ways.cjs');
const { whatHappened } = require('./pc.cjs');

// A finished picture from words, made by an AI that can do that. What the user wants drawn or painted is still done by hand in a paint program.
const NOUN = String.raw`(?:pictures?|pics?|images?|photos?|photographs?|logos?|wallpapers?|backgrounds?|posters?|icons?|banners?|avatars?|stickers?|thumbnails?|flyers?|memes?|mascots?|emblems?|renderings?|album covers?|book covers?|cover art)`;
const OPEN = String.raw`(?:illustrations?|artworks?|art|portraits?|cartoons?|caricatures?|comics?|scenes?|graphics?|visuals?)`;
// Words before the noun: "a really cool blue". A word that starts another thing, such as "a folder for my pictures", ends it.
const LOOK = String.raw`(?:(?!(?:of|for|in|on|with|from|to|and|or|about|folder|copy|list|backup|album|report|documents?|files?|pages?|websites?|apps?|code|scripts?|programs?|tables?|slides?|texts?|prompts?|captions?|descriptions?|shortcuts?|new tab)\b)[\p{L}\p{N}’'-]+,? ){0,6}?`;
const SOME = String.raw`(?:(?:me|us|my \w+) )?(?:(?:a|an|another|one|some|two|three|four)(?: (?:new|more))? )?`;
const TOPIC = String.raw`(?:\s+(?=(?:of|for|with|where|showing|that|in|about|based|as|depicting|featuring|like)\b)(?<topic>.+)|\s*[:,–-]\s*(?<list>.+))?`;
const MAKES = String.raw`(?:generate|create|make|design|produce|render|build|cook up|whip up|come up with|have (?:the )?ai (?:make|create|generate))`;
const rule = (source) => new RegExp('^' + source + String.raw`[\s.!?]*$`, 'iu');
const CLEAR = [rule(MAKES + ' ' + SOME + LOOK + NOUN + TOPIC), rule('(?:generate|render) ' + SOME + LOOK + String.raw`(?:${OPEN}|paintings?|drawings?|sketch(?:es)?)` + TOPIC), rule(String.raw`(?:${MAKES}|i (?:want|need)|i.?d like|give) ` + SOME + LOOK + String.raw`ai[ -](?:generated |made )?(?:${NOUN}|${OPEN})` + TOPIC)];
const UNCLEAR = [rule(MAKES + ' ' + SOME + LOOK + OPEN + TOPIC), rule(String.raw`(?:do|put together|give|i (?:want|need|could use)|i.?d (?:like|love)) ` + SOME + LOOK + String.raw`(?:${NOUN}|${OPEN}) (?<topic>(?:of|with|where|showing) (?!(?:my|the|this|that|our|your)\b).+)`)];
const BY_HAND = /\b(?:draw|paint|sketch|doodle|by hand|yourself|with the mouse|in (?:ms |microsoft )?paint)\b/i;
// A picture of what is on the screen is a screenshot, and one that goes somewhere else is more than one step.
const ELSE = /\b(?:my|the|this|that|current|whole|entire) (?:\w+ )?(?:screen|desktop|monitor|display|window|web ?page|page|tab)\b|\bscreen ?shots?\b|\b(?:and|then) (?:then )?(?:save|send|put|post|set|open|email|mail|upload|share|print|add|insert|use|copy|paste|tell|write|play)\b|\bon (?:my|the) desktop\b|\b(?:from|out of) (?:my|the|a) (?:folder|file|video|pdf)\b/i;
const EDIT = /^(?:turn|make|edit|change|remove|erase|get rid of|take (?:out|away)|replace|swap|recolou?r|colou?ri[sz]e|restyle|restore|retouch|enhance|upscale|extend|expand|blur|sharpen|brighten|darken|clean up|fix|put|add|give)\b/i;
const NOT_EDIT = /\?\s*$|\b(?:folder|file name|copy of|smaller file|document|email|mail|message|chat|discord|word|excel|slides?|calendar|website|desktop|clipboard|text from|list|table|note)\b/i;
// Without something to show, this asks whether it is possible at all.
const BARE = /^\w+ (?:me )?(?:pictures|pics|images|photos|logos|art|icons|graphics|wallpapers|posters|memes)[\s.!?]*$/i;
// Said about a picture from a moment ago, and not about the volume or a window.
const ABOUT_IT = /\b(?:it|this|that|them|these|him|her|the (?:\w+ )?(?:picture|image|photo|logo|wallpaper|poster|background|foreground|sky|colou?rs?))\b/i, NOT_IT = /\b(?:on|off|up|down|louder|quieter|full ?screen|bigger window|again later)[\s.!]*$/i;
// Work in an app or on a site that is named is done there.
const PLACE = /\b(?:in|with|using|on|into|inside) (?:the |my |adobe |microsoft |ms |google )?(?<place>[\p{L}\p{N}][\p{L}\p{N} .+-]{1,28}?)(?: app| website)?[\s.!?]*$/iu, SITES = /^(?:canva|figma|photoshop|illustrator|express|blender|gimp|krita|inkscape|affinity.*|word|powerpoint|excel|discord|docs|slides|photopea|pixlr)$/i;
const POLITE = /^(?:(?:um+|uh+|oh|yeah|yes|so|okay|ok|hey|hi|yo|well|now|then|and|also|please|just|(?:can|could|would|will) you(?: please)?|i want you to|i.?d like you to|i need you to|go ahead and|let.?s|try to)[\s,.!]+)+/i;
const WITH = /[\s,]*\b(?:using|with|by|in|via|through|on) (?:the |my |your )?(?<name>[\p{L}\p{N}][\p{L}\p{N} .+-]{1,28}?)(?:[’']s (?:ai|image \w+))?(?: (?:app|api|key|ai))*[\s.!?]*$/iu;

// What a request wants: null when it is not about making a picture, else { sure, edit, name: what it should be made with }.
// pictures: some are attached to this request. recent: some were attached or made a moment ago.
// named(words): whether that is an AI and not a part of the picture. installed(words): whether it is another app.
function wants(text, { pictures = false, recent = false, named = () => false, installed = () => false } = {}) {
  let said = String(text).trim().replace(POLITE, '');
  if (!said || said.length > 4000 || ELSE.test(said)) return null;
  const how = WITH.exec(said), name = how && named(how.groups.name) ? how.groups.name.trim() : '';
  if (name) said = said.slice(0, how.index);
  if (BY_HAND.test(said) || BARE.test(said)) return null;
  const place = !name && PLACE.exec(said)?.groups.place;
  if (place && (SITES.test(place) || /^\p{Lu}/u.test(place) && installed(place))) return null;
  const more = name && { name };
  if ((pictures || recent && ABOUT_IT.test(said) && !NOT_IT.test(said)) && EDIT.test(said) && !NOT_EDIT.test(said)) return { sure: true, edit: true, ...more };
  if (CLEAR.some((pattern) => pattern.test(said))) return { sure: true, edit: (pictures || recent) && /\b(?:this|that|these|it|them)\b/i.test(said), ...more };
  if (UNCLEAR.some((pattern) => pattern.test(said))) return { sure: !!name, edit: false, ...more };
  return null;
}

const typeOf = (data) => data.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ? 'png' : data[0] === 0xff && data[1] === 0xd8 ? 'jpg' : data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : /^GIF8/.test(data.toString('latin1', 0, 4)) ? 'gif' : null;
const versionOf = (name) => Number(/\d+(?:\.\d+)?/.exec(name)?.[0] ?? 0);
const best = (names, liked) => names.sort((a, b) => versionOf(b) - versionOf(a) || liked.test(b) - liked.test(a) || a.length - b.length)[0];

// The newest model that the key can use is looked up, so that a new one needs no new version of WormDive.
const APIS = {
  async openai({ base, key }, { prompt, pictures }, get) {
    const headers = { authorization: 'Bearer ' + key };
    const { data = [] } = await get(base + '/models', { headers }), model = best(data.map(({ id }) => id).filter((id) => /^gpt-image-\d[\d.]*(?:-[a-z]+)?$/.test(id)), /flare/);
    if (!model) throw new Error('Your OpenAI key has no model that makes pictures. OpenAI may want you to verify your organization first.');
    let body;
    if (pictures.length) {
      body = new FormData();
      body.set('model', model); body.set('prompt', prompt);
      pictures.forEach(({ image, mime }, index) => body.append('image[]', new Blob([Buffer.from(image, 'base64')], { type: mime }), 'picture-' + index + (mime === 'image/png' ? '.png' : '.jpg')));
    } else body = JSON.stringify({ model, prompt });
    const answer = await get(base + '/images/' + (pictures.length ? 'edits' : 'generations'), { method: 'POST', body, headers: { ...headers, ...(typeof body === 'string' && { 'content-type': 'application/json' }) } });
    return { data: answer.data?.[0]?.b64_json };
  },
  async google({ base, key }, { prompt, pictures }, get) {
    const root = base.replace(/\/openai\/?$/, ''), headers = { 'x-goog-api-key': key, 'content-type': 'application/json' };
    const { models = [] } = await get(root + '/models?pageSize=1000', { headers });
    const able = models.filter(({ name, supportedGenerationMethods = [] }) => /(?:image|banana)/.test(name) && supportedGenerationMethods.includes('generateContent')).map(({ name }) => name.replace(/^models\//, ''));
    const model = best(able.filter((name) => !/preview|exp/.test(name)), /flash|banana/) ?? best(able, /flash|banana/);
    if (!model) throw new Error('Your Google key has no model that makes pictures.');
    const answer = await get(root + '/models/' + model + ':generateContent', { method: 'POST', headers, body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }, ...pictures.map(({ image, mime }) => ({ inlineData: { mimeType: mime, data: image } }))] }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
    }) });
    const parts = answer.candidates?.[0]?.content?.parts ?? [];
    return { data: parts.find(({ inlineData }) => inlineData?.data)?.inlineData.data, text: parts.map(({ text }) => text).filter(Boolean).join(' ') || (answer.promptFeedback?.blockReason && 'Google did not make this picture. Its reason: ' + answer.promptFeedback.blockReason) };
  },
};
// AI apps that make pictures in their own window. Only those on this PC are offered.
const APPS = /^(?:chatgpt|gemini|microsoft copilot|copilot|grok|adobe firefly|midjourney|krea)\b/i;
const PAINT = { id: 'paint' };

const PICTURES = /\b(?:pictures?|images?|photos?|logos?|wallpapers?|illustrations?|art)\b/i;
// "Use ChatGPT for pictures from now on" is a choice kept here, not a wish about how WormDive talks.
const pictureChoice = (text) => Ways.talk(text) && PICTURES.test(text);

class PictureMaker {
  // codex(): the program settings when Codex is on this PC, else null. draws(options, task): asks it for a picture.
  // keys(): [{ id: 'openai' | 'google', label, base, key }]. apps(): installed apps. paint(): the paint program for drawing by hand, or null.
  constructor({ ways, codex, draws, keys, apps, paint, folder, copy, open, fetcher = fetch, now = Date.now }) {
    Object.assign(this, { ways, codex, draws, keys, apps, paint, folder, copy, open, fetcher, now });
    this.last = null;
  }

  // Everything that can make a picture here, the best way first.
  async able() {
    const [codex, keys, apps, paint] = await Promise.all([this.codex(), this.keys(), this.apps().catch(() => []), this.paint().catch(() => null)]);
    return [
      ...(codex ? [{ id: 'codex', label: 'ChatGPT', names: ['Codex', 'GPT', 'my ChatGPT plan', 'ChatGPT plan', 'OpenAI', 'AI', 'an AI'], options: codex }] : []),
      ...keys.map((key) => ({ id: key.id, label: key.label + ' key', names: [key.label, key.label + ' API key', 'API key', 'the API', 'API', ...(key.id === 'google' ? ['Google', 'Gemini', 'nano banana'] : ['GPT', 'ChatGPT'])], costs: true, options: key })),
      ...apps.filter((name) => APPS.test(name)).map((name) => ({ id: 'app: ' + name, label: name + ' app', names: [name, 'the ' + name + ' app'], app: name })),
      ...(paint ? [{ ...PAINT, label: paint, names: ['by hand', 'the mouse', 'Paint'], app: paint, asks: 'Draw it in ' + paint }] : []),
    ];
  }

  // Whether the words after "with" name something that makes pictures.
  static names(ways) {
    const plain = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    return (said) => ways.filter(({ id }) => id !== 'paint').find(({ label, names }) => [label, ...names].some((name) => plain(name) === plain(said)))
      ?? (/^(?:chat ?gpt|gpt|open ?ai|codex|gemini|google|nano banana|copilot|grok|midjourney|dall.?e|firefly|ai|an ai)$/i.test(said) ? { missing: said } : null);
  }

  // "Use ChatGPT for pictures", "draw it in Paint instead". Right after a picture it is done again that way.
  async learn(text, options) {
    if (!Ways.talk(text)) return null;
    const recent = this.asked && this.now() - this.asked.at < 600_000 ? this.asked : null;
    const ways = await this.able(), learned = this.ways.learn(text, { picture: { said: PICTURES, ways } }, recent && 'picture');
    if (!learned) return null;
    if (learned.use && recent && !/\b(?:from now on|always|next time|for (?:pictures|images|photos|art))\b/i.test(text)) return this.make(recent.text, { ...recent.wish, way: null, sure: true }, { ...options, ways, pictures: recent.pictures });
    return { answer: learned.ask ? 'Okay, I’ll ask you how to make pictures.' : 'Okay, I’ll ' + (learned.use ? 'use ' + learned.use : 'not use ' + learned.avoid) + ' for pictures from now on.' };
  }

  // Gives { answer } when it is done, { by: 'hand' | 'app', app, note } when it goes on through a window, or null when it is something else.
  // ask(question, choices): the answer in words, or null.
  async handle(text, { pictures = [], recent = [], ask, signal, say = () => {}, desktop = true, meanwhile = false }) {
    // Most requests are about something else, so nothing is looked up for them.
    if (![true, false].some((name) => wants(text, { pictures: pictures.length > 0, recent: recent.length > 0, named: () => name }))) return null;
    const ways = await this.able(), named = PictureMaker.names(ways);
    const apps = await this.apps().catch(() => []), wish = wants(text, { pictures: pictures.length > 0, recent: recent.length > 0, named: (name) => !!named(name), installed: (name) => apps.some((app) => app.toLowerCase() === name.toLowerCase()) });
    if (!wish) return null;
    const allowed = ways.filter(({ app }) => desktop || !app);
    return this.make(text, { ...wish, way: wish.name ? named(wish.name) : null }, { ways: allowed, pictures: wish.edit ? (pictures.length ? pictures : recent) : [], ask, signal, say, meanwhile });
  }

  async make(text, wish, { ways, pictures = [], ask, signal, say = () => {}, meanwhile = false }) {
    ways ??= await this.able();
    this.asked = { text, wish, pictures, at: this.now() };
    const paint = wish.edit ? null : ways.find(({ id }) => id === 'paint'), kept = this.ways.of('picture'), avoid = kept.avoid ?? [];
    let able = ways.filter(({ id }) => id !== 'paint' && !avoid.includes(id)), way = wish.way?.missing ? null : wish.way;
    const missing = wish.way?.missing ? 'I can’t make pictures with ' + wish.way.missing + ' on this PC. ' : '';
    const byHand = () => ({ by: 'hand', app: paint.app, note: 'The user wants this picture drawn by hand in ' + paint.app + '.' });
    if (!able.length && !way) {
      if (paint && !wish.edit) return missing || wish.sure ? { ...byHand(), note: byHand().note + ' Say in your reply that no AI that makes pictures is set up here, so you drew it.' } : byHand();
      return { answer: missing + 'Nothing on this PC can do that yet. It works with Codex and your ChatGPT account, or with an OpenAI or Google key. You can add one under AI.' };
    }
    if (!way && (kept.use === 'paint' || !wish.sure) && paint) {
      // Both are good, and they end differently: one is a finished picture, the other is drawn on the screen.
      const picked = await this.ways.choose('picture', [{ ...able[0], asks: 'Make it with ' + able[0].label }, paint], 'Should I draw this in ' + paint.label + ', or make a finished picture with ' + able[0].label + '? I’ll remember it.', ask);
      if (!picked) return { answer: 'Okay, I’ll leave it.' };
      if (picked.id === 'paint') return byHand();
      way = able.find(({ id }) => id === picked.id) ?? able[0];
    }
    way ??= able.find(({ id }) => id === kept.use);
    if (way) able = [way, ...able.filter((other) => other !== way)];
    let failed = missing && Object.assign(new Error(missing.trim()), { limit: 'unavailable' });
    for (const one of able) {
      if (one.app) return { by: 'app', app: one.app, note: 'Make this picture by asking ' + one.app + ' for it in its own window: open it, start a new chat, ask for the picture in the user’s words, wait until it is finished, and save it with the app’s own download button. Do not draw it yourself.' +
        (pictures.length ? ' Attach this file first: ' + pictures.map(({ file }) => file).join('; ') + '.' : '') };
      if (one.costs && !(this.ways.of('picture').paid ?? []).includes(one.id)) {
        const yes = 'Use the ' + one.label, answer = await ask((failed ? failed.message + ' ' : '') + 'A picture with your ' + one.label + ' usually costs a few cents, which ' + one.options.label + ' charges to your account. Use it from now on?', [yes, ...(paint ? [paint.asks] : []), NONE]);
        if (paint && answer === paint.asks) return byHand();
        if (answer !== yes) return { answer: 'Okay, I’ll leave it.' };
        this.ways.keep('picture', { paid: [...this.ways.of('picture').paid ?? [], one.id] });
      }
      try {
        say('Making the picture with ' + one.label.replace(/ key$/, ''));
        const { data, text: said } = await (one.id === 'codex' ? this.draws(one.options, { prompt: text, pictures, signal }) : APIS[one.id](one.options, { prompt: text, pictures }, (url, more) => this.get(url, more, signal, one.options.key)));
        signal?.throwIfAborted();
        if (!data) return { answer: said || 'No picture came back. Try to describe it in other words.' };
        return { ...await this.save(text, Buffer.from(data.replace(/^data:[^,]*,/, ''), 'base64'), meanwhile, one, wish.edit), way: one.id };
      } catch (error) {
        signal?.throwIfAborted();
        // A limit or a missing sign-in is a reason for the next way. A refused wish is not.
        if (!error.limit) throw error;
        failed = error;
      }
    }
    if (paint) {
      const answer = await ask(failed.message + ' Should I draw it in ' + paint.label + ' instead?', [paint.asks, NONE]);
      return answer === paint.asks ? byHand() : { answer: 'Okay, I’ll leave it.' };
    }
    throw failed;
  }

  async get(url, more, signal, key) {
    const answer = await this.fetcher(url, { ...more, redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(more.method ? 300_000 : 20_000), ...(signal ? [signal] : [])]) });
    const body = await answer.json().catch(() => ({}));
    if (answer.ok) return body;
    const said = String(body.error?.message ?? 'The answer was ' + answer.status + '.').replaceAll(key, '[key]').slice(0, 300);
    throw Object.assign(new Error('The picture was not made. ' + said), { limit: [401, 402, 429].includes(answer.status) ? 'quota' : answer.status >= 500 ? 'unavailable' : undefined });
  }

  async save(text, data, meanwhile, way, edit) {
    const type = typeOf(data);
    if (!type) throw new Error('What came back is not a picture.');
    const folder = path.join(this.folder(), 'WormDive');
    await fs.mkdir(folder, { recursive: true });
    const about = /\b(?:of|for|with|showing|about)\s+(.+)$/i.exec(text)?.[1] ?? text;
    const name = about.replace(/^(?:a|an|the|my) /i, '').replace(/[^\p{L}\p{N} ,’'-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 50).trim().replace(/^./, (letter) => letter.toUpperCase()) || 'Picture';
    let file = path.join(folder, name + '.' + type);
    // "wx" never writes over another picture.
    for (let count = 2; ; count++) {
      try { await fs.writeFile(file, data, { flag: 'wx' }); break; }
      catch (error) { if (error.code !== 'EEXIST') throw error; file = path.join(folder, name + ' ' + count + '.' + type); }
    }
    // The picture is made and saved, so a busy clipboard or a missing viewer is no failure.
    const copied = await Promise.resolve().then(() => this.copy(file)).then(() => true, () => false);
    const problem = meanwhile || await this.open?.(file);
    // So that "make it blue" right after is about this picture.
    this.last = { at: this.now(), request: text, picture: { name, file, image: data.toString('base64'), mime: type === 'jpg' ? 'image/jpeg' : 'image/' + type } };
    return { file, answer: (edit ? 'Changed it' : 'Here’s your picture') + ', made with ' + way.label.replace(/ (?:key|app)$/, '') + '. It’s ' + whatHappened(!problem, copied) + 'saved in Pictures, WormDive.' };
  }

  // request: the last task. After other work, "it" is something else.
  recent(request) { return this.last && request?.endsWith(this.last.request) && this.now() - this.last.at < 600_000 ? [this.last.picture] : []; }
}

module.exports = { PictureMaker, pictureChoice, wants, APIS };
