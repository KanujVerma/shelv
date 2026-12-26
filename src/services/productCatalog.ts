import type { CatalogProductDetail, CatalogProductSummary } from '../contracts/ProductCatalog.ts';
import type { ContinueProductIngredientsInput, ContinueProductIngredientsResult, ProductResolutionResult, ResolveProductIdentityInput } from '../contracts/ProductIdentityResolver.ts';
import { ProductCategorySchema } from '../types/schema.ts';
import { supabase } from './supabase.ts';
import { IngredientPanelAttemptResponseError, parseIngredientPanelAttemptReceipt } from '../contracts/IngredientPanelAttempt.ts';
import { parseProductTruthSnapshot } from '../contracts/productTruthValidation.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FORMULA_STATES = new Set(['unverified','verified_variant_available','multiple_versions']);
const RESOLUTION_STATES = new Set([
  'verified_product_formula','identified_formula_unverified','ambiguous_candidates',
  'formula_only','insufficient_evidence',
]);

type CatalogClient = {
  functions: {
    invoke: (
      name: string,
      options: { body: Record<string, unknown>; headers?: Record<string, string> },
    ) => Promise<{ data: unknown; error: unknown }>;
  };
};

function catalogClient(client?: CatalogClient): CatalogClient {
  const selected = client || supabase;
  if (!selected) throw new Error('Product catalog is unavailable');
  return selected;
}
function validSummary(value: unknown): value is CatalogProductSummary {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return Boolean(typeof row.productId === 'string' && UUID.test(row.productId)
    && typeof row.brand === 'string' && row.brand.trim()
    && typeof row.name === 'string' && row.name.trim()
    && ProductCategorySchema.safeParse(row.category).success
    && row.isCatalogStandard === true
    && Number.isInteger(row.variantCount) && (row.variantCount as number) >= 0
    && typeof row.formulaState === 'string' && FORMULA_STATES.has(row.formulaState)
    && (row.imageUrl === null || (typeof row.imageUrl === 'string' && row.imageUrl.startsWith('https://'))));
}

export async function searchCatalogProducts(query: string, client?: CatalogClient): Promise<CatalogProductSummary[]> {
  const cleaned = query.trim().replace(/\s+/g, ' ');
  if (cleaned.length < 2) return [];
  if (cleaned.length > 80) throw new Error('Product search query is too long');
  const { data, error } = await catalogClient(client).functions.invoke('catalog-products', {
    body: { operation: 'search', query: cleaned, limit: 10 },
  });
  const payload = data && typeof data === 'object' ? data as { items?: unknown } : null;
  if (error || !Array.isArray(payload?.items) || payload.items.length > 20 || !payload.items.every(validSummary)) {
    throw new Error('Product search is unavailable');
  }
  return payload.items;
}

export async function getCatalogProductDetail(productId: string, client?: CatalogClient): Promise<CatalogProductDetail> {
  if (!UUID.test(productId)) throw new Error('Invalid product identity');
  const { data, error } = await catalogClient(client).functions.invoke('catalog-products', {
    body: { operation: 'detail', productId },
  });
  const payload = data && typeof data === 'object' ? data as { product?: unknown } : null;
  if (error || !validSummary(payload?.product)) throw new Error('Product detail is unavailable');
  const product = payload.product as CatalogProductDetail;
  if (product.productId !== productId || !Array.isArray(product.variants)
    || product.variants.length > 30 || typeof product.observedAt !== 'string') {
    throw new Error('Product detail is unavailable');
  }
  for (const variant of product.variants) {
    if (!UUID.test(variant.variantId)
      || !['verified','unverified','multiple_versions'].includes(variant.formulaState)
      || (variant.formulaState === 'verified') !== Boolean(variant.formula)) {
      throw new Error('Product detail is unavailable');
    }
  }
  return product as CatalogProductDetail;
}

export async function resolveCatalogIdentity(
  input: ResolveProductIdentityInput | ContinueProductIngredientsInput,
  client?: CatalogClient,
): Promise<ProductResolutionResult> {
  if (!UUID.test(input.requestId) || ('consumer' in input ? input.consumer !== 'scan' && input.consumer !== 'shelf'
    : !UUID.test(input.rootCaseId) || !UUID.test(input.parentSnapshotId))) {
    throw new Error('Invalid product resolution request');
  }
  const { data: rawData, error } = await catalogClient(client).functions.invoke('resolve-product-identity', {
    body: input as unknown as Record<string, unknown>,
  });
  const data = rawData && typeof rawData === 'object' ? rawData as Record<string, unknown> : null;
  if (!error && data?.kind === 'ingredient_panel_attempt') {
    const hasPanel = 'consumer' in input ? input.consumer === 'scan' && input.evidencePhotos?.some(photo => photo.role === 'ingredients')
      : input.evidencePhoto?.role === 'ingredients';
    if (!hasPanel || !input.scanSessionId) throw new Error('Ingredient processing could not be confirmed');
    throw new IngredientPanelAttemptResponseError(parseIngredientPanelAttemptReceipt(data, {
      requestId: input.requestId, scanSessionId: input.scanSessionId,
      ...('rootCaseId' in input ? { rootCaseId: input.rootCaseId, parentSnapshotId: input.parentSnapshotId } : {}),
    }));
  }
  const product = data?.product && typeof data.product === 'object' ? data.product as Record<string, unknown> : null;
  if (error || !data || typeof data.state !== 'string' || !RESOLUTION_STATES.has(data.state)
    || typeof data.caseId !== 'string' || !Array.isArray(data.candidates)
    || (data.product && (!product || typeof product.productId !== 'string' || !UUID.test(product.productId)))) {
    throw new Error('Product identity could not be confirmed');
  }
  if (data.truthSnapshot !== undefined) {
    const snapshot = parseProductTruthSnapshot(data.truthSnapshot);
    const formula = data.formula && typeof data.formula === 'object' ? data.formula as Record<string, unknown> : null;
    if (snapshot.resolutionCaseId !== data.caseId || snapshot.state !== data.state
      || (snapshot.product?.productId ?? null) !== (product?.productId ?? null)
      || (snapshot.product?.variantId ?? null) !== (product?.variantId ?? null)
      || (formula && formula.formulaVersionId !== snapshot.formula?.formulaVersionId)) {
      throw new Error('Product identity could not be confirmed');
    }
    data.truthSnapshot = snapshot;
  }
  return data as unknown as ProductResolutionResult;
}

/** Stable per-attempt UUID; callers may retain it for a response-loss retry. */
export function createCatalogRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    return (character === 'x' ? random : (random & 0x3) | 0x8).toString(16);
  });
}

/** Same-root child snapshot only; a photo alone does not verify a formula. */
export async function continueCatalogIngredients(input: ContinueProductIngredientsInput, client?: CatalogClient): Promise<ContinueProductIngredientsResult> {
  const result = await resolveCatalogIdentity(input, client) as ContinueProductIngredientsResult;
  if (result.attemptId !== input.rootCaseId || result.attemptRevision !== 2 || result.parentSnapshotId !== input.parentSnapshotId
    || !result.truthSnapshot || result.caseId === input.rootCaseId) throw new Error('Ingredient continuation could not be confirmed');
  return result;
}
