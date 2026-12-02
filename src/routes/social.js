import { getSessionUser } from '../lib/auth.js';
import { errorJson, isUuid, json, readJson } from '../lib/http.js';

export async function handleSocialRoutes(request, env, sql, url) {
  const path = url.pathname;

  // Toggle Like
  const likeMatch = /^\/api\/items\/([^/]+)\/like$/.exec(path);
  if (likeMatch && request.method === 'POST') {
    const mediaId = likeMatch[1];
    if (!isUuid(mediaId)) return errorJson('ID kandungan tidak sah.', 400);
    const user = await getSessionUser(request, env, sql);
    if (!user) return errorJson('Sila log masuk untuk menyukai kandungan.', 401);

    const item = await sql`SELECT id FROM media_items WHERE id = ${mediaId} LIMIT 1`;
    if (!item[0]) return errorJson('Kandungan tidak dijumpai.', 404);

    const existing = await sql`
      SELECT 1 FROM likes WHERE user_id = ${user.id} AND media_id = ${mediaId} LIMIT 1
    `;
    let liked = false;
    if (existing.length > 0) {
      await sql`DELETE FROM likes WHERE user_id = ${user.id} AND media_id = ${mediaId}`;
      liked = false;
    } else {
      await sql`
        INSERT INTO likes (user_id, media_id)
        VALUES (${user.id}, ${mediaId})
        ON CONFLICT DO NOTHING
      `;
      liked = true;
    }

    const counts = await sql`SELECT COUNT(*)::int AS total FROM likes WHERE media_id = ${mediaId}`;
    return json({ liked, like_count: counts[0]?.total || 0 });
  }

  // Senarai & Tambah Komen
  const commentsMatch = /^\/api\/items\/([^/]+)\/comments$/.exec(path);
  if (commentsMatch) {
    const mediaId = commentsMatch[1];
    if (!isUuid(mediaId)) return errorJson('ID kandungan tidak sah.', 400);

    if (request.method === 'GET') {
      const rows = await sql`
        SELECT
          c.id, c.media_id, c.user_id, c.body, c.created_at,
          u.username, u.display_name, u.avatar_key, u.role
        FROM comments c
        JOIN users u ON u.id = c.user_id
        WHERE c.media_id = ${mediaId}
        ORDER BY c.created_at DESC
      `;
      return json({ comments: rows });
    }

    if (request.method === 'POST') {
      const user = await getSessionUser(request, env, sql);
      if (!user) return errorJson('Sila log masuk untuk menghantar komen.', 401);

      const item = await sql`SELECT id FROM media_items WHERE id = ${mediaId} LIMIT 1`;
      if (!item[0]) return errorJson('Kandungan tidak dijumpai.', 404);

      const payload = await readJson(request);
      const commentBody = String(payload?.body || '').trim();
      if (!commentBody || commentBody.length > 2000) {
        return errorJson('Komen mestilah antara 1 hingga 2000 aksara.');
      }

      const inserted = await sql`
        INSERT INTO comments (user_id, media_id, body)
        VALUES (${user.id}, ${mediaId}, ${commentBody})
        RETURNING id, media_id, user_id, body, created_at
      `;
      return json(
        {
          comment: {
            ...inserted[0],
            username: user.username,
            display_name: user.display_name,
            avatar_key: user.avatar_key,
            role: user.role,
          },
        },
        201
      );
    }
  }

  // Padam Komen
  const deleteCommentMatch = /^\/api\/comments\/([^/]+)$/.exec(path);
  if (deleteCommentMatch && request.method === 'DELETE') {
    const commentId = deleteCommentMatch[1];
    if (!isUuid(commentId)) return errorJson('ID komen tidak sah.', 400);
    const user = await getSessionUser(request, env, sql);
    if (!user) return errorJson('Sila log masuk dahulu.', 401);

    const rows = await sql`
      SELECT c.id, c.user_id, m.user_id AS item_owner_id
      FROM comments c
      JOIN media_items m ON m.id = c.media_id
      WHERE c.id = ${commentId}
      LIMIT 1
    `;
    if (!rows[0]) return errorJson('Komen tidak dijumpai.', 404);
    const allowed =
      rows[0].user_id === user.id ||
      rows[0].item_owner_id === user.id ||
      user.role === 'superadmin';
    if (!allowed) return errorJson('Anda tiada kebenaran memadam komen ini.', 403);

    await sql`DELETE FROM comments WHERE id = ${commentId}`;
    return json({ ok: true });
  }

  return null;
}
