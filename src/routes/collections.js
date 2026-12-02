import { getSessionUser } from '../lib/auth.js';
import { errorJson, isUuid, json, readJson, sanitizeFilename } from '../lib/http.js';

async function deleteR2Safe(bucket, key) {
  if (!key || !bucket) return;
  try {
    await bucket.delete(key);
  } catch {
    // Abaikan ralat jika tiada
  }
}

async function parseMultipartOrJson(request) {
  const ct = request.headers.get('Content-Type') || '';
  if (ct.includes('multipart/form-data')) {
    const form = await request.formData();
    return { isMultipart: true, form };
  }
  const body = await readJson(request);
  return { isMultipart: false, body };
}

export async function handleCollectionRoutes(request, env, sql, url) {
  const path = url.pathname;

  // ==================== ALBUMS ====================
  if (path === '/api/albums' && request.method === 'GET') {
    const user = await getSessionUser(request, env, sql);
    const viewerId = user?.id || null;
    const isSuperadmin = user?.role === 'superadmin';
    const mine = url.searchParams.get('mine') === 'true' && viewerId ? viewerId : null;
    const albumTypeParam = url.searchParams.get('type');
    const albumType = ['gallery', 'music', 'mixed'].includes(albumTypeParam) ? albumTypeParam : null;

    const rows = await sql`
      SELECT
        a.*,
        u.username AS owner_username,
        u.display_name AS owner_name,
        (SELECT COUNT(*)::int FROM media_items m WHERE m.album_id = a.id) AS item_count,
        COALESCE(
          a.cover_key,
          (SELECT m2.cover_key FROM media_items m2 WHERE m2.album_id = a.id AND m2.cover_key IS NOT NULL ORDER BY m2.created_at DESC LIMIT 1),
          (SELECT m3.r2_key FROM media_items m3 WHERE m3.album_id = a.id AND m3.media_type = 'image' ORDER BY m3.created_at DESC LIMIT 1)
        ) AS resolved_cover_key
      FROM albums a
      JOIN users u ON u.id = a.user_id
      WHERE
        (a.is_public = TRUE OR ${isSuperadmin} = TRUE OR a.user_id = ${viewerId}::uuid)
        AND (${mine}::uuid IS NULL OR a.user_id = ${mine}::uuid)
        AND (${albumType}::text IS NULL OR a.album_type = ${albumType})
      ORDER BY a.created_at DESC
    `;
    return json({ albums: rows });
  }

  if (path === '/api/albums' && request.method === 'POST') {
    const user = await getSessionUser(request, env, sql);
    if (!user) return errorJson('Sila log masuk untuk mencipta album.', 401);

    const parsed = await parseMultipartOrJson(request);
    let title = '';
    let description = '';
    let albumType = 'gallery';
    let isPublic = true;
    let coverFile = null;

    if (parsed.isMultipart) {
      title = String(parsed.form.get('title') || '').trim().slice(0, 150);
      description = String(parsed.form.get('description') || '').trim().slice(0, 2000);
      albumType = String(parsed.form.get('album_type') || 'gallery');
      isPublic = String(parsed.form.get('is_public') ?? 'true') !== 'false';
      const cf = parsed.form.get('cover');
      if (cf && typeof cf !== 'string' && cf.size > 0) coverFile = cf;
    } else if (parsed.body) {
      title = String(parsed.body.title || '').trim().slice(0, 150);
      description = String(parsed.body.description || '').trim().slice(0, 2000);
      albumType = String(parsed.body.album_type || 'gallery');
      isPublic = parsed.body.is_public !== undefined ? Boolean(parsed.body.is_public) : true;
    } else {
      return errorJson('Data album tidak sah.');
    }

    if (!title) return errorJson('Tajuk album diperlukan.');
    if (!['gallery', 'music', 'mixed'].includes(albumType)) albumType = 'gallery';

    const albumId = crypto.randomUUID();
    let coverKey = null;
    if (coverFile) {
      if (!coverFile.type.startsWith('image/')) return errorJson('Gambar kulit album tidak sah.');
      coverKey = `album-covers/${user.id}/${albumId}-${sanitizeFilename(coverFile.name)}`;
      await env.MEDIA_BUCKET.put(coverKey, coverFile.stream(), {
        httpMetadata: { contentType: coverFile.type },
      });
    }

    const inserted = await sql`
      INSERT INTO albums (id, user_id, title, description, album_type, cover_key, is_public)
      VALUES (${albumId}, ${user.id}, ${title}, ${description}, ${albumType}, ${coverKey}, ${isPublic})
      RETURNING *
    `;
    return json({ album: inserted[0] }, 201);
  }

  const albumMatch = /^\/api\/albums\/([^/]+)$/.exec(path);
  if (albumMatch) {
    const albumId = albumMatch[1];
    if (!isUuid(albumId)) return errorJson('ID Album tidak sah.', 400);
    const user = await getSessionUser(request, env, sql);

    if (request.method === 'GET') {
      const viewerId = user?.id || null;
      const isSuperadmin = user?.role === 'superadmin';
      const rows = await sql`
        SELECT a.*, u.username AS owner_username, u.display_name AS owner_name
        FROM albums a
        JOIN users u ON u.id = a.user_id
        WHERE a.id = ${albumId}
          AND (a.is_public = TRUE OR ${isSuperadmin} = TRUE OR a.user_id = ${viewerId}::uuid)
        LIMIT 1
      `;
      if (!rows[0]) return errorJson('Album tidak dijumpai.', 404);

      const items = await sql`
        SELECT
          m.*,
          u.username AS owner_username,
          u.display_name AS owner_name,
          (SELECT COUNT(*)::int FROM likes l WHERE l.media_id = m.id) AS like_count,
          (SELECT COUNT(*)::int FROM comments c WHERE c.media_id = m.id) AS comment_count
        FROM media_items m
        JOIN users u ON u.id = m.user_id
        WHERE m.album_id = ${albumId}
          AND (m.is_public = TRUE OR ${isSuperadmin} = TRUE OR m.user_id = ${viewerId}::uuid)
        ORDER BY m.created_at DESC
      `;
      return json({ album: rows[0], items });
    }

    if (request.method === 'PATCH') {
      if (!user) return errorJson('Sila log masuk dahulu.', 401);
      const existing = await sql`SELECT * FROM albums WHERE id = ${albumId} LIMIT 1`;
      if (!existing[0]) return errorJson('Album tidak dijumpai.', 404);
      if (existing[0].user_id !== user.id && user.role !== 'superadmin') {
        return errorJson('Anda tiada kebenaran mengedit album ini.', 403);
      }

      const body = await readJson(request);
      if (!body) return errorJson('Payload JSON tidak sah.');
      const title = body.title !== undefined ? String(body.title).trim().slice(0, 150) : existing[0].title;
      if (!title) return errorJson('Tajuk album tidak boleh kosong.');
      const description =
        body.description !== undefined ? String(body.description).trim().slice(0, 2000) : existing[0].description;
      const albumType = ['gallery', 'music', 'mixed'].includes(body.album_type)
        ? body.album_type
        : existing[0].album_type;
      const isPublic = body.is_public !== undefined ? Boolean(body.is_public) : existing[0].is_public;

      const updated = await sql`
        UPDATE albums
        SET title = ${title}, description = ${description}, album_type = ${albumType}, is_public = ${isPublic}, updated_at = NOW()
        WHERE id = ${albumId}
        RETURNING *
      `;
      return json({ album: updated[0] });
    }

    if (request.method === 'DELETE') {
      if (!user) return errorJson('Sila log masuk dahulu.', 401);
      const existing = await sql`SELECT * FROM albums WHERE id = ${albumId} LIMIT 1`;
      if (!existing[0]) return errorJson('Album tidak dijumpai.', 404);
      if (existing[0].user_id !== user.id && user.role !== 'superadmin') {
        return errorJson('Anda tiada kebenaran memadam album ini.', 403);
      }
      await sql`DELETE FROM albums WHERE id = ${albumId}`;
      await deleteR2Safe(env.MEDIA_BUCKET, existing[0].cover_key);
      return json({ ok: true });
    }
  }

  // ==================== SOUNDTRACKS ====================
  if (path === '/api/soundtracks' && request.method === 'GET') {
    const user = await getSessionUser(request, env, sql);
    const viewerId = user?.id || null;
    const isSuperadmin = user?.role === 'superadmin';
    const mine = url.searchParams.get('mine') === 'true' && viewerId ? viewerId : null;

    const rows = await sql`
      SELECT
        s.*,
        u.username AS owner_username,
        u.display_name AS owner_name,
        (SELECT COUNT(*)::int FROM soundtrack_tracks st WHERE st.soundtrack_id = s.id) AS track_count,
        COALESCE(
          s.cover_key,
          (
            SELECT m.cover_key
            FROM soundtrack_tracks st2
            JOIN media_items m ON m.id = st2.media_id
            WHERE st2.soundtrack_id = s.id AND m.cover_key IS NOT NULL
            ORDER BY st2.position ASC
            LIMIT 1
          )
        ) AS resolved_cover_key
      FROM soundtracks s
      JOIN users u ON u.id = s.user_id
      WHERE
        (s.is_public = TRUE OR ${isSuperadmin} = TRUE OR s.user_id = ${viewerId}::uuid)
        AND (${mine}::uuid IS NULL OR s.user_id = ${mine}::uuid)
      ORDER BY s.created_at DESC
    `;
    return json({ soundtracks: rows });
  }

  if (path === '/api/soundtracks' && request.method === 'POST') {
    const user = await getSessionUser(request, env, sql);
    if (!user) return errorJson('Sila log masuk untuk mencipta soundtrack.', 401);

    const parsed = await parseMultipartOrJson(request);
    let title = '';
    let description = '';
    let isPublic = true;
    let coverFile = null;
    let trackIds = [];

    if (parsed.isMultipart) {
      title = String(parsed.form.get('title') || '').trim().slice(0, 150);
      description = String(parsed.form.get('description') || '').trim().slice(0, 2000);
      isPublic = String(parsed.form.get('is_public') ?? 'true') !== 'false';
      const cf = parsed.form.get('cover');
      if (cf && typeof cf !== 'string' && cf.size > 0) coverFile = cf;
      const rawTracks = parsed.form.get('track_ids');
      if (rawTracks) {
        try {
          trackIds = JSON.parse(String(rawTracks));
        } catch {
          trackIds = [];
        }
      }
    } else if (parsed.body) {
      title = String(parsed.body.title || '').trim().slice(0, 150);
      description = String(parsed.body.description || '').trim().slice(0, 2000);
      isPublic = parsed.body.is_public !== undefined ? Boolean(parsed.body.is_public) : true;
      trackIds = Array.isArray(parsed.body.track_ids) ? parsed.body.track_ids : [];
    } else {
      return errorJson('Data soundtrack tidak sah.');
    }

    if (!title) return errorJson('Tajuk soundtrack diperlukan.');

    const soundtrackId = crypto.randomUUID();
    let coverKey = null;
    if (coverFile) {
      if (!coverFile.type.startsWith('image/')) return errorJson('Gambar kulit soundtrack tidak sah.');
      coverKey = `soundtrack-covers/${user.id}/${soundtrackId}-${sanitizeFilename(coverFile.name)}`;
      await env.MEDIA_BUCKET.put(coverKey, coverFile.stream(), {
        httpMetadata: { contentType: coverFile.type },
      });
    }

    const inserted = await sql`
      INSERT INTO soundtracks (id, user_id, title, description, cover_key, is_public)
      VALUES (${soundtrackId}, ${user.id}, ${title}, ${description}, ${coverKey}, ${isPublic})
      RETURNING *
    `;

    let position = 0;
    for (const mediaId of trackIds) {
      if (!isUuid(mediaId)) continue;
      const check = await sql`
        SELECT id FROM media_items
        WHERE id = ${mediaId} AND media_type = 'audio'
          AND (is_public = TRUE OR user_id = ${user.id})
        LIMIT 1
      `;
      if (check[0]) {
        await sql`
          INSERT INTO soundtrack_tracks (soundtrack_id, media_id, position)
          VALUES (${soundtrackId}, ${mediaId}, ${position++})
          ON CONFLICT DO NOTHING
        `;
      }
    }

    return json({ soundtrack: inserted[0] }, 201);
  }

  const stMatch = /^\/api\/soundtracks\/([^/]+)$/.exec(path);
  if (stMatch) {
    const soundtrackId = stMatch[1];
    if (!isUuid(soundtrackId)) return errorJson('ID Soundtrack tidak sah.', 400);
    const user = await getSessionUser(request, env, sql);

    if (request.method === 'GET') {
      const viewerId = user?.id || null;
      const isSuperadmin = user?.role === 'superadmin';
      const rows = await sql`
        SELECT s.*, u.username AS owner_username, u.display_name AS owner_name
        FROM soundtracks s
        JOIN users u ON u.id = s.user_id
        WHERE s.id = ${soundtrackId}
          AND (s.is_public = TRUE OR ${isSuperadmin} = TRUE OR s.user_id = ${viewerId}::uuid)
        LIMIT 1
      `;
      if (!rows[0]) return errorJson('Soundtrack tidak dijumpai.', 404);

      const tracks = await sql`
        SELECT
          m.*,
          st.position,
          u.username AS owner_username,
          u.display_name AS owner_name,
          (SELECT COUNT(*)::int FROM likes l WHERE l.media_id = m.id) AS like_count,
          (SELECT COUNT(*)::int FROM comments c WHERE c.media_id = m.id) AS comment_count
        FROM soundtrack_tracks st
        JOIN media_items m ON m.id = st.media_id
        JOIN users u ON u.id = m.user_id
        WHERE st.soundtrack_id = ${soundtrackId}
          AND (m.is_public = TRUE OR ${isSuperadmin} = TRUE OR m.user_id = ${viewerId}::uuid)
        ORDER BY st.position ASC, st.added_at ASC
      `;
      return json({ soundtrack: rows[0], tracks });
    }

    if (request.method === 'PATCH') {
      if (!user) return errorJson('Sila log masuk dahulu.', 401);
      const existing = await sql`SELECT * FROM soundtracks WHERE id = ${soundtrackId} LIMIT 1`;
      if (!existing[0]) return errorJson('Soundtrack tidak dijumpai.', 404);
      if (existing[0].user_id !== user.id && user.role !== 'superadmin') {
        return errorJson('Anda tiada kebenaran mengedit soundtrack ini.', 403);
      }

      const body = await readJson(request);
      if (!body) return errorJson('Payload JSON tidak sah.');
      const title = body.title !== undefined ? String(body.title).trim().slice(0, 150) : existing[0].title;
      if (!title) return errorJson('Tajuk soundtrack tidak boleh kosong.');
      const description =
        body.description !== undefined ? String(body.description).trim().slice(0, 2000) : existing[0].description;
      const isPublic = body.is_public !== undefined ? Boolean(body.is_public) : existing[0].is_public;

      const updated = await sql`
        UPDATE soundtracks
        SET title = ${title}, description = ${description}, is_public = ${isPublic}, updated_at = NOW()
        WHERE id = ${soundtrackId}
        RETURNING *
      `;
      return json({ soundtrack: updated[0] });
    }

    if (request.method === 'DELETE') {
      if (!user) return errorJson('Sila log masuk dahulu.', 401);
      const existing = await sql`SELECT * FROM soundtracks WHERE id = ${soundtrackId} LIMIT 1`;
      if (!existing[0]) return errorJson('Soundtrack tidak dijumpai.', 404);
      if (existing[0].user_id !== user.id && user.role !== 'superadmin') {
        return errorJson('Anda tiada kebenaran memadam soundtrack ini.', 403);
      }
      await sql`DELETE FROM soundtracks WHERE id = ${soundtrackId}`;
      await deleteR2Safe(env.MEDIA_BUCKET, existing[0].cover_key);
      return json({ ok: true });
    }
  }

  // Tambah lagu ke soundtrack
  const stTrackAddMatch = /^\/api\/soundtracks\/([^/]+)\/tracks$/.exec(path);
  if (stTrackAddMatch && request.method === 'POST') {
    const soundtrackId = stTrackAddMatch[1];
    if (!isUuid(soundtrackId)) return errorJson('ID Soundtrack tidak sah.', 400);
    const user = await getSessionUser(request, env, sql);
    if (!user) return errorJson('Sila log masuk dahulu.', 401);

    const existing = await sql`SELECT * FROM soundtracks WHERE id = ${soundtrackId} LIMIT 1`;
    if (!existing[0]) return errorJson('Soundtrack tidak dijumpai.', 404);
    if (existing[0].user_id !== user.id && user.role !== 'superadmin') {
      return errorJson('Anda tiada kebenaran mengubah soundtrack ini.', 403);
    }

    const body = await readJson(request);
    const mediaId = body?.media_id;
    if (!isUuid(mediaId)) return errorJson('ID Lagu tidak sah.', 400);

    const media = await sql`SELECT id, media_type FROM media_items WHERE id = ${mediaId} LIMIT 1`;
    if (!media[0] || media[0].media_type !== 'audio') {
      return errorJson('Hanya fail audio boleh dimasukkan ke dalam soundtrack.', 400);
    }

    const posRows = await sql`
      SELECT COALESCE(MAX(position), -1)::int + 1 AS next_pos
      FROM soundtrack_tracks
      WHERE soundtrack_id = ${soundtrackId}
    `;
    await sql`
      INSERT INTO soundtrack_tracks (soundtrack_id, media_id, position)
      VALUES (${soundtrackId}, ${mediaId}, ${posRows[0]?.next_pos || 0})
      ON CONFLICT DO NOTHING
    `;
    return json({ ok: true });
  }

  // Buang lagu dari soundtrack
  const stTrackDelMatch = /^\/api\/soundtracks\/([^/]+)\/tracks\/([^/]+)$/.exec(path);
  if (stTrackDelMatch && request.method === 'DELETE') {
    const [, soundtrackId, mediaId] = stTrackDelMatch;
    if (!isUuid(soundtrackId) || !isUuid(mediaId)) return errorJson('ID tidak sah.', 400);
    const user = await getSessionUser(request, env, sql);
    if (!user) return errorJson('Sila log masuk dahulu.', 401);

    const existing = await sql`SELECT * FROM soundtracks WHERE id = ${soundtrackId} LIMIT 1`;
    if (!existing[0]) return errorJson('Soundtrack tidak dijumpai.', 404);
    if (existing[0].user_id !== user.id && user.role !== 'superadmin') {
      return errorJson('Anda tiada kebenaran mengubah soundtrack ini.', 403);
    }

    await sql`
      DELETE FROM soundtrack_tracks
      WHERE soundtrack_id = ${soundtrackId} AND media_id = ${mediaId}
    `;
    return json({ ok: true });
  }

  return null;
}
