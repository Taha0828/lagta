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
