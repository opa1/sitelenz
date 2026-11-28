import { NotFoundException } from '@nestjs/common';
import type { ConcordiumPaymentStore } from '../concordium/concordium-payment.store';
import { createStatusToken } from '../concordium/status-token';
import { ConcordiumPaymentsController } from './concordium-payments.controller';

const hash = 'ab'.repeat(32);
const { token, hash: tokenHash } = createStatusToken();

function setup(found: boolean, overrides: Record<string, unknown> = {}) {
  const find = jest.fn(() =>
    Promise.resolve(
      found
        ? {
            txHash: hash,
            network: 'ccd:test',
            payer: 'payer',
            endpoint: 'technology',
            url: 'https://private.example.com/',
            webhookUrl: 'https://hook.example.com/',
            offer: {},
            status: 'completed',
            analyzeJobId: 'job1',
            failureReason: null,
            statusTokenHash: tokenHash,
            createdAt: new Date(0),
            ...overrides,
          }
        : null,
    ),
  );
  const controller = new ConcordiumPaymentsController({
    find,
  } as unknown as ConcordiumPaymentStore);
  return { controller, find };
}

describe('GET /v1/payments/concordium/:txHash (public)', () => {
  it.each(['pending', 'completed', 'failed'])(
    'answers with the status "%s" and nothing else',
    async (status) => {
      const { controller, find } = setup(true, {
        status,
        failureReason: 'detail',
      });
      await expect(
        controller.outcome(hash.toUpperCase()),
      ).resolves.toStrictEqual({ status });
      expect(find).toHaveBeenCalledWith(hash);
    },
  );

  it('answers 404 for an unknown hash', async () => {
    await expect(setup(false).controller.outcome(hash)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('answers 404 for a malformed hash without querying', async () => {
    const { controller, find } = setup(true);
    await expect(controller.outcome('nope')).rejects.toThrow(NotFoundException);
    expect(find).not.toHaveBeenCalled();
  });
});

describe('GET /v1/payments/concordium/:txHash/job (status token)', () => {
  it('returns the job id for the right token', async () => {
    await expect(
      setup(true).controller.job(hash.toUpperCase(), token),
    ).resolves.toStrictEqual({
      status: 'completed',
      analyzeJobId: 'job1',
      failureReason: null,
    });
  });

  it.each([
    ['no token', undefined],
    ['an empty token', ''],
    ['another token', createStatusToken().token],
    ['the stored hash', tokenHash],
    ['the transaction hash', hash],
  ])('answers 404 for %s', async (_label, given) => {
    await expect(setup(true).controller.job(hash, given)).rejects.toThrow(
      'Payment not found',
    );
  });

  it('answers 404 for a payment that has no token', async () => {
    const { controller } = setup(true, { statusTokenHash: null });
    await expect(controller.job(hash, token)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('answers the same 404 for an unknown payment', async () => {
    await expect(setup(false).controller.job(hash, token)).rejects.toThrow(
      'Payment not found',
    );
  });
});
