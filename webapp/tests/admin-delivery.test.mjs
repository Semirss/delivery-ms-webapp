import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminDeliveryPayload } from '../src/lib/admin-delivery.ts';

const request = (overrides = {}) => ({
  customer_phone: '+251 91 234 5678',
  pickup_location: ' Bole ', dropoff_location: 'Piazza',
  pickup_lat: 8.99, pickup_lng: 38.78, dropoff_lat: 9.03, dropoff_lng: 38.75,
  vehicle_category: 'Motor', ...overrides,
});

test('phone bookings normalize caller details and always enter the normal pending workflow', () => {
  const payload = adminDeliveryPayload(request({
    status: 'Delivered', driver_id: 'someone', owner_commission: 900, service_type: 'food_marketplace',
  }));
  assert.equal(payload.customer_phone, '0912345678');
  assert.equal(payload.customer_name, 'Phone customer');
  assert.equal(payload.pickup_location, 'Bole');
  assert.equal(payload.pickup_lat, 8.99);
  assert.equal(payload.dropoff_lng, 38.75);
  assert.equal(payload.status, 'Pending');
  assert.equal(payload.driver_id, null);
  assert.equal(payload.service_type, 'parcel');
  assert.equal(payload.delivery_fee, null);
  assert.equal('owner_commission' in payload, false);
});

test('accepts local, international and nine digit Ethiopian mobile numbers', () => {
  for (const phone of ['0712345678', '712345678', '+251712345678']) {
    assert.equal(adminDeliveryPayload(request({ customer_phone: phone })).customer_phone, '0712345678');
  }
  for (const phone of ['', '123', '+254712345678', '0112345678']) {
    assert.throws(() => adminDeliveryPayload(request({ customer_phone: phone })), /mobile number/);
  }
});

test('rejects absent, invalid or out of service area coordinates instead of creating an unpinned request', () => {
  for (const [key, invalid] of [
    ['pickup_lat', null], ['pickup_lng', '38.78'], ['dropoff_lat', NaN],
    ['dropoff_lng', 0], ['pickup_lat', 10], ['pickup_lat', undefined],
  ]) {
    assert.throws(() => adminDeliveryPayload(request({ [key]: invalid })), /location suggestions/);
  }
  assert.throws(() => adminDeliveryPayload(request({ pickup_location: '  ' })), /required/);
});

test('validates fee and vehicle while allowing a fee to be set later in Finance', () => {
  for (const fee of [0, 0.001, -1, '200', NaN, Infinity, 100000000]) {
    assert.throws(() => adminDeliveryPayload(request({ delivery_fee: fee })), /positive amount/);
  }
  assert.equal(adminDeliveryPayload(request({ delivery_fee: 250.125 })).delivery_fee, 250.13);
  assert.equal(adminDeliveryPayload(request({ delivery_fee: null })).delivery_fee, null);
  assert.throws(() => adminDeliveryPayload(request({ vehicle_category: 'Car' })), /bike or motorbike/);
  assert.throws(() => adminDeliveryPayload(null), /required/);
  assert.throws(() => adminDeliveryPayload(request({ customer_name: 'x'.repeat(151) })), /too long/);
});
