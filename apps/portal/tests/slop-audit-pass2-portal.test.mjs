import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { readClientLocation } from '../site/client/navigation.js';
import { planDocument } from '../site/client/plan-export.js';
import { validateDraft } from '../site/advisor/model.js';
import { PortalSession } from '../site/auth/session.js';
import { mountClientPortal } from '../site/client/view.js';

const read = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), 'utf8');

function memoryStorage() {
  const data = new Map();
  return {
    data,
    get length() { return data.size; },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { data.set(k, String(v)); },
    removeItem: (k) => { data.delete(k); },
  };
}

function makeJwt(claims) {
  const enc = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc(claims)}.sig`;
}

test('shelv__c0283/c0284/c0285/c0286: legacy access-only failure preserves remembered session while refreshable failure clears account', async () => {
  const ownerId = '10000000-0000-4000-8000-000000000001';
  const liveSessionId = '20000000-0000-4000-8000-000000000002';
  const legacySessionId = '30000000-0000-4000-8000-000000000003';
  const authUrl = 'https://auth.invalid';
  const nowMs = Date.now();
  const exp = Math.floor(nowMs / 1000) + 3600;
  const liveJwt = makeJwt({ sub: ownerId, session_id: liveSessionId, iss: `${authUrl}/auth/v1`, exp });
  const legacyJwt = makeJwt({ sub: ownerId, session_id: legacySessionId, iss: `${authUrl}/auth/v1`, exp });
  const fakeFetcher = async () => new Response(JSON.stringify({ message: 'Unauthorized' }), {
    status: 401,
    headers: { 'content-type': 'application/json' },
  });

  const makeSession = () => {
    const tab = memoryStorage();
    const durable = memoryStorage();
    const session = new PortalSession(
      { authUrl, publishableKey: 'anon-key', operationsUrl: 'https://ops.invalid', enabled: true },
      fakeFetcher,
      { tab: () => tab, durable: () => durable, events: null, channelFactory: null, now: () => nowMs },
    );
    const rememberedKey = `${session.storage.durablePrefix}${ownerId}`;
    const logoutKey = `${session.storage.logoutPrefix}${ownerId}`;
    const rememberedRecord = JSON.stringify({
      version: 1,
      raw: JSON.stringify({
        access_token: liveJwt,
        refresh_token: 'rt-live',
        expires_at: exp,
        expires_in: 3600,
        token_type: 'bearer',
        user: { id: ownerId },
      }),
      ownerId,
      sessionId: liveSessionId,
      revision: 1,
      savedAt: nowMs,
      logoutNonce: null,
      role: 'client',
      legacy: false,
      remember: true,
    });
    durable.setItem(rememberedKey, rememberedRecord);
    return { session, tab, durable, rememberedKey, logoutKey, rememberedRecord };
  };

  // 1. Access-only verification failure without _legacy flag still preserves live remembered session.
  const case1 = makeSession();
  try {
    const ok = await case1.session.verify({ access_token: legacyJwt }, { force: true });
    assert.equal(ok, false);
    assert.equal(case1.session.status, 'signedout');
    assert.equal(case1.durable.getItem(case1.rememberedKey), case1.rememberedRecord);
    assert.equal(case1.durable.getItem(case1.logoutKey), null);
  } finally {
    case1.session.dispose();
  }

  // 2. Legacy implicit callback failure resets _legacy and preserves live remembered session.
  const case2 = makeSession();
  try {
    await assert.rejects(
      case2.session.accept({ kind: 'implicit', accessToken: legacyJwt }),
      (error) => error?.status === 401,
    );
    assert.equal(case2.session.status, 'signedout');
    assert.equal(case2.session._legacy, false);
    assert.equal(case2.durable.getItem(case2.rememberedKey), case2.rememberedRecord);
    assert.equal(case2.durable.getItem(case2.logoutKey), null);
  } finally {
    case2.session.dispose();
  }

  // 3. Refreshable session 401 clears remembered account and writes logout tombstone.
  const case3 = makeSession();
  try {
    const ok = await case3.session.verify({ access_token: liveJwt, refresh_token: 'rt-live' }, { force: true });
    assert.equal(ok, false);
    assert.equal(case3.session.status, 'signedout');
    assert.equal(case3.durable.getItem(case3.rememberedKey), null);
    assert.notEqual(case3.durable.getItem(case3.logoutKey), null);
  } finally {
    case3.session.dispose();
  }
});

test('shelv__c0319: client view write() re-enables disabled controls in finally after error', async () => {
  const saved = {
    window: globalThis.window,
    document: globalThis.document,
    location: globalThis.location,
    history: globalThis.history,
    ResizeObserver: globalThis.ResizeObserver,
  };
  const makeEl = (tag = 'div', attrs = {}) => {
    const el = {
      tagName: tag.toUpperCase(),
      ownerDocument: null,
      disabled: false,
      hidden: false,
      open: false,
      inert: false,
      innerHTML: '',
      textContent: '',
      className: '',
      id: attrs.id ?? '',
      dataset: { ...(attrs.dataset ?? {}) },
      style: { setProperty() {}, removeProperty() {}, overflow: '' },
      children: [],
      attributes: new Map(),
      addEventListener() {},
      removeEventListener() {},
      setAttribute(k, v) { this.attributes.set(k, String(v)); },
      removeAttribute(k) { this.attributes.delete(k); },
      getAttribute(k) { return this.attributes.get(k) ?? null; },
      append(...nodes) { this.children.push(...nodes); },
      prepend(...nodes) { this.children.unshift(...nodes); },
      replaceChildren() { this.children = []; },
      remove() {},
      focus() {},
      close() { this.open = false; },
      showModal() { this.open = true; },
      closest() { return null; },
      contains() { return false; },
      matches() { return false; },
      getBoundingClientRect() { return { height: 0 }; },
      getClientRects() { return []; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      onclick: null,
      onsubmit: null,
    };
    return el;
  };

  const approveBtn = makeEl('button', { dataset: { approve: 'rec-1' } });
  const recTab = makeEl('button', { id: 'client-recommendations' });
  const routineTab = makeEl('button', { id: 'client-routine' });
  const cartBtn = makeEl('button', { id: 'client-cart' });
  const notice = makeEl('div', { id: 'client-update-notice' });
  const retryBtn = makeEl('button', { id: 'retry-client-update' });
  const footer = makeEl('div', { dataset: { controls: 'rec-1' } });
  const content = makeEl('main', { id: 'client-plan-content' });
  const wordmark = makeEl('a');
  const accountTrigger = makeEl('button');
  const accountMenu = makeEl('div');
  const controls = [approveBtn, recTab, routineTab, cartBtn];

  const bySelector = new Map([
    ['#client-recommendations', recTab],
    ['#client-routine', routineTab],
    ['#client-cart', cartBtn],
    ['#client-update-notice', notice],
    ['#retry-client-update', retryBtn],
    ['#client-plan-content', content],
    ['.wordmark', wordmark],
    ['.account-trigger', accountTrigger],
    ['.account-menu', accountMenu],
  ]);
  content.querySelectorAll = (sel) => {
    if (sel === '[data-controls]') return [footer];
    if (sel === '[data-approve]') return [approveBtn];
    return [];
  };
  const root = makeEl('div');
  root.querySelector = (sel) => bySelector.get(sel) ?? null;
  root.querySelectorAll = (sel) => (sel.includes('.client-decision-footer button') ? controls : []);

  const body = makeEl('body');
  const docEl = makeEl('html');
  globalThis.window = {
    scrollY: 0,
    scrollTo() {},
    addEventListener() {},
    removeEventListener() {},
  };
  const docObj = {
    body,
    documentElement: docEl,
    activeElement: null,
    createElement: (tag) => { const el = makeEl(tag); el.ownerDocument = docObj; return el; },
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.document = docObj;
  for (const el of [root, content, footer, body, docEl, ...controls, notice, retryBtn, wordmark, accountTrigger, accountMenu]) {
    el.ownerDocument = docObj;
  }
  globalThis.location = { href: 'https://portal.invalid/#/client', pathname: '/', hash: '#/client' };
  globalThis.history = { state: null, pushState() {}, replaceState() {}, go() {}, back() {} };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };

  const view = {
    revision: 1,
    routine: [],
    activeRoutine: [],
    history: [],
    plan: {
      version: 1,
      recommendations: [{ id: 'rec-1', slot: 'moisturizer', currentProductId: 'orig', proposedProductId: 'next', priceCents: 1200, currency: 'USD', rationale: 'Test' }],
      itemStates: [{ recommendationId: 'rec-1', choice: null, received: false, startedOn: null }],
    },
  };

  let writeCalls = 0;
  let rejectPending;
  const request = (cmd) => {
    if (cmd.action === 'client_read_v2') return Promise.resolve(structuredClone(view));
    writeCalls++;
    return new Promise((_resolve, reject) => { rejectPending = reject; });
  };
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  let cleanup;
  try {
    cleanup = mountClientPortal(root, {
      request,
      mountFeature: async () => () => {},
      onSignOut: () => {},
      manageHistory: false,
    });
    await flush();
    assert.equal(typeof approveBtn.onclick, 'function');

    // Non-uncertain 400 failure disables during flight and re-enables in finally.
    approveBtn.onclick();
    assert.equal(writeCalls, 1);
    assert.equal(controls.every((el) => el.disabled === true), true);
    rejectPending(Object.assign(new Error('Invalid update'), { status: 400 }));
    await flush();
    assert.equal(controls.every((el) => el.disabled === false), true);

    // Controls remain usable (busy cleared) and uncertain 503 failure also re-enables.
    approveBtn.onclick();
    assert.equal(writeCalls, 2);
    assert.equal(controls.every((el) => el.disabled === true), true);
    rejectPending(Object.assign(new Error('Service unavailable'), { status: 503 }));
    await flush();
    assert.equal(controls.every((el) => el.disabled === false), true);
  } finally {
    cleanup?.();
    Object.assign(globalThis, saved);
  }
});

test('portal medium/low fixes: navigation, historical plan export, session logout & abort handling, presentation editor', () => {
  const loc = readClientLocation(new URL('https://portal.invalid/?clientView=plan&product=../../bad'));
  assert.equal(loc, null);
  const loc2 = readClientLocation(new URL('https://portal.invalid/?clientView=routine&product=invalid!value'));
  assert.deepEqual(loc2, { section: 'plan', planTab: 'routine', productRef: null });

  const html = planDocument({
    historical: true,
    plan: { version: 2, recommendations: [] },
    routine: [],
  });
  assert.doesNotMatch(html, /<p>Plan version 2<\/p>/);

  assert.equal(typeof validateDraft, 'function');
  const workspace = read('site/advisor/workspace.js');
  assert.doesNotMatch(workspace, /errors\.push\(\.\.\.validatePresentation\(/);

  const editor = read('site/advisor/presentation-editor.js');
  assert.match(editor, /fieldName: custom \? `\$\{path\}\.choice` : path/);
  assert.match(editor, /valueOverride: custom \? '__custom' : current/);
  assert.match(editor, /if \(next === 'addition'\) \{ card\.currentProduct = null; card\.comparisons = \[\]; \}/);

  for (const path of ['site/auth/advisor-cookie-session.js', 'session-integration/runtime/adapter/advisor-cookie-session.js']) {
    assert.match(read(path), /else if \(event\.newValue === null\) \{ this\._logoutPending = false; \}/);
  }
  for (const path of ['site/auth/client-cookie-session.js', 'session-integration/frontend/client-cookie-session.js']) {
    assert.match(read(path), /error\?\.name!=='AbortError'/);
  }
  assert.match(read('site/features/payments/index.js'), /!Number\.isSafeInteger\(result\.expiresInSeconds\)/);
  assert.match(read('site/features/service/index.js'), /else if\(e\?\.status===400\)\{memory\.pending=null;\}/);
  assert.match(read('session-integration/runtime/server/walkthrough-contract.ts'), /typeof v\.section === 'string'/);
  assert.match(read('session-integration/runtime/server/walkthrough-gateway.ts'), /\.trim\(\)\.toLowerCase\(\)==='application\/json'/);
});
