import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Lets the request that is settling a payment hear its transaction hash BEFORE
 * the transaction is submitted. The facilitator signer sits several layers
 * below the guard (resource server, facilitator, scheme), so the listener
 * travels with the async call chain. SDK-free, so Jest tests it directly.
 */
export type SubmissionListener = (txHash: string) => Promise<void>;

const listeners = new AsyncLocalStorage<SubmissionListener>();

export function runWithSubmissionListener<T>(
  listener: SubmissionListener,
  settle: () => Promise<T>,
): Promise<T> {
  return listeners.run(listener, settle);
}

/**
 * Called just before submission. Rejects, so that nothing is submitted, when
 * nobody can record the transaction or recording it fails.
 */
export async function announceSubmission(txHash: string): Promise<void> {
  const listener = listeners.getStore();
  if (!listener) throw new Error('no_payment_recorder');
  await listener(txHash);
}
