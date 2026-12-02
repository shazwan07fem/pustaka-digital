import { getSessionUser } from '../lib/auth.js';
import { errorJson, json, readJson, sanitizeFilename } from '../lib/http.js';

async function deleteR2Safe(bucket, key) {
  if (!key || !bucket) return;
  try {
    await bucket.delete(key);
  } catch {
    // Abaikan jika tiada
  }
}

export async function handleProfileRoutes(request, env, sql, url) {
  const path = url.pathname;

  if (path === '/api/profile' && request.method === 'GET') {
    const user = await getSessionUser(request, env, sql);
    if (!user) return errorJson('Sila log masuk dahulu.', 401);

    const [statsRows, items, albums, soundtracks] = await Promise.all([
      sql`
        SELECT
          (SELECT COUNT(*)::int FROM media_items WHERE user_id = ${user.id}) AS total_items,
          (SELECT COUNT(*)::int FROM media_items WHERE user_id = ${user.id} AND media_type = 'image') AS total_images,
          (SELECT COUNT(*)::int FROM media_items WHERE user_id = ${user.id} AND media_type = 'audio') AS total_audio,
          (SELECT COUNT(*)::int FROM media_items WHERE user_id = ${user.id} AND media_type = 'pdf') AS total_pdf,
          (SELECT COUNT(*)::int FROM albums WHERE user_id = ${user.id}) AS total_albums,
          (SELECT COUNT(*)::int FROM soundtracks WHERE user_id = ${user.id}) AS total_soundtracks
      `,
      sql`
        SELECT
          m.*,
          a.title AS album_title,
          (SELECT COUNT(*)::int FROM likes l WHERE l.media_id = m.id) AS like_count,
          (SELECT COUNT(*)::int FROM comments c WHERE c.media_id = m.id) AS comment_count
        FROM media_items m
        LEFT JOIN albums a ON a.id = m.album_id
        WHERE m.user_id = ${user.id}
        ORDER BY m.created_at DESC
      `,
      sql`
        SELECT a.*, (SELECT COUNT(*)::int FROM media_items m WHERE m.album_id = a.id) AS item_count
        FROM albums a
        WHERE a.user_id = ${user.id}
        ORDER BY a.created_at DESC
      `,
      sql`
        SELECT s.*, (SELECT COUNT(*)::int FROM soundtrack_tracks st WHERE st.soundtrack_id = s.id) AS track_count
        FROM soundtracks s
        WHERE s.user_id = ${user.id}
        ORDER BY s.created_at DESC
      `,
    ]);

    return json({
      user,
      stats: statsRows[0],
      items,
      albums,
      soundtracks,
    });
  }

  if (path === '/api/profile' && request.method === 'PATCH') {
    const user = await getSessionUser(request, env, sql);
    if (!user) return errorJson('Sila log masuk dahulu.', 401);

    const ct = request.headers.get('Content-Type') || '';
    let displayName = user.display_name;
    let bio = user.bio || '';
    let newAvatarKey = user.avatar_key;

    if (ct.includes('multipart/form-data')) {
      const form = await request.formData();
      if (form.has('display_name')) {
        displayName = String(form.get('display_name') || '').trim().slice(0, 80);
      }
      if (form.has('bio')) {
        bio = String(form.get('bio') || '').trim().slice(0, 500);
      }
      const avatar = form.get('avatar');
      if (avatar && typeof avatar !== 'string' && avatar.size > 0) {
        if (!avatar.type.startsWith('image/')) {
          return errorJson('Fail avatar mestilah gambar.');
        }
        if (avatar.size > 5 * 1024 * 1024) {
          return errorJson('Saiz avatar maksimum 5 MB.');
        }
        const key = `avatars/${user.id}/${Date.now()}-${sanitizeFilename(avatar.name)}`;
        await env.MEDIA_BUCKET.put(key, avatar.stream(), {
          httpMetadata: { contentType: avatar.type },
        });
        await deleteR2Safe(env.MEDIA_BUCKET, user.avatar_key);
        newAvatarKey = key;
      }
    } else {
      const body = await readJson(request);
      if (!body) return errorJson('Payload JSON tidak sah.');
      if (body.display_name !== undefined) {
        displayName = String(body.display_name || '').trim().slice(0, 80);
      }
      if (body.bio !== undefined) {
        bio = String(body.bio || '').trim().slice(0, 500);
      }
    }

    if (displayName.length < 2) {
      return errorJson('Nama paparan mestilah sekurang-kurangnya 2 aksara.');
    }

    const updated = await sql`
      UPDATE users
      SET display_name = ${displayName}, bio = ${bio}, avatar_key = ${newAvatarKey}, updated_at = NOW()
      WHERE id = ${user.id}
      RETURNING id, username, email, display_name, bio, avatar_key, role, is_active, created_at
    `;
    return json({ user: updated[0] });
  }

  const publicProfileMatch = /^\/api\/users\/([^/]+)$/.exec(path);
  if (publicProfileMatch && request.method === 'GET') {
    const username = decodeURIComponent(publicProfileMatch[1]).toLowerCase();
    const userRows = await sql`
      SELECT id, username, display_name, bio, avatar_key, role, created_at
      FROM users
      WHERE username = ${username} AND is_active = TRUE
      LIMIT 1
    `;
    if (!userRows[0]) return errorJson('Pengguna tidak dijumpai.', 404);
    const target = userRows[0];

    const [items, albums, soundtracks] = await Promise.all([
      sql`
        SELECT
          m.*,
          (SELECT COUNT(*)::int FROM likes l WHERE l.media_id = m.id) AS like_count,
          (SELECT COUNT(*)::int FROM comments c WHERE c.media_id = m.id) AS comment_count
        FROM media_items m
        WHERE m.user_id = ${target.id} AND m.is_public = TRUE
        ORDER BY m.created_at DESC
      `,
      sql`
        SELECT a.*, (SELECT COUNT(*)::int FROM media_items m WHERE m.album_id = a.id AND m.is_public = TRUE) AS item_count
        FROM albums a
        WHERE a.user_id = ${target.id} AND a.is_public = TRUE
        ORDER BY a.created_at DESC
      `,
      sql`
        SELECT s.*, (SELECT COUNT(*)::int FROM soundtrack_tracks st WHERE st.soundtrack_id = s.id) AS track_count
        FROM soundtracks s
        WHERE s.user_id = ${target.id} AND s.is_public = TRUE
        ORDER BY s.created_at DESC
      `,
    ]);

    return json({ profile: target, items, albums, soundtracks });
  }

  return null;
}
