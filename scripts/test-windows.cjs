// For the desktop checks only, not part of the app: opens windows to test on. Every window is a new copy started here, working on its own files,
// so nothing the user has open is touched. State is read from Windows itself and not from WormDive.
const { spawn } = require('node:child_process');
const { writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const koffi = require('koffi');

const user32 = koffi.load('user32.dll');
const Point = koffi.struct('QaPoint', { x: 'int32', y: 'int32' });
const Rect = koffi.struct('QaRect', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
const windows = {
  setDpi: user32.func('intptr_t __stdcall SetThreadDpiAwarenessContext(intptr_t context)'),
  findChild: user32.func('uintptr_t __stdcall FindWindowExW(uintptr_t parent, uintptr_t after, str16 className, str16 title)'),
  processOf: user32.func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t window, _Out_ uint32_t *process)'),
  visible: user32.func('int __stdcall IsWindowVisible(uintptr_t window)'),
  minimized: user32.func('int __stdcall IsIconic(uintptr_t window)'),
  foreground: user32.func('uintptr_t __stdcall GetForegroundWindow()'),
  setForeground: user32.func('int __stdcall SetForegroundWindow(uintptr_t window)'),
  show: user32.func('int __stdcall ShowWindowAsync(uintptr_t window, int command)'),
  place: user32.func('int __stdcall SetWindowPos(uintptr_t window, intptr_t order, int x, int y, int width, int height, uint32_t flags)'),
  area: user32.func('int __stdcall GetWindowRect(uintptr_t window, _Out_ QaRect *area)'),
  at: user32.func('uintptr_t __stdcall WindowFromPoint(QaPoint point)'),
  top: user32.func('uintptr_t __stdcall GetAncestor(uintptr_t window, uint32_t flags)'),
  ask: user32.func('intptr_t __stdcall SendMessageW(uintptr_t window, uint32_t message, uintptr_t first, intptr_t second)'),
  read: user32.func('intptr_t __stdcall SendMessageW(uintptr_t window, uint32_t message, uintptr_t size, void *text)'),
  getCursor: user32.func('int __stdcall GetCursorPos(_Out_ QaPoint *point)'),
  setCursor: user32.func('int __stdcall SetCursorPos(int x, int y)'),
  title: user32.func('int __stdcall GetWindowTextW(uintptr_t window, _Out_ uint16_t *text, int size)'),
  mouse: user32.func('void __stdcall mouse_event(uint32_t flags, int32_t x, int32_t y, uint32_t data, uintptr_t extra)'),
  clipboardChanges: user32.func('uint32_t __stdcall GetClipboardSequenceNumber()'),
  key: user32.func('void __stdcall keybd_event(uint8_t key, uint8_t scan, uint32_t flags, uintptr_t extra)'),
};
// Work in real pixels, as WormDive does.
windows.setDpi(-4);

const processOf = (window) => { const id = [0]; windows.processOf(window, id); return id[0]; };
const topLevel = (className) => {
  const found = [];
  for (let window = 0; (window = windows.findChild(0, window, className, null));) found.push(window);
  return found;
};
const cursor = () => { const point = {}; windows.getCursor(point); return point; };
const areaOf = (window) => {
  const area = {};
  windows.area(window, area);
  return { x: area.left, y: area.top, width: area.right - area.left, height: area.bottom - area.top };
};
const foregroundProcess = () => processOf(windows.foreground());

// Real input, as from the person at the PC.
// Far enough to count as a person. Less than 4 pixels is a shaking desk.
const nudge = (far = 9) => windows.mouse(1, far, 0, 0, 0);
const press = (...keys) => { for (const key of keys) windows.key(key, 0, 0, 0); for (const key of keys.toReversed()) windows.key(key, 0, 2, 0); };
const escape = () => press(27);

// Clicks only when the given process owns what is at that point.
const ownerAt = (x, y) => processOf(windows.top(windows.at({ x, y }), 2));

function clickOn(process, x, y) {
  if (ownerAt(x, y) !== process) return false;
  windows.setCursor(x, y);
  windows.mouse(2, 0, 0, 0, 0);
  windows.mouse(4, 0, 0, 0, 0);
  return true;
}

// A press of a real mouse has a way to go and takes a moment.
async function pressAt(x, y) {
  for (let step = 8; step >= 0; step--) { windows.setCursor(x - step * 6, y - step * 3); await delay(12); }
  windows.mouse(2, 0, 0, 0, 0);
  await delay(90);
  windows.mouse(4, 0, 0, 0, 0);
}
const under = (x, y) => titleOf(windows.top(windows.at({ x, y }), 2));

class AppWindow {
  constructor(child, handle, editorClass) {
    Object.assign(this, { child, handle, process: child.pid });
    this.editor = editorClass ? windows.findChild(handle, 0, editorClass, null) : 0;
    if (editorClass && !this.editor) throw new Error('The text box of this app was not found.');
  }

  get focused() { return windows.foreground() === this.handle; }
  get minimized() { return !!windows.minimized(this.handle); }
  get open() { return processOf(this.handle) === this.process; }
  get area() { return areaOf(this.editor || this.handle); }

  get text() {
    const size = windows.ask(this.editor, 0x000E, 0, 0) + 1;
    const buffer = Buffer.alloc(size * 2);
    const length = windows.read(this.editor, 0x000D, size, buffer);
    return buffer.toString('utf16le', 0, length * 2);
  }

  get selection() {
    const value = windows.ask(this.editor, 0x00B0, 0, 0);
    const start = value & 0xFFFF, end = (value >>> 16) & 0xFFFF;
    return { start, end, text: this.text.slice(start, end) };
  }

  get firstLine() { return windows.ask(this.editor, 0x00CE, 0, 0); }

  minimize() { windows.show(this.handle, 6); }

  async focus() {
    if (this.minimized) windows.show(this.handle, 9);
    for (let attempt = 0; attempt < 4 && !this.focused; attempt++) {
      windows.setForeground(this.handle);
      await delay(80);
      if (this.focused) break;
      // Windows can refuse. Lift this window above the others for a moment and click its empty corner.
      windows.place(this.handle, -1, 0, 0, 0, 0, 0x0053);
      await delay(80);
      const { x, y, width, height } = this.area;
      clickOn(this.process, x + width - 40, y + height - 30);
      await delay(120);
      windows.place(this.handle, -2, 0, 0, 0, 0, 0x0053);
    }
    if (!this.focused) throw new Error('Windows did not bring the test app forward.');
  }

  close() { if (this.child.exitCode === null) this.child.kill(); }
}

const started = [];

async function open(program, args, className, editorClass) {
  // A hidden start would also hide the window of the app.
  const child = spawn(join(process.env.SystemRoot, 'System32', program), args, { windowsHide: false, stdio: 'ignore' });
  const until = Date.now() + 8000;
  while (Date.now() < until) {
    const handle = topLevel(className).find((window) => windows.visible(window) && processOf(window) === child.pid);
    if (handle) {
      await delay(150);
      const app = new AppWindow(child, handle, editorClass);
      started.push(app);
      return app;
    }
    await delay(50);
  }
  child.kill();
  throw new Error(program + ' did not open a window.');
}

// A new Notepad with its own file in the folder of the test.
async function openNotepad(folder, name, text = '') {
  const file = join(folder, name + '.txt');
  await writeFile(file, text);
  const app = await open('notepad.exe', [file], 'Notepad', 'Edit');
  windows.place(app.handle, 0, 80, 130, 1100, 640, 0x0014);
  await delay(100);
  return Object.assign(app, { file, title: name + '.txt - Notepad' });
}

const openCharacterMap = async () => {
  const child = await open('charmap.exe', [], '#32770');
  child.editor = windows.findChild(child.handle, 0, 'RICHEDIT50W', null) || windows.findChild(child.handle, 0, 'RichEdit20W', null);
  if (!child.editor) throw new Error('The text box of Character Map was not found.');
  return child;
};

const contextMenuOf = (process) => topLevel('#32768').some((window) => windows.visible(window) && processOf(window) === process);
const windowOf = (process, title) => {
  for (let window = 0; (window = windows.findChild(0, window, null, title));) if (processOf(window) === process) return window;
  return 0;
};
const front = () => windows.foreground();
// Windows lets a window that is restored come to the front, also while another app has it.
const bring = async (window) => { windows.show(window, 6); await delay(150); windows.show(window, 9); windows.setForeground(window); };
const titleOf = (window) => { const text = new Uint16Array(400); return String.fromCharCode(...text.subarray(0, windows.title(window, text, 400))); };
const isVisible = (window) => !!windows.visible(window);
const closeAll = () => { for (const app of started) app.close(); };

module.exports = {
  setCursor: (x, y) => windows.setCursor(x, y),
  clipboardChanges: () => windows.clipboardChanges(),
  openNotepad, openCharacterMap, contextMenuOf, windowOf, isVisible, front, bring, titleOf, cursor, nudge, press, escape, clickOn, pressAt, under, ownerAt, foregroundProcess, closeAll };
