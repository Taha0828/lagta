'use strict';
/* لگطة (Lagta) — request handler shared by the standalone server (server.js),
   the Vercel serverless entry (api/index.js) and the Netlify function.
   Node >=18, only runtime dep: pg (optional). Exports a Node http (req,res) handler. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_FILE = path.join(__dirname, 'data.json');
const PUBLIC = path.join(__dirname, 'public');

const DEFAULT_SETTINGS = {
  appName: 'لگطة',
  primary: '#f97316',
  accent: '#facc15',
  commission: 20,
  deliveryFee: 3000,
  supportChat: true,
  supportWhatsapp: false,
  supportEmail: false,
};

const CATEGORIES = [
  'أكل فائض آخر اليوم', 'موبايلات مستعملة', 'إلكترونيات', 'ملابس وأوتلت',
  'بيت وأثاث', 'عناية وجمال', 'عروض سوبرماركت',
];

/* ---------------- data layer ----------------
   State object is the single model for both backends.
   - JSON: whole state in data.json.
   - PostgreSQL: state is mirrored into real tables on every save and loaded
     from them on boot. Core entities use columns; extension fields ride in
     JSONB `extra` columns (users/sellers) and a meta 'collections' blob
     (reviews, coupons, zones, addresses, notifications, conversations, messages),
     so older databases upgrade in place. */
let db = null; // pg Pool when DATABASE_URL set
let state = null;

function emptyState() {
  return {
    users: [], sellers: [], listings: [], orders: [],
    reviews: [], coupons: [], zones: [], addresses: [],
    notifications: [], conversations: [], messages: [],
    settings: { ...DEFAULT_SETTINGS },
    counters: { user: 1, seller: 1, listing: 1, order: 1, review: 1, coupon: 1, zone: 1, address: 1, notification: 1, conversation: 1, message: 1 },
  };
}

function normalizeState() {
  const e = emptyState();
  for (const k of Object.keys(e)) if (state[k] === undefined) state[k] = e[k];
  state.counters = { ...e.counters, ...(state.counters || {}) };
  state.settings = { ...DEFAULT_SETTINGS, ...(state.settings || {}) };
  for (const s of state.sellers) {
    if (s.qiCard === undefined) s.qiCard = '';
    if (s.plan === undefined) s.plan = null;
    if (s.ratingCount === undefined) s.ratingCount = 0;
  }
  for (const u of state.users) {
    if (u.plan === undefined) u.plan = null;
    if (u.courierVerify === undefined) u.courierVerify = null;
    if (!u.favorites) u.favorites = [];
    if (u.points === undefined) u.points = 0;
  }
}

async function initStore() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    db = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await db.query(`CREATE TABLE IF NOT EXISTS users (id INT PRIMARY KEY, phone TEXT UNIQUE, name TEXT, passhash TEXT, role TEXT, points INT DEFAULT 0, referral_code TEXT, favorites JSONB DEFAULT '[]', extra JSONB DEFAULT '{}')`);
    await db.query(`CREATE TABLE IF NOT EXISTS sellers (id INT PRIMARY KEY, user_id INT, name TEXT, area TEXT, governorate TEXT, approved BOOLEAN DEFAULT false, verified BOOLEAN DEFAULT false, rating NUMERIC DEFAULT 0, extra JSONB DEFAULT '{}')`);
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS extra JSONB DEFAULT '{}'`);
    await db.query(`ALTER TABLE sellers ADD COLUMN IF NOT EXISTS extra JSONB DEFAULT '{}'`);
    await db.query(`CREATE TABLE IF NOT EXISTS listings (id INT PRIMARY KEY, seller_id INT, data JSONB)`);
    await db.query(`CREATE TABLE IF NOT EXISTS orders (id INT PRIMARY KEY, user_id INT, data JSONB)`);
    await db.query(`CREATE TABLE IF NOT EXISTS order_items (order_id INT, listing_id INT, qty INT, unit_price INT)`);
    await db.query(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value JSONB)`);
    await db.query(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value JSONB)`);
    state = emptyState();
    const [u, s, l, o, st, mm] = await Promise.all([
      db.query('SELECT * FROM users'), db.query('SELECT * FROM sellers'),
      db.query('SELECT data FROM listings'), db.query('SELECT data FROM orders'),
      db.query('SELECT value FROM settings WHERE key=$1', ['app']),
      db.query('SELECT key, value FROM meta'),
    ]);
    const meta = {}; for (const r of mm.rows) meta[r.key] = r.value;
    state.users = u.rows.map(r => ({ id: r.id, phone: r.phone, name: r.name, passhash: r.passhash, role: r.role, points: r.points, referralCode: r.referral_code, favorites: r.favorites || [], plan: (r.extra || {}).plan ?? null, courierVerify: (r.extra || {}).courierVerify ?? null }));
    state.sellers = s.rows.map(r => ({ id: r.id, userId: r.user_id, name: r.name, area: r.area, governorate: r.governorate, approved: r.approved, verified: r.verified, rating: Number(r.rating) || 0, qiCard: (r.extra || {}).qiCard || '', plan: (r.extra || {}).plan ?? null, ratingCount: (r.extra || {}).ratingCount || 0 }));
    state.listings = l.rows.map(r => r.data);
    state.orders = o.rows.map(r => r.data);
    if (st.rows[0]) state.settings = { ...DEFAULT_SETTINGS, ...st.rows[0].value };
    if (meta.counters) state.counters = meta.counters;
    if (meta.collections) for (const k of ['reviews', 'coupons', 'zones', 'addresses', 'notifications', 'conversations', 'messages']) if (Array.isArray(meta.collections[k])) state[k] = meta.collections[k];
    normalizeState();
    console.log('Store: PostgreSQL');
  } else {
    try { state = { ...emptyState(), ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) }; }
    catch { state = emptyState(); }
    normalizeState();
    console.log('Store: local JSON file (data.json)');
  }
}

let saveChain = Promise.resolve();
let fileStoreBroken = false; // read-only FS (e.g. Vercel serverless): keep state in memory only
function save() {
  saveChain = saveChain.then(async () => {
    if (!db) {
      if (fileStoreBroken) return;
      try { fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 1)); }
      catch (e) { fileStoreBroken = true; console.warn('data.json not writable (' + e.code + ') — continuing with in-memory store'); }
      return;
    }
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      await c.query('DELETE FROM users'); await c.query('DELETE FROM sellers');
      await c.query('DELETE FROM listings'); await c.query('DELETE FROM orders');
      await c.query('DELETE FROM order_items'); await c.query('DELETE FROM settings'); await c.query('DELETE FROM meta');
      for (const x of state.users) await c.query('INSERT INTO users (id, phone, name, passhash, role, points, referral_code, favorites, extra) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [x.id, x.phone, x.name, x.passhash, x.role, x.points || 0, x.referralCode, JSON.stringify(x.favorites || []), JSON.stringify({ plan: x.plan ?? null, courierVerify: x.courierVerify ?? null })]);
      for (const x of state.sellers) await c.query('INSERT INTO sellers (id, user_id, name, area, governorate, approved, verified, rating, extra) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [x.id, x.userId, x.name, x.area, x.governorate, !!x.approved, !!x.verified, x.rating || 0, JSON.stringify({ qiCard: x.qiCard || '', plan: x.plan ?? null, ratingCount: x.ratingCount || 0 })]);
      for (const x of state.listings) await c.query('INSERT INTO listings VALUES ($1,$2,$3)', [x.id, x.sellerId, JSON.stringify(x)]);
      for (const x of state.orders) {
        await c.query('INSERT INTO orders VALUES ($1,$2,$3)', [x.id, x.userId, JSON.stringify(x)]);
        for (const it of x.items || []) await c.query('INSERT INTO order_items VALUES ($1,$2,$3,$4)', [x.id, it.listingId, it.qty, it.unitPrice]);
      }
      await c.query('INSERT INTO settings VALUES ($1,$2)', ['app', JSON.stringify(state.settings)]);
      await c.query('INSERT INTO meta VALUES ($1,$2)', ['counters', JSON.stringify(state.counters)]);
      await c.query('INSERT INTO meta VALUES ($1,$2)', ['collections', JSON.stringify({ reviews: state.reviews, coupons: state.coupons, zones: state.zones, addresses: state.addresses, notifications: state.notifications, conversations: state.conversations, messages: state.messages })]);
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); console.error('PG save failed', e.message); }
    finally { c.release(); }
  });
  return saveChain;
}

/* ---------------- auth ---------------- */
function hashPw(pw) { const salt = crypto.randomBytes(16).toString('hex'); return salt + ':' + crypto.scryptSync(String(pw), salt, 64).toString('hex'); }
function checkPw(pw, stored) { try { const [salt, h] = stored.split(':'); return crypto.timingSafeEqual(Buffer.from(h, 'hex'), crypto.scryptSync(String(pw), salt, 64)); } catch { return false; } }
const sessions = new Map(); // token -> userId
function newToken(uid) { const t = crypto.randomBytes(24).toString('hex'); sessions.set(t, uid); return t; }
function authUser(req) { const t = (req.headers.authorization || '').replace('Bearer ', '') || req.headers['x-token']; const uid = sessions.get(t); return state.users.find(u => u.id === uid) || null; }
function publicUser(u) { return u ? { id: u.id, phone: u.phone, name: u.name, role: u.role, points: u.points || 0, referralCode: u.referralCode, favorites: u.favorites || [] } : null; }

function seedOwner() {
  const phone = process.env.OWNER_PHONE, pw = process.env.OWNER_PASSWORD;
  if (!phone || !pw) return;
  let u = state.users.find(x => x.role === 'owner');
  if (!u) { u = { id: state.counters.user++, phone, name: 'المالك', passhash: hashPw(pw), role: 'owner', points: 0, referralCode: 'OWNER', favorites: [], plan: null, courierVerify: null }; state.users.push(u); }
  else { u.phone = phone; u.passhash = hashPw(pw); }
}

/* ---------------- shared helpers ---------------- */
function send(res, code, obj) { const b = JSON.stringify(obj); res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(b); }
function body(req) { return new Promise(r => { let d = ''; req.on('data', c => d += c); req.on('end', () => { try { r(JSON.parse(d || '{}')); } catch { r({}); } }); }); }
const sellerOf = uid => state.sellers.find(s => s.userId === uid);
const userById = id => state.users.find(u => u.id === id);
function listingView(l) {
  const s = state.sellers.find(x => x.id === l.sellerId) || {};
  return { ...l, sellerName: s.name || '', sellerArea: s.area || '', sellerGovernorate: s.governorate || '', sellerVerified: !!s.verified, sellerRating: s.rating || 0, sellerRatingCount: s.ratingCount || 0, sellerQiCard: s.qiCard || '', discount: l.marketPrice > 0 ? Math.round((1 - l.price / l.marketPrice) * 100) : 0 };
}
function notify(userId, text, type, refId) {
  if (!userId) return;
  state.notifications.push({ id: state.counters.notification++, userId, text, type: type || 'info', refId: refId ?? null, read: false, createdAt: Date.now() });
  if (state.notifications.length > 2000) state.notifications = state.notifications.slice(-2000);
}
function notifyOrderSellers(o, text, exceptUserId) {
  const sellerIds = [...new Set((o.items || []).map(i => i.sellerId))];
  for (const sid of sellerIds) { const s = state.sellers.find(x => x.id === sid); if (s && s.userId !== exceptUserId) notify(s.userId, text, 'order', o.id); }
}
/* effective platform commission % for a seller, honoring the owner's per-seller plan */
function effCommission(s) {
  const pl = s && s.plan;
  if (pl) {
    if (pl.type === 'free' && (!pl.freeUntil || new Date(pl.freeUntil) >= new Date())) return 0;
    if (pl.type === 'subscription') return 0;
    if (pl.type === 'percent' && pl.percent != null && pl.percent !== '') return Number(pl.percent);
  }
  return Number(state.settings.commission);
}
function courierEarn(o, u) {
  const fee = Number(o.deliveryFee || 0);
  const pl = u && u.plan;
  if (pl && pl.type === 'percent' && pl.percent != null && pl.percent !== '') return Math.round(fee * Number(pl.percent) / 100);
  return fee;
}
function couponCheck(code, subtotal) {
  const c = state.coupons.find(x => x.code === String(code || '').trim().toUpperCase() && x.active !== false);
  if (!c) return { error: 'كوبون غير موجود أو غير مفعّل' };
  if (c.expiresAt && new Date(c.expiresAt) < new Date()) return { error: 'انتهت صلاحية هذا الكوبون' };
  if (c.maxUses && (c.uses || 0) >= c.maxUses) return { error: 'وصل هذا الكوبون إلى حد الاستخدام' };
  const discount = c.type === 'percent' ? Math.round(subtotal * Number(c.value) / 100) : Math.min(Number(c.value), subtotal);
  return { coupon: c, discount };
}
function planView(pl) {
  if (!pl) return null;
  return { type: pl.type, percent: pl.percent ?? null, freeUntil: pl.freeUntil || null };
}

/* ---------------- chat helpers ---------------- */
function isParticipant(conv, u) {
  return (conv.participants || []).includes(u.id) || (conv.kind === 'support' && u.role === 'owner');
}
function convTitle(conv, u) {
  if (conv.kind === 'support') return u.role === 'owner' ? ('دعم — ' + ((userById(conv.customerId) || {}).name || (userById(conv.customerId) || {}).phone || 'زبون')) : 'دعم لگطة';
  if (conv.kind === 'courier') {
    if (u.id === conv.customerId) return 'مندوب التوصيل' + (conv.orderId ? ' — طلب #' + conv.orderId : '');
    const c = userById(conv.customerId); return 'الزبون ' + ((c && (c.name || c.phone)) || '') + (conv.orderId ? ' — طلب #' + conv.orderId : '');
  }
  const s = state.sellers.find(x => x.id === conv.sellerId);
  if (s && u.id === s.userId) { const c = userById(conv.customerId); return 'الزبون ' + ((c && (c.name || c.phone)) || '') + (conv.orderId ? ' — طلب #' + conv.orderId : ''); }
  return (s ? s.name : 'البائع') + (conv.orderId ? ' — طلب #' + conv.orderId : '');
}
function convView(conv, u) {
  const msgs = state.messages.filter(mm => mm.conversationId === conv.id);
  const last = msgs[msgs.length - 1];
  return { id: conv.id, kind: conv.kind, orderId: conv.orderId, sellerId: conv.sellerId, customerId: conv.customerId, courierId: conv.courierId, title: convTitle(conv, u), lastMessage: last ? last.text : '', lastAt: conv.lastAt || conv.createdAt, messageCount: msgs.length };
}

/* ---------------- API ---------------- */
async function api(req, res, url) {
  const p = url.pathname;
  const m = req.method;
  const need = role => { const u = authUser(req); if (!u) { send(res, 401, { error: 'سجل الدخول أولاً' }); return null; } if (role && u.role !== role) { send(res, 403, { error: 'هذه الصفحة لـ' + role + ' فقط' }); return null; } return u; };

  if (p === '/api/settings' && m === 'GET') return send(res, 200, state.settings);
  if (p === '/api/categories' && m === 'GET') return send(res, 200, CATEGORIES);
  if (p === '/api/zones' && m === 'GET') return send(res, 200, state.zones.filter(z => z.active !== false));

  if (p === '/api/register' && m === 'POST') {
    const b = await body(req);
    if (!['customer', 'seller', 'courier'].includes(b.role)) return send(res, 400, { error: 'نوع الحساب غير صالح — التسجيل زبون أو بائع أو مندوب فقط' });
    if (!b.phone || !b.password) return send(res, 400, { error: 'رقم الموبايل وكلمة المرور مطلوبان' });
    if (state.users.some(u => u.phone === b.phone)) return send(res, 409, { error: 'هذا الرقم مسجل مسبقاً' });
    const u = { id: state.counters.user++, phone: String(b.phone), name: b.name || '', passhash: hashPw(b.password), role: b.role, points: 0, referralCode: 'LG' + Math.random().toString(36).slice(2, 8).toUpperCase(), favorites: [], plan: null, courierVerify: null };
    state.users.push(u);
    if (b.role === 'seller') state.sellers.push({ id: state.counters.seller++, userId: u.id, name: b.shopName || b.name || 'متجر', area: b.area || '', governorate: b.governorate || '', approved: false, verified: false, rating: 0, ratingCount: 0, qiCard: '', plan: null });
    await save();
    return send(res, 201, { token: newToken(u.id), user: publicUser(u) });
  }
  if (p === '/api/login' && m === 'POST') {
    const b = await body(req);
    const u = state.users.find(x => x.phone === String(b.phone));
    if (!u || !checkPw(b.password, u.passhash)) return send(res, 401, { error: 'بيانات الدخول غير صحيحة' });
    return send(res, 200, { token: newToken(u.id), user: publicUser(u) });
  }
  if (p === '/api/me' && m === 'GET') { const u = need(); if (u) return send(res, 200, publicUser(u)); return; }

  /* search suggestions */
  if (p === '/api/search/suggest' && m === 'GET') {
    const q = (url.searchParams.get('q') || '').trim();
    if (!q) return send(res, 200, []);
    const out = [];
    for (const c of CATEGORIES) if (c.includes(q) && out.length < 8) out.push({ type: 'category', name: c });
    for (const l of state.listings.filter(x => x.qty > 0 && x.title.includes(q))) { if (out.length >= 8) break; out.push({ type: 'listing', id: l.id, title: l.title, price: l.price }); }
    return send(res, 200, out);
  }

  /* listings */
  if (p === '/api/listings' && m === 'GET') {
    let out = state.listings.filter(l => l.qty > 0).map(listingView);
    const q = url.searchParams;
    if (q.get('search')) { const s = q.get('search'); out = out.filter(l => (l.title + l.sellerName).includes(s)); }
    if (q.get('category')) out = out.filter(l => l.category === q.get('category'));
    if (q.get('governorate')) out = out.filter(l => l.sellerGovernorate === q.get('governorate'));
    if (q.get('maxPrice')) out = out.filter(l => l.price <= Number(q.get('maxPrice')));
    if (q.get('inspected') === '1') out = out.filter(l => l.inspected);
    if (q.get('verified') === '1') out = out.filter(l => l.sellerVerified);
    const sort = q.get('sort');
    if (sort === 'priceAsc') out.sort((a, b) => a.price - b.price);
    if (sort === 'priceDesc') out.sort((a, b) => b.price - a.price);
    if (sort === 'rating') out.sort((a, b) => b.sellerRating - a.sellerRating);
    if (sort === 'best') out.sort((a, b) => (b.sold || 0) - (a.sold || 0));
    return send(res, 200, out);
  }
  if (p === '/api/listings' && m === 'POST') {
    const u = need('seller'); if (!u) return;
    const s = sellerOf(u.id);
    if (!s || !s.approved) return send(res, 403, { error: 'متجرك بانتظار موافقة المالك قبل النشر' });
    const b = await body(req);
    const l = { id: state.counters.listing++, sellerId: s.id, title: b.title || 'لگطة', category: CATEGORIES.includes(b.category) ? b.category : CATEGORIES[0], image: b.image || '', marketPrice: Number(b.marketPrice) || 0, price: Number(b.price) || 0, qty: Number(b.qty) || 1, expiresAt: b.expiresAt || null, inspected: !!b.inspected, sold: 0 };
    state.listings.push(l); await save();
    return send(res, 201, listingView(l));
  }
  /* listing detail + reviews */
  const dm = p.match(/^\/api\/listings\/(\d+)$/);
  if (dm && m === 'GET') {
    const l = state.listings.find(x => x.id === Number(dm[1]));
    if (!l) return send(res, 404, { error: 'لگطة غير موجودة' });
    const reviews = state.reviews.filter(r => r.listingId === l.id).sort((a, b) => b.createdAt - a.createdAt);
    const similar = state.listings.filter(x => x.category === l.category && x.id !== l.id && x.qty > 0).slice(0, 8).map(listingView);
    let canReview = false;
    const u = authUser(req);
    if (u) canReview = !reviews.some(r => r.userId === u.id) && state.orders.some(o => o.userId === u.id && ['delivered', 'completed'].includes(o.status) && (o.items || []).some(i => i.listingId === l.id));
    return send(res, 200, { listing: listingView(l), reviews, similar, canReview });
  }
  const rm = p.match(/^\/api\/listings\/(\d+)\/reviews$/);
  if (rm && m === 'POST') {
    const u = need(); if (!u) return;
    const l = state.listings.find(x => x.id === Number(rm[1]));
    if (!l) return send(res, 404, { error: 'لگطة غير موجودة' });
    const eligible = state.orders.some(o => o.userId === u.id && ['delivered', 'completed'].includes(o.status) && (o.items || []).some(i => i.listingId === l.id));
    if (!eligible) return send(res, 403, { error: 'يمكنك التقييم فقط بعد إتمام طلب لهذا المنتج' });
    if (state.reviews.some(r => r.listingId === l.id && r.userId === u.id)) return send(res, 400, { error: 'قيّمت هذا المنتج مسبقاً' });
    const b = await body(req);
    const stars = Math.min(5, Math.max(1, Number(b.stars) || 0));
    if (!stars) return send(res, 400, { error: 'اختر عدد النجوم (1-5)' });
    const r = { id: state.counters.review++, listingId: l.id, sellerId: l.sellerId, userId: u.id, userName: u.name || u.phone, stars, text: String(b.text || '').slice(0, 500), createdAt: Date.now() };
    state.reviews.push(r);
    const s = state.sellers.find(x => x.id === l.sellerId);
    if (s) { const rs = state.reviews.filter(x => x.sellerId === s.id); s.ratingCount = rs.length; s.rating = Math.round((rs.reduce((a, x) => a + x.stars, 0) / rs.length) * 10) / 10; }
    await save();
    return send(res, 201, r);
  }
  const lm = p.match(/^\/api\/listings\/(\d+)$/);
  if (lm && (m === 'PUT' || m === 'DELETE')) {
    const u = need('seller'); if (!u) return;
    const s = sellerOf(u.id); const l = state.listings.find(x => x.id === Number(lm[1]));
    if (!l || !s || l.sellerId !== s.id) return send(res, 403, { error: 'هذه الصفحة لبائع هذا المتجر فقط' });
    if (m === 'DELETE') state.listings = state.listings.filter(x => x.id !== l.id);
    else { const b = await body(req); Object.assign(l, { title: b.title ?? l.title, image: b.image ?? l.image, marketPrice: Number(b.marketPrice ?? l.marketPrice), price: Number(b.price ?? l.price), qty: Number(b.qty ?? l.qty), category: b.category ?? l.category, expiresAt: b.expiresAt ?? l.expiresAt, inspected: !!b.inspected }); }
    await save(); return send(res, 200, { ok: true });
  }
  if (p.match(/^\/api\/favorites\/(\d+)$/) && m === 'POST') {
    const u = need(); if (!u) return;
    const id = Number(p.split('/')[3]); u.favorites = u.favorites || [];
    u.favorites = u.favorites.includes(id) ? u.favorites.filter(f => f !== id) : [...u.favorites, id];
    await save(); return send(res, 200, { favorites: u.favorites });
  }

  /* seller store page (public) */
  const stm = p.match(/^\/api\/sellers\/(\d+)\/store$/);
  if (stm && m === 'GET') {
    const s = state.sellers.find(x => x.id === Number(stm[1]));
    if (!s) return send(res, 404, { error: 'متجر غير موجود' });
    return send(res, 200, {
      seller: { id: s.id, name: s.name, area: s.area, governorate: s.governorate, verified: !!s.verified, approved: !!s.approved, rating: s.rating || 0, ratingCount: s.ratingCount || 0 },
      listings: state.listings.filter(l => l.sellerId === s.id && l.qty > 0).map(listingView),
      reviews: state.reviews.filter(r => r.sellerId === s.id).sort((a, b) => b.createdAt - a.createdAt).slice(0, 20),
    });
  }

  /* coupons: validate (any logged-in user) */
  if (p === '/api/coupons/validate' && m === 'POST') {
    const u = need(); if (!u) return;
    const b = await body(req);
    const chk = couponCheck(b.code, Number(b.subtotal) || 0);
    if (chk.error) return send(res, 400, { error: chk.error });
    return send(res, 200, { code: chk.coupon.code, type: chk.coupon.type, value: chk.coupon.value, discount: chk.discount });
  }

  /* addresses */
  if (p === '/api/addresses' && m === 'GET') { const u = need(); if (u) return send(res, 200, state.addresses.filter(a => a.userId === u.id)); return; }
  if (p === '/api/addresses' && m === 'POST') {
    const u = need(); if (!u) return;
    const b = await body(req);
    const a = { id: state.counters.address++, userId: u.id, label: b.label || 'عنوان', governorate: b.governorate || '', zoneId: b.zoneId ? Number(b.zoneId) : null, details: b.details || '', phone: b.phone || u.phone };
    state.addresses.push(a); await save();
    return send(res, 201, a);
  }
  const adm2 = p.match(/^\/api\/addresses\/(\d+)$/);
  if (adm2 && m === 'DELETE') {
    const u = need(); if (!u) return;
    const a = state.addresses.find(x => x.id === Number(adm2[1]));
    if (!a || a.userId !== u.id) return send(res, 403, { error: 'هذا العنوان ليس لك' });
    state.addresses = state.addresses.filter(x => x.id !== a.id);
    await save(); return send(res, 200, { ok: true });
  }

  /* notifications */
  if (p === '/api/notifications' && m === 'GET') {
    const u = need(); if (!u) return;
    const items = state.notifications.filter(n => n.userId === u.id).sort((a, b) => b.id - a.id).slice(0, 50);
    return send(res, 200, { items, unread: items.filter(n => !n.read).length });
  }
  if (p === '/api/notifications/read' && m === 'POST') {
    const u = need(); if (!u) return;
    for (const n of state.notifications) if (n.userId === u.id) n.read = true;
    await save(); return send(res, 200, { ok: true });
  }

  /* orders */
  if (p === '/api/orders' && m === 'POST') {
    const u = need(); if (!u) return;
    const b = await body(req);
    const items = [];
    for (const it of b.items || []) {
      const l = state.listings.find(x => x.id === Number(it.listingId));
      if (!l) return send(res, 400, { error: 'صنف غير موجود' });
      const qty = Number(it.qty) || 1;
      if (qty > l.qty) return send(res, 400, { error: `باقي ${l.qty} بس من «${l.title}» — قلّل الكمية` });
      items.push({ listingId: l.id, sellerId: l.sellerId, title: l.title, qty, unitPrice: l.price });
    }
    if (!items.length) return send(res, 400, { error: 'السلة فارغة' });
    const method = b.method === 'delivery' ? 'delivery' : 'pickup';
    const subtotal = items.reduce((a, i) => a + i.qty * i.unitPrice, 0);
    let fee = 0, zone = null;
    if (method === 'delivery') {
      fee = Number(state.settings.deliveryFee);
      if (b.zoneId) { const z = state.zones.find(x => x.id === Number(b.zoneId) && x.active !== false); if (z) { zone = z; fee = Number(z.fee); } }
    }
    let discount = 0, coupon = null;
    if (b.couponCode) {
      const chk = couponCheck(b.couponCode, subtotal);
      if (chk.error) return send(res, 400, { error: chk.error });
      coupon = chk.coupon; discount = chk.discount;
    }
    let address = b.address || '';
    if (b.addressId) {
      const a = state.addresses.find(x => x.id === Number(b.addressId) && x.userId === u.id);
      if (a) { address = `${a.label}: ${a.governorate} — ${a.details} (${a.phone})`; if (!zone && a.zoneId && method === 'delivery') { const z = state.zones.find(x => x.id === a.zoneId && x.active !== false); if (z) { zone = z; fee = Number(z.fee); } } }
    }
    const o = { id: state.counters.order++, userId: u.id, items, method, address, zoneId: zone ? zone.id : null, zoneName: zone ? zone.name : null, subtotal, discount, couponCode: coupon ? coupon.code : null, deliveryFee: fee, total: subtotal - discount + fee, status: 'placed', courierId: null, createdAt: Date.now() };
    for (const i of items) { const l = state.listings.find(x => x.id === i.listingId); l.qty -= i.qty; l.sold = (l.sold || 0) + i.qty; }
    if (coupon) coupon.uses = (coupon.uses || 0) + 1;
    state.orders.push(o);
    notifyOrderSellers(o, `طلب جديد #${o.id} بقيمة ${o.total} د.ع`, u.id);
    if (method === 'delivery') for (const cu of state.users.filter(x => x.role === 'courier')) notify(cu.id, `طلب توصيل جديد #${o.id} متاح للاستلام`, 'delivery', o.id);
    await save();
    return send(res, 201, o);
  }
  if (p === '/api/orders/my' && m === 'GET') { const u = need(); if (u) return send(res, 200, state.orders.filter(o => o.userId === u.id)); return; }
  const cm = p.match(/^\/api\/orders\/(\d+)\/cancel$/);
  if (cm && m === 'POST') {
    const u = need(); if (!u) return;
    const o = state.orders.find(x => x.id === Number(cm[1]));
    if (!o || o.userId !== u.id) return send(res, 403, { error: 'هذا الطلب ليس لك' });
    if (['delivered', 'completed', 'cancelled'].includes(o.status)) return send(res, 400, { error: 'لا يمكن إلغاء هذا الطلب' });
    o.status = 'cancelled';
    for (const i of o.items) { const l = state.listings.find(x => x.id === i.listingId); if (l) { l.qty += i.qty; l.sold = Math.max(0, (l.sold || 0) - i.qty); } }
    notifyOrderSellers(o, `أُلغي الطلب #${o.id} من الزبون`, u.id);
    if (o.courierId) notify(o.courierId, `أُلغي الطلب #${o.id}`, 'order', o.id);
    await save(); return send(res, 200, o);
  }

  /* seller */
  if (p === '/api/seller/dashboard' && m === 'GET') {
    const u = need('seller'); if (!u) return;
    const s = sellerOf(u.id); if (!s) return send(res, 404, { error: 'لا يوجد متجر' });
    const myOrders = state.orders.filter(o => o.items.some(i => i.sellerId === s.id) && o.status !== 'cancelled');
    const gross = myOrders.reduce((a, o) => a + o.items.filter(i => i.sellerId === s.id).reduce((x, i) => x + i.qty * i.unitPrice, 0), 0);
    const eff = effCommission(s);
    return send(res, 200, { seller: { ...s, plan: planView(s.plan) }, listings: state.listings.filter(l => l.sellerId === s.id).map(listingView), orders: myOrders, gross, earnings: Math.round(gross * (1 - eff / 100)), commission: eff, plan: planView(s.plan) });
  }
  if (p === '/api/seller/settings' && m === 'PUT') {
    const u = need('seller'); if (!u) return;
    const s = sellerOf(u.id); if (!s) return send(res, 404, { error: 'لا يوجد متجر' });
    const b = await body(req);
    if (b.qiCard !== undefined) s.qiCard = String(b.qiCard).slice(0, 40);
    if (b.name) s.name = String(b.name).slice(0, 80);
    if (b.area !== undefined) s.area = String(b.area).slice(0, 80);
    if (b.governorate !== undefined) s.governorate = String(b.governorate).slice(0, 40);
    await save(); return send(res, 200, { ...s, plan: planView(s.plan) });
  }
  const sm = p.match(/^\/api\/seller\/orders\/(\d+)\/pickup$/);
  if (sm && m === 'POST') {
    const u = need('seller'); if (!u) return;
    const s = sellerOf(u.id); const o = state.orders.find(x => x.id === Number(sm[1]));
    if (!o || !s || !o.items.some(i => i.sellerId === s.id)) return send(res, 403, { error: 'هذا الطلب ليس لمتجرك' });
    o.status = o.method === 'pickup' ? 'completed' : 'picked_up';
    notify(o.userId, o.method === 'pickup' ? `اكتمل طلبك #${o.id} — شكراً لتسوقك من ${s.name}` : `طلبك #${o.id} صار جاهزاً واستلمه المندوب من ${s.name}`, 'order', o.id);
    if (o.method === 'delivery' && o.courierId) notify(o.courierId, `الطلب #${o.id} جاهز للاستلام من ${s.name}`, 'order', o.id);
    await save(); return send(res, 200, o);
  }

  /* courier */
  if (p === '/api/courier/board' && m === 'GET') {
    const u = need('courier'); if (!u) return;
    const board = state.orders.filter(o => o.method === 'delivery' && o.status !== 'cancelled' && o.status !== 'delivered' && (!o.courierId || o.courierId === u.id));
    const mine = state.orders.filter(o => o.courierId === u.id && o.status === 'delivered');
    return send(res, 200, { board, earnings: mine.reduce((a, o) => a + courierEarn(o, u), 0), deliveredCount: mine.length, verify: u.courierVerify || { status: 'none' }, plan: planView(u.plan) });
  }
  if (p === '/api/courier/verify' && m === 'POST') {
    const u = need('courier'); if (!u) return;
    const b = await body(req);
    if (!b.idImage || !b.selfieImage) return send(res, 400, { error: 'رابط صورة البطاقة الموحدة وصورة السيلفي مطلوبان' });
    u.courierVerify = { status: 'pending', idImage: String(b.idImage).slice(0, 500), selfieImage: String(b.selfieImage).slice(0, 500), submittedAt: Date.now() };
    const owner = state.users.find(x => x.role === 'owner');
    if (owner) notify(owner.id, `طلب توثيق هوية جديد من المندوب ${u.name || u.phone}`, 'verify', u.id);
    await save(); return send(res, 200, u.courierVerify);
  }
  const km = p.match(/^\/api\/courier\/orders\/(\d+)\/(claim|advance)$/);
  if (km && m === 'POST') {
    const u = need('courier'); if (!u) return;
    const o = state.orders.find(x => x.id === Number(km[1]));
    if (!o || o.method !== 'delivery') return send(res, 404, { error: 'طلب توصيل غير موجود' });
    if (km[2] === 'claim') {
      if (!u.courierVerify || u.courierVerify.status !== 'approved') return send(res, 403, { error: 'أكمل توثيق الهوية (بطاقة موحدة + سيلفي) وانتظر موافقة المالك قبل استلام الطلبات' });
      if (o.courierId && o.courierId !== u.id) return send(res, 403, { error: 'الطلب محجوز لمندوب آخر' });
      o.courierId = u.id; if (o.status === 'placed') o.status = 'claimed';
      notify(o.userId, `المندوب استلم طلبك #${o.id} — التوصيل انطلق`, 'order', o.id);
    } else {
      if (o.courierId !== u.id) return send(res, 403, { error: 'هذا الطلب ليس مسنداً لك' });
      const flow = { claimed: 'picked_up', picked_up: 'on_the_way', on_the_way: 'delivered' };
      if (!flow[o.status]) return send(res, 400, { error: 'حالة لا يمكن تقدمها' });
      o.status = flow[o.status];
      const msgs = { picked_up: `المندوب استلم طلبك #${o.id} من المتجر`, on_the_way: `طلبك #${o.id} بالطريق إليك`, delivered: `تم توصيل طلبك #${o.id} — بالعافية!` };
      notify(o.userId, msgs[o.status], 'order', o.id);
      if (o.status === 'delivered') notifyOrderSellers(o, `تم توصيل الطلب #${o.id} بنجاح`, u.id);
    }
    await save(); return send(res, 200, o);
  }

  /* chat */
  if (p === '/api/conversations' && m === 'GET') {
    const u = need(); if (!u) return;
    const list = state.conversations.filter(c => isParticipant(c, u)).sort((a, b) => (b.lastAt || b.createdAt) - (a.lastAt || a.createdAt)).map(c => convView(c, u));
    return send(res, 200, list);
  }
  if (p === '/api/conversations' && m === 'POST') {
    const u = need(); if (!u) return;
    const b = await body(req);
    let conv = null;
    if (b.kind === 'support') {
      if (!state.settings.supportChat) return send(res, 403, { error: 'محادثة الدعم غير مفعّلة من المالك' });
      if (u.role === 'owner') return send(res, 400, { error: 'المالك يرد على محادثات الدعم من قائمة المحادثات' });
      const owner = state.users.find(x => x.role === 'owner');
      conv = state.conversations.find(c => c.kind === 'support' && c.customerId === u.id);
      if (!conv) { conv = { id: state.counters.conversation++, kind: 'support', orderId: null, sellerId: null, customerId: u.id, courierId: null, participants: [u.id, owner && owner.id].filter(Boolean), createdAt: Date.now(), lastAt: Date.now() }; state.conversations.push(conv); }
    } else if (b.kind === 'order') {
      const o = state.orders.find(x => x.id === Number(b.orderId));
      if (!o) return send(res, 404, { error: 'طلب غير موجود' });
      const s = state.sellers.find(x => x.id === Number(b.sellerId));
      if (!s) return send(res, 404, { error: 'بائع غير موجود' });
      if (u.id !== o.userId && u.id !== s.userId) return send(res, 403, { error: 'هذه المحادثة خاصة بأطراف الطلب فقط' });
      if (!o.items.some(i => i.sellerId === s.id)) return send(res, 400, { error: 'هذا البائع ليس ضمن هذا الطلب' });
      conv = state.conversations.find(c => c.kind === 'order' && c.orderId === o.id && c.sellerId === s.id);
      if (!conv) { conv = { id: state.counters.conversation++, kind: 'order', orderId: o.id, sellerId: s.id, customerId: o.userId, courierId: null, participants: [o.userId, s.userId], createdAt: Date.now(), lastAt: Date.now() }; state.conversations.push(conv); }
    } else if (b.kind === 'courier') {
      const o = state.orders.find(x => x.id === Number(b.orderId));
      if (!o) return send(res, 404, { error: 'طلب غير موجود' });
      if (!o.courierId) return send(res, 400, { error: 'لا يوجد مندوب مسند لهذا الطلب بعد' });
      if (u.id !== o.userId && u.id !== o.courierId) return send(res, 403, { error: 'هذه المحادثة خاصة بأطراف الطلب فقط' });
      conv = state.conversations.find(c => c.kind === 'courier' && c.orderId === o.id);
      if (!conv) { conv = { id: state.counters.conversation++, kind: 'courier', orderId: o.id, sellerId: null, customerId: o.userId, courierId: o.courierId, participants: [o.userId, o.courierId], createdAt: Date.now(), lastAt: Date.now() }; state.conversations.push(conv); }
    } else return send(res, 400, { error: 'نوع محادثة غير صالح' });
    await save();
    return send(res, 200, convView(conv, u));
  }
  const chm = p.match(/^\/api\/conversations\/(\d+)\/messages$/);
  if (chm && m === 'GET') {
    const u = need(); if (!u) return;
    const conv = state.conversations.find(c => c.id === Number(chm[1]));
    if (!conv) return send(res, 404, { error: 'محادثة غير موجودة' });
    if (!isParticipant(conv, u)) return send(res, 403, { error: 'هذه المحادثة خاصة بالمشاركين فقط' });
    return send(res, 200, { conversation: convView(conv, u), messages: state.messages.filter(mm => mm.conversationId === conv.id).map(mm => ({ ...mm, mine: mm.senderId === u.id, senderName: (userById(mm.senderId) || {}).name || (userById(mm.senderId) || {}).phone || '' })) });
  }
  if (chm && m === 'POST') {
    const u = need(); if (!u) return;
    const conv = state.conversations.find(c => c.id === Number(chm[1]));
    if (!conv) return send(res, 404, { error: 'محادثة غير موجودة' });
    if (!isParticipant(conv, u)) return send(res, 403, { error: 'هذه المحادثة خاصة بالمشاركين فقط' });
    const b = await body(req);
    const text = String(b.text || '').trim().slice(0, 1000);
    if (!text) return send(res, 400, { error: 'الرسالة فارغة' });
    const msg = { id: state.counters.message++, conversationId: conv.id, senderId: u.id, text, createdAt: Date.now() };
    state.messages.push(msg); conv.lastAt = Date.now();
    let recipients = (conv.participants || []).filter(id => id !== u.id);
    if (conv.kind === 'support' && u.role !== 'owner') { const owner = state.users.find(x => x.role === 'owner'); if (owner && !recipients.includes(owner.id)) recipients.push(owner.id); }
    for (const rid of recipients) notify(rid, `رسالة جديدة: ${text.slice(0, 60)}`, 'chat', conv.id);
    await save();
    return send(res, 201, msg);
  }

  /* admin (owner only) */
  if (p.startsWith('/api/admin/')) {
    const u = need('owner'); if (!u) return;
    if (p === '/api/admin/overview' && m === 'GET') {
      const valid = state.orders.filter(o => o.status !== 'cancelled');
      const couriers = state.users.filter(x => x.role === 'courier').map(x => ({ id: x.id, phone: x.phone, name: x.name, verify: x.courierVerify || { status: 'none' }, plan: planView(x.plan) }));
      return send(res, 200, { users: state.users.length, sellers: state.sellers.map(s => ({ ...s, plan: planView(s.plan) })), couriers, listings: state.listings.length, orders: state.orders, gross: valid.reduce((a, o) => a + o.subtotal, 0), deliveryRevenue: valid.reduce((a, o) => a + (o.deliveryFee || 0), 0), settings: state.settings });
    }
    const am = p.match(/^\/api\/admin\/sellers\/(\d+)\/(approve|verify)$/);
    if (am && m === 'POST') {
      const s = state.sellers.find(x => x.id === Number(am[1])); if (!s) return send(res, 404, { error: 'بائع غير موجود' });
      if (am[2] === 'approve') { s.approved = true; notify(s.userId, 'تمت الموافقة على متجرك — صرت تكدر تنشر لگطاتك', 'seller', s.id); }
      else s.verified = true;
      await save(); return send(res, 200, s);
    }
    const pm = p.match(/^\/api\/admin\/sellers\/(\d+)\/plan$/);
    if (pm && m === 'PUT') {
      const s = state.sellers.find(x => x.id === Number(pm[1])); if (!s) return send(res, 404, { error: 'بائع غير موجود' });
      const b = await body(req);
      if (!['percent', 'subscription', 'free'].includes(b.type)) return send(res, 400, { error: 'نوع خطة غير صالح' });
      s.plan = { type: b.type, percent: b.percent != null && b.percent !== '' ? Number(b.percent) : null, freeUntil: b.freeUntil || null };
      notify(s.userId, 'حدّث المالك خطة أرباح متجرك', 'plan', s.id);
      await save(); return send(res, 200, { ...s, plan: planView(s.plan) });
    }
    /* couriers admin */
    if (p === '/api/admin/couriers' && m === 'GET') {
      return send(res, 200, state.users.filter(x => x.role === 'courier').map(x => ({ id: x.id, phone: x.phone, name: x.name, verify: x.courierVerify || { status: 'none' }, plan: planView(x.plan) })));
    }
    const vm = p.match(/^\/api\/admin\/couriers\/(\d+)\/verify$/);
    if (vm && m === 'POST') {
      const cu = state.users.find(x => x.id === Number(vm[1]) && x.role === 'courier');
      if (!cu) return send(res, 404, { error: 'مندوب غير موجود' });
      const b = await body(req);
      if (!['approved', 'rejected'].includes(b.status)) return send(res, 400, { error: 'قرار غير صالح' });
      cu.courierVerify = { ...(cu.courierVerify || {}), status: b.status, reviewedAt: Date.now() };
      notify(cu.id, b.status === 'approved' ? 'مبروك! تم توثيق هويتك — صرت تكدر تستلم طلبات التوصيل' : 'تم رفض توثيق هويتك — راجع صورك وأعد الإرسال من لوحة التوصيل', 'verify', cu.id);
      await save(); return send(res, 200, { id: cu.id, verify: cu.courierVerify });
    }
    const cpm = p.match(/^\/api\/admin\/couriers\/(\d+)\/plan$/);
    if (cpm && m === 'PUT') {
      const cu = state.users.find(x => x.id === Number(cpm[1]) && x.role === 'courier');
      if (!cu) return send(res, 404, { error: 'مندوب غير موجود' });
      const b = await body(req);
      if (!['percent', 'subscription', 'free'].includes(b.type)) return send(res, 400, { error: 'نوع خطة غير صالح' });
      cu.plan = { type: b.type, percent: b.percent != null && b.percent !== '' ? Number(b.percent) : null, freeUntil: b.freeUntil || null };
      notify(cu.id, 'حدّث المالك خطة أرباحك', 'plan', cu.id);
      await save(); return send(res, 200, { id: cu.id, plan: planView(cu.plan) });
    }
    /* coupons admin */
    if (p === '/api/admin/coupons' && m === 'GET') return send(res, 200, state.coupons);
    if (p === '/api/admin/coupons' && m === 'POST') {
      const b = await body(req);
      const code = String(b.code || '').trim().toUpperCase();
      if (!code) return send(res, 400, { error: 'رمز الكوبون مطلوب' });
      if (state.coupons.some(c => c.code === code)) return send(res, 409, { error: 'هذا الرمز موجود مسبقاً' });
      if (!['percent', 'fixed'].includes(b.type)) return send(res, 400, { error: 'نوع الكوبون: percent أو fixed' });
      const c = { id: state.counters.coupon++, code, type: b.type, value: Number(b.value) || 0, expiresAt: b.expiresAt || null, maxUses: Number(b.maxUses) || 0, uses: 0, active: true, createdAt: Date.now() };
      state.coupons.push(c); await save();
      return send(res, 201, c);
    }
    const cdm = p.match(/^\/api\/admin\/coupons\/(\d+)$/);
    if (cdm && m === 'PUT') {
      const c = state.coupons.find(x => x.id === Number(cdm[1])); if (!c) return send(res, 404, { error: 'كوبون غير موجود' });
      const b = await body(req);
      if (b.active !== undefined) c.active = !!b.active;
      if (b.value !== undefined) c.value = Number(b.value);
      if (b.expiresAt !== undefined) c.expiresAt = b.expiresAt || null;
      if (b.maxUses !== undefined) c.maxUses = Number(b.maxUses) || 0;
      await save(); return send(res, 200, c);
    }
    if (cdm && m === 'DELETE') {
      state.coupons = state.coupons.filter(x => x.id !== Number(cdm[1]));
      await save(); return send(res, 200, { ok: true });
    }
    /* zones admin */
    if (p === '/api/admin/zones' && m === 'GET') return send(res, 200, state.zones);
    if (p === '/api/admin/zones' && m === 'POST') {
      const b = await body(req);
      if (!b.name) return send(res, 400, { error: 'اسم المنطقة مطلوب' });
      const z = { id: state.counters.zone++, name: String(b.name).slice(0, 60), fee: Number(b.fee) || 0, active: true };
      state.zones.push(z); await save();
      return send(res, 201, z);
    }
    const zm = p.match(/^\/api\/admin\/zones\/(\d+)$/);
    if (zm && m === 'PUT') {
      const z = state.zones.find(x => x.id === Number(zm[1])); if (!z) return send(res, 404, { error: 'منطقة غير موجودة' });
      const b = await body(req);
      if (b.name) z.name = String(b.name).slice(0, 60);
      if (b.fee !== undefined) z.fee = Number(b.fee) || 0;
      if (b.active !== undefined) z.active = !!b.active;
      await save(); return send(res, 200, z);
    }
    if (zm && m === 'DELETE') {
      state.zones = state.zones.filter(x => x.id !== Number(zm[1]));
      await save(); return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/settings' && m === 'PUT') {
      const b = await body(req);
      for (const k of ['appName', 'primary', 'accent', 'supportWhatsapp', 'supportEmail', 'supportChat']) if (b[k] !== undefined) state.settings[k] = b[k];
      for (const k of ['commission', 'deliveryFee']) if (b[k] !== undefined) state.settings[k] = Number(b[k]);
      await save(); return send(res, 200, state.settings);
    }
    return send(res, 404, { error: 'not found' });
  }
  return send(res, 404, { error: 'not found' });
}

/* ---------------- static + handler ---------------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };

let readyPromise = null;
function ensureReady() {
  if (!readyPromise) {
    readyPromise = (async () => { await initStore(); seedOwner(); await save(); })();
  }
  return readyPromise;
}

async function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  try {
    await ensureReady();
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    let f = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = path.join(PUBLIC, path.normalize(f).replace(/^(\.\.[\/\\])+/, ''));
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file)) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  } catch (e) { console.error(e); if (!res.headersSent) send(res, 500, { error: 'خطأ في الخادم' }); }
}

handler.ready = ensureReady; // server.js pre-warms the store before listening
module.exports = handler;
