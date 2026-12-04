// Shared with customer booking, the public calculator, and admin dispatch.
export const PRICING = {
  Bike: { base: 30, perKm: 30 },
  Motor: { base: 40, perKm: 40 },
};
export const BICYCLE_MAX_KM = 10;
export const LONG_DISTANCE_PER_KM = 20;
export type VehicleCategory = keyof typeof PRICING;
export type RoutePoint = { lat: number; lng: number };
export type DeliveryQuote = { distance_km: number; delivery_fee: number; vehicle_category: VehicleCategory };

export function vehicleForDistance(vehicle: VehicleCategory, km: number | null): VehicleCategory {
  return vehicle === 'Bike' && km !== null && km > BICYCLE_MAX_KM ? 'Motor' : vehicle;
}

export function calcPrice(km: number, vehicle: VehicleCategory): number {
  if (!Number.isFinite(km) || km < 0) throw new Error('A valid road distance is required.');
  const { base, perKm } = PRICING[vehicleForDistance(vehicle, km)];
  const raw = base + Math.min(km, BICYCLE_MAX_KM) * perKm + Math.max(0, km - BICYCLE_MAX_KM) * LONG_DISTANCE_PER_KM;
  return Math.round(raw / 10) * 10;
}

export function deliveryRouteInput(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Pickup and dropoff are required.');
  const body = value as Record<string, unknown>;
  const coordinate = (key: string, min: number, max: number) => {
    const value = body[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      throw new Error('Select pickup and dropoff from the location suggestions.');
    }
    return value;
  };
  if (body.vehicle_category !== 'Bike' && body.vehicle_category !== 'Motor') throw new Error('Choose a bike or motorbike.');
  return {
    pickup: { lat: coordinate('pickup_lat', 8.75, 9.18), lng: coordinate('pickup_lng', 38.55, 39.02) },
    dropoff: { lat: coordinate('dropoff_lat', 8.75, 9.18), lng: coordinate('dropoff_lng', 38.55, 39.02) },
    vehicle: body.vehicle_category as VehicleCategory,
  };
}

export async function getRoadDistanceKm(pickup: RoutePoint, dropoff: RoutePoint, signal?: AbortSignal): Promise<number> {
  const timeout = AbortSignal.timeout(10000);
  const response = await fetch(
    `https://router.project-osrm.org/route/v1/driving/${pickup.lng},${pickup.lat};${dropoff.lng},${dropoff.lat}?overview=false`,
    { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, next: { revalidate: 60 } },
  );
  if (!response.ok) throw new Error('Could not calculate the road distance. Please try again.');
  const data = await response.json();
  const meters = data?.routes?.[0]?.distance;
  if (data?.code !== 'Ok' || typeof meters !== 'number' || !Number.isFinite(meters) || meters < 0) {
    throw new Error('No road route found. Check the locations and try again.');
  }
  return meters / 1000;
}

export async function getDeliveryQuote(input: ReturnType<typeof deliveryRouteInput>, signal?: AbortSignal): Promise<DeliveryQuote> {
  const distance = await getRoadDistanceKm(input.pickup, input.dropoff, signal);
  return {
    distance_km: distance,
    vehicle_category: vehicleForDistance(input.vehicle, distance),
    delivery_fee: calcPrice(distance, input.vehicle),
  };
}
