export function adminDeliveryPayload(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Delivery details are required.');
  }
  const body = value as Record<string, unknown>;
  const text = (key: string, max: number) => {
    const value = typeof body[key] === 'string' ? body[key].trim() : '';
    if (value.length > max) throw new Error(`${key.replaceAll('_', ' ')} is too long.`);
    return value;
  };
  const digits = text('customer_phone', 40).replace(/\D/g, '');
  const phone = digits.startsWith('251') ? `0${digits.slice(3)}` : digits.length === 9 ? `0${digits}` : digits;
  if (!/^0[79]\d{8}$/.test(phone)) throw new Error('Enter a valid Ethiopian mobile number.');
  const pickup = text('pickup_location', 500);
  const dropoff = text('dropoff_location', 500);
  if (!pickup || !dropoff) throw new Error('Pickup and dropoff are required.');
  const coordinate = (key: string, min: number, max: number) => {
    const value = body[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      throw new Error('Select pickup and dropoff from the location suggestions.');
    }
    return value;
  };
  const fee = body.delivery_fee;
  if (fee != null && (typeof fee !== 'number' || !Number.isFinite(fee) || fee < 0.01 || fee > 99999999.99)) {
    throw new Error('Delivery fee must be a positive amount.');
  }
  if (body.vehicle_category !== 'Bike' && body.vehicle_category !== 'Motor') {
    throw new Error('Choose a bike or motorbike.');
  }
  return {
    customer_name: text('customer_name', 150) || 'Phone customer',
    customer_phone: phone,
    pickup_location: pickup,
    dropoff_location: dropoff,
    pickup_lat: coordinate('pickup_lat', 8.75, 9.18),
    pickup_lng: coordinate('pickup_lng', 38.55, 39.02),
    dropoff_lat: coordinate('dropoff_lat', 8.75, 9.18),
    dropoff_lng: coordinate('dropoff_lng', 38.55, 39.02),
    package_type: text('package_type', 100) || 'Other',
    vehicle_category: body.vehicle_category,
    delivery_fee: fee == null ? null : Math.round(fee * 100) / 100,
    service_type: 'parcel',
    payment_method: 'Telebirr',
    status: 'Pending',
    driver_id: null,
  };
}
