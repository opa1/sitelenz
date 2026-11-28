import { withSubmissionRecording } from './recording-signer';
import { runWithSubmissionListener } from './submission-context';

function setup() {
  const order: string[] = [];
  const signer = {
    getAddress: () => 'account-b',
    submitTransaction: jest.fn((tx: string) => {
      order.push('submitted');
      return Promise.resolve(`hash-of-${tx}`);
    }),
  };
  const recording = withSubmissionRecording(signer, (tx: string) =>
    Promise.resolve(`hash-of-${tx}`),
  );
  return { order, signer, recording };
}

describe('withSubmissionRecording', () => {
  it('announces the locally computed hash before submitting', async () => {
    const { order, recording } = setup();
    const listener = jest.fn((hash: string) => {
      order.push(`recorded ${hash}`);
      return Promise.resolve();
    });

    await expect(
      runWithSubmissionListener(listener, () =>
        recording.submitTransaction('tx'),
      ),
    ).resolves.toBe('hash-of-tx');
    expect(order).toEqual(['recorded hash-of-tx', 'submitted']);
  });

  it('does not submit when recording fails', async () => {
    const { signer, recording } = setup();
    await expect(
      runWithSubmissionListener(
        () => Promise.reject(new Error('payment_record_unavailable')),
        () => recording.submitTransaction('tx'),
      ),
    ).rejects.toThrow('payment_record_unavailable');
    expect(signer.submitTransaction).not.toHaveBeenCalled();
  });

  it('does not submit when nobody can record', async () => {
    const { signer, recording } = setup();
    await expect(recording.submitTransaction('tx')).rejects.toThrow(
      'no_payment_recorder',
    );
    expect(signer.submitTransaction).not.toHaveBeenCalled();
  });

  it('keeps concurrent settlements on their own listeners', async () => {
    const { recording } = setup();
    const seen: Record<string, string[]> = { one: [], two: [] };
    await Promise.all(
      ['one', 'two'].map((name) =>
        runWithSubmissionListener(
          (hash) => {
            seen[name].push(hash);
            return Promise.resolve();
          },
          () => recording.submitTransaction(name),
        ),
      ),
    );
    expect(seen).toEqual({ one: ['hash-of-one'], two: ['hash-of-two'] });
  });

  it("also records the node's hash when it differs from the computed one", async () => {
    const { signer, recording } = setup();
    signer.submitTransaction.mockResolvedValue('node-hash');
    const recorded: string[] = [];

    await expect(
      runWithSubmissionListener(
        (hash) => {
          recorded.push(hash);
          return Promise.resolve();
        },
        () => recording.submitTransaction('tx'),
      ),
    ).resolves.toBe('node-hash');
    expect(recorded).toEqual(['hash-of-tx', 'node-hash']);
  });

  it('still returns the node hash when recording it fails', async () => {
    const { signer, recording } = setup();
    signer.submitTransaction.mockResolvedValue('node-hash');

    await expect(
      runWithSubmissionListener(
        (hash) =>
          hash === 'node-hash'
            ? Promise.reject(new Error('db down'))
            : Promise.resolve(),
        () => recording.submitTransaction('tx'),
      ),
    ).resolves.toBe('node-hash');
  });

  it('keeps the rest of the signer', () => {
    expect(setup().recording.getAddress()).toBe('account-b');
  });
});
