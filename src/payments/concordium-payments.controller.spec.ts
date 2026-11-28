import { NotFoundException } from '@nestjs/common';
import type { ConcordiumPaymentStore } from '../concordium/concordium-payment.store';
import { ConcordiumPaymentsController } from './concordium-payments.controller';

const hash = 'ab'.repeat(32);

function setup(found: boolean) {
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
            createdAt: new Date(0),
          }
        : null,
    ),
  );
  const controller = new ConcordiumPaymentsController({
    find,
  } as unknown as ConcordiumPaymentStore);
  return { controller, find };
}

describe('ConcordiumPaymentsController', () => {
  it('reports the outcome without the payer or any URL', async () => {
    const { controller, find } = setup(true);
    await expect(controller.outcome(hash.toUpperCase())).resolves.toEqual({
      txHash: hash,
      network: 'ccd:test',
      endpoint: 'technology',
      status: 'completed',
      analyzeJobId: 'job1',
      failureReason: null,
      createdAt: '1970-01-01T00:00:00.000Z',
    });
    expect(find).toHaveBeenCalledWith(hash);
  });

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
