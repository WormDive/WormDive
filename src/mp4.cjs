const { u16, u32, u64, box, full, part, MATRIX } = require('./m4a.cjs');

// Puts H.264 video and AAC sound into an .mp4 file, which every player opens and can skip through. Picture and sound themselves stay the same.
const VIDEO = 90_000, SOUND = 48_000, TOGETHER = 1e6;
const sum = (values) => values.reduce((a, b) => a + b, 0);

// Numbers that repeat are written once with their count.
function runs(values) {
  const found = [];
  for (const value of values) { const last = found.at(-1); if (last?.[1] === value) last[0]++; else found.push([1, value]); }
  return found;
}

// About a second of a track lies together, so that a player does not have to jump around in the file.
function chunksOf(times) {
  const chunks = [];
  times.forEach((time, i) => {
    const last = chunks.at(-1);
    if (last && time - last.time < TOGETHER) last.count++;
    else chunks.push({ first: i, count: 1, time });
  });
  return chunks;
}

// The length of each picture or piece of sound. It is counted from the start, so that rounding never adds up.
function lengths(times, end, rate) {
  const at = [...times, end].map((time) => Math.round((time - times[0]) * rate / 1e6));
  return times.map((_, i) => Math.max(1, at[i + 1] - at[i]));
}

function track(id, { kind, name, rate, header, entry, size: [width, height], times, sizes, keys, end, begins }, starts, chunks) {
  const each = lengths(times, end, rate), ms = Math.round(sum(each) / rate * 1000), late = Math.round((times[0] - begins) / 1000);
  return box('trak',
    full('tkhd', 3, u32(0, 0, id, 0, ms + late), Buffer.alloc(8), u16(0, 0, kind === 'soun' ? 0x100 : 0, 0), MATRIX, u32(width * 65536, height * 65536)),
    // Sound that begins later than the picture.
    ...(late > 0 ? [box('edts', full('elst', 0, u32(2, late, 0xffffffff, 0x10000, ms, 0, 0x10000)))] : []),
    box('mdia',
      full('mdhd', 0, u32(0, 0, rate, sum(each)), u16(0x55c4, 0)),
      full('hdlr', 0, u32(0), Buffer.from(kind, 'latin1'), Buffer.alloc(12), Buffer.from(name + '\0', 'latin1')),
      box('minf', header,
        box('dinf', full('dref', 0, u32(1), full('url ', 1))),
        box('stbl',
          full('stsd', 0, u32(1), entry),
          (() => { const found = runs(each); return full('stts', 0, u32(found.length, ...found.flat())); })(),
          ...(keys ? [full('stss', 0, u32(keys.length, ...keys.map((i) => i + 1)))] : []),
          full('stsc', 0, u32(chunks.length, ...chunks.flatMap(({ count }, i) => [i + 1, count, 1]))),
          full('stsz', 0, u32(0, sizes.length), ...sizes.map((size) => u32(size))),
          full('co64', 0, u32(starts.length), ...starts.map(u64))))));
}

// Gives the parts of the file, in order. Without video it is a sound file.
// video: { width, height, description, times, sizes, keys, data }. sound: { description, times, sizes, data }. One of them can be null. Times are in microseconds. end: when the last picture ends.
function toMp4({ video, sound, end }) {
  const begins = (video ?? sound).times[0], tracks = [];
  if (video) {
    const { width, height } = video;
    const avc1 = box('avc1', Buffer.alloc(6), u16(1), Buffer.alloc(16), u16(width, height), u32(0x480000, 0x480000, 0), u16(1), Buffer.alloc(32), u16(24, 0xffff), box('avcC', Buffer.from(video.description)));
    tracks.push({ ...video, kind: 'vide', name: 'Screen', rate: VIDEO, header: full('vmhd', 1, u32(0, 0)), entry: avc1, size: [width, height] });
  }
  if (sound?.sizes.length) {
    const rate = Math.round(sum(sound.sizes) * 8 * SOUND / 1024 / sound.sizes.length), most = Math.max(...sound.sizes);
    const esds = full('esds', 0, part(3, u16(2), Buffer.from([0]), part(4, Buffer.from([0x40, 0x15, 0, most >> 8 & 255, most & 255]), u32(rate, rate), part(5, Buffer.from(sound.description))), part(6, Buffer.from([2]))));
    const mp4a = box('mp4a', Buffer.alloc(6), u16(1), Buffer.alloc(8), u16(2, 16, 0, 0), u32(SOUND * 65536), esds);
    tracks.push({ ...sound, kind: 'soun', name: 'Sound', rate: SOUND, header: full('smhd', 0, u32(0)), entry: mp4a, size: [0, 0], end: sound.times.at(-1) + 1024 / SOUND * 1e6 });
  }
  for (const one of tracks) Object.assign(one, { begins, end: one.end ?? end, chunks: chunksOf(one.times), starts: [] });
  const order = tracks.flatMap((one) => one.chunks.map((chunk) => ({ one, chunk }))).sort((a, b) => a.chunk.time - b.chunk.time);
  const start = box('ftyp', Buffer.from(video ? 'isom\0\0\0\0isomavc1mp42' : 'M4A \0\0\0\0M4A mp42isom', 'latin1'));
  const describe = (from) => {
    let at = from;
    for (const one of tracks) one.starts = [];
    for (const { one, chunk: { first, count } } of order) { one.starts.push(at); at += sum(one.sizes.slice(first, first + count)); }
    const ms = Math.round((end - begins) / 1000);
    return box('moov', full('mvhd', 0, u32(0, 0, 1000, ms, 0x10000), u16(0x100), Buffer.alloc(10), MATRIX, Buffer.alloc(24), u32(tracks.length + 1)),
      ...tracks.map((one, i) => track(i + 1, one, one.starts, one.chunks)));
  };
  // It comes first, so that a web page can play the clip while it loads. Its own size does not depend on where the rest lies.
  const from = start.length + describe(0).length + 16, all = [];
  for (const one of tracks) one.read = 0;
  for (const { one, chunk: { first, count } } of order) {
    const size = sum(one.sizes.slice(first, first + count));
    all.push(Buffer.from(one.data.buffer, one.data.byteOffset + one.read, size));
    one.read += size;
  }
  return [start, describe(from), u32(1), Buffer.from('mdat', 'latin1'), u64(sum(all.map(({ length }) => length)) + 16), ...all];
}

module.exports = { toMp4 };
