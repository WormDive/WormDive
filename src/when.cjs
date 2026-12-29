// Times as people say them. What leaves any doubt gives null, and the AI works it out.
const UNITS = { second: 1000, sec: 1000, minute: 60_000, min: 60_000, hour: 3_600_000, hr: 3_600_000, day: 86_400_000, week: 604_800_000 };
const SMALL = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, ninety: 90 };
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WORD = String.raw`(?:${[...SMALL.slice(1), ...Object.keys(TENS)].join('|')})(?:[\s-](?:${SMALL.slice(1, 10).join('|')}))?`;
const NUMBER = String.raw`(?:\d+(?:\.\d+)?|${WORD})`;
const UNIT = String.raw`(seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?)`;
const LENGTH = String.raw`(?:(?:${NUMBER}|an?|half an?|a half|a couple(?: of)?|a quarter of an)[\s-]+(?:and a half[\s-]+)?${UNIT.replace('(', '(?:')}(?: and a half)?)`;
const SPAN = `${LENGTH}(?:(?:,| and|, and)? ${LENGTH})?`;
const CLOCK = String.raw`(?:noon|midnight|\d{1,2}(?:[:.]\d{2})?(?:\s*o.?clock)?(?:\s*[ap]\.?\s?m\b\.?)?)`;
const DAY = String.raw`(?:today|tonight|tomorrow(?: (?:morning|afternoon|evening|night))?|this (?:morning|afternoon|evening)|(?:on |this )?(?:${DAYS.join('|')})(?: (?:morning|afternoon|evening|night))?|in the (?:morning|afternoon|evening))`;

function numberOf(text) {
  if (/^\d/.test(text)) return Number(text);
  const [first, second] = text.toLowerCase().split(/[\s-]/);
  if (TENS[first]) return TENS[first] + (second ? SMALL.indexOf(second) : 0);
  return second ? NaN : SMALL.indexOf(first);
}

// "An hour and a half", "2 hours and 15 minutes": the time in milliseconds.
function span(text) {
  let total = 0, last = Infinity, rest = text.trim().toLowerCase();
  const one = new RegExp(String.raw`^(?:(${NUMBER})|(half an?|a half)|(a couple(?: of)?)|(a quarter of an)|an?)[\s-]+(and a half[\s-]+)?${UNIT}( and a half)?(?:(?:,| and|, and)\s+|\s+|$)`);
  while (rest) {
    const match = one.exec(rest);
    if (!match) return null;
    const [, count, half, couple, quarter, more, unit, after] = match;
    const amount = (count ? numberOf(count) : half ? 0.5 : couple ? 2 : quarter ? 0.25 : 1) + (more || after ? 0.5 : 0);
    // "5 minutes, 10 minutes" are two times, not one.
    const size = UNITS[unit.replace(/s$/, '')];
    if (size >= last) return null;
    last = size;
    total += amount * size;
    rest = rest.slice(match[0].length);
  }
  return total > 0 && total <= 366 * UNITS.day ? Math.round(total) : null;
}

// A time of day, perhaps with a day, as the next moment it can mean. early: for alarms a bare number is a morning.
function moment(clock, day, now, early = false) {
  const said = clock.trim().toLowerCase(), part = (day ?? '').toLowerCase();
  let hour, minute = 0, exact = true;
  if (said === 'noon') hour = 12;
  else if (said === 'midnight') hour = 0;
  else {
    const match = /^(\d{1,2})(?:[:.](\d{2}))?(?:\s*o.?clock)?(?:\s*([ap])\.?\s?m\.?)?$/.exec(said);
    if (!match) return null;
    hour = Number(match[1]);
    minute = Number(match[2] ?? 0);
    if (hour > 23 || minute > 59 || match[3] && (hour < 1 || hour > 12)) return null;
    if (match[3]) hour = hour % 12 + (match[3] === 'p' ? 12 : 0);
    else exact = hour > 12 || hour === 0;
  }
  // Whether these belong to that day or to the next one is not clear.
  if (/tomorrow|day/.test(part) && said === 'midnight' && !/today/.test(part) || !exact && /night/.test(part) && (hour === 12 || hour < 5)) return null;
  if (!exact && early && (hour === 12 || hour < 4) && !part) return null;
  if (!exact) {
    if (/morning/.test(part)) { hour %= 12; exact = true; }
    else if (/afternoon|evening|night|tonight/.test(part)) { if (hour < 12) hour += 12; exact = true; }
  }
  const at = new Date(now);
  at.setHours(hour, minute, 0, 0);
  const named = DAYS.findIndex((name) => part.includes(name));
  const other = /tomorrow/.test(part) || named >= 0;
  if (/tomorrow/.test(part)) at.setDate(at.getDate() + 1);
  else if (named >= 0) at.setDate(at.getDate() + ((named - at.getDay() + 7) % 7 || (at > now ? 0 : 7)));
  if (!exact) {
    // On another day nobody means the middle of the night. Today it is the next time the clock shows it.
    if (early) { if (/today/.test(part)) { if (at <= now && hour < 12) at.setHours(hour + 12); } else if (at <= now && !other) at.setDate(at.getDate() + 1); }
    else if (other) { if (hour < 7) at.setHours(hour + 12); }
    else if (at <= now && hour < 12) at.setHours(hour + 12);
  }
  if (/today|tonight|this /.test(part) && at <= now) return null;
  // Midnight tonight is the one that comes.
  if (at <= now) at.setDate(at.getDate() + 1);
  return at.getTime();
}

const clock = (time) => new Date(time).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
function dayOf(time, now) {
  const start = (value) => new Date(value).setHours(0, 0, 0, 0), days = Math.round((start(time) - start(now)) / UNITS.day);
  return days === 0 ? '' : days === 1 ? 'tomorrow' : days < 7 ? 'on ' + new Date(time).toLocaleDateString('en-US', { weekday: 'long' }) : 'on ' + new Date(time).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
}
const at = (time, now) => ['at ' + clock(time), dayOf(time, now)].filter(Boolean).join(' ');
function lasting(milliseconds) {
  let left = Math.max(1, Math.round(milliseconds / 1000));
  const parts = [];
  for (const [name, size] of [['day', 86_400], ['hour', 3600], ['minute', 60], ['second', 1]]) {
    const count = Math.floor(left / size);
    if (count) parts.push(count + ' ' + name + (count === 1 ? '' : 's'));
    left -= count * size;
  }
  return parts.slice(0, 2).join(' and ');
}

module.exports = { SPAN, CLOCK, DAY, span, moment, clock, at, lasting };
