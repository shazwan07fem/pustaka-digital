import { ensureSchema, getSql } from './lib/db.js';
import { errorJson, json } from './lib/http.js';
import { handleAdminRoutes } from './routes/admin.js';
import { handleAuthRoutes } from './routes/auth.js';
import { handleCollectionRoutes } from './routes/collections.js';
import { handleMediaRoutes } from './routes/media.js';
import { handleProfileRoutes } from './routes/profile.js';
import { handleSocialRoutes } from './routes/social.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Laluan bukan /api/* diserahkan kepada aset statik HTML/CSS/JS
    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    if (url.pathname === '/api/health') {
      return json({
        ok: true,
        app: env.APP_NAME || 'Pustaka Digital',
        has_db: Boolean(env.DATABASE_URL),
        has_bucket: Boolean(env.MEDIA_BUCKET),
        has_jwt: Boolean(env.JWT_SECRET),
      });
    }

    try {
      const sql = getSql(env);
      await ensureSchema(sql);

      const handlers = [
        handleAuthRoutes,
        handleProfileRoutes,
        handleMediaRoutes,
        handleCollectionRoutes,
        handleSocialRoutes,
        handleAdminRoutes,
      ];

      for (const handler of handlers) {
        const res = await handler(request, env, sql, url);
        if (res) return res;
      }

      return errorJson('Laluan API tidak dijumpai.', 404);
    } catch (err) {
      console.error('Worker API Error:', err);
      return errorJson('Ralat pelayan dalaman.', 500, err?.message || String(err));
    }
  },
};
