import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { deliveryRouteInput, getDeliveryQuote } from '@/lib/delivery-pricing';

export async function POST(request: Request) {
  if (!await isAdminRequest()) return NextResponse.json({ error: 'Admin sign-in required.' }, { status: 401 });
  let input: ReturnType<typeof deliveryRouteInput>;
  try {
    input = deliveryRouteInput(await request.json());
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Invalid locations.' }, { status: 400 });
  }
  try {
    return NextResponse.json(await getDeliveryQuote(input), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Admin delivery pricing failed', error);
    return NextResponse.json({ error: 'Could not calculate the delivery fee. Check the locations and try again.' }, { status: 503 });
  }
}
