import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import ts from 'typescript';
import * as suggestions from '../src/lib/location-suggestions.ts';

const require = createRequire(import.meta.url);
const bole = { name: 'Bole', aliases: ['ቦሌ', 'Airport'], latitude: 8.99, longitude: 38.78, source: 'curated' };
const atlas = { ...bole, name: 'Bole Atlas', aliases: [], latitude: 9, search_priority: 100 };

test('saved neighborhood matches are synchronous, ranked, and include aliases', () => {
  assert.deepEqual(suggestions.matchSavedLocations([atlas, bole], '  BOLE '), [bole, atlas]);
  assert.deepEqual(suggestions.matchSavedLocations([bole, atlas], 'airport'), [bole]);
  assert.deepEqual(suggestions.matchSavedLocations([bole, atlas], 'ቦሌ'), [bole]);
  assert.deepEqual(suggestions.matchSavedLocations([bole, atlas], 'atlas'), [atlas]);
  assert.deepEqual(suggestions.matchSavedLocations([bole, atlas], ''), []);
  assert.equal(suggestions.matchSavedLocations([bole, atlas], 'bo', 1).length, 1);
});

test('online results append without displacing saved results or duplicating map coordinates', () => {
  const duplicate = { ...bole, name: 'Online Bole', source: 'osm_live' };
  assert.deepEqual(suggestions.mergeLocations([bole], [duplicate, atlas]), [bole, atlas]);
  assert.deepEqual(suggestions.mergeLocations([bole], [{ ...atlas, latitude: NaN }]), [bole]);
});

test('query cache reuses results and bounds stale or empty search entries', () => {
  const cache = suggestions.createSuggestionCache(2, 60000);
  cache.set('online:bole', [bole], 0);
  assert.deepEqual(cache.get('online:bole', 500), [bole]);
  cache.set('online:empty', [], 0);
  assert.deepEqual(cache.get('online:empty', 29000), []);
  assert.equal(cache.get('online:empty', 30000), undefined);
  cache.set('one', [bole], 0); cache.set('two', [atlas], 0);
  assert.equal(cache.get('online:bole', 500), undefined);
  assert.equal(cache.get('two', 60000), undefined);
});

test('OSM autocomplete is bounded to Addis and rejects incomplete or outside results', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.searchParams.get('bbox'), '38.55,8.75,39.02,9.18');
    assert.equal(url.searchParams.get('q'), 'Bole');
    return Response.json({ features: [
      { properties: { name: 'Bole' }, geometry: { coordinates: [38.78, 8.99] } },
      { properties: { name: 'Other country' }, geometry: { coordinates: [0, 0] } },
      { properties: { name: 'Missing pin' } },
    ] });
  });
  const result = await suggestions.searchOnlineLocations('Bole', 12);
  assert.equal(result.length, 1);
  assert.equal(result[0].source, 'osm_live');
  assert.equal(result[0].latitude, 8.99);
});

test('short searches avoid online traffic and online outages return no extra results', async t => {
  const network = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Offline'); });
  assert.deepEqual(await suggestions.searchOnlineLocations('bo', 12), []);
  assert.equal(network.mock.callCount(), 0);
  assert.deepEqual(await suggestions.searchOnlineLocations('Bole', 12), []);
});

async function searchRoute(database, online) {
  const source = await readFile(new URL('../src/app/api/locations/search/route.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const dependencies = {
    '@/lib/supabase-admin': { getSupabaseAdmin: database },
    '@/lib/location-suggestions': { ...suggestions, searchOnlineLocations: online },
  };
  const exports = {};
  new Function('require', 'exports', compiled)(id => dependencies[id] ?? require(id), exports);
  return source => exports.GET({ nextUrl: new URL('http://localhost/api/locations/search?q=Bole&source=' + source) });
}

test('saved-only endpoint never calls or waits for online geocoding', async () => {
  const get = await searchRoute(async () => ({ rpc: () => ({ abortSignal: async () => ({ data: [bole], error: null }) }) }),
    () => { throw new Error('Online lookup must not run'); });
  const response = await get('database');
  assert.deepEqual((await response.json()).locations, [bole]);
});

test('online-only endpoint does not wait for or access Supabase', async () => {
  const get = await searchRoute(() => { throw new Error('Database lookup must not run'); }, async () => [bole]);
  assert.deepEqual((await (await get('online')).json()).locations, [bole]);
});

test('a database outage does not trigger another slow table lookup', async () => {
  let fallbacks = 0;
  const get = await searchRoute(async () => ({
    rpc: () => ({ abortSignal: async () => ({ data: null, error: { code: '', message: 'fetch failed' } }) }),
    from: () => { fallbacks++; throw new Error('Unexpected retry'); },
  }), async () => []);
  assert.deepEqual((await (await get('database')).json()).locations, []);
  assert.equal(fallbacks, 0);
});
