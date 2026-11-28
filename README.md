# لگطة — Lagta

سوق لگطات عراقي: كل شي جوّه سعر السوق. نسخة مستقلة قابلة للنشر (Node.js + PostgreSQL أو ملف JSON محلي).

An Iraqi deals marketplace — standalone deployable build (Node.js, PostgreSQL or local JSON fallback).

## التشغيل محلياً / Run locally

```bash
npm install
OWNER_PHONE=07xxxxxxxxx OWNER_PASSWORD=yourpass node server.js
# http://localhost:3000  — storefront
# http://localhost:3000/#admin  — owner dashboard (login with OWNER_PHONE / OWNER_PASSWORD)
# http://localhost:3000/#seller — seller dashboard · /#courier — courier board
```

Without `DATABASE_URL` the app stores data in `data.json` (zero setup). With `DATABASE_URL` set it uses PostgreSQL and creates its tables on boot.

## النشر على Render / Deploy on Render

1. Push this repo to GitHub.
2. Render → New Web Service → connect the repo (or Blueprint from `render.yaml`).
3. Set env vars: `DATABASE_URL` (Render Postgres connection string), `OWNER_PHONE`, `OWNER_PASSWORD` (the single owner account — owner is never available in public registration).
4. Build: `npm install` · Start: `node server.js` · Free plan works.

Roles are strictly separated server-side: customers, sellers (own shop only, owner-approved before publishing), couriers (delivery board only), and the single owner.

## النشر على Vercel / Deploy on Vercel

The same code runs on Vercel: `api/index.js` re-exports the shared handler from `app.js`, and `vercel.json` routes all `/api/*` requests to it while `public/` is served statically. (`server.js` remains the standalone entry for local/Render use.)

1. Push this repo to GitHub.
2. Vercel → Add New → Project → import the repo (no build command or framework preset needed — leave defaults).
3. Set env vars: `DATABASE_URL` (PostgreSQL, e.g. a Neon connection string — **required** on Vercel, since serverless has no writable persistent filesystem, so the `data.json` fallback is in-memory only there), `OWNER_PHONE`, `OWNER_PASSWORD`.
4. Deploy. Storefront at `/`, owner dashboard at `/#admin`, seller at `/#seller`, courier at `/#courier`.
