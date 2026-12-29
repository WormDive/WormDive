const fs = require('node:fs/promises');
const path = require('node:path');
const { toMp4 } = require('./mp4.cjs');
const { freeName, stamp, saved } = require('./recorder.cjs');
const { lasting } = require('./when.cjs');
const { RATE } = require('./hearing.cjs');

const WAIT = 15_000, LENGTHS = [30, 60, 120], RATES = [30, 60], SHORTEST = 3;
const NAME = /^Clip \d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.\d{2}(?: \(\d+\))?\.(?:mp4|m4a|wav)$/;
const spell = (seconds) => lasting(seconds * 1000);

// The part of the sound from this time on.
function newest({ times, sizes, data, ...rest }, from) {
  const first = Math.max(0, times.findIndex((time) => time >= from)), skipped = sizes.slice(0, first).reduce((sum, size) => sum + size, 0);
  return { ...rest, times: times.slice(first), sizes: sizes.slice(first), data: data.subarray(skipped) };
}

// Saves the last moments of the screen as a clip. The page keeps them in memory, and only a save writes them to the disk.
// ask: tells the page to hand over the newest part, { id, seconds }. on, length: what the user chose. hearing: keeps only the sound, if the user chose that.
class Moments {
  constructor({ folder, on, length, turn, ask, open, hearing = () => null }) { Object.assign(this, { folder, isOn: on, length, turn, ask, open, hearing, next: 0, waiting: new Map() }); }

  // From the page
  got(id, clip) {
    this.waiting.get(id)?.(clip);
    this.waiting.delete(id);
  }

  // seconds: fewer than what is kept, if the user said so. sound: only the sound. silent: only the picture.
  async save({ seconds, sound, silent } = {}) {
    if (!this.isOn() && sound && this.hearing()?.on) return this.saveHeard(seconds);
    if (!this.isOn()) return 'I was not keeping the screen, so that moment is gone. Say “keep my last moments”, and I can save the last ' + spell(this.length()) + ' from then on.' + (sound ? ' For the sound alone, say “listen to this PC”.' : '');
    const id = ++this.next, wanted = Math.min(this.length(), Math.max(SHORTEST, seconds ?? Infinity));
    const clip = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error('The last moments could not be read. Try again.')); }, WAIT);
      this.waiting.set(id, (value) => { clearTimeout(timer); resolve(value); });
      this.ask({ id, seconds: wanted });
    });
    if (clip.error) throw new Error(clip.error);
    if (sound && !clip.sound) throw new Error('No sound arrived in the last moments, so there is nothing to save.');
    // Sound can begin anywhere, not only at a whole picture.
    if (sound) clip.sound = newest(clip.sound, clip.end - wanted * 1e6);
    const parts = toMp4({ ...clip, ...(sound && { video: null }), ...(silent && { sound: null }) }), ms = (clip.end - (sound ? clip.sound : clip.video).times[0]) / 1000;
    return this.tell(await this.write(parts, sound ? '.m4a' : '.mp4'), ms, seconds, this.length());
  }

  tell(file, ms, seconds, most) { return saved({ file, ms }) + (seconds > most ? ' I keep only the last ' + spell(most) + '.' : ''); }

  // While only the sound is kept, for "what did they just say?", it can be saved too.
  async saveHeard(seconds) {
    const all = await this.hearing().sound(), audio = all.subarray(Math.max(0, all.length - Math.max(SHORTEST, seconds ?? 30) * RATE));
    if (!audio.length) throw new Error('WormDive has only just begun to listen. Try again in a few seconds.');
    const samples = Buffer.alloc(audio.length * 2), head = Buffer.alloc(44);
    audio.forEach((value, i) => samples.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), i * 2));
    head.write('RIFF', 0); head.writeUInt32LE(36 + samples.length, 4); head.write('WAVEfmt ', 8);
    head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
    head.write('data', 36); head.writeUInt32LE(samples.length, 40);
    return this.tell(await this.write([head, samples], '.wav'), audio.length / RATE * 1000, seconds, 30);
  }

  async write(parts, ending) {
    const folder = this.folder();
    await fs.mkdir(folder, { recursive: true });
    const file = await freeName(folder, 'Clip ' + stamp(new Date()), ending), part = file + '.part';
    try {
      await fs.writeFile(part, parts, { flush: true });
      await fs.rename(part, file);
      return file;
    } catch (error) {
      await fs.rm(part, { force: true }).catch(() => {});
      throw error.code === 'ENOSPC' ? new Error('The disk is full, so the clip was not saved. Make room and save it again right away.') : error;
    }
  }

  async do(act, how = {}) {
    const { seconds } = how;
    switch (act) {
      case 'save': return this.save(how);
      case 'on':
        this.turn(true, seconds);
        return 'Okay, from now on I keep the last ' + spell(this.length()) + ' of your screen and its sound in memory. Say “clip that” to save them.';
      case 'off': { const was = this.isOn(); this.turn(false); return was ? 'Okay, I stopped keeping your screen. What was in memory is gone.' : 'I was not keeping your screen.'; }
      case 'folder': await fs.mkdir(this.folder(), { recursive: true }); await this.open(this.folder()); return 'Here are your clips.';
      case 'play': {
        const last = (await fs.readdir(this.folder()).catch(() => [])).filter((name) => NAME.test(name)).sort().at(-1);
        if (!last) return 'You have no clips yet.';
        await this.open(path.join(this.folder(), last));
        return 'Here is your last clip.';
      }
      default: throw new Error('Only the user can do this with clips.');
    }
  }
}

module.exports = { Moments, LENGTHS, RATES };
