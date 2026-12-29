// Pictures in the text box of the bar: pasted, or dropped onto it.
window.createWormDivePictures = ({ form, input, onChange, onError }) => {
  const KINDS = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'], MOST = 4, LONGEST = 1568;
  const row = document.getElementById('hud-pictures');
  let items = [], reading = 0;

  // What the AI sees is never larger than it can use.
  async function shrink(file) {
    const image = await createImageBitmap(file), scale = Math.min(1, LONGEST / Math.max(image.width, image.height));
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale))), pen = canvas.getContext('2d');
    pen.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    // Text stays sharper as PNG. A photo would be far too large that way.
    let blob = await canvas.convertToBlob({ type: 'image/png' });
    if (blob.size > 1.2e6) {
      pen.globalCompositeOperation = 'destination-over';
      pen.fillStyle = '#fff';
      pen.fillRect(0, 0, canvas.width, canvas.height);
      blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
    }
    return blob;
  }

  function render() {
    row.replaceChildren(...items.map((item, index) => {
      const box = document.createElement('div'), remove = document.createElement('button');
      box.append(Object.assign(document.createElement('img'), { src: item.shown, alt: item.name, title: item.name }));
      Object.assign(remove, { type: 'button', textContent: '×', title: 'Remove' }).setAttribute('aria-label', 'Remove picture ' + (index + 1));
      remove.addEventListener('click', () => { URL.revokeObjectURL(item.shown); items = items.filter((entry) => entry !== item); render(); input.focus(); });
      box.append(remove);
      return box;
    }));
    row.hidden = !items.length;
    window.wormdive.call('compose-pictures', items.length).catch(() => {});
    onChange();
  }

  async function add(files) {
    for (const file of files) {
      if (!KINDS.includes(file.type)) { onError(new Error('“' + file.name + '” is not a picture that can be sent. Use PNG, JPEG, WebP, GIF, or BMP.')); continue; }
      if (items.length + reading >= MOST) { onError(new Error('A request can have up to ' + MOST + ' pictures.')); break; }
      if (file.size > 40e6) { onError(new Error('“' + file.name + '” is larger than 40 MB.')); continue; }
      reading++;
      onChange();
      try {
        const small = await shrink(file);
        items.push({ name: file.name, type: file.type, mime: small.type, file: new Uint8Array(await file.arrayBuffer()), small: new Uint8Array(await small.arrayBuffer()), shown: URL.createObjectURL(small) });
      } catch { onError(new Error('“' + file.name + '” could not be read.')); }
      reading--;
      render();
    }
  }

  input.addEventListener('paste', (event) => {
    const files = [...event.clipboardData.files];
    // Text copied from a document or a table can bring a picture of itself. Then the text is meant.
    if (!files.length || event.clipboardData.getData('text/plain').trim()) return;
    event.preventDefault();
    if (!input.readOnly) add(files);
  });
  // Without this, a dropped file would replace the page.
  window.addEventListener('dragover', (event) => { event.preventDefault(); event.dataTransfer.dropEffect = form.hidden || input.readOnly ? 'none' : 'copy'; form.classList.toggle('dropping', !form.hidden); });
  window.addEventListener('dragleave', (event) => { if (!event.relatedTarget) form.classList.remove('dropping'); });
  window.addEventListener('drop', async (event) => {
    event.preventDefault();
    form.classList.remove('dropping');
    const files = [...event.dataTransfer.files];
    if (form.hidden || input.readOnly || !files.length) return;
    await window.wormdive.call('compose').catch(onError);
    add(files);
  });

  return {
    get count() { return items.length; },
    get reading() { return reading > 0; },
    get list() { return items.map(({ shown, ...item }) => item); },
    clear() { for (const { shown } of items) URL.revokeObjectURL(shown); items = []; render(); },
  };
};
