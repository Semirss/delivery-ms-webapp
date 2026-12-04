import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { mergeLocations, searchOnlineLocations, type AddisLocation } from '@/lib/location-suggestions';

function resultLimit(value: string | null) {
  const parsed = Number.parseInt(value ?? '12', 10);
  return Math.min(Math.max(Number.isFinite(parsed) ? parsed : 12, 1), 30);
}

async function searchDatabase(query: string, limit: number): Promise<AddisLocation[]> {
  try {
    const supabase = await getSupabaseAdmin();
    const { data, error } = await supabase.rpc('search_addis_locations', {
      search_query: query, result_limit: limit,
    }).abortSignal(AbortSignal.timeout(2000));
    if (!error) return (data ?? []) as AddisLocation[];
    // Only retry with a table lookup when the search function has not been installed.
    if (error.code !== 'PGRST202' && error.code !== '42883') return [];
    let builder = supabase.from('addis_locations')
      .select('id,name,aliases,latitude,longitude,location_type,source,google_place_id')
      .eq('is_active', true).order('search_priority', { ascending: false }).limit(limit);
    if (query) builder = builder.ilike('name', `%${query}%`);
    const fallback = await builder.abortSignal(AbortSignal.timeout(2000));
    return (fallback.data ?? []) as AddisLocation[];
  } catch { return []; }
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get('q')?.trim().slice(0, 160) ?? '';
  const limit = resultLimit(request.nextUrl.searchParams.get('limit'));
  const source = request.nextUrl.searchParams.get('source');
  // Request each source independently so saved results never wait for online search.
  const [saved, online] = await Promise.all([
    source === 'online' ? Promise.resolve([]) : searchDatabase(query, limit),
    source === 'database' ? Promise.resolve([]) : searchOnlineLocations(query, limit, process.env.OSM_GEOCODING_URL),
  ]);
  return NextResponse.json(
    { locations: mergeLocations(saved, online, limit), attribution: 'Location data ? OpenStreetMap contributors' },
    { headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=3600' } },
  );
}
