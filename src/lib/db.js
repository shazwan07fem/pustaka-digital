import { neon } from '@neondatabase/serverless';

let schemaBootstrapped = false;

export function getSql(env) {
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL belum ditetapkan dalam rahsia Cloudflare Worker.');
  }
  return neon(env.DATABASE_URL);
}

/**
 * Inisialisasi jadual Neon secara idempoten (selamat dipanggil berkali-kali).
 */
export async function ensureSchema(sql, force = false) {
  if (schemaBootstrapped && !force) return;

  const statements = [
    `CREATE EXTENSION IF NOT EXISTS "pgcrypto"`,
    `CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      username VARCHAR(40) UNIQUE NOT NULL,
      email VARCHAR(255) UNIQUE NOT NULL,
      display_name VARCHAR(100) NOT NULL,
      bio TEXT DEFAULT '',
      avatar_key TEXT DEFAULT NULL,
      password_hash TEXT NOT NULL,
      role VARCHAR(20) NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'superadmin')),
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS albums (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title VARCHAR(150) NOT NULL,
      description TEXT DEFAULT '',
      album_type VARCHAR(20) NOT NULL DEFAULT 'gallery' CHECK (album_type IN ('gallery', 'music', 'mixed')),
      cover_key TEXT DEFAULT NULL,
      is_public BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS media_items (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      album_id UUID REFERENCES albums(id) ON DELETE SET NULL,
      media_type VARCHAR(20) NOT NULL CHECK (media_type IN ('image', 'audio', 'pdf')),
      title VARCHAR(200) NOT NULL,
      description TEXT DEFAULT '',
      author_artist VARCHAR(150) DEFAULT '',
      category VARCHAR(80) DEFAULT 'Umum',
      r2_key TEXT NOT NULL,
      cover_key TEXT DEFAULT NULL,
      mime_type VARCHAR(120) NOT NULL,
      file_size BIGINT NOT NULL DEFAULT 0,
      duration_seconds INTEGER DEFAULT NULL,
      is_public BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS soundtracks (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title VARCHAR(150) NOT NULL,
      description TEXT DEFAULT '',
      cover_key TEXT DEFAULT NULL,
      is_public BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS soundtrack_tracks (
      soundtrack_id UUID NOT NULL REFERENCES soundtracks(id) ON DELETE CASCADE,
      media_id UUID NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
      position INTEGER NOT NULL DEFAULT 0,
      added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (soundtrack_id, media_id)
    )`,
    `CREATE TABLE IF NOT EXISTS likes (
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      media_id UUID NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, media_id)
    )`,
    `CREATE TABLE IF NOT EXISTS comments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      media_id UUID NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS idx_media_type ON media_items(media_type)`,
    `CREATE INDEX IF NOT EXISTS idx_media_user ON media_items(user_id)`,
    `CREATE INDEX IF NOT EXISTS idx_media_album ON media_items(album_id)`,
    `CREATE INDEX IF NOT EXISTS idx_media_created ON media_items(created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_comments_media ON comments(media_id, created_at DESC)`,
  ];

  for (const stmt of statements) {
    await sql.query(stmt);
  }
  schemaBootstrapped = true;
}
