import { getSessionUser } from '../lib/auth.js';
import { ensureSchema } from '../lib/db.js';
import { errorJson, isUuid, json, readJson } from '../lib/http.js';

async function requireSuperadmin(request, env, sql) {
  const user = await getSessionUser(request, env, sql);
  if (!user) return { error: errorJson('Sila log masuk dahulu.', 401) };
  if (user.role !== 'superadmin') {
    return { error: errorJson('Akses ditolak: Hanya Superadmin dibenarkan.', 403) };
  }
  return { user };
}

export async function handleAdminRoutes(request, env, sql, url) {
  const path = url.pathname;
  if (!path.startsWith('/api/admin')) return null;

  const { user: admin, error } = await requireSuperadmin(request, env, sql);
  if (error) return error;

  if (path === '/api/admin/init-db' && request.method === 'POST') {
    await ensureSchema(sql, true);
    return json({ ok: true, message: 'Skema pangkalan data Neon berjaya disahkan.' });
  }

  if (path === '/api/admin/overview' && request.method === 'GET') {
    const [counts, storage, recentItems] = await Promise.all([
      sql`
        SELECT
          (SELECT COUNT(*)::int FROM users) AS total_users,
          (SELECT COUNT(*)::int FROM users WHERE role = 'superadmin') AS total_superadmins,
          (SELECT COUNT(*)::int FROM media_items) AS total_items,
          (SELECT COUNT(*)::int FROM media_items WHERE media_type = 'image') AS total_images,
          (SELECT COUNT(*)::int FROM media_items WHERE media_type = 'audio') AS total_audio,
          (SELECT COUNT(*)::int FROM media_items WHERE media_type = 'pdf') AS total_pdf,
          (SELECT COUNT(*)::int FROM albums) AS total_albums,
          (SELECT COUNT(*)::int FROM soundtracks) AS total_soundtracks,
          (SELECT COUNT(*)::int FROM likes) AS total_likes,
          (SELECT COUNT(*)::int FROM comments) AS total_comments
      `,
      sql`SELECT COALESCE(SUM(file_size), 0)::bigint AS total_bytes FROM media_items`,
      sql`
        SELECT m.id, m.title, m.media_type, m.file_size, m.is_public, m.created_at, u.username, u.display_name
        FROM media_items m
        JOIN users u ON u.id = m.user_id
        ORDER BY m.created_at DESC
        LIMIT 25
      `,
    ]);

    return json({
      stats: {
        ...counts[0],
        total_storage_bytes: Number(storage[0]?.total_bytes || 0),
      },
      recent_items: recentItems,
    });
  }

  if (path === '/api/admin/users' && request.method === 'GET') {
    const users = await sql`
      SELECT
        u.id, u.username, u.email, u.display_name, u.avatar_key, u.role, u.is_active, u.created_at,
        (SELECT COUNT(*)::int FROM media_items m WHERE m.user_id = u.id) AS item_count,
        (SELECT COUNT(*)::int FROM albums a WHERE a.user_id = u.id) AS album_count,
        (SELECT COUNT(*)::int FROM soundtracks s WHERE s.user_id = u.id) AS soundtrack_count
      FROM users u
      ORDER BY u.created_at DESC
    `;
    return json({ users });
  }

  const userMatch = /^\/api\/admin\/users\/([^/]+)$/.exec(path);
  if (userMatch) {
    const targetId = userMatch[1];
    if (!isUuid(targetId)) return errorJson('ID pengguna tidak sah.', 400);

    if (request.method === 'PATCH') {
      const body = await readJson(request);
      if (!body) return errorJson('Payload JSON tidak sah.');
      if (targetId === admin.id && body.is_active === false) {
        return errorJson('Superadmin tidak boleh menyahaktifkan akaun sendiri.', 400);
      }
      if (targetId === admin.id && body.role === 'user') {
        return errorJson('Superadmin tidak boleh menurunkan peranan sendiri.', 400);
      }

      const existing = await sql`SELECT * FROM users WHERE id = ${targetId} LIMIT 1`;
      if (!existing[0]) return errorJson('Pengguna tidak dijumpai.', 404);

      const nextRole = ['user', 'superadmin'].includes(body.role) ? body.role : existing[0].role;
      const nextActive = body.is_active !== undefined ? Boolean(body.is_active) : existing[0].is_active;

      const updated = await sql`
        UPDATE users
        SET role = ${nextRole}, is_active = ${nextActive}, updated_at = NOW()
        WHERE id = ${targetId}
        RETURNING id, username, email, display_name, avatar_key, role, is_active, created_at
      `;
      return json({ user: updated[0] });
    }

    if (request.method === 'DELETE') {
      if (targetId === admin.id) {
        return errorJson('Superadmin tidak boleh memadam akaun sendiri.', 400);
      }
      const existing = await sql`SELECT id, avatar_key FROM users WHERE id = ${targetId} LIMIT 1`;
      if (!existing[0]) return errorJson('Pengguna tidak dijumpai.', 404);

      const mediaFiles = await sql`
        SELECT r2_key, cover_key FROM media_items WHERE user_id = ${targetId}
      `;
      const albumCovers = await sql`
        SELECT cover_key FROM albums WHERE user_id = ${targetId} AND cover_key IS NOT NULL
      `;
      const stCovers = await sql`
        SELECT cover_key FROM soundtracks WHERE user_id = ${targetId} AND cover_key IS NOT NULL
      `;

      await sql`DELETE FROM users WHERE id = ${targetId}`;

      const keysToDelete = [
        existing[0].avatar_key,
        ...mediaFiles.flatMap((m) => [m.r2_key, m.cover_key]),
        ...albumCovers.map((a) => a.cover_key),
        ...stCovers.map((s) => s.cover_key),
      ].filter(Boolean);

      await Promise.allSettled(keysToDelete.map((k) => env.MEDIA_BUCKET.delete(k)));
      return json({ ok: true });
    }
  }

  return null;
}
