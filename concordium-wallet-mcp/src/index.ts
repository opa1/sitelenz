import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig } from './config.js';
import { createRegistryCall } from './registry.js';
import { createServer } from './server.js';
import { createGuardedFetch } from './ssrf.js';
import { createX402Http, readBalance } from './wallet.js';

// stdout carries the protocol; nothing else may write to it. Problems go to
// stderr and never include a setting's value.
const configResult = loadConfig();
if (!configResult.ok) {
  process.stderr.write(
    `ccd-pay: settings are not valid: ${configResult.errors.join('; ')}\n`,
  );
}

const server = createServer({
  configResult,
  fetcher: createGuardedFetch(),
  http: createX402Http,
  registryCall: (config) =>
    createRegistryCall(config.registryUrl, config.network),
  balance: readBalance,
});

process.on('unhandledRejection', () => {
  process.stderr.write('ccd-pay: an unexpected error occurred\n');
});

await server.connect(new StdioServerTransport());
