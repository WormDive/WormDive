const fs = require('node:fs/promises');

// Puts AAC sound into an .m4a file, which every player opens and can skip through. The sound itself stays the same.
const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const FRAME = 1024, CHUNK = 48, HEAD = 7, READ = 1 << 20;

const u16 = (...values) => { const data = Buffer.alloc(values.length * 2); values.forEach((value, i) => data.writeUInt16BE(value, i * 2)); return data; };
const u32 = (...values) => { const data = Buffer.alloc(values.length * 4); values.forEach((value, i) => data.writeUInt32BE(value >>> 0, i * 4)); return data; };
const u64 = (value) => { const data = Buffer.alloc(8); data.writeBigUInt64BE(BigInt(value)); return data; };
const box = (name, ...parts) => { const data = Buffer.concat(parts); return Buffer.concat([u32(data.length + 8), Buffer.from(name, 'latin1'), data]); };
// Version and flags come first.
const full = (name, flags, ...parts) => box(name, u32(flags), ...parts);
const part = (tag, ...parts) => { const data = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag, 0x80, 0x80, 0x80, data.length]), data]); };
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

function describe({ profile, index, channels }, sizes, starts) {
  const rate = RATES[index], length = sizes.length * FRAME, most = sizes.reduce((a, b) => Math.max(a, b), 0);
  const average = Math.round(sizes.reduce((a, b) => a + b, 0) * 8 * rate / length), last = sizes.length % CHUNK, whole = Math.floor(sizes.length / CHUNK);
  const code = (profile + 1) << 11 | index << 7 | channels << 3, ms = Math.round(length / rate * 1000);
  const esds = full('esds', 0, part(3, u16(1), Buffer.from([0]), part(4, Buffer.from([0x40, 0x15, 0, most >> 8 & 255, most & 255]), u32(average, average), part(5, u16(code))), part(6, Buffer.from([2]))));
  const mp4a = box('mp4a', Buffer.alloc(6), u16(1), Buffer.alloc(8), u16(channels, 16, 0, 0), u32(rate * 65536), esds);
  const chunks = [...(whole ? [[1, CHUNK, 1]] : []), ...(last ? [[whole + 1, last, 1]] : [])];
  return box('moov',
    full('mvhd', 0, u32(0, 0, 1000, ms, 0x10000), u16(0x100), Buffer.alloc(10), MATRIX, Buffer.alloc(24), u32(2)),
    box('trak',
      full('tkhd', 3, u32(0, 0, 1, 0, ms), Buffer.alloc(8), u16(0, 0, 0x100, 0), MATRIX, u32(0, 0)),
      box('mdia',
        full('mdhd', 0, u32(0, 0, rate, length), u16(0x55c4, 0)),
        full('hdlr', 0, u32(0), Buffer.from('soun', 'latin1'), Buffer.alloc(12), Buffer.from('Sound\0', 'latin1')),
        box('minf',
          full('smhd', 0, u32(0)),
          box('dinf', full('dref', 0, u32(1), full('url ', 1))),
          box('stbl',
            full('stsd', 0, u32(1), mp4a),
            full('stts', 0, u32(1, sizes.length, FRAME)),
            full('stsc', 0, u32(chunks.length, ...chunks.flat())),
            full('stsz', 0, u32(0, sizes.length), ...sizes.map((size) => u32(size))),
            full('co64', 0, u32(starts.length), ...starts.map(u64)))))));
}

// from: an .aac file. It may end in the middle of a frame, for example after a power cut. Gives the length in milliseconds, or 0 without any sound.
async function toM4a(from, to) {
  const source = await fs.open(from), target = await fs.open(to, 'w');
  try {
    const start = box('ftyp', Buffer.from('M4A \0\0\0\0M4A mp42isom', 'latin1'));
    let at = start.length + 16, rest = Buffer.alloc(0), kind = null;
    const sizes = [], starts = [];
    await target.write(Buffer.concat([start, Buffer.alloc(16)]));
    for (;;) {
      const { bytesRead, buffer } = await source.read(Buffer.alloc(READ), 0, READ);
      if (!bytesRead) break;
      const data = Buffer.concat([rest, buffer.subarray(0, bytesRead)]), out = [];
      let i = 0;
      while (i + HEAD <= data.length) {
        const size = (data[i + 3] & 3) << 11 | data[i + 4] << 3 | data[i + 5] >> 5, head = data[i + 1] & 1 ? HEAD : HEAD + 2;
        // Anything that is no frame is skipped until the next one.
        if (data[i] !== 0xff || (data[i + 1] & 0xf6) !== 0xf0 || size <= head) { i++; continue; }
        if (i + size > data.length) break;
        kind ??= { profile: data[i + 2] >> 6, index: data[i + 2] >> 2 & 15, channels: (data[i + 2] & 1) << 2 | data[i + 3] >> 6 };
        if (sizes.length % CHUNK === 0) starts.push(at);
        out.push(data.subarray(i + head, i + size));
        sizes.push(size - head);
        at += size - head;
        i += size;
      }
      rest = data.subarray(i);
      if (out.length) await target.write(Buffer.concat(out));
    }
    if (!sizes.length) return 0;
    await target.write(describe(kind, sizes, starts));
    await target.write(Buffer.concat([u32(1), Buffer.from('mdat', 'latin1'), u64(at - start.length)]), 0, 16, start.length);
    await target.sync();
    return sizes.length * FRAME / RATES[kind.index] * 1000;
  } finally { await source.close(); await target.close(); }
}

module.exports = { toM4a, u16, u32, u64, box, full, part, MATRIX };
