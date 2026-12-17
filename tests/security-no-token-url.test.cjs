const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const htmlPath = path.join(__dirname, '../index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]).filter(s => s.trim());

function createFixture() {
    let config;
    const requests = [];
    const timers = new Map();
    let nextTimerId = 1;
    const window = { location: { search: '', hostname: 'fixture.invalid' }, isPreviewEnv: false };
    const context = vm.createContext({
        console,
        Date,
        Promise,
        URL,
        URLSearchParams,
        AbortController,
        window,
        document: { hidden: false, addEventListener() {}, removeEventListener() {} },
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        setTimeout: (fn, delay) => {
            const id = nextTimerId++;
            timers.set(id, { fn, delay });
            return id;
        },
        clearTimeout: (id) => { timers.delete(id); },
        setInterval: () => 0,
        clearInterval: () => {},
        fetch: (url, options = {}) => new Promise((resolve, reject) => requests.push({ url, options, resolve, reject })),
        Vue: { createApp(value) { config = value; return { mount() {} }; } }
    });
    scripts.forEach(code => vm.runInContext(code, context));
    context.appUser = { id: 'u1', identityId: '10000000-0000-4000-8000-000000000011', sessionVersion: 1, authorizationRevision: 'rev1' };
    context.sessionToken = 'secret-jwt-token-123';
    context.AppVersionGuard.blockIfStale = async () => false;
    const app = { ...config.data() };
    for (const [name, fn] of Object.entries(config.methods)) app[name] = fn.bind(app);
    for (const [name, fn] of Object.entries(config.computed)) Object.defineProperty(app, name, { get: fn.bind(app) });
    app.isAuthorized = true;
    app.isOnline = true;
    return { context, app, requests, timers };
}

test('AKRA GET requests never include token in query string and always send Authorization header', async () => {
    assert.equal(/[?&]token=/.test(html), false, 'index.html must not contain ?token= or &token=');
    const f = createFixture();
    const loadPromise = f.app.loadData();
    assert.equal(f.requests.length, 1);
    assert.equal(/[?&]token=/.test(f.requests[0].url), false, 'getData URL must not contain token query parameter');
    assert.equal(f.requests[0].options.headers.Authorization, 'Bearer secret-jwt-token-123');
    assert.ok(f.requests[0].options.signal, 'getData must attach AbortSignal');
    f.requests[0].resolve({ ok: true, status: 200, json: async () => ({ success: true, products: [], history: [], pickList: [] }) });
    await loadPromise;

    const searchPromise = f.app.fetchMasterProducts('วิปปิ้ง');
    assert.equal(f.requests.length, 2);
    assert.equal(/[?&]token=/.test(f.requests[1].url), false, 'searchMasterProducts URL must not contain token query parameter');
    assert.equal(f.requests[1].options.headers.Authorization, 'Bearer secret-jwt-token-123');
    assert.ok(f.requests[1].options.signal, 'searchMasterProducts must attach AbortSignal');
    f.requests[1].resolve({ ok: true, status: 200, json: async () => ({ success: true, products: [{ id: 1, name: 'วิปปิ้งครีม' }] }) });
    await searchPromise;
    assert.equal(f.app.masterSearchResults.length, 1);
});

test('fetchMasterProducts aborts previous request and ignores stale out-of-order responses', async () => {
    const f = createFixture();
    const first = f.app.fetchMasterProducts('old');
    const second = f.app.fetchMasterProducts('new');
    assert.equal(f.requests[0].options.signal.aborted, true, 'newer search must abort previous search controller');
    f.requests[1].resolve({ ok: true, status: 200, json: async () => ({ success: true, products: [{ id: 2, name: 'New Match' }] }) });
    await second;
    f.requests[0].resolve({ ok: true, status: 200, json: async () => ({ success: true, products: [{ id: 1, name: 'Stale Match' }] }) });
    await first;
    assert.deepEqual(f.app.masterSearchResults.map(p => p.name), ['New Match']);
});

test('search inputs are debounced and liveDashboardInventory tracks live products', () => {
    const f = createFixture();
    f.app.onCatalogSearchInput('เนย');
    assert.equal(f.app.searchTransactionListDraft, 'เนย');
    assert.equal(f.app.searchTransactionList, '', 'catalog search must wait for debounce timer');
    const pending = [...f.timers.values()].filter(t => t.delay >= 150 && t.delay <= 200);
    assert.equal(pending.length, 1);
    pending[0].fn();
    assert.equal(f.app.searchTransactionList, 'เนย');

    f.app.products = [{ id: 1, name: 'สินค้าทดสอบ', stock: 12, unit: 'ลัง' }];
    f.app.lastDataLoadedAt = Date.now();
    assert.equal(f.app.liveDashboardInventory.summary.lowStockCount, 1);
    assert.equal(f.app.dashboardStockProducts[0].stock, 12);
});
