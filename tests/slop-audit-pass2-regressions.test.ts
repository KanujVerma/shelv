import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { AutoCaptureStateMachine } from '../src/components/camera/AutoCaptureStateMachine.ts';
import { evaluatePersonalDecision } from '../src/domain/personal-decision/evaluate.ts';
import { input } from './fixtures/p0b/policy.ts';
import { useFreeAccessStore } from '../src/stores/freeAccessStore.ts';
import { createCheckCaptureBridge } from '../src/presentation/capture/checkCaptureAdapter.ts';
import { CaptureProcessingError } from '../src/presentation/capture/freeEvidenceProcessor.ts';
import { createIngredientPanelSession, IngredientPanelAttemptError } from '../src/presentation/capture/ingredientPanelSession.ts';
import { enforceScanSafety, type MemberIntelligenceContext } from '../supabase/functions/_shared/intelligence.ts';
import { identityEvidenceText } from '../supabase/functions/_shared/product-identity.ts';
import { mapConciergeAdvisorDirectory } from '../src/contracts/ConciergePortalMapping.ts';
import { buildPaymentCall } from '../supabase/functions/concierge-payments/contract.ts';
import { evaluateCheckinSubmission } from '../supabase/functions/concierge-checkins/submissions.ts';
import { assembleCanonicalContext } from '../supabase/functions/propose-routine/context.ts';
import { validateRoutineProposal, validateSensitivities } from '../supabase/functions/propose-routine/validator.ts';
import { CustomerController } from '../src/presentation/personal-decision/customerController.ts';
import { createProductLinkController } from '../src/presentation/product-links/controller.ts';
import { createLivePersonalizationGateway } from '../src/presentation/personalization/liveGateway.ts';
import { evaluateTintCompatibility } from '../src/phenotype/tint-compatibility.ts';
import { useOnboardingStore } from '../src/stores/onboardingStore.ts';
import { explainIngredientCaution, inferIngredientSignals } from '../src/services/ai-workflows/ingredient-intelligence.ts';
import { generateRoutineProposal } from '../src/services/ai-workflows/routine-generator.ts';

const read = (relPath: string) => readFileSync(new URL(`../${relPath}`, import.meta.url), 'utf8');

test('shelv__c0652: enforceScanSafety never downgrades not_good_fit and prioritizes confirmed_allergy', () => {
  const baseContext: MemberIntelligenceContext = {
    profile: {
      primaryGoal: 'texture',
      secondaryGoals: [],
      routineComplexity: 'simple',
      costPreference: 'balanced',
      middayFeel: 'comfortable',
      postCleanseTightness: false,
      knownSensitivities: ['fragrance'],
      sensitivitiesStatus: 'reported',
      activePrescriptions: [],
      pregnancyStatus: 'yes',
    },
    shelfProducts: [],
    activeRoutine: null,
    reactions: [],
    ingredientSignals: [
      { ingredientName: 'niacinamide', confidence: 'strong_signal', evidenceCount: 2, contradictoryToleranceEvidence: [] },
      { ingredientName: 'retinol', confidence: 'confirmed_allergy', evidenceCount: 1, contradictoryToleranceEvidence: [] },
    ],
    recentCheckIns: [],
    photoContext: [],
  };
  const scan = {
    productName: 'Retinol Cream',
    brand: 'Lab',
    category: 'treatment' as const,
    keyActives: ['retinol', 'niacinamide'],
    verdict: 'could_work' as const,
    verdictLabel: 'COULD WORK',
    verdictSummary: 'Initial summary',
    reason: 'Initial summary',
    factsUsedToDecide: ['Fact 1'],
    whyBullets: ['Fact 1'],
  };
  const result = enforceScanSafety(scan, baseContext, ['fragrance', 'niacinamide', 'retinol']);
  assert.equal(result.verdict, 'not_good_fit');
  assert.match(result.verdictSummary, /pregnancy|sensitivity|allergy/i);

  const pregnancyOnly = { ...baseContext, profile: { ...baseContext.profile, knownSensitivities: [], sensitivitiesStatus: 'none_known' as const } };
  const pregResult = enforceScanSafety(scan, { ...pregnancyOnly, ingredientSignals: [baseContext.ingredientSignals[0]] }, ['niacinamide', 'retinol']);
  assert.equal(pregResult.verdict, 'not_good_fit');
  assert.match(pregResult.verdictSummary, /pregnancy/i);

  const signalOrder = { ...baseContext, profile: { ...baseContext.profile, pregnancyStatus: 'no' as const, knownSensitivities: [], sensitivitiesStatus: 'none_known' as const } };
  const allergyWins = enforceScanSafety(scan, signalOrder, ['niacinamide', 'retinol']);
  assert.equal(allergyWins.verdict, 'not_good_fit');
  assert.match(allergyWins.verdictSummary, /confirmed allergy/i);
});

test('shelv__c0521/c0523: retinoid/exfoliant active_overlap is symmetric and reports both actives', () => {
  // Profile treatment: topical_retinoid + candidate exfoliant
  const i1 = input();
  i1.profile!.treatments = { state: 'reported', values: ['topical_retinoid'] };
  if (i1.product.formula.state === 'known') i1.product.formula.value.ingredients = ['salicylic acid'];
  const p1 = evaluatePersonalDecision(i1);
  assert.equal(p1.action.kind, 'USE_WITH_CAUTION');
  assert.ok(p1.findings.some((f) => f.kind === 'active_overlap' && f.display?.kind === 'ingredient_context' && f.display.ingredient === 'salicylic acid'));

  // Profile treatment: exfoliating_acid + candidate with BOTH retinoid and exfoliant
  const i2 = input();
  i2.profile!.treatments = { state: 'reported', values: ['exfoliating_acid'] };
  if (i2.product.formula.state === 'known') i2.product.formula.value.ingredients = ['retinol', 'glycolic acid'];
  const p2 = evaluatePersonalDecision(i2);
  const terms2 = p2.findings
    .filter((f) => f.kind === 'active_overlap' && f.display?.kind === 'ingredient_context')
    .map((f) => f.display?.kind === 'ingredient_context' ? f.display.ingredient : '');
  assert.deepEqual(new Set(terms2), new Set(['retinol', 'glycolic acid']));

  // Current routine: retinoid + candidate exfoliant
  const i3 = input();
  if (i3.product.formula.state === 'known') i3.product.formula.value.ingredients = ['lactic acid'];
  i3.routine!.items = [{
    id: 'ret-1', productId: 'existing-ret', variantId: 'v1', formulaVersionId: 'f1',
    category: { state: 'known', value: 'treatment', sourceIds: ['routine-label'] },
    ingredients: { state: 'known', value: ['adapalene'], sourceIds: ['routine-label'] },
    state: 'current', timing: 'pm', frequency: 'few_times_weekly',
  }];
  const p3 = evaluatePersonalDecision(i3);
  assert.equal(p3.action.kind, 'USE_WITH_CAUTION');
  assert.ok(p3.routineImpacts.some((impact) => impact.kind === 'active_overlap' && impact.id.endsWith(':lactic acid')));

  // Current routine: exfoliating acid + candidate with BOTH retinoid and exfoliant
  const i4 = input();
  if (i4.product.formula.state === 'known') i4.product.formula.value.ingredients = ['retinol', 'salicylic acid'];
  i4.routine!.items = [{
    id: 'acid-1', productId: 'existing-acid', variantId: 'v1', formulaVersionId: 'f1',
    category: { state: 'known', value: 'treatment', sourceIds: ['routine-label'] },
    ingredients: { state: 'known', value: ['glycolic acid'], sourceIds: ['routine-label'] },
    state: 'current', timing: 'pm', frequency: 'few_times_weekly',
  }];
  const p4 = evaluatePersonalDecision(i4);
  const impactIds4 = p4.routineImpacts.filter((x) => x.kind === 'active_overlap').map((x) => x.id);
  assert.ok(impactIds4.some((id) => id.endsWith(':retinol')));
  assert.ok(impactIds4.some((id) => id.endsWith(':salicylic acid')));
});

test('shelv__c0417: AutoCaptureStateMachine stays in AUTO_CAPTURE without re-triggering or resetting', () => {
  const sm = new AutoCaptureStateMachine({ targetAngle: 'front', requiredHoldDurationMs: 500 });
  const good = { hasFace: true, yaw: 0, pitch: 0, roll: 0, centerX: 0.5, centerY: 0.5, faceWidthRatio: 0.45, captureQuality: 0.9 };
  assert.equal(sm.update(good, 0).state, 'READY_CANDIDATE');
  const trigger = sm.update(good, 500);
  assert.equal(trigger.state, 'AUTO_CAPTURE');
  assert.equal(trigger.shouldTriggerCapture, true);
  // Passing frame while in AUTO_CAPTURE must not trigger again.
  const second = sm.update(good, 600);
  assert.equal(second.state, 'AUTO_CAPTURE');
  assert.equal(second.shouldTriggerCapture, false);
  // Failing frame while in AUTO_CAPTURE must not reset to NOT_READY.
  const bad = sm.update({ hasFace: false }, 700);
  assert.equal(bad.state, 'AUTO_CAPTURE');
  assert.equal(bad.shouldTriggerCapture, false);
});

test('shelv__c0634: useFreeAccessStore.fail refuses to overwrite READY state', () => {
  useFreeAccessStore.getState().reset();
  const attempt = useFreeAccessStore.getState().start('user-1');
  const access = { userId: 'user-1', managedAccess: false } as Parameters<ReturnType<typeof useFreeAccessStore.getState>['ready']>[0];
  assert.equal(useFreeAccessStore.getState().ready(access, attempt), true);
  assert.equal(useFreeAccessStore.getState().fail('user-1', attempt), false);
  assert.equal(useFreeAccessStore.getState().status, 'READY');
  assert.equal(useFreeAccessStore.getState().access, access);
  useFreeAccessStore.getState().reset();
});

test('shelv__c0530: checkCaptureAdapter preserves recoverable CaptureProcessingError without charging attempt', async () => {
  for (const code of ['DAILY_LIMIT', 'ACCOUNT_CHANGED', 'PHOTO_TOO_LARGE', 'PHOTO_MIME_UNSUPPORTED'] as const) {
    const panels = createIngredientPanelSession(() => '00000000-0000-4000-8000-000000000001');
    const bridge = createCheckCaptureBridge({
      async process() { throw new CaptureProcessingError(code); },
    }, panels);
    await assert.rejects(
      bridge.processor.process([{ role: 'ingredients', kind: 'local_photo', value: 'file://panel.jpg' }]),
      (err: unknown) => err instanceof CaptureProcessingError && err.code === code,
    );
    assert.equal(panels.getState().phase, 'ready');
    assert.equal(panels.getState().attempts, 0);
  }
  const panels2 = createIngredientPanelSession(() => '00000000-0000-4000-8000-000000000002');
  let cancelCalls = 0;
  const wrapped = {
    ...panels2,
    cancel(ticket: Parameters<typeof panels2.cancel>[0]) { cancelCalls++; return panels2.cancel(ticket); },
  };
  const bridge2 = createCheckCaptureBridge({
    async process() { return { state: 'insufficient_evidence', candidates: [] }; },
  }, wrapped);
  await assert.rejects(
    bridge2.processor.process([{ role: 'ingredients', kind: 'local_photo', value: 'file://panel2.jpg' }]),
    IngredientPanelAttemptError,
  );
  assert.equal(cancelCalls, 0);
  assert.equal(panels2.getState().phase, 'retake');
});

test('shelv__c0004/c0461/c0373: layout, waitlist, and native capture guards', () => {
  const layout = read('app/_layout.tsx');
  const refreshStart = layout.indexOf('const refreshEstablishedMembership');
  const refreshEnd = layout.indexOf('if (AppState.currentState ===');
  assert.ok(refreshStart >= 0 && refreshEnd > refreshStart);
  assert.doesNotMatch(layout.slice(refreshStart, refreshEnd), /projection\.reset\(/);

  const waitlist = read('src/components/plan/PreviewPlanShell.tsx');
  const runStart = waitlist.indexOf('const run =');
  assert.ok(runStart >= 0);
  assert.match(waitlist.slice(runStart, runStart + 140), /const currentTicket = \+\+ticket\.current;/);

  const swift = read('modules/derive-face-capture/ios/DeriveFaceCaptureView.swift');
  assert.match(swift, /promiseQueue/);
  assert.match(swift, /guard self\.isSessionConfigured,\s*self\.captureSession\.isRunning/);
  assert.match(swift, /let session = captureSession\s*sessionQueue\.async/);
});

test('shelv__c0417/c0466: CameraCapture resets auto-capture HUD after rejected takePhoto or missing URI', async () => {
  const { componentHarness, textContent } = await import('./ux-profile-render.ts');
  let takePhotoImpl: () => Promise<{ uri?: string }> = async () => { throw new Error('NOT_READY'); };
  let takePhotoCalls = 0;
  let capturedFromCallback: string | null = null;
  const h = componentHarness('src/components/ui/CameraCapture.tsx', 'CameraCapture', {
    instruction: 'Center your face',
    type: 'face',
    qualityGating: { enabled: true, autoCapture: true, holdDurationMs: 500, targetAngle: 'front' },
    onCapture: (uri: string) => { capturedFromCallback = uri; },
  }, {
    effects: true,
    modules: {
      'react-native': {
        View: 'View', Text: 'Text', Image: 'Image', TouchableOpacity: 'TouchableOpacity',
        ActivityIndicator: 'ActivityIndicator',
        Dimensions: { get: () => ({ width: 390, height: 844 }) },
        Linking: { openSettings: async () => {} },
        StyleSheet: { create: (x: unknown) => x },
      },
      'expo-camera': { CameraView: 'CameraView', useCameraPermissions: () => [{ granted: true, canAskAgain: true }, async () => ({ granted: true })] },
      'expo-image-picker': { launchImageLibraryAsync: async () => ({ canceled: true, assets: [] }), MediaTypeOptions: { Images: 'Images' } },
      'expo-haptics': {
        notificationAsync: async () => {}, impactAsync: async () => {}, selectionAsync: async () => {},
        NotificationFeedbackType: { Success: 'Success' }, ImpactFeedbackStyle: { Medium: 'Medium', Light: 'Light', Heavy: 'Heavy' },
      },
      '@/modules/derive-face-capture': {
        DeriveFaceCaptureView: 'DeriveFaceCaptureView',
        isDeriveFaceCaptureSupported: () => true,
      },
      '@/src/components/camera/AutoCaptureStateMachine': {
        AutoCaptureStateMachine,
      },
    },
  });

  const realNow = Date.now;
  let now = 1000;
  Date.now = () => now;
  const good = { hasFace: true, yaw: 0, pitch: 0, roll: 0, centerX: 0.5, centerY: 0.5, faceWidthRatio: 0.45, captureQuality: 0.9 };
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  const triggerAutoCapture = async () => {
    const view = h.render().find((n) => n.type === 'DeriveFaceCaptureView');
    assert.ok(view);
    view.props.ref.current = { takePhoto: () => { takePhotoCalls++; return takePhotoImpl(); } };
    view.props.onFrameMetrics({ nativeEvent: good });
    now += 600;
    const view2 = h.render().find((n) => n.type === 'DeriveFaceCaptureView');
    assert.ok(view2);
    view2.props.onFrameMetrics({ nativeEvent: good });
    await flush();
  };

  try {
    h.render();
    // 1. Rejected takePhoto() resets state machine and clears 'Capturing...' HUD.
    await triggerAutoCapture();
    assert.equal(takePhotoCalls, 1);
    let nodes = h.render();
    assert.match(textContent(nodes), /Camera error during capture/);
    assert.doesNotMatch(textContent(nodes), /Capturing\.\.\./);

    // 2. Missing URI retries via auto-capture, then resets again.
    takePhotoImpl = async () => ({});
    now += 1000;
    await triggerAutoCapture();
    assert.equal(takePhotoCalls, 2);
    nodes = h.render();
    assert.match(textContent(nodes), /Unable to capture photo/);
    assert.doesNotMatch(textContent(nodes), /Capturing\.\.\./);

    // 3. Subsequent passing frame sequence completes auto-capture into review screen.
    takePhotoImpl = async () => ({ uri: 'file:///recovered.jpg' });
    now += 1000;
    await triggerAutoCapture();
    assert.equal(takePhotoCalls, 3);
    nodes = h.render();
    assert.match(textContent(nodes), /Review Your Capture/);
    const img = nodes.find((n) => n.type === 'Image');
    assert.equal(img?.props.source?.uri, 'file:///recovered.jpg');
    assert.equal(capturedFromCallback, null);
  } finally {
    Date.now = realNow;
    h.dispose();
  }
});

test('shelv__c0756/c0710/c0712/c0714/c0743: edge function security guards', () => {
  const webhook = read('supabase/functions/stripe-membership-webhook/index.ts');
  const secretIdx = webhook.indexOf('trustedServerValue("STRIPE_WEBHOOK_SECRET")');
  const constructTryIdx = webhook.indexOf('event = await stripe.webhooks.constructEventAsync(');
  assert.ok(secretIdx >= 0 && constructTryIdx > secretIdx);

  const onboard = read('supabase/functions/onboard-customer/index.ts');
  assert.match(onboard, /req\.method !== "POST"/);
  assert.match(onboard, /!isPlainObject\(rawBody\)/);
  assert.match(onboard, /!Array\.isArray\(safetyContext\.knownSensitivities\)/);
  assert.match(onboard, /function isOwnedSkinPhotoPath/);
  assert.match(onboard, /parts\.length !== 3/);
  assert.match(onboard, /error: committedErr/);
  assert.match(onboard, /error: racedErr/);
  assert.match(onboard, /racedQuery = racedQuery\.eq\("id", requestedSubmissionId\)/);
  assert.match(onboard, /"STORAGE_UNAVAILABLE"/);

  const propose = read('supabase/functions/propose-routine/index.ts');
  assert.match(propose, /\.eq\("is_catalog_standard", true\)/);
  assert.match(propose, /\.range\(from, from \+ CATALOG_PAGE_SIZE - 1\)/);
  assert.match(propose, /async function loadPersistedRoutineResponse/);
});

test('shelv__c0742/c0751/c0752/c0753/c0733/c0735: propose-routine validator and context fixes', () => {
  const whitespaceRes = validateRoutineProposal({
    summarySentence: 'Simple routine',
    catalogProducts: [{ brand: 'Brand', name: 'Cleanser', category: 'cleanser', keyActives: [] }],
    amSteps: [{ order: 1, timing: 'am', brand: 'Brand', productName: 'Cleanser', category: 'cleanser', amount: '   ', area: 'face', days: [], purpose: 'cleanse', whyChosen: 'gentle' }],
    pmSteps: [],
    productDecisions: [],
  });
  assert.equal(whitespaceRes.valid, false);

  const claimRes = validateRoutineProposal({
    summarySentence: 'Simple routine',
    catalogProducts: [{ brand: 'Brand', name: 'Cleanser', category: 'cleanser', keyActives: [] }],
    amSteps: [],
    pmSteps: [],
    productDecisions: [{ brand: 'Brand', productName: 'Cleanser', category: 'cleanser', action: 'KEEP', action_reason: 'I diagnose you with acne' } as any],
  });
  assert.equal(claimRes.valid, false);

  const trusted = new Map([['brand::cream', { brand: 'Brand', name: 'Cream', category: 'moisturizer', isCatalogStandard: true, fullIngredients: ['water', '   ', 'glycerin'], keyActives: [] }]]);
  const sensRes = validateSensitivities({
    summarySentence: 'Safe cream',
    catalogProducts: [{ brand: 'Brand', name: 'Cream', category: 'moisturizer', keyActives: [] }],
    amSteps: [],
    pmSteps: [],
    productDecisions: [{ brand: 'Brand', productName: 'Cream', category: 'moisturizer', action: 'ADD', actionReason: 'Hydrate' }],
  }, { sensitivitiesStatus: 'reported', knownSensitivities: ['fragrance'] }, trusted);
  assert.equal(sensRes.valid, true);

  assert.equal(assembleCanonicalContext({
    primary_goal: 'breakouts', routine_complexity: 'simple', cost_preference: 'balanced', midday_feel: 'comfortable',
    is_pregnant_or_nursing: true, pregnancy_status: 'no', sensitivities_status: 'none_known',
  }, {}).valid, false);
  assert.equal(assembleCanonicalContext({
    primary_goal: 'breakouts', routine_complexity: 'simple', cost_preference: 'balanced', midday_feel: 'comfortable',
    is_pregnant_or_nursing: false, pregnancy_status: 'no', sensitivities_status: 'none_known',
  }, { confirmedProducts: 'not-an-array' }).valid, false);
});

test('SQL additive migration covers all 5 HIGH and 6 MEDIUM findings cleanly', () => {
  const sql = read('supabase/migrations/20261226000000_slop_audit_security_and_concurrency_fixes.sql');
  assert.match(sql, /^--/m);
  assert.match(sql, /\bbegin;/);
  assert.match(sql, /\bcommit;/);
  assert.match(sql, /public\.commit_routine_proposal[\s\S]*pg_advisory_xact_lock[\s\S]*ROUTINE_VERSION_CONFLICT/);
  assert.match(sql, /private\.validate_check_in_routine_owner[\s\S]*CHECK_IN_ROUTINE_OWNER_MISMATCH/);
  assert.match(sql, /stripe-membership:' \|\| v_user_id::text/);
  assert.match(sql, /concierge\.payment_evidence_commit_v1_core[\s\S]*for update[\s\S]*state = 'reserved'/);
  assert.match(sql, /concierge_payment_evidence_commit_v2[\s\S]*concierge:client:/);
  assert.match(sql, /concierge\.access\(p_client_id, 'publish', true\)/);
  assert.match(sql, /concierge\.access\(p_client_id, 'edit', true\)/);
  assert.match(sql, /enrollment_status = 'revoked'/);
  assert.match(sql, /resolve_catalog_product[\s\S]*on conflict \(lower\(trim\(brand\)\), lower\(trim\(name\)\)\) do nothing/);
  assert.match(sql, /FORMULA_INGREDIENTS_REQUIRED/);
  assert.match(sql, /USE_PRODUCT_IDENTITY_RESOLVER/);
  assert.match(sql, /jsonb_typeof\(p_payload->'recommendations'\) is distinct from 'array'/);
  assert.doesNotMatch(sql, /security definer\s+(?!set search_path = '')/i);
});

test('Key MEDIUM/LOW pure-logic fixes: contracts, controllers, stores, workflows', async () => {
  assert.equal(identityEvidenceText('---'), '');
  assert.equal(identityEvidenceText('  foo-bar-  '), 'foo bar');

  assert.throws(() => mapConciergeAdvisorDirectory({
    capabilities: { view: true, edit: false, publish: false, confirmPayments: false },
    clients: [{ clientId: '00000000-0000-4000-8000-000000000001', displayName: 'Test', enrollmentStatus: ['active'], revision: 0, publishedVersion: 0, hasDraft: false }],
  }));

  assert.throws(() => buildPaymentCall({ action: ['client_read'] }, '00000000-0000-4000-8000-000000000001'));

  const reqId = '30000000-0000-4000-8000-000000000003';
  const okTransition = evaluateCheckinSubmission({
    ownerId: 'ABCDEF00-0000-4000-8000-000000000001',
    revision: 0,
    authorization: { ok: true, value: true },
    previousRequest: null,
    reportId: '40000000-0000-4000-8000-000000000004',
    submittedAt: '2026-10-01T12:00:00.000Z',
    photos: [{ id: 'ABCDEF00-0000-4000-8000-000000000002', ownerId: 'ABCDEF00-0000-4000-8000-000000000001', angle: 'front', state: 'complete', attachedReportId: null }],
  }, {
    ownerId: 'abcdef00-0000-4000-8000-000000000001',
    expectedRevision: 0,
    submission: { requestId: reqId, comfort: 'calm', consistency: 'mostly', changes: 'none', photoIds: ['abcdef00-0000-4000-8000-000000000002'] },
  });
  assert.equal(okTransition.ok, true);

  // CustomerController ignores stale owner setOriginSnapshot
  const cc = new CustomerController({
    load: async () => { throw new Error('unused'); },
    write: async () => { throw new Error('unused'); },
    evaluate: async () => { throw new Error('unused'); },
  }, () => reqId);
  cc.setOwner('owner-a');
  (cc as unknown as { state: { originReference: unknown } }).state = { ...cc.getState(), originReference: { kind: 'catalog', label: 'Keep', productId: 'p1', variantId: null, formulaVersionId: null } };
  cc.setOriginSnapshot('owner-b', null);
  assert.equal(cc.getState().originReference?.label, 'Keep');

  // ProductLinkController resets stale loading session without emitting INVALID_LINK
  let scanSession = 's1';
  let release!: () => void;
  const plc = createProductLinkController({
    createRequestId: () => reqId,
    getCurrentOwner: () => 'owner-a',
    getScanSessionId: () => scanSession,
    transport: () => new Promise((resolve) => { release = () => resolve({ status: 'needs_details', reason: 'not_found', source: 'unsupported' } as never); }),
  });
  plc.setOwner('owner-a');
  plc.setInput('https://example.com/product');
  const pending = plc.submit();
  scanSession = 's2';
  assert.equal(await plc.submit(), null);
  assert.equal(plc.getState().kind, 'idle');
  release();
  await pending;

  // liveGateway drops stale loadProfile and getFit results on owner switch
  let resolveProfile!: (value: null) => void;
  const lg = createLivePersonalizationGateway({
    getFreeSkinProfile: () => new Promise((r) => { resolveProfile = r; }),
    saveFreeSkinProfile: async () => { throw new Error('unused'); },
    getPersonalFit: async () => ({ label: 'NOT_ENOUGH_INFORMATION', explanation: 'n/a', reasonCodes: [], evidenceUsed: [] } as never),
  });
  const profilePromise = lg.loadProfile('owner-a');
  lg.lastSaveStatus('owner-b');
  resolveProfile(null);
  assert.deepEqual(await profilePromise, { kind: 'unavailable' });

  // tint compatibility returns needs_confirmation for unknown product shade
  const tint = evaluateTintCompatibility(
    { shadeFamily: 'unknown', undertoneCompatibility: [], ironOxides: false },
    { userId: 'u', pigmentationFamily: { value: 'medium', userConfirmed: true, source: 'user_reported' }, undertone: { value: 'neutral', userConfirmed: true, source: 'user_reported' }, pihTendency: { value: 'none', userConfirmed: true, source: 'user_reported' }, whiteCastConcern: { value: 'none', userConfirmed: true, source: 'user_reported' } } as never,
  );
  assert.equal(tint.status, 'needs_confirmation');

  // onboardingStore setAdaptiveAnswer does not mutate previous item or demo fixture
  useOnboardingStore.getState().loadArthurDemoState();
  const beforeDemo = useOnboardingStore.getState().adaptiveFollowUps[0];
  useOnboardingStore.getState().setAdaptiveAnswer(0, 'updated');
  const afterState = useOnboardingStore.getState().adaptiveFollowUps[0];
  assert.notEqual(beforeDemo, afterState);
  useOnboardingStore.getState().loadArthurDemoState();
  assert.notEqual(useOnboardingStore.getState().adaptiveFollowUps[0]?.answer, 'updated');

  // ingredient-intelligence guards empty/duplicate confirmed allergies & weak_signal copy
  const sigs = inferIngredientSignals({ reactions: [], formulaSnapshots: [], confirmedAllergies: ['  ', 'Fragrance', 'fragrance'] });
  assert.equal(sigs.length, 1);
  assert.match(explainIngredientCaution({ ...sigs[0], confidence: 'weak_signal', contradictoryToleranceEvidence: [] }), /Weak association/);

  // routine-generator pauses physical scrub even when categorized as cleanser
  const gen = generateRoutineProposal({}, [{
    id: 'scrub-1', brand: 'Co', name: 'Walnut Scrub', category: 'cleanser',
    keyActives: [], fullIngredients: [], cautions: [],
  }]);
  assert.equal(gen.userProducts[0].action, 'PAUSE');
});
