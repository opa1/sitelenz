import { dollars } from '../discovery/discovery-content';

type Json = unknown;

const PRICE = /\$[0-9]+(?:\.[0-9]+)?/g;
const ENDPOINT_PATH = /^\/v1\/analyze\/([a-z-]+)(?:\/|$)/;

/** Rewrites the dollar amounts in every string below `node` to `price`. */
function rewriteText(node: Json, price: string): Json {
  if (typeof node === 'string') return node.replace(PRICE, price);
  if (Array.isArray(node)) return node.map((item) => rewriteText(item, price));
  if (node && typeof node === 'object') {
    return Object.fromEntries(
      Object.entries(node).map(([key, value]) => [
        key,
        rewriteText(value, price),
      ]),
    );
  }
  return node;
}

/** In the catalog's example, each entry's price follows the entry's own path. */
function rewriteCatalogExample(
  node: Json,
  prices: Record<string, number>,
): Json {
  if (Array.isArray(node)) {
    return node.map((item) => rewriteCatalogExample(item, prices));
  }
  if (node && typeof node === 'object') {
    const entry = node as Record<string, Json>;
    const match =
      typeof entry.path === 'string' ? ENDPOINT_PATH.exec(entry.path) : null;
    const price = match?.[1] ? prices[match[1]] : undefined;
    return Object.fromEntries(
      Object.entries(entry).map(([key, value]) => [
        key,
        key === 'price' && price !== undefined && typeof value === 'string'
          ? // The same form GET /v1/analyze itself answers with.
            `$${price}`
          : rewriteCatalogExample(value, prices),
      ]),
    );
  }
  return node;
}

/**
 * The prices written in the OpenAPI document come from the decorators, which
 * cannot know the configured prices. This replaces every dollar amount under
 * an endpoint's own paths with that endpoint's configured price, so the
 * document cannot advertise a price the API does not charge. Nothing but the
 * amounts changes.
 */
export function applyConfiguredPrices<T extends { paths?: Json }>(
  document: T,
  prices: Record<string, number>,
): T {
  const paths = (document.paths ?? {}) as Record<string, Json>;
  for (const [path, item] of Object.entries(paths)) {
    if (path === '/v1/analyze') {
      paths[path] = rewriteCatalogExample(item, prices);
      continue;
    }
    const name = ENDPOINT_PATH.exec(path)?.[1];
    const price = name ? prices[name] : undefined;
    if (price !== undefined) paths[path] = rewriteText(item, dollars(price));
  }
  return document;
}
