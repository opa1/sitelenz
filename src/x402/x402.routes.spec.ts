import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { AiSummaryController } from '../analyze/ai-summary/ai-summary.controller';
import { BusinessController } from '../analyze/business/business.controller';
import { CreateAnalyzeJobDto } from '../analyze/dto/create-analyze-job.dto';
import { ANALYZE_ENDPOINT_CATALOG } from '../analyze/analyze-endpoint-catalog';
import { FullController } from '../analyze/full/full.controller';
import { PerformanceController } from '../analyze/performance/performance.controller';
import { ScreenshotsController } from '../analyze/screenshots/screenshots.controller';
import { SecurityController } from '../analyze/security/security.controller';
import { SeoController } from '../analyze/seo/seo.controller';
import { StandardController } from '../analyze/standard/standard.controller';
import { TechnologyController } from '../analyze/technology/technology.controller';
import { UxAccessibilityController } from '../analyze/ux-accessibility/ux-accessibility.controller';
import { X402Guard } from './x402.guard';

// Jest cannot load the ESM dependencies under @x402/avm.
jest.mock('@x402/avm', () => ({
  ALGORAND_MAINNET_GENESIS_HASH: 'mainnet-genesis',
  ALGORAND_TESTNET_GENESIS_HASH: 'testnet-genesis',
}));

/**
 * X402Guard settles only after validating the request itself: it lets POST
 * through after checking a CreateAnalyzeJobDto body, and nothing else. This
 * spec fails if a paid route stops fitting that, which would bring back
 * charge-then-refuse.
 */
const controllers = [
  AiSummaryController,
  BusinessController,
  FullController,
  PerformanceController,
  ScreenshotsController,
  SecurityController,
  SeoController,
  StandardController,
  TechnologyController,
  UxAccessibilityController,
];

const paidRoutes = controllers.flatMap((controller) => {
  const prototype = controller.prototype as unknown as Record<string, object>;
  return Object.getOwnPropertyNames(prototype)
    .filter((name) =>
      (
        (Reflect.getMetadata(GUARDS_METADATA, prototype[name]) ??
          []) as unknown[]
      ).includes(X402Guard),
    )
    .map((name) => ({
      route: `${controller.name}.${name}`,
      method: Reflect.getMetadata(
        METHOD_METADATA,
        prototype[name],
      ) as RequestMethod,
      parameters: (Reflect.getMetadata(
        'design:paramtypes',
        controller.prototype,
        name,
      ) ?? []) as unknown[],
    }));
});

describe('paid routes', () => {
  it('cover every endpoint in the catalog', () => {
    expect(controllers).toHaveLength(ANALYZE_ENDPOINT_CATALOG.length);
    expect(paidRoutes).toHaveLength(controllers.length * 2);
  });

  it.each(paidRoutes.filter((r) => r.method === RequestMethod.POST))(
    '$route takes the body the guard validates',
    ({ parameters }) => {
      expect(parameters).toContain(CreateAnalyzeJobDto);
    },
  );

  it.each(paidRoutes.filter((r) => r.method !== RequestMethod.POST))(
    '$route is a GET probe without a body',
    ({ method, parameters }) => {
      expect(method).toBe(RequestMethod.GET);
      expect(parameters).toEqual([]);
    },
  );
});
