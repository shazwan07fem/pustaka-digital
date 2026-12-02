import {
  authCookieHeader,
  getSessionUser,
  hashPassword,
  signJwt,
  verifyPassword,
} from '../lib/auth.js';
import { errorJson, json, readJson } from '../lib/http.js';

function isHttps(request) {
  return new URL(request.url).protocol === 'https:';
}

function formatUser(user) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    display_name: user.display_name,
    bio: user.bio || '',
    avatar_key: user.avatar_key,
    role: user.role,
    is_active: user.is_active,
    created_at: user.created_at,
  };
}

export async function handleAuthRoutes(request, env, sql, url) {
  const path = url.pathname;

  if (path === '/api/auth/me' && request.method === 'GET') {
    const user = await getSessionUser(request, env, sql);
    return json({ user: user ? formatUser(user) : null });
  }

  if (path === '/api/auth/register' && request.method === 'POST') {
    const body = await readJson(request);
    if (!body) return errorJson('Payload JSON tidak sah.');

    const username = String(body.username || '').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const displayName = String(body.display_name || username).trim();
    const password = String(body.password || '');

    if (!/^[a-z0-9_]{3,32}$/.test(username)) {
      return errorJson('Username mestilah 3-32 aksara (huruf kecil, nombor, atau _ sahaja).');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return errorJson('Format emel tidak sah.');
    }
    if (displayName.length < 2 || displayName.length > 80) {
      return errorJson('Nama paparan mestilah antara 2 hingga 80 aksara.');
    }
    if (password.length < 6) {
      return errorJson('Kata laluan mestilah sekurang-kurangnya 6 aksara.');
    }

    const existing = await sql`
      SELECT id FROM users WHERE username = ${username} OR email = ${email} LIMIT 1
    `;
    if (existing.length > 0) {
      return errorJson('Username atau emel sudah didaftarkan.', 409);
    }

    // Jadikan superadmin jika emel sepadan dengan SUPERADMIN_EMAIL ATAU pengguna pertama dalam sistem
    const countRows = await sql`SELECT COUNT(*)::int AS total FROM users`;
    const isFirstUser = (countRows[0]?.total || 0) === 0;
    const configuredSuperadmin = String(env.SUPERADMIN_EMAIL || '').trim().toLowerCase();
    const role =
      isFirstUser || (configuredSuperadmin && email === configuredSuperadmin)
        ? 'superadmin'
        : 'user';

    const passwordHash = await hashPassword(password);
    const inserted = await sql`
      INSERT INTO users (username, email, display_name, password_hash, role)
      VALUES (${username}, ${email}, ${displayName}, ${passwordHash}, ${role})
      RETURNING id, username, email, display_name, bio, avatar_key, role, is_active, created_at
    `;
    const user = inserted[0];

    if (!env.JWT_SECRET) {
      return errorJson('JWT_SECRET belum dikonfigurasi pada Cloudflare Worker.', 500);
    }
    const token = await signJwt({ sub: user.id, role: user.role }, env.JWT_SECRET);
    return json(
      { user: formatUser(user), token },
      201,
      { 'Set-Cookie': authCookieHeader(token, 60 * 60 * 24 * 7, isHttps(request)) }
    );
  }

  if (path === '/api/auth/login' && request.method === 'POST') {
    const body = await readJson(request);
    if (!body) return errorJson('Payload JSON tidak sah.');

    const identifier = String(body.identifier || body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!identifier || !password) {
      return errorJson('Emel/username dan kata laluan diperlukan.');
    }

    const rows = await sql`
      SELECT id, username, email, display_name, bio, avatar_key, password_hash, role, is_active, created_at
      FROM users
      WHERE email = ${identifier} OR username = ${identifier}
      LIMIT 1
    `;
    let user = rows[0];
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return errorJson('Emel/username atau kata laluan salah.', 401);
    }
    if (!user.is_active) {
      return errorJson('Akaun ini telah dinyahaktifkan oleh Superadmin.', 403);
    }

    // Naik taraf automatik jika emel sepadan dengan SUPERADMIN_EMAIL
    const configuredSuperadmin = String(env.SUPERADMIN_EMAIL || '').trim().toLowerCase();
    if (configuredSuperadmin && user.email === configuredSuperadmin && user.role !== 'superadmin') {
      const updated = await sql`
        UPDATE users SET role = 'superadmin', updated_at = NOW()
        WHERE id = ${user.id}
        RETURNING id, username, email, display_name, bio, avatar_key, role, is_active, created_at
      `;
      user = updated[0];
    }

    if (!env.JWT_SECRET) {
      return errorJson('JWT_SECRET belum dikonfigurasi pada Cloudflare Worker.', 500);
    }
    const token = await signJwt({ sub: user.id, role: user.role }, env.JWT_SECRET);
    return json(
      { user: formatUser(user), token },
      200,
      { 'Set-Cookie': authCookieHeader(token, 60 * 60 * 24 * 7, isHttps(request)) }
    );
  }

  if (path === '/api/auth/logout' && request.method === 'POST') {
    return json(
      { ok: true },
      200,
      { 'Set-Cookie': authCookieHeader('', 0, isHttps(request)) }
    );
  }

  if (path === '/api/auth/claim-superadmin' && request.method === 'POST') {
    const user = await getSessionUser(request, env, sql);
    if (!user) return errorJson('Sila log masuk dahulu.', 401);
    const body = await readJson(request);
    const setupKey = String(body?.setup_key || '');
    if (!env.SUPERADMIN_SETUP_KEY || setupKey !== env.SUPERADMIN_SETUP_KEY) {
      return errorJson('Kunci setup Superadmin tidak sah.', 403);
    }
    const updated = await sql`
      UPDATE users SET role = 'superadmin', updated_at = NOW()
      WHERE id = ${user.id}
      RETURNING id, username, email, display_name, bio, avatar_key, role, is_active, created_at
    `;
    const token = await signJwt({ sub: updated[0].id, role: 'superadmin' }, env.JWT_SECRET);
    return json(
      { user: formatUser(updated[0]), token },
      200,
      { 'Set-Cookie': authCookieHeader(token, 60 * 60 * 24 * 7, isHttps(request)) }
    );
  }

  return null;
}
