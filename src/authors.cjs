const { z } = require('zod');

// Who made something that can be downloaded. The names are shown next to it, and a GitHub name can be opened there.
const GITHUB = /^[A-Za-z\d](?:[A-Za-z\d]|-(?=[A-Za-z\d])){0,38}$/;
const author = z.strictObject({
  name: z.string().trim().min(1).max(60).regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u, 'Hidden characters are not allowed.'),
  github: z.string().regex(GITHUB, 'Use the name of the GitHub account, without @ or an address.').optional(),
});
const authors = z.array(author).max(10).default([]);

function authorPage(github) {
  if (!GITHUB.test(github)) throw new Error('This is not the name of a GitHub account.');
  return 'https://github.com/' + github;
}

module.exports = { authors, authorPage };
