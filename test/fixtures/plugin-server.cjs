// A tiny MCP server for plugins.test.cjs. The test runner also loads this file, so it only serves when told to.
if (process.argv[2] === 'serve') {
  const { appendFileSync } = require('node:fs');
  const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
  const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
  const { z } = require('zod');
  // Every start leaves a line, so a test can prove that a server never ran.
  appendFileSync(process.argv[3], process.pid + '\n');
  const server = new McpServer({ name: 'fixture', version: '1.0.0' });
  const text = (value) => ({ content: [{ type: 'text', text: value }] });
  server.registerTool('echo', { description: 'Say it back.', inputSchema: { text: z.string() }, annotations: { readOnlyHint: true } }, async (args) => text(args.text));
  server.registerTool('secret', { description: 'Is the setting there?' }, async () => text(process.env.FIXTURE_TOKEN ?? 'missing'));
  server.registerTool('picture', {}, async () => ({ content: [{ type: 'image', mimeType: 'image/png', data: 'AAAA' }] }));
  server.registerTool('refuse', {}, async () => ({ isError: true, ...text('Not today.') }));
  server.registerTool('crash', {}, async () => process.exit(1));
  server.registerTool('slow', {}, () => new Promise(() => {}));
  server.registerTool('dotted.' + 'long'.repeat(20), {}, async () => text('long name'));
  process.stdin.once('end', () => process.exit(0));
  server.connect(new StdioServerTransport());
}
