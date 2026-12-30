// Connects WormDive on this PC with the pages of this browser. The browser starts WormDive's helper for it, and no other program or website can use this.
const HOST = 'com.wormdive.browser', LONG = 15_000;
let port = null, linked = false, problem = '', paused = false;

const delay = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const ready = chrome.storage.local.get('paused').then((kept) => { paused = !!kept.paused; });

function sign() {
  chrome.action.setBadgeText({ text: paused ? 'off' : '' });
  chrome.action.setTitle({ title: paused ? 'WormDive is off in this browser' : linked ? 'WormDive is connected' : 'WormDive is not connected' });
}

async function connect() {
  await ready;
  if (port || paused) return sign();
  const mine = port = chrome.runtime.connectNative(HOST);
  mine.onMessage.addListener((message) => { if (port === mine) take(message, mine); });
  mine.onDisconnect.addListener(() => {
    // Reading it keeps the browser from noting it as an error.
    const text = chrome.runtime.lastError?.message ?? '';
    if (port !== mine) return;
    port = null; linked = false; problem = text;
    sign();
  });
}

// The first name that is not just what every such browser calls itself
function browserName() {
  const names = (navigator.userAgentData?.brands ?? []).map(({ brand }) => brand).filter((brand) => !/not.?a.?brand|^chromium$/i.test(brand.replace(/[^\w ]/g, '')) && /^[\w .]+$/.test(brand));
  return names[0] ?? 'Chromium';
}

async function take(message, from) {
  if (message.linked !== undefined) {
    linked = message.linked;
    if (linked) from.postMessage({ hello: { name: browserName(), version: chrome.runtime.getManifest().version } });
    return sign();
  }
  // WormDive has put a newer version into the folder of this extension.
  if (message.reload) return chrome.runtime.reload();
  const { id, what, input } = message;
  if (typeof id !== 'number' || !Object.hasOwn(work, what)) return;
  try { from.postMessage({ id, value: await work[what](input ?? {}) ?? null }); } catch (error) { from.postMessage({ id, error: String(error?.message ?? error).slice(0, 600) }); }
}

const about = ({ id, title = '', url = '', active, windowId, audible, mutedInfo, incognito }) => ({ id, title: title.slice(0, 160), url: url.slice(0, 600), active, window: windowId, ...(audible && { sound: true }), ...(mutedInfo?.muted && { muted: true }), ...(incognito && { private: true }) });

async function tabOf(id) {
  if (id !== undefined) return chrome.tabs.get(id).catch(() => { throw new Error('That tab is closed. List the tabs again.'); });
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab ?? (await chrome.tabs.query({ active: true }))[0] ?? (() => { throw new Error('No tab is open.'); })();
}

const late = (work) => Promise.race([work, delay(LONG).then(() => { throw new Error('The page does not answer. It may show a question of its own, such as “Leave this page?”.'); })]);

// Runs something in a page, in one frame of it or in all
async function inPage(tab, what, input, frame) {
  const url = tab.url || tab.pendingUrl || '';
  if (!/^https?:/.test(url)) throw new Error('Browsers keep extensions away from this page (' + (url.split(/[?#]/)[0].slice(0, 80) || 'empty tab') + '). Open a website, or use run_plan.');
  const target = { tabId: tab.id, ...(frame === undefined ? { allFrames: true } : { frameIds: [frame] }) };
  try {
    await late(chrome.scripting.executeScript({ target, files: ['page.js'] }));
    return (await late(chrome.scripting.executeScript({ target, func: (name, value) => globalThis.wormdivePage?.run(name, value), args: [what, input ?? {}] }))).filter(({ result }) => result);
  } catch (error) {
    if (/cannot be scripted|cannot access|policy|permission/i.test(error.message)) throw new Error('The browser or its owner does not let extensions use this page. Use run_plan for it.');
    throw error;
  }
}

async function one(tab, what, input, frame = 0) {
  const [done] = await inPage(tab, what, input, frame);
  if (!done) throw new Error('The page is still loading. Try again.');
  if (done.result.error) throw new Error(done.result.error);
  return done.result.value;
}

// "bk12" is on the page itself, "7.bk12" in the frame with the number 7.
const placed = (ref) => { const [, frame, own] = /^(?:(\d+)\.)?(\w+)$/.exec(ref ?? '') ?? []; return { frame: Number(frame ?? 0), ref: own }; };

// Waits until a page has loaded and stands still, but not for one that never does.
async function settle(id, most = 9000) {
  const began = Date.now();
  let last = null, still = 0;
  await delay(120);
  while (Date.now() - began < most) {
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (!tab) return;
    if (tab.status === 'complete') {
      const [now] = await inPage(tab, 'count', {}, 0).catch(() => []);
      const count = now?.result.value?.changes;
      still = count === undefined || count === last ? still + 1 : 0;
      last = count;
      if (still >= 2 || Date.now() - began > 2500) return;
    }
    await delay(130);
  }
}

// All frames as one text. Frames too small to see are left out.
async function textOf(tab, what, input) {
  const parts = await inPage(tab, what, input), sizes = new Map((await inPage(tab, 'count', {})).map(({ frameId, result }) => [frameId, result.value?.size ?? 0]));
  let found;
  const lines = parts.sort((a, b) => a.frameId - b.frameId).flatMap(({ frameId, result }) => {
    if (result.error || !result.value || frameId && sizes.get(frameId) < 9000) return [];
    if (result.value.found !== undefined) found = (found ?? 0) + result.value.found;
    const own = result.value.lines;
    return frameId && own.length ? ['(In a frame of the page)', ...own.map((line) => line.replace(/<([a-z]{2}\d+) /g, '<' + frameId + '.$1 '))] : own;
  });
  return { text: lines.join('\n'), found };
}

// The picture of the largest video that plays in the page, also while nobody sees it. Runs in the page. Browsers stop decoding a hidden
// video unless somebody takes a picture of it every few seconds.
function videoFrame() {
  const size = (video) => { const box = video.getBoundingClientRect(); return box.width * box.height; };
  const [video] = [...document.querySelectorAll('video')].filter((one) => one.readyState >= 2 && one.videoWidth && size(one) > 9000).sort((a, b) => (!b.paused - !a.paused) || size(b) - size(a));
  if (!video) return null;
  const by = Math.min(1, 1280 / video.videoWidth), canvas = Object.assign(document.createElement('canvas'), { width: Math.round(video.videoWidth * by), height: Math.round(video.videoHeight * by) });
  const brush = canvas.getContext('2d', { willReadFrequently: true }), state = { size: size(video), paused: video.paused };
  brush.drawImage(video, 0, 0, canvas.width, canvas.height);
  // A video from another site or with copy protection gives nothing.
  try {
    const points = brush.getImageData(0, 0, canvas.width, canvas.height).data;
    if (!points.some((value, i) => i % 404 < 3 && value > 12)) return { ...state, dark: true };
    const url = canvas.toDataURL('image/jpeg', 0.85);
    return { ...state, image: url.slice(url.indexOf(',') + 1) };
  } catch { return { ...state, blocked: true }; }
}

const work = {
  async tabs() { return (await chrome.tabs.query({})).map(about); },
  async read({ tab: id, find, links, offset = 0, most = 12_000 }) {
    let tab = await tabOf(id);
    if (tab.discarded) { await chrome.tabs.reload(tab.id); await settle(tab.id); tab = await tabOf(tab.id); }
    else if (tab.status !== 'complete') { await settle(tab.id); tab = await tabOf(tab.id); }
    const { text, found } = await textOf(tab, 'read', { find, links });
    let end = Math.min(text.length, offset + most);
    if (end < text.length) end = Math.max(text.lastIndexOf('\n', end), offset + 1);
    return { tab: about(tab), text: text.slice(offset, end), ...(found !== undefined && { found }), ...(end < text.length && { nextOffset: end, length: text.length }) };
  },
  async film({ tab: id }) {
    const tab = await tabOf(id);
    if (tab.discarded || tab.status !== 'complete') return { tab: about(tab) };
    const seen = (await late(chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: videoFrame }))).map(({ result }) => result).filter(Boolean);
    return { tab: about(tab), video: seen.sort((a, b) => (!b.paused - !a.paused) || b.size - a.size)[0] };
  },
  async look({ tab: id, ref }) { const place = placed(ref), tab = await tabOf(id); return { tab: tab.id, url: tab.url, ...await one(tab, 'look', { ref: place.ref }, place.frame) }; },
  // quick: more comes right after it on the same page.
  async act({ tab: id, what, ref, text, name, quick }) {
    const tab = await tabOf(id), place = placed(ref), opened = [], note = (made) => { if (made.openerTabId === tab.id) opened.push(made.id); };
    chrome.tabs.onCreated.addListener(note);
    try {
      const done = await one(tab, 'act', { what, ref: place.ref, text, name }, place.frame).catch((error) => { if (/frame .*(?:removed|was not found)|no frame|context/i.test(error.message)) return {}; throw error; });
      if (quick) await delay(40); else await settle(tab.id);
      return { ...done, tab: tab.id, ...(opened.length && { opened: opened[0] }) };
    } finally { chrome.tabs.onCreated.removeListener(note); }
  },
  // What the page shows now that it did not show before, or the start of a new page
  async news({ tab: id, from }) {
    const tab = await tabOf(id);
    if (!/^https?:/.test(tab.url ?? '')) return { tab: about(tab) };
    const moved = tab.url.split('#')[0] !== (from ?? '').split('#')[0], most = moved ? 5000 : 3000;
    const { text } = await textOf(tab, moved ? 'read' : 'news', {});
    return { tab: about(tab), moved, text: text.slice(0, most), ...(text.length > most && { more: true }) };
  },
  async wait({ tab: id, text, seconds }) {
    const until = Date.now() + seconds * 1000;
    do {
      const tab = await tabOf(id), frames = await inPage(tab, 'has', { text }).catch(() => []);
      if (frames.some(({ result }) => result.value?.has)) return { found: true };
      await delay(300);
    } while (Date.now() < until);
    return { found: false };
  },
  async open({ url, tab: id, fresh, quiet }) {
    if (!/^https?:\/\//i.test(url)) throw new Error('Only web addresses can be opened.');
    const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
    let tab;
    if (!windows.length) tab = (await chrome.windows.create({ url, focused: !quiet })).tabs[0];
    else tab = fresh ? await chrome.tabs.create({ url, active: !quiet }) : await chrome.tabs.update((await tabOf(id)).id, { url });
    await delay(150);
    await settle(tab.id, 20_000);
    return about(await tabOf(tab.id));
  },
  async go({ tab: id, where }) {
    const tab = await tabOf(id);
    if (where === 'reload') await chrome.tabs.reload(tab.id);
    // Browsers leave out pages on which nobody really clicked. The history of the page itself has them.
    else await (where === 'back' ? chrome.tabs.goBack : chrome.tabs.goForward)(tab.id).catch(() => chrome.scripting.executeScript({ target: { tabId: tab.id }, func: (by) => history.go(by), args: [where === 'back' ? -1 : 1] }));
    await settle(tab.id, 20_000);
    return about(await tabOf(tab.id));
  },
  async show({ tab: id }) {
    const tab = await chrome.tabs.update((await tabOf(id)).id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
    return about(tab);
  },
  async mute({ tab: id, on }) { return about(await chrome.tabs.update((await tabOf(id)).id, { muted: on })); },
  async close({ tabs }) { await chrome.tabs.remove(tabs); return { closed: tabs.length }; },
};

// What the small window of the extension asks for
chrome.runtime.onMessage.addListener((message, sender, answer) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup.html')) return;
  (async () => {
    await ready;
    if (message.pause !== undefined) {
      paused = message.pause;
      await chrome.storage.local.set({ paused });
      if (paused) { const old = port; port = null; linked = false; old?.disconnect(); }
    }
    if (!paused) await connect();
    sign();
    await delay(message.pause === undefined ? 0 : 400);
    answer({ linked, paused, problem, version: chrome.runtime.getManifest().version });
  })();
  return true;
});

chrome.tabs.onActivated.addListener(() => port?.postMessage({ used: true }));
// Also when the browser is left, because then it was in use until now.
chrome.windows.onFocusChanged.addListener(() => port?.postMessage({ used: true }));
chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);
// WormDive may be set up later, or its helper may have ended.
chrome.alarms.create('connect', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(connect);
connect();
