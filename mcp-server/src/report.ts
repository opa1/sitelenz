const asObject = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};

export type AgentIdentity = {
  tokenId: string;
  badgeValid: boolean;
  agentWallet: string;
};

/**
 * What a paid tool returns: the report, its proof block, who paid, the agent
 * that was trusted, and the job id, so the result and its proof can be fetched
 * again (`get_result`, `verify_report`).
 */
export function enrichResult(
  result: unknown,
  identity: AgentIdentity,
  analyzeJobId: string,
) {
  const report = asObject(result);
  const payer = asObject(report.payerIdentity);
  return {
    analyzeJobId,
    result: report,
    proof: report.proof ?? null,
    payerIdentityProviderLine:
      typeof payer.statement === 'string'
        ? payer.statement
        : 'Payer identity provider: unavailable in this result',
    agentIdentity: {
      tokenId: identity.tokenId,
      badgeValid: identity.badgeValid,
      agentWallet: identity.agentWallet,
    },
  };
}
