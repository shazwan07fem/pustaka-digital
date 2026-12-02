import { getSessionUser } from '../lib/auth.js';
import { errorJson, isUuid, json, readJson, sanitizeFilename } from '../lib/http.js';

const ALLOWED_MIME = {
  image: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'],
  audio: [
    'audio/mpeg',
    'audio/mp3',
    'audio/wav',
    'audio/x-wav',
    'audio/ogg',
    'audio/mp4',
    'audio/aac',
    'audio/flac',
    'audio/webm',
  ],
  pdf: ['application/pdf'],
};

const MAX_SIZE_BYTES = {
  image: 20 * 1024 * 1024,
  audio: 50 * 1024 * 1024,
  pdf: 80 * 1024 * 1024,
};

function inferMediaType(mimeType, explicitType) {
  if (explicitType && ALLOWED_MIME[explicitType]) return explicitType;
  if (!mimeType) return null;
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('audio/')) return 'audio';
  if (mimeType === 'application/pdf') return 'pdf';
  return null;
}

async function deleteR2Safe(bucket, key) {
  if (!key || !bucket) return;
  try {
    await bucket.delete(key);
  } catch {
    // Abaikan jika objek sudah tiada dalam R2
  }
}

export async function handleMediaRoutes(request, env, sql, url) {
  const path = url.pathname;

  // 1. Strim fail dari Cloudflare R2 (sokong Range untuk audio/PDF)
  if (path.startsWith('/api/media/') && request.method === 'GET') {
    const key = decodeURIComponent(path.slice('/api/media/'.length));
    if (!key || key.includes('..')) {
      return errorJson('Kunci media tidak sah.', 400);
    }

    const rangeHeader = request.headers.get('Range');
    let r2Object;
    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (match) {
        const start = match[1] ? Number(match[1]) : undefined;
        const end = match[2] ? Number(match[2]) : undefined;
        const rangeOpt = {};
        if (start !== undefined && end !== undefined) {
          rangeOpt.offset = start;
          rangeOpt.length = end - start + 1;
        } else if (start !== undefined) {
          rangeOpt.offset = start;
        } else if (end !== undefined) {
          rangeOpt.suffix = end;
        }
        r2Object = await env.MEDIA_BUCKET.get(key, { range: rangeOpt });
      } else {
        r2Object = await env.MEDIA_BUCKET.get(key);
      }
    } else {
      r2Object = await env.MEDIA_BUCKET.get(key);
    }

    if (!r2Object) {
      return errorJson('Fail media tidak dijumpai dalam R2.', 404);
    }

    const headers = new Headers();
    r2Object.writeHttpMetadata(headers);
    headers.set('etag', r2Object.httpEtag);
    headers.set('Accept-Ranges', 'bytes');
    headers.set('Cache-Control', 'public, max-age=86400');

    if (rangeHeader && r2Object.range) {
      const offset = r2Object.range.offset ?? 0;
      const length = r2Object.range.length ?? r2Object.size;
      const endByte = offset + length - 1;
      headers.set('Content-Range', `bytes ${offset}-${endByte}/${r2Object.size}`);
      headers.set('Content-Length', String(length));
      return new Response(r2Object.body, { status: 206, headers });
    }

    headers.set('Content-Length', String(r2Object.size));
    return new Response(r2Object.body, { status: 200, headers });
  }

  // 2. Senarai kandungan (Galeri / Lagu / Buku PDF)
  if (path === '/api/items' && request.method === 'GET') {
    const user = await getSessionUser(request, env, sql);
    const viewerId = user?.id || null;
    const isSuperadmin = user?.role === 'superadmin';

    const typeParam = url.searchParams.get('type');
    const mediaType = ['image', 'audio', 'pdf'].includes(typeParam) ? typeParam : null;
    const albumParam = url.searchParams.get('album_id');
    const albumId = isUuid(albumParam) ? albumParam : null;
    const userParam = url.searchParams.get('user_id');
    const filterUserId =
      url.searchParams.get('mine') === 'true' && viewerId
        ? viewerId
        : isUuid(userParam)
          ? userParam
          : null;
    const queryText = url.searchParams.get('q')?.trim() || null;
    const category = url.searchParams.get('category')?.trim() || null;
    const sort = url.searchParams.get('sort') === 'popular' ? 'popular' : 'newest';
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 48, 1), 100);
    const offset = Math.max(Number(url.searchParams.get('offset')) || 0, 0);

    const rows = await sql`
      SELECT
        m.id,
        m.user_id,
        m.album_id,
        m.media_type,
        m.title,
        m.description,
        m.author_artist,
        m.category,
        m.r2_key,
        m.cover_key,
        m.mime_type,
        m.file_size,
        m.duration_seconds,
        m.is_public,
        m.created_at,
        m.updated_at,
        u.username AS owner_username,
        u.display_name AS owner_name,
        u.avatar_key AS owner_avatar_key,
        a.title AS album_title,
        (SELECT COUNT(*)::int FROM likes l WHERE l.media_id = m.id) AS like_count,
        (SELECT COUNT(*)::int FROM comments c WHERE c.media_id = m.id) AS comment_count,
        CASE
          WHEN ${viewerId}::uuid IS NULL THEN FALSE
          ELSE EXISTS (
            SELECT 1 FROM likes l2 WHERE l2.media_id = m.id AND l2.user_id = ${viewerId}::uuid
          )
        END AS liked_by_me
      FROM media_items m
      JOIN users u ON u.id = m.user_id
      LEFT JOIN albums a ON a.id = m.album_id
      WHERE
        (m.is_public = TRUE OR ${isSuperadmin} = TRUE OR m.user_id = ${viewerId}::uuid)
        AND (${mediaType}::text IS NULL OR m.media_type = ${mediaType})
        AND (${albumId}::uuid IS NULL OR m.album_id = ${albumId}::uuid)
        AND (${filterUserId}::uuid IS NULL OR m.user_id = ${filterUserId}::uuid)
        AND (${category}::text IS NULL OR LOWER(m.category) = LOWER(${category}))
        AND (
          ${queryText}::text IS NULL
          OR m.title ILIKE '%' || ${queryText} || '%'
          OR m.description ILIKE '%' || ${queryText} || '%'
          OR m.author_artist ILIKE '%' || ${queryText} || '%'
          OR m.category ILIKE '%' || ${queryText} || '%'
        )
      ORDER BY
        CASE WHEN ${sort} = 'popular' THEN (SELECT COUNT(*) FROM likes lp WHERE lp.media_id = m.id) END DESC NULLS LAST,
        m.created_at DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    return json({ items: rows });
  }

  // 3. Muat naik kandungan baru ke R2 & Neon
  if (path === '/api/upload' && request.method === 'POST') {
    const user = await getSessionUser(request, env, sql);
    if (!user) return errorJson('Sila log masuk untuk memuat naik kandungan.', 401);

    let form;
    try {
      form = await request.formData();
    } catch {
      return errorJson('Borang multipart/form-data tidak sah.');
    }

    const file = form.get('file');
    if (!file || typeof file === 'string') {
      return errorJson('Fail kandungan diperlukan.');
    }

    const explicitType = String(form.get('media_type') || '').trim();
    const mimeType = file.type || (file.name?.toLowerCase().endsWith('.pdf') ? 'application/pdf' : '');
    const mediaType = inferMediaType(mimeType, explicitType);
    if (!mediaType) {
      return errorJson('Jenis fail tidak disokong. Gunakan Gambar, Audio, atau PDF.');
    }
    if (!ALLOWED_MIME[mediaType].includes(mimeType) && !(mediaType === 'audio' && mimeType.startsWith('audio/'))) {
      return errorJson(`Format ${mimeType || 'tidak diketahui'} tidak dibenarkan untuk ${mediaType}.`);
    }
    if (file.size > MAX_SIZE_BYTES[mediaType]) {
      return errorJson(`Saiz fail melebihi had maksimum (${Math.round(MAX_SIZE_BYTES[mediaType] / 1048576)} MB).`);
    }

    const title = String(form.get('title') || file.name || 'Tanpa Tajuk').trim().slice(0, 200);
    if (!title) return errorJson('Tajuk diperlukan.');
    const description = String(form.get('description') || '').trim().slice(0, 4000);
    const authorArtist = String(form.get('author_artist') || user.display_name).trim().slice(0, 150);
    const category = String(form.get('category') || 'Umum').trim().slice(0, 80) || 'Umum';
    const isPublic = String(form.get('is_public') ?? 'true') !== 'false';
    const durationRaw = Number(form.get('duration_seconds'));
    const durationSeconds = Number.isFinite(durationRaw) && durationRaw > 0 ? Math.round(durationRaw) : null;

    const albumIdRaw = String(form.get('album_id') || '').trim();
    let albumId = null;
    if (albumIdRaw) {
      if (!isUuid(albumIdRaw)) return errorJson('ID Album tidak sah.');
      const albumRows = await sql`SELECT id, user_id FROM albums WHERE id = ${albumIdRaw} LIMIT 1`;
      if (!albumRows[0]) return errorJson('Album tidak dijumpai.', 404);
      if (albumRows[0].user_id !== user.id && user.role !== 'superadmin') {
        return errorJson('Anda tiada kebenaran menambah ke album ini.', 403);
      }
      albumId = albumIdRaw;
    }

    const soundtrackIdRaw = String(form.get('soundtrack_id') || '').trim();
    let soundtrackId = null;
    if (soundtrackIdRaw && mediaType === 'audio') {
      if (!isUuid(soundtrackIdRaw)) return errorJson('ID Soundtrack tidak sah.');
      const stRows = await sql`SELECT id, user_id FROM soundtracks WHERE id = ${soundtrackIdRaw} LIMIT 1`;
      if (!stRows[0]) return errorJson('Soundtrack tidak dijumpai.', 404);
      if (stRows[0].user_id !== user.id && user.role !== 'superadmin') {
        return errorJson('Anda tiada kebenaran menambah lagu ke soundtrack ini.', 403);
      }
      soundtrackId = soundtrackIdRaw;
    }

    const itemId = crypto.randomUUID();
    const cleanName = sanitizeFilename(file.name);
    const r2Key = `${mediaType}/${user.id}/${itemId}-${cleanName}`;

    await env.MEDIA_BUCKET.put(r2Key, file.stream(), {
      httpMetadata: {
        contentType: mimeType || 'application/octet-stream',
      },
      customMetadata: {
        userId: user.id,
        mediaType,
      },
    });

    let coverKey = null;
    const coverFile = form.get('cover');
    if (coverFile && typeof coverFile !== 'string' && coverFile.size > 0) {
      if (!coverFile.type.startsWith('image/')) {
        await deleteR2Safe(env.MEDIA_BUCKET, r2Key);
        return errorJson('Fail kulit (cover) mestilah gambar.');
      }
      if (coverFile.size > 10 * 1024 * 1024) {
        await deleteR2Safe(env.MEDIA_BUCKET, r2Key);
        return errorJson('Saiz gambar kulit maksimum 10 MB.');
      }
      coverKey = `covers/${user.id}/${itemId}-${sanitizeFilename(coverFile.name)}`;
      await env.MEDIA_BUCKET.put(coverKey, coverFile.stream(), {
        httpMetadata: { contentType: coverFile.type },
      });
    }

    try {
      const inserted = await sql`
        INSERT INTO media_items (
          id, user_id, album_id, media_type, title, description, author_artist,
          category, r2_key, cover_key, mime_type, file_size, duration_seconds, is_public
        )
        VALUES (
          ${itemId}, ${user.id}, ${albumId}, ${mediaType}, ${title}, ${description}, ${authorArtist},
          ${category}, ${r2Key}, ${coverKey}, ${mimeType || 'application/octet-stream'},
          ${file.size}, ${durationSeconds}, ${isPublic}
        )
        RETURNING *
      `;

      if (soundtrackId) {
        const posRows = await sql`
          SELECT COALESCE(MAX(position), -1)::int + 1 AS next_pos
          FROM soundtrack_tracks
          WHERE soundtrack_id = ${soundtrackId}
        `;
        await sql`
          INSERT INTO soundtrack_tracks (soundtrack_id, media_id, position)
          VALUES (${soundtrackId}, ${itemId}, ${posRows[0]?.next_pos || 0})
          ON CONFLICT DO NOTHING
        `;
      }

      return json({ item: inserted[0] }, 201);
    } catch (err) {
      await deleteR2Safe(env.MEDIA_BUCKET, r2Key);
      await deleteR2Safe(env.MEDIA_BUCKET, coverKey);
      throw err;
    }
  }

  // 4. Butiran item / Kemas kini / Padam (/api/items/:id)
  const itemMatch = /^\/api\/items\/([^/]+)$/.exec(path);
  if (itemMatch) {
    const itemId = itemMatch[1];
    if (!isUuid(itemId)) return errorJson('ID item tidak sah.', 400);

    const user = await getSessionUser(request, env, sql);

    if (request.method === 'GET') {
      const viewerId = user?.id || null;
      const isSuperadmin = user?.role === 'superadmin';
      const rows = await sql`
        SELECT
          m.*,
          u.username AS owner_username,
          u.display_name AS owner_name,
          u.avatar_key AS owner_avatar_key,
          a.title AS album_title,
          (SELECT COUNT(*)::int FROM likes l WHERE l.media_id = m.id) AS like_count,
          (SELECT COUNT(*)::int FROM comments c WHERE c.media_id = m.id) AS comment_count,
          CASE
            WHEN ${viewerId}::uuid IS NULL THEN FALSE
            ELSE EXISTS (
              SELECT 1 FROM likes l2 WHERE l2.media_id = m.id AND l2.user_id = ${viewerId}::uuid
            )
          END AS liked_by_me
        FROM media_items m
        JOIN users u ON u.id = m.user_id
        LEFT JOIN albums a ON a.id = m.album_id
        WHERE m.id = ${itemId}
          AND (m.is_public = TRUE OR ${isSuperadmin} = TRUE OR m.user_id = ${viewerId}::uuid)
        LIMIT 1
      `;
      if (!rows[0]) return errorJson('Kandungan tidak dijumpai.', 404);

      const comments = await sql`
        SELECT
          c.id, c.media_id, c.user_id, c.body, c.created_at,
          u.username, u.display_name, u.avatar_key, u.role
        FROM comments c
        JOIN users u ON u.id = c.user_id
        WHERE c.media_id = ${itemId}
        ORDER BY c.created_at DESC
      `;

      return json({ item: rows[0], comments });
    }

    if (request.method === 'PATCH') {
      if (!user) return errorJson('Sila log masuk dahulu.', 401);
      const existing = await sql`SELECT * FROM media_items WHERE id = ${itemId} LIMIT 1`;
      if (!existing[0]) return errorJson('Kandungan tidak dijumpai.', 404);
      if (existing[0].user_id !== user.id && user.role !== 'superadmin') {
        return errorJson('Anda tidak dibenarkan mengedit kandungan ini.', 403);
      }

      const body = await readJson(request);
      if (!body) return errorJson('Payload JSON tidak sah.');

      const title = body.title !== undefined ? String(body.title).trim().slice(0, 200) : existing[0].title;
      if (!title) return errorJson('Tajuk tidak boleh kosong.');
      const description =
        body.description !== undefined ? String(body.description).trim().slice(0, 4000) : existing[0].description;
      const authorArtist =
        body.author_artist !== undefined
          ? String(body.author_artist).trim().slice(0, 150)
          : existing[0].author_artist;
      const category =
        body.category !== undefined
          ? String(body.category).trim().slice(0, 80) || 'Umum'
          : existing[0].category;
      const isPublic = body.is_public !== undefined ? Boolean(body.is_public) : existing[0].is_public;

      let albumId = existing[0].album_id;
      if (body.album_id !== undefined) {
        if (body.album_id === null || body.album_id === '') {
          albumId = null;
        } else if (isUuid(body.album_id)) {
          const alb = await sql`SELECT id, user_id FROM albums WHERE id = ${body.album_id} LIMIT 1`;
          if (!alb[0]) return errorJson('Album tidak dijumpai.', 404);
          if (alb[0].user_id !== user.id && user.role !== 'superadmin') {
            return errorJson('Anda tiada kebenaran memindahkan ke album ini.', 403);
          }
          albumId = body.album_id;
        } else {
          return errorJson('ID Album tidak sah.');
        }
      }

      const updated = await sql`
        UPDATE media_items
        SET
          title = ${title},
          description = ${description},
          author_artist = ${authorArtist},
          category = ${category},
          album_id = ${albumId},
          is_public = ${isPublic},
          updated_at = NOW()
        WHERE id = ${itemId}
        RETURNING *
      `;
      return json({ item: updated[0] });
    }

    if (request.method === 'DELETE') {
      if (!user) return errorJson('Sila log masuk dahulu.', 401);
      const existing = await sql`SELECT * FROM media_items WHERE id = ${itemId} LIMIT 1`;
      if (!existing[0]) return errorJson('Kandungan tidak dijumpai.', 404);
      if (existing[0].user_id !== user.id && user.role !== 'superadmin') {
        return errorJson('Anda tidak dibenarkan memadam kandungan ini.', 403);
      }

      await sql`DELETE FROM media_items WHERE id = ${itemId}`;
      await deleteR2Safe(env.MEDIA_BUCKET, existing[0].r2_key);
      await deleteR2Safe(env.MEDIA_BUCKET, existing[0].cover_key);

      return json({ ok: true, deleted_id: itemId });
    }
  }

  return null;
}
