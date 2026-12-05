import { lookup as dnsLookup } from 'node:dns';
import { isIP } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';

/** Thrown when a request would reach a private or internal address. */
export class BlockedAddressError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockedAddressError';
  }
}

function ipv4Parts(ip: string): number[] | null {
  const parts = ip.split('.').map(Number);
  return parts.length === 4 && parts.every((p) => Number.isInteger(p))
    ? parts
    : null;
}

/** True for any address that is not a public, routable internet address. */
export function isPrivateAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) {
    const [a, b, c] = ipv4Parts(ip) as [number, number, number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113) ||
      a >= 224
    );
  }
  if (kind === 6) {
    const text = ip.toLowerCase();
    // IPv4-mapped (::ffff:a.b.c.d or ::ffff:xxxx:xxxx) and NAT64: judge the IPv4.
    const mapped = text.match(/^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped?.[1]) return isPrivateAddress(mapped[1]);
    const hex = text.match(
      /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/,
    );
    if (hex?.[1] && hex[2]) {
      const hi = parseInt(hex[1], 16);
      const lo = parseInt(hex[2], 16);
      return isPrivateAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    const first = parseInt(text.split(':')[0] || '0', 16);
    return (
      text === '::' ||
      text === '::1' ||
      (first & 0xfe00) === 0xfc00 || // fc00::/7 unique local
      (first & 0xffc0) === 0xfe80 || // fe80::/10 link local
      (first & 0xff00) === 0xff00 || // multicast
      text.startsWith('2001:db8:') || // documentation
      text.startsWith('2001:0db8:')
    );
  }
  return true; // not an address at all: not trusted
}

const INTERNAL_NAME =
  /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain)$/i;

/**
 * Checks a URL before any request: http or https only, no credentials, no
 * private or internal host. Names are checked again when they are resolved
 * (see `guardedLookup`), so a name that points inside is refused too.
 */
export function assertPublicUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new BlockedAddressError('The URL is not valid');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new BlockedAddressError('Only http and https URLs are allowed');
  }
  if (url.username || url.password) {
    throw new BlockedAddressError(
      'URLs with a user name or password are not allowed',
    );
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) {
    if (isPrivateAddress(host)) {
      throw new BlockedAddressError(
        'Requests to private or internal addresses are blocked',
      );
    }
    return url;
  }
  // Numeric forms such as 2130706433 or 0x7f.1 are not names.
  if (
    /^[0-9.x]+$/i.test(host) ||
    INTERNAL_NAME.test(host) ||
    !host.includes('.')
  ) {
    throw new BlockedAddressError(
      'Requests to private or internal addresses are blocked',
    );
  }
  return url;
}

type Resolved = { address: string; family: number };

/**
 * A DNS lookup for the connection itself: every address a name resolves to
 * must be public, or the connection fails. This closes the gap between
 * checking a name and connecting to it.
 */
export function guardedLookup(
  resolve: (
    hostname: string,
    callback: (error: Error | null, addresses: Resolved[]) => void,
  ) => void = (hostname, callback) =>
    dnsLookup(hostname, { all: true }, (error, addresses) =>
      callback(error, addresses),
    ),
) {
  return (
    hostname: string,
    options: { all?: boolean },
    callback: (...args: unknown[]) => void,
  ): void => {
    resolve(hostname, (error, addresses) => {
      if (error) return callback(error);
      const blocked = addresses.find((a) => isPrivateAddress(a.address));
      if (blocked || addresses.length === 0) {
        return callback(
          new BlockedAddressError(
            'Requests to private or internal addresses are blocked',
          ),
        );
      }
      if (options.all) return callback(null, addresses);
      const [first] = addresses as [Resolved];
      return callback(null, first.address, first.family);
    });
  };
}

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * The fetch used for everything that leaves this machine. It never follows a
 * redirect (the caller sees it and asks again, and the new address is checked
 * like any other), and it only connects to public addresses.
 */
export function createGuardedFetch(): Fetcher {
  const dispatcher = new Agent({
    connect: { lookup: guardedLookup() as never },
  });
  return async (input, init) => {
    assertPublicUrl(input);
    return (await undiciFetch(input, {
      ...(init as object),
      redirect: 'manual',
      dispatcher,
    } as never)) as unknown as Response;
  };
}
