// Canonical Context Assembler & Fail-Closed Validation
// Part of DERIVE I1-B2.2: Provider-Neutral Intelligence Boundary, Catalog Provenance & Trust Closure

import type {
  AssembledRoutineContext,
  Goal,
  RoutineComplexity,
  ProductCostPreference,
  MiddayFeel,
  ProductCategory,
} from './types.ts';
import { VALID_CATEGORIES } from './validator.ts';

// Exact canonical enums strictly matching src/types/schema.ts
const ALLOWED_PRIMARY_GOALS = new Set<string>([
  'breakouts',
  'dark_spots',
  'dryness',
  'oiliness',
  'texture',
  'redness',
  'fine_lines',
  'simplify',
  'maintain',
]);

const ALLOWED_COMPLEXITY = new Set<string>([
  'simple',
  'balanced',
  'maximize',
]);

const ALLOWED_COST = new Set<string>([
  'value',
  'balanced',
  'premium',
]);

const ALLOWED_MIDDAY_FEEL = new Set<string>([
  'dry_tight',
  'comfortable',
  'oily_shiny',
  'combination',
  'unsure',
]);

const ALLOWED_PREGNANCY_STATUS = new Set<string>([
  'yes',
  'no',
  'prefer_not_to_say',
  'unanswered',
]);

const ALLOWED_SENSITIVITIES_STATUS = new Set<string>([
  'none_known',
  'reported',
  'unanswered',
]);

export interface ContextAssemblyResult {
  valid: boolean;
  code?: 'INTAKE_CONTEXT_INVALID';
  context?: AssembledRoutineContext;
  error?: string;
}

export function assembleCanonicalContext(
  skinProfile: any,
  payloadSnapshot: any,
  photos?: any[]
): ContextAssemblyResult {
  if (!skinProfile && !payloadSnapshot) {
    return {
      valid: false,
      code: 'INTAKE_CONTEXT_INVALID',
      error: 'No skin profile or onboarding submission snapshot found.',
    };
  }

  const requireEnum = <T extends string>(
    field: string,
    value: unknown,
    allowed: Set<string>,
  ): { ok: true; value: T } | { ok: false; result: ContextAssemblyResult } => {
    if (typeof value !== 'string' || !allowed.has(value)) {
      return {
        ok: false,
        result: {
          valid: false,
          code: 'INTAKE_CONTEXT_INVALID',
          error: `Invalid or missing ${field} '${value}'. Must be one of canonical values.`,
        },
      };
    }
    return { ok: true, value: value as T };
  };
  const pickArray = (primary: unknown, fallback: unknown): unknown[] =>
    Array.isArray(primary) ? primary : Array.isArray(fallback) ? fallback : [];

  const primaryGoalRes = requireEnum<Goal>('primaryGoal', skinProfile?.primary_goal || payloadSnapshot?.primaryGoal, ALLOWED_PRIMARY_GOALS);
  if (!primaryGoalRes.ok) return primaryGoalRes.result;
  const primaryGoal = primaryGoalRes.value;

  const complexityRes = requireEnum<RoutineComplexity>('routineComplexity', skinProfile?.routine_complexity || payloadSnapshot?.routineComplexity, ALLOWED_COMPLEXITY);
  if (!complexityRes.ok) return complexityRes.result;
  const routineComplexity = complexityRes.value;

  const costRes = requireEnum<ProductCostPreference>('costPreference', skinProfile?.cost_preference || payloadSnapshot?.costPreference, ALLOWED_COST);
  if (!costRes.ok) return costRes.result;
  const costPreference = costRes.value;

  const middayRes = requireEnum<MiddayFeel>('middayFeel', skinProfile?.midday_feel || payloadSnapshot?.middayFeel, ALLOWED_MIDDAY_FEEL);
  if (!middayRes.ok) return middayRes.result;
  const middayFeel = middayRes.value;

  const rawSecondary = pickArray(skinProfile?.secondary_goals, payloadSnapshot?.secondaryGoals);

  for (const g of rawSecondary) {
    if (typeof g !== 'string' || !ALLOWED_PRIMARY_GOALS.has(g)) {
      return {
        valid: false,
        code: 'INTAKE_CONTEXT_INVALID',
        error: `Invalid secondary goal '${g}'. Must be one of canonical goals.`,
      };
    }
  }

  // 6. Safety Context
  const safety = payloadSnapshot?.safetyContext || {};
  const isPregnant =
    skinProfile?.is_pregnant_or_nursing === true ||
    safety.isPregnantOrNursing === true ||
    skinProfile?.pregnancy_status === 'yes';

  const rawPregStatus = skinProfile?.pregnancy_status || safety.pregnancyStatus || (isPregnant ? 'yes' : 'unanswered');
  if (!ALLOWED_PREGNANCY_STATUS.has(rawPregStatus)) {
    return {
      valid: false,
      code: 'INTAKE_CONTEXT_INVALID',
      error: `Invalid pregnancyStatus '${rawPregStatus}'.`,
    };
  }
  if (isPregnant && rawPregStatus !== 'yes') {
    return {
      valid: false,
      code: 'INTAKE_CONTEXT_INVALID',
      error: `Contradictory pregnancy state: isPregnantOrNursing is true while pregnancyStatus is '${rawPregStatus}'.`,
    };
  }

  const rawSensStatus = skinProfile?.sensitivities_status || safety.sensitivitiesStatus || 'unanswered';
  if (!ALLOWED_SENSITIVITIES_STATUS.has(rawSensStatus)) {
    return {
      valid: false,
      code: 'INTAKE_CONTEXT_INVALID',
      error: `Invalid sensitivitiesStatus '${rawSensStatus}'.`,
    };
  }

  // 7. Confirmed Products (Must have valid non-empty identity, zero fake fallback)
  const confirmedRaw = payloadSnapshot?.confirmedProducts ?? skinProfile?.confirmed_products ?? skinProfile?.confirmedProducts ?? [];
  if (!Array.isArray(confirmedRaw)) {
    return {
      valid: false,
      code: 'INTAKE_CONTEXT_INVALID',
      error: 'Confirmed shelf products must be an array.',
    };
  }
  const confirmedProducts: Array<{
    brand: string;
    name: string;
    category?: ProductCategory | string;
    keyActives?: string[];
    submittedCatalogId?: string;
    isCatalogStandard?: boolean;
  }> = [];

  for (const p of confirmedRaw) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      return {
        valid: false,
        code: 'INTAKE_CONTEXT_INVALID',
        error: 'Confirmed shelf product entry must be an object.',
      };
    }
    const rawBrand = p.brand ?? p.detectedBrand ?? '';
    const rawName = p.name ?? p.detectedName ?? p.productName ?? '';
    if (typeof rawBrand !== 'string' || typeof rawName !== 'string') {
      return {
        valid: false,
        code: 'INTAKE_CONTEXT_INVALID',
        error: 'Confirmed shelf product brand and name must be strings.',
      };
    }
    const brand = rawBrand.trim();
    const name = rawName.trim();

    if (!brand || !name) {
      return {
        valid: false,
        code: 'INTAKE_CONTEXT_INVALID',
        error: 'Confirmed shelf product has malformed identity: missing non-empty brand or product name.',
      };
    }

    const rawCat = typeof p.category === 'string' ? p.category.toLowerCase() : 'other';
    const category = VALID_CATEGORIES.has(rawCat) ? (rawCat as ProductCategory) : 'other';

    confirmedProducts.push({
      brand,
      name,
      category,
      keyActives: Array.isArray(p.keyActives) ? p.keyActives : [],
      submittedCatalogId: p.isCatalogStandard === true && typeof p.id === 'string' ? p.id : undefined,
      isCatalogStandard: p.isCatalogStandard === true,
    });
  }

  const context: AssembledRoutineContext = {
    userId: skinProfile?.user_id || payloadSnapshot?.userId || '',
    primaryGoal: primaryGoal as Goal,
    secondaryGoals: rawSecondary as Goal[],
    routineComplexity: routineComplexity as RoutineComplexity,
    costPreference: costPreference as ProductCostPreference,
    middayFeel: middayFeel as MiddayFeel,
    postCleanseTightness:
      skinProfile?.post_cleanse_tightness ?? payloadSnapshot?.postCleanseTightness ?? false,
    isPregnantOrNursing: isPregnant,
    pregnancyStatus: rawPregStatus as 'yes' | 'no' | 'prefer_not_to_say' | 'unanswered',
    sensitivitiesStatus: rawSensStatus as 'none_known' | 'reported' | 'unanswered',
    knownSensitivities: pickArray(skinProfile?.known_sensitivities, safety.knownSensitivities) as string[],
    activePrescriptions: pickArray(skinProfile?.active_prescriptions, payloadSnapshot?.activePrescriptions) as string[],
    confirmedProducts,
    productReactions: Array.isArray(payloadSnapshot?.productReactions) ? payloadSnapshot.productReactions : [],
    formulaSnapshots: Array.isArray(payloadSnapshot?.formulaSnapshots) ? payloadSnapshot.formulaSnapshots : [],
    pihTendencyAnswer: payloadSnapshot?.pihTendencyAnswer || undefined,
    photoMetadata: (photos || []).map((ph: any) => ({
      photoType: ph.photo_type || ph.photoType,
      storagePath: ph.storage_path || ph.storagePath,
    })),
  };

  return { valid: true, context };
}
