import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { adminDeliveryPayload } from '@/lib/admin-delivery';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { deliveryRouteInput, getDeliveryQuote } from '@/lib/delivery-pricing';

export async function POST(request: Request) {
  if (!await isAdminRequest()) {
    return NextResponse.json({ error: 'Admin sign-in required.' }, { status: 401 });
  }
  let payload: ReturnType<typeof adminDeliveryPayload>;
  try {
    payload = adminDeliveryPayload(await request.json());
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Invalid delivery details.' }, { status: 400 });
  }

  // Calculate from the selected route; the saved fee never depends on an edited browser value.
  try {
    const quote = await getDeliveryQuote(deliveryRouteInput(payload));
    payload = { ...payload, delivery_fee: quote.delivery_fee, vehicle_category: quote.vehicle_category };
  } catch (error) {
    console.error('Admin delivery pricing failed', error);
    return NextResponse.json({ error: 'Could not calculate the delivery fee. Please retry before requesting delivery.' }, { status: 503 });
  }

  try {
    const supabase = await getSupabaseAdmin();
    const { data, error } = await supabase.from('deliveries').insert(payload).select().single();
    if (error) throw error;

    // Use the same event as customer bookings so other dashboards refresh.
    try {
      await supabase.channel('deliveries-sync').send({
        type: 'broadcast',
        event: 'delivery_created',
        payload: {
          delivery_id: data.id,
          customer_name: data.customer_name,
          service_type: data.service_type,
          created_at: data.created_at,
        },
      });
    } catch (error) {
      console.error('Admin delivery broadcast failed', error);
    }
    return NextResponse.json(data, { status: 201 });
  } catch (error) {
    console.error('Admin delivery creation failed', error);
    return NextResponse.json({ error: 'Could not create the delivery. Please try again.' }, { status: 500 });
  }
}
