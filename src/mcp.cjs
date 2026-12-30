const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { version } = require('../package.json');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');
const { PipeClient, sessionRequest, finished } = require('./bridge.cjs');
const { desktopTools, instructions, special } = require('./protocol.cjs');

const bridge = new PipeClient();
const server = new McpServer({ name: 'wormdive', version }, {
  instructions: 'Call begin_session, wait for the user to approve, use observe before each action, and finish_session when done. ' + [instructions, ...Object.values(special).filter((group) => ![special.hearing, special.web, special.watching, special.diary].includes(group)).map(({ note }) => note)].join(' '),
});
const tools = {
  begin_session: { description: 'Request user permission for one desktop task. Guide mode observes and annotates. Control mode can also use the mouse and keyboard.', schema: sessionRequest },
  // Only WormDive's own loop can end a task with the last call, and work on while the AI writes. Other clients end it with finish_session.
  ...Object.fromEntries(Object.entries(desktopTools).filter(([name]) => !['recent_sound', 'recent_screen', 'watch_for', 'make_picture'].includes(name)).map(([name, tool]) => [name, ['reply', 'more'].some((field) => tool.schema.shape[field]) ? { ...tool, schema: tool.schema.omit(Object.fromEntries(['reply', 'more'].filter((field) => tool.schema.shape[field]).map((field) => [field, true]))) } : tool])),
  get_updates: { description: 'Read any new instructions submitted by the user from the WormDive panel.', schema: z.strictObject({}) },
  finish_session: { description: 'Return a short result to the user and release screen and input access.', schema: finished },
};

for (const [name, { description, schema }] of Object.entries(tools)) {
  server.registerTool(name, { description, inputSchema: schema }, async (args, context) => {
    try {
      const result = await bridge.call(name, args, context.signal);
      const content = [{ type: 'text', text: JSON.stringify(result.text) }];
      if (result.image) content.push({ type: 'image', mimeType: 'image/jpeg', data: result.image });
      if (result.recent) content.push({ type: 'image', mimeType: 'image/jpeg', data: result.recent });
      return { content };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: error.message }] };
    }
  });
}

process.stdin.once('end', () => { bridge.close(); server.close(); });
server.connect(new StdioServerTransport()).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

