// Names that are used in the sources and exist nowhere, such as one that was renamed in all places but one. They only fail when that line runs.
// Run with --expose-internals: the parser is the one that Node itself has.
const { readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const acorn = require('internal/deps/acorn/acorn/dist/acorn');

const PAGE = ['window', 'document', 'navigator', 'AudioContext', 'AudioWorkletNode', 'AudioWorkletProcessor', 'registerProcessor', 'sampleRate', 'currentTime', 'HTMLElement', 'Element', 'Node', 'Image', 'ImageData', 'OffscreenCanvas', 'FileReader', 'MediaStream', 'MediaRecorder', 'MediaStreamTrackProcessor', 'MediaStreamTrackGenerator', 'VideoEncoder', 'AudioEncoder', 'VideoDecoder', 'AudioDecoder', 'VideoFrame', 'AudioData', 'EncodedVideoChunk', 'EncodedAudioChunk', 'requestAnimationFrame', 'cancelAnimationFrame',
  'getComputedStyle', 'matchMedia', 'ResizeObserver', 'MutationObserver', 'IntersectionObserver', 'innerWidth', 'innerHeight', 'devicePixelRatio', 'location', 'history', 'localStorage', 'self', 'postMessage', 'createImageBitmap', 'Worker', 'Option', 'KeyboardEvent', 'MouseEvent', 'PointerEvent', 'InputEvent', 'DataTransfer', 'Path2D', 'CSS', 'confirm', 'alert', 'addEventListener', 'removeEventListener', 'dispatchEvent', 'chrome', 'NodeFilter', 'XPathResult', 'GPUBufferUsage', 'GPUMapMode', 'GPUTextureUsage', 'GPUShaderStage', 'Audio', 'onmessage', 'scrollTo', 'scrollX', 'scrollY', 'ClipboardItem', 'DOMRect', 'DOMParser', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'ShadowRoot', 'screen', 'close', 'open', 'Chart', 'SpeechSynthesisUtterance', 'getSelection'];
const KNOWN = new Set([...Object.getOwnPropertyNames(globalThis), 'require', 'module', 'exports', '__dirname', '__filename', 'arguments', 'undefined']);

function unknownIn(source, page, shared = []) {
  const declared = new Set(shared), used = new Map();
  const declare = (pattern) => { for (const name of namesOf(pattern)) declared.add(name); };
  const visit = (node, parent, key) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const one of node) visit(one, parent, key); return; }
    if (typeof node.type !== 'string') return;
    if (node.type === 'VariableDeclarator') declare(node.id);
    if (/Function/.test(node.type)) { declare(node.id); node.params.forEach(declare); }
    if (/^Class/.test(node.type)) declare(node.id);
    if (node.type === 'CatchClause') declare(node.param);
    if (/^Import.*Specifier$/.test(node.type)) declare(node.local);
    const named = (['property', 'key'].includes(key) && !parent.computed && !(parent.shorthand && key === 'value')) || ['LabeledStatement', 'BreakStatement', 'ContinueStatement', 'MetaProperty'].includes(parent?.type) && key !== 'body';
    if (node.type === 'Identifier' && !named && !(parent?.type === 'UnaryExpression' && parent.operator === 'typeof')) used.set(node.name, used.get(node.name) ?? node.loc.start.line);
    for (const [name, value] of Object.entries(node)) if (!['type', 'loc', 'start', 'end'].includes(name)) visit(value, node, name);
  };
  visit(parsed(source));
  return [...used].filter(([name]) => !declared.has(name) && !KNOWN.has(name) && !(page && PAGE.includes(name))).map(([name, line]) => name + ' in line ' + line);
}

// The scripts of a page see what the others declare outside of any function or put on the window.
const parsed = (source) => acorn.parse(source, { ecmaVersion: 'latest', sourceType: /^(?:import|export) /m.test(source) ? 'module' : 'script', locations: true, allowHashBang: true, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true });
const namesOf = (pattern) => !pattern ? [] : pattern.type === 'Identifier' ? [pattern.name] : pattern.type === 'ObjectPattern' ? pattern.properties.flatMap((one) => namesOf(one.value ?? one.argument)) : pattern.type === 'ArrayPattern' ? pattern.elements.flatMap(namesOf) : namesOf(pattern.left ?? pattern.argument);
const sharedIn = (sources) => sources.flatMap((source) => [...source.matchAll(/\bwindow\.(\w+) (?:\?\?)?= /g)].map(([, name]) => name).concat(parsed(source).body.flatMap((one) => one.declarations ? one.declarations.flatMap(({ id }) => namesOf(id)) : namesOf(one.id))));

const root = join(__dirname, '..', '..'), found = [];
for (const [folder, page] of [['src', false], ['src/ui', true], ['extension', true]]) {
  const files = readdirSync(join(root, folder)).filter((name) => /\.c?js$/.test(name)).map((name) => ({ name, source: readFileSync(join(root, folder, name), 'utf8') }));
  const shared = page ? sharedIn(files.map(({ source }) => source)) : [];
  for (const { name, source } of files) for (const one of unknownIn(source, page, shared)) found.push(folder + '/' + name + ': ' + one);
}
console.log(JSON.stringify({ found, works: unknownIn('const a = 1; function b() { oldName(a); }', false) }));
