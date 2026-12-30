// Runs inside a web page, apart from the page's own scripts, and only when WormDive asks for something.
// Everything that comes from here is content of the page. WormDive never takes it for an instruction.
(() => {
  if (globalThis.wormdivePage) return;
  // Names of things start with letters of this page, so that an old name never means something on a new page.
  const letters = 'bcdfghjkmnpqrstvwxz', mark = letters[Math.random() * letters.length | 0] + letters[Math.random() * letters.length | 0];
  const known = new Map(), names = new WeakMap();
  let next = 1, changes = 0, before = new Set();
  new MutationObserver(() => { changes++; }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });

  const tidy = (text, most = 120) => { const line = String(text ?? '').replace(/\s+/g, ' ').trim(); return line.length > most ? line.slice(0, most - 1) + '…' : line; };
  const tagOf = (element) => element.localName;
  const roleOf = (element) => (element.getAttribute('role') ?? '').trim().split(' ')[0].toLowerCase();
  const refOf = (element) => {
    if (!names.has(element)) { names.set(element, mark + next); known.set(mark + next++, new WeakRef(element)); }
    return names.get(element);
  };
  const seen = (element) => element.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false;

  const ROLES = {
    button: 'button', link: 'link', checkbox: 'checkbox', switch: 'checkbox', radio: 'option', menuitemradio: 'option', option: 'option', menuitem: 'menu item', menuitemcheckbox: 'menu item', treeitem: 'option',
    tab: 'tab', textbox: 'field', searchbox: 'field', combobox: 'list', listbox: 'list', slider: 'slider', spinbutton: 'field',
  };
  const TYPES = { button: 'button', submit: 'button', reset: 'button', image: 'button', checkbox: 'checkbox', radio: 'option', range: 'slider', file: 'file', color: 'field' };

  // What can be done with an element, or null for plain content
  function kindOf(element) {
    const tag = tagOf(element), role = roleOf(element);
    if (tag === 'input') return element.type === 'hidden' ? null : TYPES[element.type] ?? 'field';
    if (tag === 'textarea') return 'field';
    if (tag === 'select') return 'list';
    if (element.isContentEditable && !element.parentElement?.isContentEditable) return 'field';
    if (Object.hasOwn(ROLES, role)) return ROLES[role];
    if (tag === 'button' || tag === 'summary') return 'button';
    if (tag === 'a' && element.hasAttribute('href')) return 'link';
    return element.hasAttribute('onclick') ? 'button' : null;
  }

  // Passwords, codes, and cards. They are neither read nor filled in.
  const SECRET = /pass(?:word|code|phrase)|\bpwd\b|\bcvv\b|\bcvc\b|security code|card ?number|one[- ]?time|\botp\b|\bpin\b|\biban\b|social security|\bssn\b/i;
  function secret(element) {
    if (!['input', 'textarea'].includes(tagOf(element))) return false;
    return element.type === 'password' || /(?:^|\s)(?:cc-|current-password|new-password|one-time-code)/.test(element.autocomplete) || SECRET.test([nameOf(element), element.name, element.id].join(' ').replace(/[_-]+/g, ' '));
  }

  // The words of a label, without the field or list that may stand in it
  const ownText = (label) => [...label.childNodes].map((node) => node.nodeType === 3 ? node.data : node.nodeType === 1 && !kindOf(node) && !SKIP.has(tagOf(node)) ? ownText(node) : '').join(' ');

  function nameOf(element) {
    const by = (element.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map((id) => element.getRootNode().getElementById?.(id)?.textContent ?? '').join(' ');
    const label = [...element.labels ?? []].map(ownText).join(' '), field = kindOf(element) === 'field' || ['select'].includes(tagOf(element));
    const inside = () => element.innerText || element.querySelector?.('img[alt]')?.alt || element.querySelector?.('svg title')?.textContent;
    return tidy([by, element.getAttribute('aria-label'), label, ['submit', 'button', 'reset'].includes(element.type) && tagOf(element) === 'input' ? element.value || element.type : '', element.getAttribute('alt'),
      field ? '' : inside(), element.getAttribute('placeholder') || element.getAttribute('data-placeholder') || element.getAttribute('aria-placeholder'), element.getAttribute('title'), element.name].find((text) => text && String(text).trim()));
  }

  function stateOf(element, kind) {
    const on = element.checked ?? (element.getAttribute('aria-checked') ?? element.getAttribute('aria-selected') ?? element.getAttribute('aria-pressed')) === 'true', parts = [];
    if (['checkbox', 'option', 'tab'].includes(kind) && on) parts.push('on');
    if (element.getAttribute('aria-expanded') === 'true') parts.push('open');
    if (element.disabled || element.getAttribute('aria-disabled') === 'true') parts.push('disabled');
    return parts.length ? ', ' + parts.join(', ') : '';
  }

  function valueOf(element, kind) {
    if (secret(element)) return element.value ? ': (filled in, hidden)' : '';
    if (tagOf(element) === 'select') return ': "' + tidy([...element.selectedOptions].map((option) => option.label).join(', '), 80) + '" of ' + element.length;
    if (kind !== 'field' && kind !== 'slider' && kind !== 'list') return '';
    const value = element.value ?? (element.isContentEditable ? element.innerText : '');
    return value ? ': "' + tidy(value, 300) + '"' : '';
  }

  const SKIP = new Set(['script', 'style', 'noscript', 'template', 'head', 'svg', 'canvas', 'iframe', 'object', 'embed', 'audio']);
  const flows = new Map();
  const inline = (element) => {
    const display = getComputedStyle(element).display;
    if (!flows.has(display)) flows.set(display, /^(?:inline|contents|ruby)/.test(display));
    return flows.get(display);
  };

  // The page from top to bottom as lines of text. What can be used stands in angle brackets with its name.
  function lines() {
    const all = [];
    let line = '';
    const end = () => { const text = line.replace(/\s+/g, ' ').trim().replace(/^[\s|]+$|(?:\s*\|)+$/g, ''); if (text && text !== '-') all.push(text); line = ''; };
    const walk = (node) => {
      if (all.length > 20_000) return;
      if (node.nodeType === 3) { line += node.data; return; }
      if (node.nodeType !== 1) return;
      const tag = tagOf(node);
      if (SKIP.has(tag) || node.getAttribute('aria-hidden') === 'true' && !node.querySelector('a[href],button,input') || !seen(node)) return;
      const cell = tag === 'td' || tag === 'th', flat = cell || inline(node), heading = /^h[1-6]$/.exec(tag), kind = kindOf(node);
      if (!flat || tag === 'br') end();
      if (heading) line += '#'.repeat(Number(tag[1])) + ' ';
      if (tag === 'li') line += '- ';
      // The field says its name itself.
      if (tag === 'label' && node.control && seen(node.control)) { if (node.contains(node.control)) for (const item of node.querySelectorAll('input,textarea,select,button,a[href]')) walk(item); }
      else if (kind) {
        const name = nameOf(node) || kind === 'link' && node.pathname && tidy(node.pathname.split('/').filter(Boolean).at(-1), 40) || '(no name)', large = !['field', 'checkbox', 'slider'].includes(kind) && tag !== 'select' && (node.innerText ?? '').length > 120;
        line += ' <' + refOf(node) + ' ' + kind + ' ' + (large ? tidy(name, 40) : name) + stateOf(node, kind) + valueOf(node, kind) + '> ';
        // A large link around a whole card keeps what is inside of it.
        if (large) { end(); children(node); }
      } else if (tag === 'img') { if (node.alt.trim() && node.width > 24) line += ' (picture: ' + tidy(node.alt) + ') '; }
      else if (tag === 'video') line += ' (video, ' + (node.paused ? 'paused' : 'playing') + (Number.isFinite(node.duration) ? ', ' + Math.round(node.currentTime) + ' of ' + Math.round(node.duration) + ' s' : '') + ') ';
      else children(node);
      if (cell) line += ' | '; else if (!flat) end();
    };
    const children = (node) => { for (const child of node.shadowRoot ? node.shadowRoot.childNodes : tagOf(node) === 'slot' && node.assignedNodes().length ? node.assignedNodes() : node.childNodes) walk(child); };
    if (document.body) children(document.body);
    end();
    return all;
  }

  function read({ find, links }) {
    if (links) {
      const seenLinks = new Set(), wanted = find?.toLowerCase();
      return { lines: [...document.links].filter((link) => seen(link) && /^https?:/.test(link.href)).map((link) => '<' + refOf(link) + ' link ' + nameOf(link) + '> ' + link.href)
        .filter((text) => { const key = text.slice(text.indexOf(' ')); return (!wanted || text.toLowerCase().includes(wanted)) && !seenLinks.has(key) && seenLinks.add(key); }) };
    }
    const all = lines();
    before = new Set(all);
    if (!find) return { lines: all };
    const words = find.toLowerCase().split(/\s+/), hit = (text) => text.toLowerCase().includes(find.toLowerCase()), some = (text) => words.every((word) => text.toLowerCase().includes(word));
    const places = all.flatMap((text, i) => hit(text) ? [i] : []), found = places.length ? places : all.flatMap((text, i) => some(text) ? [i] : []);
    const near = new Set(found.slice(0, 25).flatMap((i) => [i - 1, i, i + 1]).filter((i) => i >= 0 && i < all.length));
    return { lines: [...near].sort((a, b) => a - b).map((i) => all[i]), found: found.length };
  }

  // What is new since the page was read last
  function news() {
    const all = lines(), fresh = all.filter((text) => !before.has(text));
    before = new Set(all);
    return { lines: fresh };
  }

  function get(ref) {
    const element = known.get(ref)?.deref();
    if (!element?.isConnected) throw new Error(ref.startsWith(mark) ? '“' + ref + '” is no longer on the page. Read the page again.' : 'The page has changed since it was read. Read it again.');
    return element;
  }

  // The button that Enter presses in a form
  const sendsWith = (element) => element.form && [...element.form.elements].find((item) => (item.type === 'submit' || item.type === 'image') && !item.disabled);

  // What an element is, for the check before it is used
  function look({ ref }) {
    const element = get(ref), kind = kindOf(element) ?? 'button', send = sendsWith(element);
    return { kind, name: nameOf(element), hint: element.getAttribute('placeholder') ?? '', secret: secret(element), lines: tagOf(element) === 'textarea' || element.isContentEditable, disabled: !!element.disabled, ...(send && { sends: nameOf(send) }), text: ['field'].includes(kind) && !secret(element) ? tidy(element.value ?? element.innerText, 600) : '' };
  }

  // A short frame shows the user what is being used.
  const show = (element) => {
    element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    element.animate?.([{ outline: '3px solid #ff938b', outlineOffset: '2px' }, { outline: '3px solid transparent', outlineOffset: '2px' }], { duration: 700 });
  };
  const fire = (element, Type, name, more) => element.dispatchEvent(new Type(name, { bubbles: true, cancelable: true, composed: true, view: window, ...more }));

  function press(element, key) {
    const code = { Enter: 13, Escape: 27, Tab: 9, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Space: 32, Backspace: 8 }[key], more = { key: key === 'Space' ? ' ' : key, code: key, keyCode: code, which: code };
    const goes = fire(element, KeyboardEvent, 'keydown', more);
    if (key === 'Enter' && goes) {
      fire(element, KeyboardEvent, 'keypress', more);
      // Pages take a made-up key for text, but browsers do nothing on it by themselves.
      if (element.form && tagOf(element) === 'input') { const send = sendsWith(element); if (send) send.click(); else element.form.requestSubmit(); }
      else if (['button', 'link'].includes(kindOf(element))) element.click();
    }
    if (key === 'Space' && goes && ['button', 'checkbox'].includes(kindOf(element))) element.click();
    fire(element, KeyboardEvent, 'keyup', more);
  }

  function fill(element, text) {
    element.focus();
    if (element.isContentEditable) {
      getSelection().selectAllChildren(element);
      if (!document.execCommand(text ? 'insertText' : 'delete', false, text)) throw new Error('This field takes only real typing. Use run_plan for it.');
      return;
    }
    const proto = tagOf(element) === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    // Pages built with a framework watch the ordinary way of setting a value.
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, text);
    fire(element, InputEvent, 'input', { data: text, inputType: 'insertReplacementText' });
    fire(element, Event, 'change');
    if (text && !element.value) throw new Error('The field did not take that. A ' + element.type + ' field needs its own form, such as ' + ({ date: '2027-01-31', time: '14:30', month: '2027-01', color: '#ff0000' }[element.type] ?? 'a number') + '.');
  }

  function choose(element, wanted) {
    const plain = (text) => tidy(text, 300).toLowerCase(), options = [...element.options ?? []];
    const option = options.find((item) => plain(item.label) === plain(wanted)) ?? options.find((item) => plain(item.value) === plain(wanted)) ?? options.find((item) => plain(item.label).includes(plain(wanted)));
    if (!option) throw new Error('There is no “' + tidy(wanted, 60) + '”. ' + (options.length ? 'It has: ' + options.slice(0, 60).map((item) => tidy(item.label, 50)).join(', ') + '.' : 'Click the list first, then click what appears.'));
    element.value = option.value;
    fire(element, Event, 'input');
    fire(element, Event, 'change');
  }

  // name: what the element was called when it was checked. A page could swap it in between.
  function act({ what, ref, text, name }) {
    if (what === 'scroll') {
      if (ref) { get(ref).scrollIntoView({ block: 'center', behavior: 'instant' }); return {}; }
      const long = document.scrollingElement;
      long.scrollTo({ top: { top: 0, bottom: long.scrollHeight, up: long.scrollTop - innerHeight * 0.85 }[text] ?? long.scrollTop + innerHeight * 0.85, behavior: 'instant' });
      return { atEnd: long.scrollTop + innerHeight >= long.scrollHeight - 4 };
    }
    const element = ref ? get(ref) : document.activeElement ?? document.body;
    if (ref && nameOf(element) !== name) throw new Error('“' + tidy(name, 60) + '” changed just now. Read the page again.');
    if (element.disabled || element.getAttribute('aria-disabled') === 'true') throw new Error('“' + nameOf(element) + '” cannot be used right now.');
    if (secret(element) && ['fill', 'add'].includes(what)) throw new Error('WormDive does not fill in passwords, codes, or cards. The user does that.');
    show(element);
    if (what === 'fill') fill(element, text);
    else if (what === 'choose') choose(element, text);
    else if (what === 'press') press(element, text);
    else if (what === 'click') {
      if (kindOf(element) === 'file') throw new Error('Choosing a file needs a real click. Use run_plan for it.');
      const { left, top, width, height } = element.getBoundingClientRect(), place = { clientX: left + width / 2, clientY: top + height / 2, button: 0, detail: 1 };
      for (const type of ['over', 'enter', 'move']) { fire(element, PointerEvent, 'pointer' + type, place); fire(element, MouseEvent, 'mouse' + type, place); }
      fire(element, PointerEvent, 'pointerdown', { ...place, buttons: 1, isPrimary: true, pointerType: 'mouse' });
      if (fire(element, MouseEvent, 'mousedown', { ...place, buttons: 1 })) element.focus?.();
      fire(element, PointerEvent, 'pointerup', { ...place, isPrimary: true, pointerType: 'mouse' });
      fire(element, MouseEvent, 'mouseup', place);
      element.click();
    }
    return {};
  }

  const work = { read, news, look, act, count: () => ({ changes, size: innerWidth * innerHeight }), has: ({ text }) => ({ has: (document.body?.innerText ?? '').toLowerCase().includes(text.toLowerCase()) }) };
  globalThis.wormdivePage = { mark, run(what, input) { try { return { value: work[what](input ?? {}) }; } catch (error) { return { error: error.message }; } } };
})();
