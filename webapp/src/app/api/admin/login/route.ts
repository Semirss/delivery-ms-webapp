import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { serialize } from 'cookie';
import { adminSessionSecret } from '@/lib/admin-session-secret';

export async function POST(request: Request) {
    const secret = adminSessionSecret();
    if (!secret) {
        console.error('[admin login] Set JWT_SECRET or DRIVER_SESSION_SECRET to at least 32 characters.');
        return NextResponse.json({ error: 'Admin sign-in is temporarily unavailable. Please contact support.' }, { status: 503 });
    }
    try {
        const { username, password } = await request.json();
        if (typeof username !== 'string' || !username.trim() || typeof password !== 'string' || !password) {
            return NextResponse.json({ error: 'Enter your username and password.' }, { status: 400 });
        }
        const supabaseAdmin = await getSupabaseAdmin();

        const { data: admin, error } = await supabaseAdmin
            .from('admins')
            .select('id,username,password')
            .eq('username', username.trim())
            .maybeSingle();

        if (error) {
            console.error('[admin login] Admin lookup failed:', { code: error.code, message: error.message });
            return NextResponse.json({ error: 'Cannot connect to the sign-in service. Please try again later or contact support.' }, { status: 503 });
        }
        if (!admin) {
            return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
        }

        if (admin.password === 'admin123') {
            return NextResponse.json({ error: 'Replace the seeded admin password before enabling financial operations.' }, { status: 403 });
        }
        // Usually we bcrypt compare, but for the raw seeded insert we'll check direct equality first, 
        // then bcrypt if it fails (to support future hashed passwords or the seeded plaintext one).
        const passwordMatch = password === admin.password || await bcrypt.compare(password, admin.password);

        if (!passwordMatch) {
            return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
        }

        const token = jwt.sign({ id: admin.id, username: admin.username }, secret, { expiresIn: '1d' });

        const cookie = serialize('admin_token', token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            maxAge: 60 * 60 * 24, // 1 day
            path: '/',
        });

        const response = NextResponse.json({ success: true });
        response.headers.set('Set-Cookie', cookie);
        return response;

    } catch (error: unknown) {
        console.error('[admin login] Sign-in failed:', error instanceof Error ? error.message : 'Unknown error');
        return NextResponse.json({ error: 'Admin sign-in is temporarily unavailable. Please try again later or contact support.' }, { status: 503 });
    }
}
