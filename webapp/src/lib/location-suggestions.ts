export type AddisLocation = {
  id?: string;
  name: string;
  aliases?: string[];
  latitude: number;
  longitude: number;
  location_type?: string;
  source: string;
  search_priority?: number;
  google_place_id?: string | null;
};

export function normalizeLocationQuery(value: string) {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function matchSavedLocations(locations: AddisLocation[], query: string, limit = 12): AddisLocation[] {
  const term = normalizeLocationQuery(query);
  if (!term) return [];
  return locations.map(location => {
    const name = normalizeLocationQuery(location.name);
    const aliases = (location.aliases ?? []).map(normalizeLocationQuery);
    const rank = name === term ? 0 : aliases.includes(term) ? 1 : name.startsWith(term) ? 2
      : aliases.some(alias => alias.startsWith(term)) ? 3 : name.includes(term) ? 4
      : aliases.some(alias => alias.includes(term)) ? 5 : Infinity;
    return { location, rank };
  }).filter(match => Number.isFinite(match.rank))
    .sort((a, b) => a.rank - b.rank || (b.location.search_priority ?? 0) - (a.location.search_priority ?? 0))
    .slice(0, limit).map(match => match.location);
}

export function mergeLocations(saved: AddisLocation[], online: AddisLocation[], limit = 12): AddisLocation[] {
  const seen = new Set<string>();
  return [...saved, ...online].filter(location => {
    if (!Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)) return false;
    const key = `${location.latitude.toFixed(5)},${location.longitude.toFixed(5)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, limit);
}

export function createSuggestionCache(maxEntries = 100, ttlMs = 5 * 60 * 1000) {
  const entries = new Map<string, { locations: AddisLocation[]; expires: number }>();
  return {
    get(key: string, now = Date.now()) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (entry.expires <= now) { entries.delete(key); return undefined; }
      return entry.locations;
    },
    set(key: string, locations: AddisLocation[], now = Date.now()) {
      entries.delete(key);
      entries.set(key, { locations, expires: now + (locations.length ? ttlMs : Math.min(ttlMs, 30000)) });
      if (entries.size > maxEntries) entries.delete(entries.keys().next().value!);
    },
  };
}

// Photon supports search-as-you-type over OpenStreetMap data.
export async function searchOnlineLocations(query: string, limit: number, endpoint = 'https://photon.komoot.io/api/'): Promise<AddisLocation[]> {
  if (query.trim().length < 3) return [];
  try {
    const url = new URL(endpoint);
    url.searchParams.set('q', query);
    url.searchParams.set('lat', '9.02');
    url.searchParams.set('lon', '38.75');
    url.searchParams.set('bbox', '38.55,8.75,39.02,9.18');
    url.searchParams.set('lang', 'en');
    url.searchParams.set('limit', String(limit));
    const response = await fetch(url, {
      headers: { 'User-Agent': 'MotoBikeDelivery/1.0 (motobikedeliveryservice.com)', Accept: 'application/json' },
      signal: AbortSignal.timeout(2500), next: { revalidate: 3600 },
    });
    if (!response.ok) return [];
    const payload = await response.json();
    if (!Array.isArray(payload.features)) return [];
    return payload.features.flatMap((feature: { properties?: Record<string, unknown>; geometry?: { coordinates?: number[] } }) => {
      const [longitude, latitude] = feature.geometry?.coordinates ?? [];
      const name = String(feature.properties?.name ?? feature.properties?.street ?? '').trim();
      if (!name || !Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < 8.75 || latitude > 9.18 || longitude < 38.55 || longitude > 39.02) return [];
      return [{ name, aliases: [], latitude, longitude, location_type: String(feature.properties?.osm_value ?? 'place'), source: 'osm_live' }];
    });
  } catch { return []; }
}
