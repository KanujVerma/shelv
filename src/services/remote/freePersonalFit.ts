import type { FreeSkinProfile, FreeSkinProfileInput, PersonalFitResult } from '../../contracts/FreePersonalFit.ts';
import { supabase } from '../supabase.ts';
import { invokeEdgeObject, type FunctionClient } from './edgeInvoke.ts';

const FIT_LABELS = new Set(['COULD_WORK', 'USE_WITH_CAUTION', 'NOT_ENOUGH_INFORMATION']);
const FIT_REASONS = new Set([
  'profile_missing', 'formula_unverified', 'profile_context_missing',
  'reported_ingredient_sensitivity', 'retinoid_pregnancy_context', 'multiple_cautions',
  'active_overlap', 'reactive_active', 'sensitivity_unresolved', 'goal_role_match', 'no_supported_fit_rule',
  'prior_product_reaction',
]);
const SKIN_BEHAVIORS = new Set(['dry_tight', 'comfortable', 'oily_shiny', 'combination', 'unsure']);
const REACTIVITIES = new Set(['reacts_easily', 'generally_tolerates', 'unsure']);
const PREGNANCY_STATUSES = new Set(['yes', 'no', 'prefer_not_to_say', 'unanswered']);
const SENSITIVITY_STATUSES = new Set(['none_known', 'reported', 'unanswered']);
const TREATMENT_STATUSES = new Set(['none', 'reported', 'unanswered']);
const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(item => typeof item === 'string');

async function invoke(body: object, client: FunctionClient | null = supabase): Promise<Record<string, unknown>> {
  return invokeEdgeObject('free-personal-fit', body, client, 'Personal fit is unavailable');
}

function profileFrom(value: unknown): FreeSkinProfile | null {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Personal profile is unavailable');
  const row = value as Record<string, unknown>;
  if (!isStringArray(row.goals) || !isStringArray(row.knownSensitivities)
    || !isStringArray(row.currentTreatments) || typeof row.updatedAt !== 'string'
    || typeof row.skinBehavior !== 'string' || !SKIN_BEHAVIORS.has(row.skinBehavior)
    || typeof row.reactivity !== 'string' || !REACTIVITIES.has(row.reactivity)
    || typeof row.pregnancyStatus !== 'string' || !PREGNANCY_STATUSES.has(row.pregnancyStatus)
    || typeof row.sensitivitiesStatus !== 'string' || !SENSITIVITY_STATUSES.has(row.sensitivitiesStatus)
    || typeof row.treatmentStatus !== 'string' || !TREATMENT_STATUSES.has(row.treatmentStatus)) {
    throw new Error('Personal profile is unavailable');
  }
  return row as unknown as FreeSkinProfile;
}

/** Call after the S-FREE-1 verified guest or permanent Auth session exists. */
export async function getFreeSkinProfile(client?: FunctionClient): Promise<FreeSkinProfile | null> {
  return profileFrom((await invoke({ operation: 'get_profile' }, client)).profile);
}

/** A complete snapshot; unknown choices remain explicit and are never defaulted to "no". */
export async function saveFreeSkinProfile(profile: FreeSkinProfileInput, client?: FunctionClient): Promise<FreeSkinProfile> {
  const result = profileFrom((await invoke({ operation: 'save_profile', profile }, client)).profile);
  if (!result) throw new Error('Personal profile is unavailable');
  return result;
}

export async function getPersonalFit(productId: string, variantId?: string, client?: FunctionClient): Promise<PersonalFitResult> {
  const response = await invoke({ operation: 'fit', productId, ...(variantId ? { variantId } : {}) }, client);
  const fit = response.fit;
  if (!fit || typeof fit !== 'object' || Array.isArray(fit)) throw new Error('Personal fit is unavailable');
  const value = fit as Record<string, unknown>;
  if (value.productId !== productId || (variantId && value.variantId !== variantId)
    || !FIT_LABELS.has(String(value.label)) || !FIT_REASONS.has(String(value.reason))
    || typeof value.explanation !== 'string' || !Array.isArray(value.evidenceUsed)
    || !Array.isArray(value.missingEvidence) || !Array.isArray(value.sources)
    || [...value.evidenceUsed, ...value.missingEvidence, ...value.sources].some((item) => typeof item !== 'string')
    || value.sources.some((source: string) => !/^https:\/\//.test(source))) {
    throw new Error('Personal fit is unavailable');
  }
  return fit as PersonalFitResult;
}
