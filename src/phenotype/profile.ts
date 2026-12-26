import type {
  ConfidenceLevel,
  EvidenceSource,
  ProvenancedValue,
  SkinPhenotypeProfile,
} from './types.ts';

/**
 * Creates a provenanced value with explicit evidence origin and categorical confidence.
 */
export function createProvenancedValue<T>(
  value: T,
  source: EvidenceSource,
  confidence: ConfidenceLevel = 'medium',
  userConfirmed: boolean = false,
  observedAt: string = new Date().toISOString()
): ProvenancedValue<T> {
  return {
    value,
    source,
    confidence,
    userConfirmed,
    observedAt,
  };
}

/**
 * Invariant: A member-confirmed value strictly outranks an unconfirmed photo estimate.
 *
 * Stale or unconfirmed estimates cannot supersede active confirmed member truth.
 * Only explicit user confirmation/correction can overwrite a confirmed value.
 */
export function setOrConfirmPhenotypeValue<T>(
  current: ProvenancedValue<T> | undefined,
  incoming: ProvenancedValue<T>
): ProvenancedValue<T> {
  if (current?.userConfirmed && !incoming.userConfirmed) {
    return current;
  }

  if (incoming.userConfirmed) {
    return {
      ...incoming,
      userConfirmed: true,
      observedAt: incoming.observedAt || new Date().toISOString(),
    };
  }

  return incoming;
}

/**
 * Merges updates into a SkinPhenotypeProfile while enforcing confirmation invariants.
 */
function mergeProfileField<K extends keyof SkinPhenotypeProfile>(
  target: SkinPhenotypeProfile,
  current: SkinPhenotypeProfile,
  updates: Partial<SkinPhenotypeProfile>,
  key: K
): void {
  const incomingVal = updates[key];
  if (incomingVal !== undefined) {
    target[key] = setOrConfirmPhenotypeValue(
      current[key] as ProvenancedValue<unknown> | undefined,
      incomingVal as ProvenancedValue<unknown>
    ) as SkinPhenotypeProfile[K];
  }
}

export function updatePhenotypeProfile(
  current: SkinPhenotypeProfile,
  updates: Partial<SkinPhenotypeProfile>
): SkinPhenotypeProfile {
  const result: SkinPhenotypeProfile = { ...current };

  const keys: (keyof SkinPhenotypeProfile)[] = [
    'pigmentationFamily',
    'undertone',
    'sunResponse',
    'pihTendency',
    'whiteCastConcern',
    'razorBumpHistory',
    'hairCurlPattern',
  ];

  for (const key of keys) {
    mergeProfileField(result, current, updates, key);
  }

  return result;
}
