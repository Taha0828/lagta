'use strict';
/* لگطة (Lagta) — request handler shared by the standalone server (server.js)
   and the Vercel serverless entry (api/index.js). Node >=18, only dep: pg (optional at runtime).
   Exports a standard Node http (req, res) handler. */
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
   - PostgreSQL: state is mirrored into real tables (users, sellers, listings,
     orders, order_items, settings) on every save, and loaded from them on boot. */
let db = null; // pg Pool when DATABASE_URL set
let state = null;

function emptyState() {
  return {
    users: [], sellers: [], listings: [], orders: [],
    settings: { ...DEFAULT_SETTINGS },
    counters: { user: 1, seller: 1, listing: 1, order: 1 },
  };
}

async function initStore() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    db = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await db.query(`CREATE TABLE IF NOT EXISTS users (id INT PRIMARY KEY, phone TEXT UNIQUE, name TEXT, passhash TEXT, role TEXT, points INT DEFAULT 0, referral_code TEXT, favorites JSONB DEFAULT '[]')`);
    await db.query(`CREATE TABLE IF NOT EXISTS sellers (id INT PRIMARY KEY, user_id INT, name TEXT, area TEXT, governorate TEXT, approved BOOLEAN DEFAULT false, verified BOOLEAN DEFAULT false, rating NUMERIC DEFAULT 0)`);
    await db.query(`CREATE TABLE IF NOT EXISTS listings (id INT PRIMARY KEY, seller_id INT, data JSONB)`);
    await db.query(`CREATE TABLE IF NOT EXISTS orders (id INT PRIMARY KEY, user_id INT, data JSONB)`);
    await db.query(`CREATE TABLE IF NOT EXISTS order_items (order_id INT, listing_id INT, qty INT, unit_price INT)`);
    await db.query(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value JSONB)`);
    await db.query(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value JSONB)`);
    state = emptyState();
    const [u, s, l, o, st, m] = await Promise.all([
      db.query('SELECT * FROM users'), db.query('SELECT * FROM sellers'),
      db.query('SELECT data FROM listings'), db.query('SELECT data FROM orders'),
      db.query('SELECT value FROM settings WHERE key=$1', ['app']),
      db.query('SELECT value FROM meta WHERE key=$1', ['counters']),
    ]);
    state.users = u.rows.map(r => ({ id: r.id, phone: r.phone, name: r.name, passhash: r.passhash, role: r.role, points: r.points, referralCode: r.referral_code, favorites: r.favorites || [] }));
    state.sellers = s.rows.map(r => ({ id: r.id, userId: r.user_id, name: r.name, area: r.area, governorate: r.governorate, approved: r.approved, verified: r.verified, rating: Number(r.rating) || 0 }));
    state.listings = l.rows.map(r => r.data);
    state.orders = o.rows.map(r => r.data);
    if (st.rows[0]) state.settings = { ...DEFAULT_SETTINGS, ...st.rows[0].value };
    if (m.rows[0]) state.counters = m.rows[0].value;
    console.log('Store: PostgreSQL');
  } else {
    try { state = { ...emptyState(), ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) }; }
    catch { state = emptyState(); }
    state.settings = { ...DEFAULT_SETTINGS, ...(state.settings || {}) };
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
      for (const x of state.users) await c.query('INSERT INTO users VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [x.id, x.phone, x.name, x.passhash, x.role, x.points || 0, x.referralCode, JSON.stringify(x.favorites || [])]);
      for (const x of state.sellers) await c.query('INSERT INTO sellers VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [x.id, x.userId, x.name, x.area, x.governorate, !!x.approved, !!x.verified, x.rating || 0]);
      for (const x of state.listings) await c.query('INSERT INTO listings VALUES ($1,$2,$3)', [x.id, x.sellerId, JSON.stringify(x)]);
      for (const x of state.orders) {
        await c.query('INSERT INTO orders VALUES ($1,$2,$3)', [x.id, x.userId, JSON.stringify(x)]);
        for (const it of x.items || []) await c.query('INSERT INTO order_items VALUES ($1,$2,$3,$4)', [x.id, it.listingId, it.qty, it.unitPrice]);
      }
      await c.query('INSERT INTO settings VALUES ($1,$2)', ['app', JSON.stringify(state.settings)]);
      await c.query('INSERT INTO meta VALUES ($1,$2)', ['counters', JSON.stringify(state.counters)]);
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
  if (!u) { u = { id: state.counters.user++, phone, name: 'المالك', passhash: hashPw(pw), role: 'owner', points: 0, referralCode: 'OWNER', favorites: [] }; state.users.push(u); }
  else { u.phone = phone; u.passhash = hashPw(pw); }
}

/* ---------------- http helpers ---------------- */
function send(res, code, obj) { const b = JSON.stringify(obj); res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(b); }
function body(req) { return new Promise(r => { let d = ''; req.on('data', c => d += c); req.on('end', () => { try { r(JSON.parse(d || '{}')); } catch { r({}); } }); }); }
const sellerOf = uid => state.sellers.find(s => s.userId === uid);
function listingView(l) {
  const s = state.sellers.find(x => x.id === l.sellerId) || {};
  return { ...l, sellerName: s.name || '', sellerArea: s.area || '', sellerGovernorate: s.governorate || '', sellerVerified: !!s.verified, sellerRating: s.rating || 0, discount: l.marketPrice > 0 ? Math.round((1 - l.price / l.marketPrice) * 100) : 0 };
}

/* ---------------- API ---------------- */
async function api(req, res, url) {
  const p = url.pathname;
  const m = req.method;
  const need = role => { const u = authUser(req); if (!u) { send(res, 401, { error: 'سجل الدخول أولاً' }); return null; } if (role && u.role !== role) { send(res, 403, { error: 'هذه الصفحة لـ' + role + ' فقط' }); return null; } return u; };

  if (p === '/api/settings' && m === 'GET') return send(res, 200, state.settings);
  if (p === '/api/categories' && m === 'GET') return send(res, 200, CATEGORIES);

  if (p === '/api/register' && m === 'POST') {
    const b = await body(req);
    if (!['customer', 'seller', 'courier'].includes(b.role)) return send(res, 400, { error: 'نوع الحساب غير صالح — التسجيل زبون أو بائع أو مندوب فقط' });
    if (!b.phone || !b.password) return send(res, 400, { error: 'رقم الموبايل وكلمة المرور مطلوبان' });
    if (state.users.some(u => u.phone === b.phone)) return send(res, 409, { error: 'هذا الرقم مسجل مسبقاً' });
    const u = { id: state.counters.user++, phone: String(b.phone), name: b.name || '', passhash: hashPw(b.password), role: b.role, points: 0, referralCode: 'LG' + Math.random().toString(36).slice(2, 8).toUpperCase(), favorites: [] };
    state.users.push(u);
    if (b.role === 'seller') state.sellers.push({ id: state.counters.seller++, userId: u.id, name: b.shopName || b.name || 'متجر', area: b.area || '', governorate: b.governorate || '', approved: false, verified: false, rating: 0 });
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
    const fee = method === 'delivery' ? Number(state.settings.deliveryFee) : 0;
    const o = { id: state.counters.order++, userId: u.id, items, method, address: b.address || '', subtotal, deliveryFee: fee, total: subtotal + fee, status: 'placed', courierId: null, createdAt: Date.now() };
    for (const i of items) { const l = state.listings.find(x => x.id === i.listingId); l.qty -= i.qty; l.sold = (l.sold || 0) + i.qty; }
    state.orders.push(o); await save();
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
    await save(); return send(res, 200, o);
  }

  /* seller */
  if (p === '/api/seller/dashboard' && m === 'GET') {
    const u = need('seller'); if (!u) return;
    const s = sellerOf(u.id); if (!s) return send(res, 404, { error: 'لا يوجد متجر' });
    const myOrders = state.orders.filter(o => o.items.some(i => i.sellerId === s.id) && o.status !== 'cancelled');
    const gross = myOrders.reduce((a, o) => a + o.items.filter(i => i.sellerId === s.id).reduce((x, i) => x + i.qty * i.unitPrice, 0), 0);
    return send(res, 200, { seller: s, listings: state.listings.filter(l => l.sellerId === s.id).map(listingView), orders: myOrders, gross, earnings: Math.round(gross * (1 - state.settings.commission / 100)), commission: state.settings.commission });
  }
  const sm = p.match(/^\/api\/seller\/orders\/(\d+)\/pickup$/);
  if (sm && m === 'POST') {
    const u = need('seller'); if (!u) return;
    const s = sellerOf(u.id); const o = state.orders.find(x => x.id === Number(sm[1]));
    if (!o || !s || !o.items.some(i => i.sellerId === s.id)) return send(res, 403, { error: 'هذا الطلب ليس لمتجرك' });
    o.status = o.method === 'pickup' ? 'completed' : 'picked_up';
    await save(); return send(res, 200, o);
  }

  /* courier */
  if (p === '/api/courier/board' && m === 'GET') {
    const u = need('courier'); if (!u) return;
    const board = state.orders.filter(o => o.method === 'delivery' && o.status !== 'cancelled' && o.status !== 'delivered' && (!o.courierId || o.courierId === u.id));
    const mine = state.orders.filter(o => o.courierId === u.id && o.status === 'delivered');
    return send(res, 200, { board, earnings: mine.length * Number(state.settings.deliveryFee), deliveredCount: mine.length });
  }
  const km = p.match(/^\/api\/courier\/orders\/(\d+)\/(claim|advance)$/);
  if (km && m === 'POST') {
    const u = need('courier'); if (!u) return;
    const o = state.orders.find(x => x.id === Number(km[1]));
    if (!o || o.method !== 'delivery') return send(res, 404, { error: 'طلب توصيل غير موجود' });
    if (km[2] === 'claim') { if (o.courierId && o.courierId !== u.id) return send(res, 403, { error: 'الطلب محجوز لمندوب آخر' }); o.courierId = u.id; if (o.status === 'placed') o.status = 'claimed'; }
    else {
      if (o.courierId !== u.id) return send(res, 403, { error: 'هذا الطلب ليس مسنداً لك' });
      const flow = { claimed: 'picked_up', picked_up: 'on_the_way', on_the_way: 'delivered' };
      if (!flow[o.status]) return send(res, 400, { error: 'حالة لا يمكن تقدمها' });
      o.status = flow[o.status];
    }
    await save(); return send(res, 200, o);
  }

  /* admin (owner only) */
  if (p.startsWith('/api/admin/')) {
    const u = need('owner'); if (!u) return;
    if (p === '/api/admin/overview' && m === 'GET') {
      const valid = state.orders.filter(o => o.status !== 'cancelled');
      return send(res, 200, { users: state.users.length, sellers: state.sellers, listings: state.listings.length, orders: state.orders, gross: valid.reduce((a, o) => a + o.subtotal, 0), deliveryRevenue: valid.reduce((a, o) => a + (o.deliveryFee || 0), 0), settings: state.settings });
    }
    const am = p.match(/^\/api\/admin\/sellers\/(\d+)\/(approve|verify)$/);
    if (am && m === 'POST') {
      const s = state.sellers.find(x => x.id === Number(am[1])); if (!s) return send(res, 404, { error: 'بائع غير موجود' });
      if (am[2] === 'approve') s.approved = true; else s.verified = true;
      await save(); return send(res, 200, s);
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
