import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import type { AddisLocation } from '@/lib/location-suggestions';

export async function GET() {
  try {
    const supabase = await getSupabaseAdmin();
    const locations: AddisLocation[] = [];
    for (let start = 0; start < 10000; start += 1000) {
      const { data, error } = await supabase.from('addis_locations')
        .select('id,name,aliases,latitude,longitude,location_type,source,search_priority')
        .eq('is_active', true).order('search_priority', { ascending: false }).order('id')
        .range(start, start + 999).abortSignal(AbortSignal.timeout(3000));
      if (error) throw error;
      locations.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
    return NextResponse.json({ locations }, { headers: { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=60' } });
  } catch (error) {
    console.error('Location catalog failed', error);
    return NextResponse.json({ error: 'Could not load saved locations.' }, { status: 503 });
  }
}
