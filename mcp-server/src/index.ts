import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig, textForError } from './core.js';
import { createServer } from './server.js';

async function main() {
  const config = loadConfig();
  const server = createServer(config);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error: unknown) => {
  // stdio is the MCP wire protocol. Diagnostics go only to stderr and are
  // redacted with the loaded key when config parsing has succeeded.
  const key = process.env.CONCORDIUM_KEY;
  process.stderr.write(`${textForError(error, key)}\n`);
  process.exitCode = 1;
});
