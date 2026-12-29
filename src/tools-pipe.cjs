// The small program that an AI program starts to reach the tools of WormDive. It only passes lines on to the running app.
const net = require('node:net');

const { WORMDIVE_TOOLS_PIPE: pipe, WORMDIVE_TOOLS_KEY: key } = process.env;
if (!pipe || !key) { console.error('WormDive starts this program by itself.'); process.exit(1); }
const app = net.connect(pipe, () => { app.write(key + '\n'); process.stdin.pipe(app); app.pipe(process.stdout); });
app.on('error', (error) => { console.error(error.message); process.exit(1); });
app.on('close', () => process.exit(0));
