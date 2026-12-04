import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcPrice, vehicleForDistance, deliveryRouteInput, getDeliveryQuote } from '../src/lib/delivery-pricing.ts';

const input = { pickup_lat: 8.99, pickup_lng: 38.78, dropoff_lat: 9.03, dropoff_lng: 38.75, vehicle_category: 'Motor' };

test('uses the customer app base rates, ten-kilometer breakpoint and nearest-ten rounding', () => {
  assert.equal(calcPrice(0, 'Bike'), 30);
  assert.equal(calcPrice(0, 'Motor'), 40);
  assert.equal(calcPrice(5, 'Bike'), 180);
  assert.equal(calcPrice(5, 'Motor'), 240);
  assert.equal(calcPrice(10, 'Bike'), 330);
  assert.equal(calcPrice(10, 'Motor'), 440);
  assert.equal(calcPrice(12, 'Motor'), 480);
  assert.equal(calcPrice(1.37, 'Motor'), 90);
  assert.equal(calcPrice(1.38, 'Motor'), 100);
  for (const km of [NaN, Infinity, -1]) assert.throws(() => calcPrice(km, 'Motor'), /valid road distance/);
});

test('bikes remain available through ten kilometers and longer routes use motorbike pricing', () => {
  assert.equal(vehicleForDistance('Bike', 10), 'Bike');
  assert.equal(vehicleForDistance('Bike', 10.001), 'Motor');
  assert.equal(calcPrice(12, 'Bike'), 480);
});

test('quotes require numeric selected coordinates and a supported vehicle', () => {
  assert.deepEqual(deliveryRouteInput(input).pickup, { lat: 8.99, lng: 38.78 });
  for (const invalid of [{ pickup_lat: null }, { pickup_lng: '38.78' }, { dropoff_lat: 90 }, { dropoff_lng: NaN }, { vehicle_category: 'Car' }]) {
    assert.throws(() => deliveryRouteInput({ ...input, ...invalid }));
  }
});

test('converts the selected road route from meters to kilometers and prices it', async t => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.match(url, /38\.78,8\.99;38\.75,9\.03/);
    return Response.json({ code: 'Ok', routes: [{ distance: 12500 }] });
  });
  assert.deepEqual(await getDeliveryQuote(deliveryRouteInput({ ...input, vehicle_category: 'Bike' })), {
    distance_km: 12.5, vehicle_category: 'Motor', delivery_fee: 490,
  });
});

test('routing failures never produce a free or invented fare', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch');
  for (const body of [{ code: 'NoRoute', routes: [] }, { code: 'Ok', routes: [{ distance: -1 }] }, { code: 'Ok', routes: [{ distance: '5000' }] }]) {
    fetchMock.mock.mockImplementation(async () => Response.json(body));
    await assert.rejects(getDeliveryQuote(deliveryRouteInput(input)), /No road route/);
  }
  fetchMock.mock.mockImplementation(async () => new Response('', { status: 503 }));
  await assert.rejects(getDeliveryQuote(deliveryRouteInput(input)), /Could not calculate/);
});
