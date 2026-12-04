import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { adminDeliveryPayload } from '../src/lib/admin-delivery.ts';
import * as pricing from '../src/lib/delivery-pricing.ts';

const require = createRequire(import.meta.url);
const details = {
  customer_phone: '0912345678', pickup_location: 'Bole', dropoff_location: 'Piazza',
  pickup_lat: 8.99, pickup_lng: 38.78, dropoff_lat: 9.03, dropoff_lng: 38.75,
  vehicle_category: 'Bike', delivery_fee: 1,
};
const request = body => new Request('http://localhost/api/admin/deliveries', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

// Load the actual route with only authentication and database I/O replaced.
async function route(name, authenticated = true) {
  const inserted = [];
  const dependencies = {
    '@/lib/admin-auth': { isAdminRequest: async () => authenticated },
    '@/lib/admin-delivery': { adminDeliveryPayload },
    '@/lib/delivery-pricing': pricing,
    '@/lib/supabase-admin': { getSupabaseAdmin: async () => ({
      from: () => ({ insert: payload => {
        inserted.push(payload);
        return { select: () => ({ single: async () => ({ data: { id: 'test-delivery', ...payload }, error: null }) }) };
      } }),
      channel: () => ({ send: async () => {} }),
    }) },
  };
  const source = await readFile(new URL(`../src/app/api/admin/deliveries/${name}`, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  new Function('require', 'exports', compiled)(id => dependencies[id] ?? require(id), exports);
  return { post: exports.POST, inserted };
}

test('creation saves the calculated road fare and required vehicle instead of the submitted fee', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ code: 'Ok', routes: [{ distance: 12500 }] }));
  const api = await route('route.ts');
  const response = await api.post(request(details));
  assert.equal(response.status, 201);
  assert.equal(api.inserted.length, 1);
  assert.equal(api.inserted[0].delivery_fee, 490);
  assert.equal(api.inserted[0].vehicle_category, 'Motor');
  assert.equal(api.inserted[0].status, 'Pending');
  assert.equal(api.inserted[0].driver_id, null);
});

test('a failed road calculation does not create an unpriced delivery', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ code: 'NoRoute', routes: [] }));
  t.mock.method(console, 'error', () => {});
  const api = await route('route.ts');
  const response = await api.post(request(details));
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /calculate the delivery fee/);
  assert.equal(api.inserted.length, 0);
});

test('the quote endpoint previews the same calculated fare without inserting a delivery', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ code: 'Ok', routes: [{ distance: 5000 }] }));
  const api = await route('quote/route.ts');
  const response = await api.post(request(details));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { distance_km: 5, vehicle_category: 'Bike', delivery_fee: 180 });
  assert.equal(api.inserted.length, 0);
});

test('quote and creation require an admin session before routing or inserting', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected network access'); });
  for (const name of ['route.ts', 'quote/route.ts']) {
    const api = await route(name, false);
    assert.equal((await api.post(request(details))).status, 401);
    assert.equal(api.inserted.length, 0);
  }
  assert.equal(network.mock.callCount(), 0);
});
