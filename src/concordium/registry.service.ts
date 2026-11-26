import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../config';
import type { RegistryResult } from './concordium.types';

/** Short by design: lookups must never slow a paid request (guardrail 12). */
const DEFAULT_TIMEOUT_MS = 2_000;

export class RegistryRateLimitedError extends Error {
  constructor(readonly retryAfterSeconds: number | undefined) {
    super('Agent Registry MCP rate limited the request (HTTP 429)');
  }
}

export class RegistryCallError extends Error {}

/**
 * Client for the hosted Agent Registry MCP (`CONCORDIUM_REGISTRY_MCP_URL`).
 *
 * It speaks plain JSON-RPC over HTTP, not the MCP SDK: the server answers a
 * bare `tools/call` POST with `Accept: application/json, text/event-stream`
 * and no session (checked live on 2026-11-23, C47). It does not import any
 * Concordium package, so it is safe to load in Jest.
 *
 * The hosted server defaults to MAINNET (C48), so every call injects
 * `network: CONCORDIUM_REGISTRY_NETWORK` (always `testnet`). A caller cannot
 * override it.
 *
 * Tool names and argument shapes below were read from the live `tools/list`
 * schema on 2026-11-23: `agent_of`/`is_active`/`get_agent_wallet`/
 * `verify_agent_card` take `token_id`; `check_badge` takes `id` (a badge token
 * address or an account address); `check_account_badges` and `agents_by_owner`
 * take `owner_account`.
 *
 * Status: typed skeleton. Caching, retry-after handling and the tier logic are
 * built in P6; nothing calls this yet and it has not been exercised live in P1.
 */
@Injectable()
export class RegistryService {
  private readonly logger = new Logger(RegistryService.name);

  constructor(private readonly appConfig: AppConfigService) {}

  agentOf(tokenId: string, timeoutMs?: number): Promise<RegistryResult> {
    return this.callTool('agent_of', { token_id: tokenId }, timeoutMs);
  }

  isActive(tokenId: string, timeoutMs?: number): Promise<RegistryResult> {
    return this.callTool('is_active', { token_id: tokenId }, timeoutMs);
  }

  getAgentWallet(tokenId: string, timeoutMs?: number): Promise<RegistryResult> {
    return this.callTool('get_agent_wallet', { token_id: tokenId }, timeoutMs);
  }

  verifyAgentCard(
    tokenId: string,
    timeoutMs?: number,
  ): Promise<RegistryResult> {
    return this.callTool('verify_agent_card', { token_id: tokenId }, timeoutMs);
  }

  /** `id` is a badge token address or a Concordium account address. */
  checkBadge(id: string, timeoutMs?: number): Promise<RegistryResult> {
    return this.callTool('check_badge', { id }, timeoutMs);
  }

  /** Validates the badge on every agent owned by `ownerAccount`. */
  checkAccountBadges(
    ownerAccount: string,
    timeoutMs?: number,
  ): Promise<RegistryResult> {
    return this.callTool(
      'check_account_badges',
      { owner_account: ownerAccount },
      timeoutMs,
    );
  }

  private async callTool(
    name: string,
    args: Record<string, unknown>,
    timeoutMs: number = DEFAULT_TIMEOUT_MS,
  ): Promise<RegistryResult> {
    const { registryMcpUrl, registryNetwork } = this.appConfig.concordium;
    const response = await fetch(registryMcpUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        // `network` last so it cannot be overridden by `args`.
        params: { name, arguments: { ...args, network: registryNetwork } },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.status === 429) {
      const retryAfter = Number(response.headers.get('retry-after'));
      throw new RegistryRateLimitedError(
        Number.isFinite(retryAfter) ? retryAfter : undefined,
      );
    }
    if (!response.ok) {
      throw new RegistryCallError(
        `Agent Registry MCP ${name} failed with HTTP ${response.status}`,
      );
    }

    const body = (await response.json()) as {
      error?: { message?: string };
      result?: {
        isError?: boolean;
        content?: Array<{ type?: string; text?: string }>;
      };
    };
    if (body.error) {
      throw new RegistryCallError(
        `Agent Registry MCP ${name} error: ${body.error.message ?? 'unknown'}`,
      );
    }
    const text = body.result?.content?.find((c) => c.type === 'text')?.text;
    if (body.result?.isError || text === undefined) {
      this.logger.warn(`Agent Registry MCP ${name} returned an error result`);
      throw new RegistryCallError(
        `Agent Registry MCP ${name} returned an error result`,
      );
    }
    try {
      return JSON.parse(text) as RegistryResult;
    } catch {
      return { text };
    }
  }
}
