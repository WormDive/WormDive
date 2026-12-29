const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

test('Pictures hold nothing but the picture', () => {
  for (const folder of ['assets', 'src/ui']) for (const name of readdirSync(join(__dirname, '..', folder)).filter((file) => file.endsWith('.png'))) {
    const data = readFileSync(join(__dirname, '..', folder, name));
    for (let at = 8; at < data.length; at += 12 + data.readUInt32BE(at))
      assert.match(data.toString('latin1', at + 4, at + 8), /^(?:IHDR|PLTE|tRNS|IDAT|IEND|sRGB|gAMA|pHYs)$/, name);
  }
});
