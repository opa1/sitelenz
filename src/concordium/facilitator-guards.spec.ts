import type {
  PaymentPayload,
  PaymentRequirements,
  SettleResponse,
} from '@x402/core/types';
import {
  DUPLICATE_SETTLEMENT,
  SPONSOR_AS_RECIPIENT,
  withConcordiumGuards,
} from './facilitator-guards';

const requirements = (payTo = 'account-a') =>
  ({ network: 'ccd:test', payTo }) as unknown as PaymentRequirements;
const payment = (sender: string, nonce: number | string) =>
  ({
    payload: { signedTransaction: { header: { sender, nonce } } },
  }) as unknown as PaymentPayload;
const settled: SettleResponse = {
  success: true,
  transaction: 'tx',
  network: 'ccd:test',
};

function setup() {
  const releases: Array<() => void> = [];
  const inner = {
    getSupported: jest.fn(),
    verify: jest.fn(() => Promise.resolve({ isValid: true })),
    settle: jest.fn(
      () =>
        new Promise<SettleResponse>((resolve) =>
          releases.push(() => resolve(settled)),
        ),
    ),
  };
  const guarded = withConcordiumGuards(inner, 'account-b');
  return { inner, guarded, releases };
}

describe('withConcordiumGuards', () => {
  it('refuses the sponsor as recipient on verify and settle (spec rule 9)', async () => {
    const { inner, guarded } = setup();
    const toSponsor = requirements('account-b');

    await expect(
      guarded.verify(payment('c', 1), toSponsor),
    ).resolves.toMatchObject({
      isValid: false,
      invalidReason: SPONSOR_AS_RECIPIENT,
    });
    await expect(
      guarded.settle(payment('c', 1), toSponsor),
    ).resolves.toMatchObject({
      success: false,
      errorReason: SPONSOR_AS_RECIPIENT,
    });
    expect(inner.verify).not.toHaveBeenCalled();
    expect(inner.settle).not.toHaveBeenCalled();
  });

  it('settles one signed transaction once while it is in flight', async () => {
    const { inner, guarded, releases } = setup();
    const first = guarded.settle(payment('c', 5), requirements());
    // The same nonce as a string is the same payment.
    const second = await guarded.settle(payment('c', '5'), requirements());

    expect(second).toMatchObject({
      success: false,
      errorReason: DUPLICATE_SETTLEMENT,
      transaction: '',
    });
    expect(inner.settle).toHaveBeenCalledTimes(1);
    releases[0]();
    await expect(first).resolves.toBe(settled);
  });

  it('lets different nonces and senders settle in parallel', async () => {
    const { inner, guarded, releases } = setup();
    const all = [
      guarded.settle(payment('c', 1), requirements()),
      guarded.settle(payment('c', 2), requirements()),
      guarded.settle(payment('d', 1), requirements()),
    ];
    expect(inner.settle).toHaveBeenCalledTimes(3);
    releases.forEach((release) => release());
    await expect(Promise.all(all)).resolves.toHaveLength(3);
  });

  it('releases the lock after a settlement ends, even by throwing', async () => {
    const { inner, guarded } = setup();
    inner.settle.mockRejectedValueOnce(new Error('node down'));
    await expect(
      guarded.settle(payment('c', 9), requirements()),
    ).rejects.toThrow('node down');

    inner.settle.mockResolvedValueOnce(settled);
    await expect(guarded.settle(payment('c', 9), requirements())).resolves.toBe(
      settled,
    );
  });

  it('leaves a malformed payload for the package to reject', async () => {
    const { inner, guarded } = setup();
    inner.settle.mockResolvedValue(settled);
    await guarded.settle(
      { payload: {} } as unknown as PaymentPayload,
      requirements(),
    );
    expect(inner.settle).toHaveBeenCalledTimes(1);
  });
});
