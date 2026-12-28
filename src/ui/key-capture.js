// Records a key binding into a read-only box, in the form "Control+Alt+H".
(() => {
  const RIGHT = { ControlRight: 'RightControl', ShiftRight: 'RightShift', AltRight: 'RightAlt' };
  const NAMES = { ArrowLeft: 'Left', ArrowUp: 'Up', ArrowRight: 'Right', ArrowDown: 'Down' };
  const keyName = (code) => NAMES[code] ?? code.replace(/^(?:Key|Digit)/, '');
  const modifiers = (event) => [event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Super'].filter(Boolean);

  for (const box of document.querySelectorAll('[data-binding]')) {
    let alone = null;
    const accept = (value) => {
      box.value = value;
      box.dispatchEvent(new Event('change', { bubbles: true }));
      box.blur();
    };
    box.addEventListener('focus', () => { box.classList.add('waiting'); window.wormdive.call('choosing-keys', true); });
    box.addEventListener('blur', () => { box.classList.remove('waiting'); alone = null; window.wormdive.call('choosing-keys', false); });
    box.addEventListener('keydown', (event) => {
      // Tab still moves on, and Escape still leaves.
      if (event.key === 'Tab') return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') return box.blur();
      if (['Backspace', 'Delete'].includes(event.key)) return accept('');
      if (/^(?:Control|Shift|Alt|Meta)/.test(event.code)) { alone = event.repeat ? alone : RIGHT[event.code] ?? null; return; }
      alone = null;
      accept([...modifiers(event), keyName(event.code)].join('+'));
    });
    box.addEventListener('keyup', (event) => { if (alone && RIGHT[event.code] === alone) accept(alone); });
    box.addEventListener('mousedown', (event) => {
      if (event.button < 3) return;
      event.preventDefault();
      accept([...modifiers(event), 'Mouse' + (event.button + 1)].join('+'));
    });
  }
})();
