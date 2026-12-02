export const ENDPOINTS = [
  'technology',
  'seo',
  'security',
  'business',
  'performance',
  'ux-accessibility',
  'screenshots',
  'ai-summary',
  'standard',
  'full',
] as const;
export type Endpoint = (typeof ENDPOINTS)[number];
