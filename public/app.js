'use strict';
/* لگطة frontend — storefront + standalone seller/courier/owner apps (#seller/#courier/#admin), one file, no build step. */
const $ = s => document.querySelector(s);
let token = localStorage.getItem('lg_token') || '';
let me = null;
let settings = {};
let cart = JSON.parse(localStorage.getItem('lg_cart') || '[]'); // [{listingId, qty, title, price, sellerName, sellerId, sellerQiCard}]
let filter = { category: '', sort: '' };
let appliedCoupon = null; // {code, discount}
let zonesCache = null;
const GOVS = ['بغداد','البصرة','أربيل','الموصل','النجف','كربلاء','ذي قار','الأنبار','ديالى','كركوك','صلاح الدين','بابل','واسط','ميسان','المثنى','القادسية','حلبجة','دهوك','السليمانية'];
/* صور الأصناف (عرض فقط) */
const U = id => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=800&q=60`;
const CAT_IMG = {
  'أكل فائض آخر اليوم': U('photo-1509440159596-0249088772ff'),
  'موبايلات مستعملة': U('photo-1511707171634-5f897ff02aa9'),
  'إلكترونيات': U('photo-1550009158-9ebf69173e03'),
  'ملابس وأوتلت': U('photo-1445205170230-053b83016050'),
  'بيت وأثاث': U('photo-1586023492125-27b2c045efd7'),
  'عناية وجمال': U('photo-1596462502278-27bfdc403348'),
  'عروض سوبرماركت': U('photo-1542838132-92c53300491e'),
};
const skels = n => Array.from({ length: n }, () => '<div class="skel"><div class="sk-img shimmer"></div><div class="sk-line shimmer"></div><div class="sk-line short shimmer"></div></div>').join('');

async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(opts.headers || {}) } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'خطأ');
  return d;
}
const fmt = n => Number(n || 0).toLocaleString('ar-IQ') + ' د.ع';
const fmtTime = ts => ts ? new Date(ts).toLocaleString('ar-IQ', { dateStyle: 'medium', timeStyle: 'short' }) : '';
function esc(s) { return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function starsStr(r, count) { const f = Math.round(Number(r) || 0); return `<span class="stars">${'★'.repeat(f)}${'☆'.repeat(5 - f)}</span> ${Number(r || 0).toFixed(1)}${count != null ? ` (${count} تقييم)` : ''}`; }
function applySettings() {
  document.documentElement.style.setProperty('--primary', settings.primary || '#f97316');
  document.documentElement.style.setProperty('--accent', settings.accent || '#facc15');
  $('#logo').textContent = settings.appName || 'لگطة';
  document.title = (settings.appName || 'لگطة') + ' — كل شي جوّه سعر السوق';
}
function saveCart() { localStorage.setItem('lg_cart', JSON.stringify(cart)); $('#cartCount').textContent = cart.reduce((a, i) => a + i.qty, 0); }
function countdown(exp) { if (!exp) return ''; const ms = new Date(exp) - Date.now(); if (ms <= 0) return 'انتهت'; const h = Math.floor(ms / 36e5), m2 = Math.floor(ms % 36e5 / 6e4); return `⏳ باقي ${h}س ${m2}د`; }
const STATUS_AR = { placed: 'تم الاستلام', claimed: 'استلمه المندوب', picked_up: 'تم الاستلام من المتجر', on_the_way: 'بالطريق', delivered: 'تم التوصيل', completed: 'مكتمل', cancelled: 'ملغي' };
function timeline(o) {
  const steps = o.method === 'delivery' ? ['placed', 'picked_up', 'on_the_way', 'delivered'] : ['placed', 'completed'];
  const idx = steps.indexOf(o.status);
  return steps.map((s, i) => `<span class="step ${o.status === 'cancelled' ? '' : (i <= idx ? 'done' : '')}">${STATUS_AR[s]}</span>`).join('') + (o.status === 'cancelled' ? '<span class="step">ملغي</span>' : '');
}
const PLAN_AR = { percent: 'نسبة من كل طلب', subscription: 'اشتراك شهري', free: 'مجاني لفترة' };
function planTxt(pl) {
  if (!pl) return 'الخطة الافتراضية للمنصة';
  if (pl.type === 'percent') return `نسبة — عمولة المنصة ${pl.percent}%`;
  if (pl.type === 'subscription') return 'اشتراك شهري (بدون عمولة على الطلبات)';
  if (pl.type === 'free') return 'مجاني' + (pl.freeUntil ? ` حتى ${String(pl.freeUntil).slice(0, 10)}` : '');
  return '';
}
async function getZones() { if (!zonesCache) zonesCache = await api('/api/zones').catch(() => []); return zonesCache; }

/* ---------- listing cards ---------- */
function cardHTML(l) {
  const tot = (l.qty || 0) + (l.sold || 0); const pct = tot ? Math.round((l.sold || 0) / tot * 100) : 0; const cd = countdown(l.expiresAt);
  return `
    <div class="card">
      <div class="card-img" onclick="goListing(${l.id})">
        ${l.image ? `<img src="${esc(l.image)}" alt="${esc(l.title)}" loading="lazy" onerror="this.remove()">` : ''}
        <span class="disc">-${l.discount}%</span>
      </div>
      <div class="pad">
        <b class="clickable" onclick="goListing(${l.id})">${esc(l.title)}</b>
        <div>${l.inspected ? '<span class="badge insp">مفحوص ✓</span>' : ''} ${l.sellerVerified ? '<span class="badge">بائع موثّق</span>' : ''}</div>
        <div class="price"><s>${fmt(l.marketPrice)}</s> <b>${fmt(l.price)}</b></div>
        <div class="seller-row clickable" onclick="event.stopPropagation();goShop(${l.sellerId})">${l.sellerVerified ? '<span class="star">★</span>' : ''}<span>${esc(l.sellerName)} · ${esc(l.sellerArea)}</span>${l.sellerRating ? `<span class="rate-mini">★ ${l.sellerRating}</span>` : ''}</div>
        <div class="stock"><i style="width:${pct}%"></i></div>
        <div class="stock-txt">انباع +${l.sold || 0} · باقي ${l.qty} فقط</div>
        ${cd ? `<span class="time-chip">${cd}</span>` : ''}
        <div class="card-actions">
          <button onclick="addCart(${l.id})">أضف للسلة 🛒</button>
          ${me ? `<button class="ghost fav-btn" onclick="fav(${l.id})">♥</button>` : ''}
        </div>
      </div>
    </div>`;
}
window.goListing = id => { location.hash = '#listing/' + id; };
window.goShop = id => { location.hash = '#store/' + id; };
window.addCart = async (id, qty = 1, known = null) => {
  let l = known;
  if (!l) { const d = await api('/api/listings/' + id).catch(() => null); l = d && d.listing; }
  if (!l) return;
  const ex = cart.find(i => i.listingId === id);
  if (ex) ex.qty += qty; else cart.push({ listingId: id, qty, title: l.title, price: l.price, sellerName: l.sellerName, sellerId: l.sellerId, sellerQiCard: l.sellerQiCard || '' });
  saveCart(); renderCart();
};
window.fav = id => api('/api/favorites/' + id, { method: 'POST' }).then(() => alert('تم تحديث المفضلة'));

/* ---------- storefront ---------- */
async function viewStore() {
  const cats = await api('/api/categories');
  const govOpts = GOVS.map(g => `<option>${g}</option>`).join('');
  $('#app').innerHTML = `
    <section class="hero">
      <h1>لگطة</h1>
      <p>كل شي جوّه سعر السوق — صفقات حقيقية من بائعين عراقيين، قبل ما تخلص.</p>
      <button class="hero-search" onclick="window.scrollTo({top:0,behavior:'smooth'});setTimeout(()=>document.getElementById('search').focus(),300)">🔍 ابحث عن لگطتك</button>
      <div class="promos">
        <div class="promo"><span class="p-ico">⚡</span><b>عروض البرق</b><span>خصومات إضافية تنتهي الليلة — أول ما تخلص الكمية تروح عليك.</span></div>
        <div class="promo"><span class="p-ico">🏷️</span><b>جوّه سعر السوق</b><span>كل لگطة سعرها أقل من السوق، والمفحوص منها مضمون الجودة.</span></div>
        <div class="promo"><span class="p-ico">🛵</span><b>استلام أو توصيل</b><span>استلم بنفسك مجاناً، أو توصيل سريع لباب البيت برسوم مرة واحدة.</span></div>
      </div>
    </section>
    <div class="tiles">${cats.map(c => `<div class="tile ${filter.category === c ? 'on' : ''}" data-cat="${esc(c)}"><img src="${CAT_IMG[c] || ''}" alt="${esc(c)}" loading="lazy" onerror="this.remove()"><span class="t-label">${esc(c)}</span></div>`).join('')}</div>
    <div class="chips">${['', ...cats].map(c => `<span class="chip ${filter.category === c ? 'on' : ''}" data-cat="${esc(c)}">${c || 'الكل'}</span>`).join('')}</div>
    <div class="chips filters">
      <select id="fGov"><option value="">كل المحافظات</option>${govOpts}</select>
      <input id="fMax" type="number" placeholder="أعلى سعر" style="max-width:140px">
      <label><input type="checkbox" id="fInsp"> مفحوص فقط</label>
      <label><input type="checkbox" id="fVer"> بائع موثّق فقط</label>
      <select id="fSort"><option value="">الترتيب</option><option value="priceAsc">السعر: الأقل</option><option value="priceDesc">السعر: الأعلى</option><option value="rating">التقييم</option><option value="best">الأكثر مبيعاً</option></select>
    </div>
    <div id="favBar"></div>
    <div id="rails"></div>
    <div class="grid" id="grid">${skels(6)}</div>
    <div class="panel"><h3>طلباتي</h3><div id="myOrders">${me ? 'جارٍ التحميل…' : 'سجّل الدخول لعرض طلباتك'}</div></div>
    ${me ? `<div class="panel"><h3>📍 عناويني المحفوظة</h3><div id="addrBook">جارٍ التحميل…</div></div>` : ''}`;
  document.querySelectorAll('[data-cat]').forEach(el => el.onclick = () => { filter.category = el.dataset.cat; viewStore(); });
  const reload = () => loadListings();
  $('#fGov').onchange = reload; $('#fMax').oninput = reload; $('#fInsp').onchange = reload; $('#fVer').onchange = reload;
  $('#fSort').onchange = e => { filter.sort = e.target.value; reload(); };
  $('#search').oninput = reload;
  loadRails();
  loadListings();
  if (me) { loadMyOrders(); loadAddrBook(); }
}
async function loadRails() {
  const el = $('#rails'); if (!el) return;
  const list = await api('/api/listings').catch(() => []);
  const flash = list.filter(l => l.discount >= 40).sort((a, b) => b.discount - a.discount).slice(0, 10);
  const best = [...list].filter(l => (l.sold || 0) > 0).sort((a, b) => (b.sold || 0) - (a.sold || 0)).slice(0, 10);
  const mini = l => `<div class="mini-card" onclick="goListing(${l.id})">
      <div class="mini-img">${l.image ? `<img src="${esc(l.image)}" alt="" loading="lazy" onerror="this.remove()">` : ''}<span class="disc">-${l.discount}%</span></div>
      <b>${esc(l.title)}</b><div class="price"><s>${fmt(l.marketPrice)}</s> <b>${fmt(l.price)}</b></div>
      <div class="stock-txt">انباع +${l.sold || 0}</div></div>`;
  el.innerHTML =
    (flash.length ? `<section class="rail"><h3>⚡ عروض البرق <span class="muted">خصم 40% وفوق</span></h3><div class="rail-track">${flash.map(mini).join('')}</div></section>` : '') +
    (best.length ? `<section class="rail"><h3>🔥 الأكثر مبيعاً</h3><div class="rail-track">${best.map(mini).join('')}</div></section>` : '');
}
async function loadListings() {
  const grid = $('#grid'); if (!grid) return;
  const q = new URLSearchParams();
  if (filter.category) q.set('category', filter.category);
  if (filter.sort) q.set('sort', filter.sort);
  const gov = $('#fGov')?.value; if (gov) q.set('governorate', gov);
  const max = $('#fMax')?.value; if (max) q.set('maxPrice', max);
  if ($('#fInsp')?.checked) q.set('inspected', '1');
  if ($('#fVer')?.checked) q.set('verified', '1');
  const s = $('#search').value; if (s) q.set('search', s);
  const anyFilter = !!(filter.category || gov || max || $('#fInsp')?.checked || $('#fVer')?.checked || s);
  const rails = $('#rails'); if (rails) rails.style.display = anyFilter ? 'none' : '';
  const list = await api('/api/listings?' + q);
  grid.innerHTML = list.length ? list.map(cardHTML).join('') : '<div class="empty"><span class="e-ico">🧺</span><b>لا توجد لگطات مطابقة حالياً</b><p>البائعون الحقيقيون ينشرون من لوحة البائع — ارجع بعد شوية وتلكى صفقات جديدة.</p></div>';
}
async function loadMyOrders() {
  const orders = await api('/api/orders/my');
  const el = $('#myOrders'); if (!el) return;
  el.innerHTML = orders.length ? orders.map(o => {
    const sellerIds = [...new Set(o.items.map(i => i.sellerId))];
    const chatBtns = sellerIds.map(sid => { const it = o.items.find(i => i.sellerId === sid); return `<button class="ghost" onclick="openOrderChat(${o.id},${sid})">💬 مراسلة البائع</button>`; }).join(' ')
      + (o.courierId ? ` <button class="ghost" onclick="openCourierChat(${o.id})">💬 مراسلة المندوب</button>` : '');
    return `<div class="panel"><b>طلب #${o.id}</b> — ${fmt(o.total)} (${o.method === 'delivery' ? 'توصيل' + (o.zoneName ? ' · ' + esc(o.zoneName) : '') : 'استلام'})<br>${timeline(o)}<br><span class="muted">${o.items.map(i => esc(i.title) + ' ×' + i.qty).join('، ')}</span>${o.discount ? `<br><span class="muted">خصم كوبون ${esc(o.couponCode || '')}: −${fmt(o.discount)}</span>` : ''}<div class="row-btns">${chatBtns} ${!['delivered','completed','cancelled'].includes(o.status) ? `<button class="ghost" onclick="cancelOrder(${o.id})">إلغاء</button>` : ''}</div></div>`;
  }).join('') : 'لا توجد طلبات بعد';
  const fb = $('#favBar');
  if (me && fb) fb.innerHTML = `<span class="muted">كود دعوتي: <b>${me.referralCode}</b> · نقاطي: <b>${me.points}</b></span> ${settings.supportChat ? '<button class="ghost" onclick="openSupportChat()">💬 مراسلة الدعم</button>' : ''}`;
}
window.cancelOrder = id => api(`/api/orders/${id}/cancel`, { method: 'POST' }).then(loadMyOrders);

/* ---------- address book ---------- */
async function loadAddrBook() {
  const el = $('#addrBook'); if (!el) return;
  const [addrs, zones] = await Promise.all([api('/api/addresses').catch(() => []), getZones()]);
  el.innerHTML = (addrs.length ? addrs.map(a => `<div class="addr-item"><b>${esc(a.label)}</b> — ${esc(a.governorate)} — ${esc(a.details)} · ${esc(a.phone)} ${a.zoneId ? '· منطقة: ' + esc((zones.find(z => z.id === a.zoneId) || {}).name || '') : ''} <button class="ghost" onclick="delAddress(${a.id})">حذف</button></div>`).join('') : '<p class="muted">لا توجد عناوين محفوظة بعد.</p>')
    + `<div class="addr-form"><input id="adLabel" placeholder="اسم العنوان (البيت، العمل…)">
       <select id="adGov"><option value="">المحافظة</option>${GOVS.map(g => `<option>${g}</option>`).join('')}</select>
       <select id="adZone"><option value="">منطقة التوصيل (اختياري)</option>${zones.map(z => `<option value="${z.id}">${esc(z.name)} — ${fmt(z.fee)}</option>`).join('')}</select>
       <input id="adDetails" placeholder="تفاصيل العنوان"><input id="adPhone" placeholder="رقم الموبايل">
       <button onclick="addAddress()">حفظ العنوان</button><p class="err" id="adErr"></p></div>`;
}
window.addAddress = async () => { try { await api('/api/addresses', { method: 'POST', body: JSON.stringify({ label: $('#adLabel').value, governorate: $('#adGov').value, zoneId: $('#adZone').value || null, details: $('#adDetails').value, phone: $('#adPhone').value }) }); loadAddrBook(); } catch (e) { $('#adErr').textContent = e.message; } };
window.delAddress = id => api('/api/addresses/' + id, { method: 'DELETE' }).then(loadAddrBook);

/* ---------- product detail ---------- */
async function viewDetail(id) {
  $('#app').innerHTML = `<div class="panel">${skels(1)}</div>`;
  const d = await api('/api/listings/' + id).catch(() => null);
  if (!d) { $('#app').innerHTML = '<div class="panel">هذه اللگطة غير موجودة. <a href="#">رجوع للمتجر</a></div>'; return; }
  const l = d.listing;
  const tot = (l.qty || 0) + (l.sold || 0); const pct = tot ? Math.round((l.sold || 0) / tot * 100) : 0; const cd = countdown(l.expiresAt);
  $('#app').innerHTML = `
    <button class="ghost" onclick="history.back()">→ رجوع</button>
    <div class="detail">
      <div class="detail-img">${l.image ? `<img src="${esc(l.image)}" alt="${esc(l.title)}" onerror="this.remove()">` : ''}<span class="disc">-${l.discount}%</span></div>
      <div class="detail-info">
        <h2>${esc(l.title)}</h2>
        <div>${l.inspected ? '<span class="badge insp">مفحوص ✓</span>' : ''} ${l.sellerVerified ? '<span class="badge">بائع موثّق</span>' : ''} <span class="badge insp">${esc(l.category)}</span></div>
        <div class="price big"><s>${fmt(l.marketPrice)}</s> <b>${fmt(l.price)}</b></div>
        <div class="stock"><i style="width:${pct}%"></i></div>
        <div class="stock-txt">انباع +${l.sold || 0} · باقي ${l.qty} فقط</div>
        ${cd ? `<span class="time-chip">${cd}</span>` : ''}
        <div class="qty-row"><label>الكمية</label><div class="qty-ctrl"><button class="ghost" onclick="dQtyCh(-1)">−</button><input id="dQty" type="number" value="1" min="1" max="${l.qty}"><button class="ghost" onclick="dQtyCh(1)">+</button></div></div>
        <button class="big-btn" onclick="addFromDetail(${l.id})" ${l.qty <= 0 ? 'disabled' : ''}>${l.qty > 0 ? 'أضف للسلة 🛒' : 'نفدت الكمية'}</button>
        <div class="seller-card" onclick="goShop(${l.sellerId})">
          <b>${esc(l.sellerName)}</b> ${l.sellerVerified ? '<span class="star">★ موثّق</span>' : ''}<br>
          <span class="muted">${esc(l.sellerArea)} · ${esc(l.sellerGovernorate)}</span><br>${starsStr(l.sellerRating, l.sellerRatingCount)}
          <div class="muted">اضغط لزيارة المتجر ←</div>
        </div>
      </div>
    </div>
    <div class="panel"><h3>⭐ تقييمات المشترين</h3>
      <div id="revList">${d.reviews.length ? d.reviews.map(revHTML).join('') : '<p class="muted">لا توجد تقييمات بعد — كن أول من يقيّم بعد الشراء.</p>'}</div>
      ${d.canReview ? `<div class="rev-form"><h4>قيّم تجربتك</h4>
        <select id="rvStars"><option value="5">★★★★★ ممتاز</option><option value="4">★★★★ جيد جداً</option><option value="3">★★★ متوسط</option><option value="2">★★ ضعيف</option><option value="1">★ سيئ</option></select>
        <textarea id="rvText" placeholder="اكتب رأيك بالمنتج والبائع…" rows="3"></textarea>
        <button onclick="submitReview(${l.id})">نشر التقييم</button><p class="err" id="rvErr"></p></div>`
      : (me ? '<p class="muted">يمكنك كتابة تقييم بعد إتمام طلب لهذا المنتج وتوصيله.</p>' : '<p class="muted">سجّل الدخول واشترِ المنتج حتى تكدر تقيّمه.</p>')}
    </div>
    ${d.similar.length ? `<h3 class="sec-title">لگطات مشابهة</h3><div class="grid">${d.similar.map(cardHTML).join('')}</div>` : ''}`;
  window._detailListing = l;
}
function revHTML(r) { return `<div class="review"><div><span class="stars">${'★'.repeat(r.stars)}${'☆'.repeat(5 - r.stars)}</span> <b>${esc(r.userName)}</b> <span class="muted">${fmtTime(r.createdAt)}</span></div><p>${esc(r.text)}</p></div>`; }
window.dQtyCh = d => { const i = $('#dQty'); i.value = Math.min(Number(i.max) || 1, Math.max(1, (Number(i.value) || 1) + d)); };
window.addFromDetail = id => addCart(id, Math.max(1, Number($('#dQty')?.value) || 1), window._detailListing).then(() => toggleCart(true));
window.submitReview = async id => { try { await api(`/api/listings/${id}/reviews`, { method: 'POST', body: JSON.stringify({ stars: $('#rvStars').value, text: $('#rvText').value }) }); viewDetail(id); } catch (e) { $('#rvErr').textContent = e.message; } };

/* ---------- seller store page ---------- */
async function viewShop(id) {
  $('#app').innerHTML = `<div class="panel">${skels(1)}</div>`;
  const d = await api('/api/sellers/' + id + '/store').catch(() => null);
  if (!d) { $('#app').innerHTML = '<div class="panel">هذا المتجر غير موجود. <a href="#">رجوع للمتجر</a></div>'; return; }
  const s = d.seller;
  $('#app').innerHTML = `
    <button class="ghost" onclick="history.back()">→ رجوع</button>
    <div class="panel shop-head"><h3>${esc(s.name)} ${s.verified ? '<span class="badge">بائع موثّق ✓</span>' : ''}</h3>
      <p class="muted">${esc(s.area)} · ${esc(s.governorate)}</p>
      <div>${starsStr(s.rating, s.ratingCount)}</div></div>
    <h3 class="sec-title">لگطات المتجر</h3>
    <div class="grid">${d.listings.length ? d.listings.map(cardHTML).join('') : '<div class="empty"><span class="e-ico">🧺</span><b>لا توجد لگطات منشورة حالياً بهذا المتجر</b></div>'}</div>
    ${d.reviews.length ? `<div class="panel"><h3>أحدث تقييمات المتجر</h3>${d.reviews.map(revHTML).join('')}</div>` : ''}`;
}

/* ---------- cart ---------- */
function cartSubtotal() { return cart.reduce((a, i) => a + i.qty * i.price, 0); }
async function renderCart() {
  const d = $('#cartDrawer');
  const groups = {};
  cart.forEach(i => { (groups[i.sellerName] = groups[i.sellerName] || []).push(i); });
  const zones = await getZones();
  const addrs = me ? await api('/api/addresses').catch(() => []) : [];
  d.innerHTML = `<h3>سلة التسوق</h3>` + Object.entries(groups).map(([s, items]) => `<b>${esc(s)}</b>` + items.map(i => `<div>${esc(i.title)} × ${i.qty} — ${fmt(i.qty * i.price)} <button class="ghost" onclick="rmCart(${i.listingId})">حذف</button></div>`).join('') + (items[0].sellerQiCard ? `<div class="qi-line">💳 الدفع للبائع عبر Qi Card: <b>${esc(items[0].sellerQiCard)}</b></div>` : '')).join('')
    + `<p>المجموع الفرعي: <b>${fmt(cartSubtotal())}</b></p>
       <div class="ck-coupon"><input id="ckCoupon" placeholder="كود خصم (كوبون)" value="${appliedCoupon ? esc(appliedCoupon.code) : ''}"><button class="ghost" onclick="applyCoupon()">تطبيق</button></div>
       <p class="err" id="cpErr"></p>${appliedCoupon ? `<p class="ok-line">🎉 كوبون ${esc(appliedCoupon.code)}: خصم ${fmt(appliedCoupon.discount)}</p>` : ''}
       <label>طريقة الاستلام <select id="ckMethod" onchange="ckMethodCh()"><option value="pickup">استلام (مجاني)</option><option value="delivery">توصيل</option></select></label>
       <div id="ckDelivery" class="hidden">
         ${zones.length ? `<label>منطقة التوصيل <select id="ckZone" onchange="ckTotals()"><option value="">الرسوم الافتراضية — ${fmt(settings.deliveryFee || 3000)}</option>${zones.map(z => `<option value="${z.id}">${esc(z.name)} — ${fmt(z.fee)}</option>`).join('')}</select></label>` : ''}
         ${addrs.length ? `<label>عنوان محفوظ <select id="ckAddrSel" onchange="ckAddrCh()"><option value="">— عنوان جديد —</option>${addrs.map(a => `<option value="${a.id}">${esc(a.label)} — ${esc(a.governorate)}</option>`).join('')}</select></label>` : ''}
         <input id="ckAddr" placeholder="عنوان التوصيل">
       </div>
       <p id="ckTotals">الإجمالي: <b>${fmt(cartSubtotal() - (appliedCoupon ? appliedCoupon.discount : 0))}</b></p>
       <button onclick="checkout()">إتمام الطلب</button> <button class="ghost" onclick="toggleCart(false)">إغلاق</button><p class="err" id="ckErr"></p>`;
  window._ckAddrs = addrs; window._ckZones = zones;
}
window.rmCart = id => { cart = cart.filter(i => i.listingId !== id); saveCart(); renderCart(); };
window.ckMethodCh = () => { $('#ckDelivery').classList.toggle('hidden', $('#ckMethod').value !== 'delivery'); ckTotals(); };
window.ckAddrCh = () => { const a = (window._ckAddrs || []).find(x => x.id === Number($('#ckAddrSel')?.value)); if (a) { $('#ckAddr').value = `${a.governorate} — ${a.details}`; if (a.zoneId && $('#ckZone')) { $('#ckZone').value = a.zoneId; } } ckTotals(); };
window.ckTotals = () => {
  const el = $('#ckTotals'); if (!el) return;
  let fee = 0;
  if ($('#ckMethod')?.value === 'delivery') { const z = (window._ckZones || []).find(x => x.id === Number($('#ckZone')?.value)); fee = z ? Number(z.fee) : Number(settings.deliveryFee || 3000); }
  const disc = appliedCoupon ? appliedCoupon.discount : 0;
  el.innerHTML = `الإجمالي: <b>${fmt(cartSubtotal() - disc + fee)}</b>${fee ? ` <span class="muted">(يشمل توصيل ${fmt(fee)})</span>` : ''}${disc ? ` <span class="muted">(بعد خصم ${fmt(disc)})</span>` : ''}`;
};
window.applyCoupon = async () => {
  const code = $('#ckCoupon').value.trim();
  if (!code) return;
  if (!me) { $('#cpErr').textContent = 'سجّل الدخول حتى تستخدم الكوبون'; return; }
  try { const r = await api('/api/coupons/validate', { method: 'POST', body: JSON.stringify({ code, subtotal: cartSubtotal() }) }); appliedCoupon = { code: r.code, discount: r.discount }; renderCart().then(() => { if ($('#ckMethod')) { $('#ckMethod').value = window._ckMethod || 'pickup'; ckMethodCh(); } }); }
  catch (e) { $('#cpErr').textContent = e.message; }
};
window.checkout = async () => {
  try {
    if (!me) { location.hash = '#auth'; toggleCart(false); return; }
    const method = $('#ckMethod').value;
    const o = await api('/api/orders', { method: 'POST', body: JSON.stringify({ items: cart.map(i => ({ listingId: i.listingId, qty: i.qty })), method, address: $('#ckAddr')?.value || '', zoneId: method === 'delivery' ? ($('#ckZone')?.value || null) : null, addressId: method === 'delivery' ? ($('#ckAddrSel')?.value || null) : null, couponCode: appliedCoupon ? appliedCoupon.code : null }) });
    cart = []; appliedCoupon = null; saveCart(); toggleCart(false);
    alert('تم الطلب #' + o.id + ' — المجموع ' + fmt(o.total) + (o.discount ? ' (يشمل خصم كوبون ' + fmt(o.discount) + ')' : ''));
    location.hash = ''; viewStore();
  } catch (e) { $('#ckErr').textContent = e.message; }
};
function toggleCart(open) { $('#cartDrawer').classList.toggle('hidden', !open); if (open) renderCart(); }

/* ---------- notifications ---------- */
async function refreshNotifBadge() {
  if (!me) { $('#notifCount').classList.add('hidden'); return; }
  const d = await api('/api/notifications').catch(() => null);
  if (!d) return;
  const b = $('#notifCount');
  b.textContent = d.unread; b.classList.toggle('hidden', !d.unread);
}
window.toggleNotifs = async () => {
  const p = $('#notifPanel');
  if (!p.classList.contains('hidden')) { p.classList.add('hidden'); return; }
  if (!me) { location.hash = '#auth'; return; }
  const d = await api('/api/notifications').catch(() => ({ items: [] }));
  p.innerHTML = `<h4>🔔 الإشعارات</h4>` + (d.items.length ? d.items.map(n => `<div class="notif-item ${n.read ? '' : 'unread'}"><div>${esc(n.text)}</div><span class="muted">${fmtTime(n.createdAt)}</span></div>`).join('') : '<p class="muted">لا توجد إشعارات بعد.</p>');
  p.classList.remove('hidden');
  await api('/api/notifications/read', { method: 'POST' }).catch(() => {});
  refreshNotifBadge();
};

/* ---------- chat ---------- */
window.openSupportChat = () => openChat({ kind: 'support' });
window.openOrderChat = (orderId, sellerId) => openChat({ kind: 'order', orderId, sellerId });
window.openCourierChat = orderId => openChat({ kind: 'courier', orderId });
async function openChat(payload) {
  if (!me) { location.hash = '#auth'; return; }
  try { const c = await api('/api/conversations', { method: 'POST', body: JSON.stringify(payload) }); location.hash = '#chat/' + c.id; }
  catch (e) { alert(e.message); }
}
async function viewChats() {
  if (!me) return viewAuth();
  const list = await api('/api/conversations').catch(() => []);
  $('#app').innerHTML = `<div class="panel"><h3>💬 محادثاتي</h3>
    ${settings.supportChat && me.role !== 'owner' ? '<button onclick="openSupportChat()">مراسلة دعم لگطة</button>' : ''}
    ${list.length ? list.map(c => `<div class="conv-item" onclick="location.hash='#chat/${c.id}'"><b>${esc(c.title)}</b><br><span class="muted">${esc(c.lastMessage || 'لا رسائل بعد')}</span> <span class="muted">${fmtTime(c.lastAt)}</span></div>`).join('') : '<p class="muted">لا توجد محادثات بعد — ابدأ محادثة من أحد طلباتك.</p>'}</div>`;
}
function msgsHTML(msgs) { return msgs.length ? msgs.map(mm => `<div class="msg ${mm.mine ? 'mine' : 'them'}"><div class="msg-txt">${esc(mm.text)}</div><span class="msg-meta">${mm.mine ? '' : esc(mm.senderName) + ' · '}${fmtTime(mm.createdAt)}</span></div>`).join('') : '<p class="muted center">لا رسائل بعد — اكتب أول رسالة.</p>'; }
async function viewChat(id) {
  if (!me) return viewAuth();
  const d = await api('/api/conversations/' + id + '/messages').catch(() => null);
  if (!d) { $('#app').innerHTML = '<div class="panel">هذه المحادثة غير متاحة لك. <a href="#chat">كل المحادثات</a></div>'; return; }
  $('#app').innerHTML = `<div class="panel chat-wrap"><h3>💬 ${esc(d.conversation.title)}</h3>
    <div id="msgList" class="thread">${msgsHTML(d.messages)}</div>
    <div class="chat-form"><input id="msgText" placeholder="اكتب رسالتك…" onkeydown="if(event.key==='Enter')sendMsg(${id})"><button onclick="sendMsg(${id})">إرسال</button></div>
    <p class="err" id="msgErr"></p><a href="#chat">→ كل المحادثات</a></div>`;
  const list = $('#msgList'); list.scrollTop = list.scrollHeight;
  window._poll = setInterval(async () => {
    if (location.hash !== '#chat/' + id) { clearInterval(window._poll); return; }
    const nd = await api('/api/conversations/' + id + '/messages').catch(() => null);
    const el = $('#msgList'); if (!nd || !el) return;
    const html = msgsHTML(nd.messages);
    if (el.innerHTML !== html) { el.innerHTML = html; el.scrollTop = el.scrollHeight; }
  }, 4000);
}
window.sendMsg = async id => {
  const inp = $('#msgText'); const text = inp.value.trim(); if (!text) return;
  try { await api(`/api/conversations/${id}/messages`, { method: 'POST', body: JSON.stringify({ text }) }); inp.value = ''; const nd = await api('/api/conversations/' + id + '/messages'); const el = $('#msgList'); el.innerHTML = msgsHTML(nd.messages); el.scrollTop = el.scrollHeight; }
  catch (e) { $('#msgErr').textContent = e.message; }
};

/* ---------- storefront auth ---------- */
function viewAuth() {
  $('#app').innerHTML = `<div class="panel"><h3>تسجيل الدخول / إنشاء حساب</h3>
    <input id="aPhone" placeholder="رقم الموبايل"><input id="aName" placeholder="الاسم (للحساب الجديد)">
    <input id="aPass" type="password" placeholder="كلمة المرور">
    <select id="aRole"><option value="customer">زبون</option><option value="seller">بائع</option><option value="courier">مندوب توصيل</option></select>
    <input id="aShop" placeholder="اسم المتجر (للبائع)"><input id="aArea" placeholder="المنطقة (للبائع)"><input id="aGov" placeholder="المحافظة (للبائع)">
    <button onclick="doLogin()">دخول</button> <button class="ghost" onclick="doRegister()">إنشاء حساب</button>
    <p class="err" id="aErr"></p><p class="muted">لا يوجد خيار «مالك» بالتسجيل — حساب المالك واحد ويُنشأ من إعدادات الخادم. دخول الأدوار من شاشاتها الخاصة: <a href="#seller">البائع</a> · <a href="#courier">المندوب</a> · <a href="#admin">المالك</a></p></div>`;
}
window.doLogin = async () => { try { const d = await api('/api/login', { method: 'POST', body: JSON.stringify({ phone: $('#aPhone').value, password: $('#aPass').value }) }); setSession(d); } catch (e) { $('#aErr').textContent = e.message; } };
window.doRegister = async () => { try { const d = await api('/api/register', { method: 'POST', body: JSON.stringify({ phone: $('#aPhone').value, password: $('#aPass').value, name: $('#aName').value, role: $('#aRole').value, shopName: $('#aShop').value, area: $('#aArea').value, governorate: $('#aGov').value }) }); setSession(d); } catch (e) { $('#aErr').textContent = e.message; } };
function setSession(d) { token = d.token; localStorage.setItem('lg_token', token); me = d.user; refreshNotifBadge(); route(); }
function clearSession() { token = ''; me = null; localStorage.removeItem('lg_token'); refreshNotifBadge(); }

/* ---------- standalone role apps (#admin / #seller / #courier) ---------- */
const ROLE_INFO = {
  owner: { hash: '#admin', title: 'داش بورد المالك', loginTitle: 'دخول المالك', icon: '👑' },
  seller: { hash: '#seller', title: 'لوحة البائع', loginTitle: 'دخول البائع', icon: '🏪' },
  courier: { hash: '#courier', title: 'لوحة التوصيل', loginTitle: 'دخول المندوب', icon: '🛵' },
};
function roleHeader(role) {
  const info = ROLE_INFO[role];
  return `<div class="role-head"><div class="role-head-in">
    <span class="role-logo">${esc(settings.appName || 'لگطة')}</span><span class="role-title">${info.icon} ${info.title}</span>
    <span class="role-user">${esc(me.name || me.phone)}</span>
    <button class="ghost" onclick="refreshRole()">تحديث</button>
    <button class="ghost" onclick="window.open(location.pathname,'_self')">المتجر</button>
    <button onclick="roleLogout()">تسجيل الخروج</button>
  </div></div>`;
}
window.refreshRole = () => route();
window.roleLogout = () => { clearSession(); route(); };
function viewRoleLogin(role) {
  const info = ROLE_INFO[role];
  $('#app').innerHTML = `<div class="role-login-wrap"><div class="role-login-card">
    <div class="role-login-logo">${esc(settings.appName || 'لگطة')}</div>
    <h2>${info.icon} ${info.loginTitle}</h2>
    <p class="muted">هذه شاشة دخول خاصة — سجّل الدخول بحساب ${role === 'owner' ? 'المالك' : role === 'seller' ? 'البائع' : 'المندوب'} فقط.</p>
    <input id="rPhone" placeholder="رقم الموبايل" autocomplete="username">
    <input id="rPass" type="password" placeholder="كلمة المرور" autocomplete="current-password" onkeydown="if(event.key==='Enter')roleLogin('${role}')">
    <button class="big-btn" onclick="roleLogin('${role}')">دخول</button>
    <p class="err" id="rErr"></p>
    <p class="muted">لا يوجد إنشاء حساب من هنا — إنشاء الحسابات يتم من المتجر. <a href="#">العودة للمتجر</a></p>
  </div></div>`;
}
window.roleLogin = async role => {
  const err = $('#rErr');
  try {
    const d = await api('/api/login', { method: 'POST', body: JSON.stringify({ phone: $('#rPhone').value, password: $('#rPass').value }) });
    if (d.user.role !== role) { err.textContent = `⛔ هذا الحساب ليس حساب ${ROLE_INFO[role].title.replace('داش بورد ', '').replace('لوحة ', '')} — الدخول مرفوض من هذه الشاشة.`; return; }
    setSession(d);
  } catch (e) { err.textContent = e.message; }
};
function viewRoleDenied(role) {
  const info = ROLE_INFO[role];
  const mine = ROLE_INFO[me.role];
  $('#app').innerHTML = `<div class="role-login-wrap"><div class="role-login-card">
    <div class="role-login-logo">${esc(settings.appName || 'لگطة')}</div>
    <h2>⛔ الدخول مرفوض</h2>
    <p>أنت مسجّل الدخول حالياً بحساب <b>${esc(me.name || me.phone)}</b> (${me.role === 'owner' ? 'مالك' : me.role === 'seller' ? 'بائع' : me.role === 'courier' ? 'مندوب' : 'زبون'}).<br>شاشة «${info.title}» مخصصة لحساب ${role === 'owner' ? 'المالك' : role === 'seller' ? 'البائع' : 'المندوب'} فقط.</p>
    <button class="big-btn" onclick="roleLogout()">تسجيل الخروج والدخول بحساب آخر</button>
    ${mine ? `<button class="ghost big-btn" onclick="location.hash='${mine.hash}'">الذهاب إلى ${mine.title}</button>` : '<button class="ghost big-btn" onclick="location.hash=\'\'">الذهاب للمتجر</button>'}
  </div></div>`;
}
function roleGate(role, renderFn) {
  if (!me) return viewRoleLogin(role);
  if (me.role !== role) return viewRoleDenied(role);
  return renderFn();
}

/* ---------- seller app ---------- */
async function viewSeller() {
  const d = await api('/api/seller/dashboard');
  $('#app').innerHTML = roleHeader('seller') + `<div class="panel"><h3>🏪 ${esc(d.seller.name)}</h3>
    <p>${d.seller.approved ? '✅ متجر معتمد' : '⏳ بانتظار موافقة المالك — لا يمكنك النشر بعد'} ${d.seller.verified ? '· موثّق ✓' : ''} · ${starsStr(d.seller.rating, d.seller.ratingCount)}<br>
    خطة الأرباح: <b>${planTxt(d.plan)}</b> · عمولة المنصة الفعلية: ${d.commission}%<br>
    أرباحي بعد العمولة: <b>${fmt(d.earnings)}</b> (إجمالي المبيعات ${fmt(d.gross)})</p>
    <button class="ghost" onclick="location.hash='#chat'">💬 محادثاتي</button></div>
    <div class="panel"><h4>لگطة جديدة</h4>
    <input id="lTitle" placeholder="العنوان"><input id="lImg" placeholder="رابط صورة">
    <select id="lCat">${(await api('/api/categories')).map(c => `<option>${c}</option>`).join('')}</select>
    <input id="lMarket" type="number" placeholder="سعر السوق"><input id="lPrice" type="number" placeholder="سعر اللگطة"><input id="lQty" type="number" placeholder="الكمية" value="1">
    <input id="lExp" type="datetime-local"><label><input type="checkbox" id="lInsp" style="display:inline;width:auto"> مفحوص</label>
    <button onclick="createListing()">نشر</button><p class="err" id="lErr"></p></div>
    <div class="panel"><h4>لگطاتي</h4>${d.listings.map(l => `<div>${esc(l.title)} — ${fmt(l.price)} · باقي ${l.qty} <button class="ghost" onclick="delListing(${l.id})">حذف</button></div>`).join('') || 'لا شيء بعد'}</div>
    <div class="panel"><h4>طلبات متجري</h4>${d.orders.map(o => `<div>طلب #${o.id} — ${STATUS_AR[o.status] || o.status} ${o.status === 'placed' ? `<button onclick="sellerPickup(${o.id})">${o.method === 'pickup' ? 'تم الاستلام' : 'جاهز للمندوب'}</button>` : ''} <button class="ghost" onclick="openOrderChat(${o.id},${d.seller.id})">💬 الزبون</button></div>`).join('') || 'لا توجد طلبات'}</div>
    <div class="panel"><h4>إعدادات المتجر والدفع</h4>
      <input id="ssName" value="${esc(d.seller.name)}" placeholder="اسم المتجر">
      <input id="ssArea" value="${esc(d.seller.area)}" placeholder="المنطقة">
      <input id="ssGov" value="${esc(d.seller.governorate)}" placeholder="المحافظة">
      <input id="ssQi" value="${esc(d.seller.qiCard || '')}" placeholder="رقم Qi Card الخاص بك (يظهر للزبون عند الدفع)">
      <button onclick="saveSellerSettings()">حفظ الإعدادات</button><p class="err" id="ssErr"></p>
      <p class="muted">رقم الـQi Card يظهر للزبائن عند إتمام الطلب حتى يدفعوا لك مباشرة.</p></div>`;
}
window.createListing = async () => { try { await api('/api/listings', { method: 'POST', body: JSON.stringify({ title: $('#lTitle').value, image: $('#lImg').value, category: $('#lCat').value, marketPrice: $('#lMarket').value, price: $('#lPrice').value, qty: $('#lQty').value, expiresAt: $('#lExp').value || null, inspected: $('#lInsp').checked }) }); viewSeller(); } catch (e) { $('#lErr').textContent = e.message; } };
window.delListing = id => api('/api/listings/' + id, { method: 'DELETE' }).then(viewSeller);
window.sellerPickup = id => api(`/api/seller/orders/${id}/pickup`, { method: 'POST' }).then(viewSeller);
window.saveSellerSettings = async () => { try { await api('/api/seller/settings', { method: 'PUT', body: JSON.stringify({ name: $('#ssName').value, area: $('#ssArea').value, governorate: $('#ssGov').value, qiCard: $('#ssQi').value }) }); alert('تم حفظ إعدادات المتجر'); viewSeller(); } catch (e) { $('#ssErr').textContent = e.message; } };

/* ---------- courier app ---------- */
async function viewCourier() {
  const d = await api('/api/courier/board');
  const v = d.verify || { status: 'none' };
  const vHTML = v.status === 'approved' ? '<p class="ok-line">✅ هويتك موثّقة — تكدر تستلم طلبات التوصيل.</p>'
    : v.status === 'pending' ? '<p>⏳ توثيق الهوية قيد مراجعة المالك — ما تكدر تستلم طلبات لحد الموافقة.</p>'
    : `<p>${v.status === 'rejected' ? '❌ تم رفض التوثيق السابق — أعد إرسال صور واضحة.' : '⚠️ هويتك غير موثّقة بعد — وثّقها حتى تستلم طلبات.'}</p>
       <input id="vId" placeholder="رابط صورة البطاقة الموحدة"><input id="vSelfie" placeholder="رابط صورة السيلفي (سيلفي مباشر)">
       <button onclick="submitVerify()">إرسال للتوثيق</button><p class="err" id="vErr"></p>`;
  $('#app').innerHTML = roleHeader('courier') + `<div class="panel"><h3>🛵 لوحة التوصيل</h3>
    <p>أرباحي: <b>${fmt(d.earnings)}</b> · توصيلات منجزة: ${d.deliveredCount} · خطة الأرباح: <b>${planTxt(d.plan)}</b></p>
    <button class="ghost" onclick="location.hash='#chat'">💬 محادثاتي</button></div>
  <div class="panel"><h4>توثيق الهوية (إلزامي)</h4>${vHTML}</div>
  <div class="panel"><h4>طلبات التوصيل</h4>${d.board.map(o => `<div>طلب #${o.id} — ${fmt(o.total)} · ${esc(o.address || '')} · ${STATUS_AR[o.status] || o.status}
    ${!o.courierId ? `<button onclick="claim(${o.id})" ${v.status !== 'approved' ? 'disabled title="وثّق هويتك أولاً"' : ''}>استلام الطلب</button>` : `<button onclick="advance(${o.id})">تقديم الحالة</button> <button class="ghost" onclick="openCourierChat(${o.id})">💬 الزبون</button>`}</div>`).join('') || 'لا توجد طلبات توصيل حالياً'}</div>`;
}
window.submitVerify = async () => { try { await api('/api/courier/verify', { method: 'POST', body: JSON.stringify({ idImage: $('#vId').value, selfieImage: $('#vSelfie').value }) }); alert('تم إرسال التوثيق — بانتظار موافقة المالك'); viewCourier(); } catch (e) { $('#vErr').textContent = e.message; } };
window.claim = id => api(`/api/courier/orders/${id}/claim`, { method: 'POST' }).then(viewCourier).catch(e => alert(e.message));
window.advance = id => api(`/api/courier/orders/${id}/advance`, { method: 'POST' }).then(viewCourier);

/* ---------- owner admin app ---------- */
function planEditorHTML(kind, id, pl) {
  pl = pl || {};
  return `<span class="plan-ed"><select id="pl-type-${kind}-${id}">
      <option value="percent" ${pl.type === 'percent' ? 'selected' : ''}>نسبة %</option>
      <option value="subscription" ${pl.type === 'subscription' ? 'selected' : ''}>اشتراك شهري</option>
      <option value="free" ${pl.type === 'free' ? 'selected' : ''}>مجاني حتى تاريخ</option></select>
    <input id="pl-pct-${kind}-${id}" type="number" placeholder="النسبة %" value="${pl.percent ?? ''}" style="max-width:90px">
    <input id="pl-until-${kind}-${id}" type="date" value="${pl.freeUntil ? String(pl.freeUntil).slice(0, 10) : ''}" style="max-width:150px">
    <button class="ghost" onclick="savePlan('${kind}',${id})">حفظ الخطة</button></span>`;
}
window.savePlan = async (kind, id) => {
  const body = { type: $(`#pl-type-${kind}-${id}`).value, percent: $(`#pl-pct-${kind}-${id}`).value, freeUntil: $(`#pl-until-${kind}-${id}`).value || null };
  try { await api(`/api/admin/${kind === 'seller' ? 'sellers' : 'couriers'}/${id}/plan`, { method: 'PUT', body: JSON.stringify(body) }); alert('تم حفظ الخطة'); viewAdmin(); }
  catch (e) { alert(e.message); }
};
async function viewAdmin() {
  const d = await api('/api/admin/overview');
  const [coupons, zones] = await Promise.all([api('/api/admin/coupons').catch(() => []), api('/api/admin/zones').catch(() => [])]);
  const s = d.settings;
  const side = [['admOverview', '📊 نظرة عامة'], ['admSellers', '🏪 البائعون'], ['admCouriers', '🛵 المندوبون والتوثيق'], ['admCoupons', '🎟️ الكوبونات'], ['admZones', '📍 مناطق التوصيل'], ['admOrders', '📦 الطلبات'], ['admSettings', '⚙️ الإعدادات']]
    .map(([id, t]) => `<a class="side-link" onclick="document.getElementById('${id}').scrollIntoView({behavior:'smooth'});return false" href="#admin">${t}</a>`).join('');
  $('#app').innerHTML = roleHeader('owner') + `<div class="admin-layout">
    <aside class="admin-side">${side}<a class="side-link" onclick="location.hash='#chat';return false" href="#chat">💬 محادثات الدعم</a></aside>
    <div class="admin-main">
    <div class="panel" id="admOverview"><h3>📊 نظرة عامة — ${esc(s.appName)}</h3>
    <p>مستخدمون: ${d.users} · لگطات: ${d.listings} · مبيعات: <b>${fmt(d.gross)}</b> · إيراد توصيل: ${fmt(d.deliveryRevenue)}</p></div>
    <div class="panel" id="admSellers"><h4>🏪 البائعون وخططهم</h4>${d.sellers.map(x => `<div class="admin-row"><div>${esc(x.name)} — ${x.approved ? 'معتمد' : 'بانتظار الموافقة'} ${x.verified ? '· موثّق' : ''} · ${starsStr(x.rating, x.ratingCount)} ${x.qiCard ? '· Qi: ' + esc(x.qiCard) : ''}<br><span class="muted">الخطة: ${planTxt(x.plan)}</span> ${planEditorHTML('seller', x.id, x.plan)}</div>
      <div>${!x.approved ? `<button onclick="approveSeller(${x.id})">موافقة</button>` : ''} ${!x.verified ? `<button class="ghost" onclick="verifySeller(${x.id})">توثيق</button>` : ''}</div></div>`).join('') || 'لا بائعون بعد'}</div>
    <div class="panel" id="admCouriers"><h4>🛵 المندوبون وتوثيق الهوية</h4>${d.couriers.map(x => { const v = x.verify || { status: 'none' }; return `<div class="admin-row"><div><b>${esc(x.name || x.phone)}</b> · ${esc(x.phone)}<br>
      <span class="muted">التوثيق: ${v.status === 'approved' ? '✅ موثّق' : v.status === 'pending' ? '⏳ بانتظار القرار' : v.status === 'rejected' ? '❌ مرفوض' : 'غير مُرسل'}</span>
      ${v.idImage ? `<br><a href="${esc(v.idImage)}" target="_blank" rel="noopener">صورة البطاقة</a> · <a href="${esc(v.selfieImage)}" target="_blank" rel="noopener">السيلفي</a>` : ''}
      <br><span class="muted">الخطة: ${planTxt(x.plan)}</span> ${planEditorHTML('courier', x.id, x.plan)}</div>
      <div>${v.status === 'pending' ? `<button onclick="courierVerify(${x.id},'approved')">قبول التوثيق</button> <button class="ghost" onclick="courierVerify(${x.id},'rejected')">رفض</button>` : ''}</div></div>`; }).join('') || 'لا مندوبون بعد'}</div>
    <div class="panel" id="admCoupons"><h4>🎟️ الكوبونات</h4>
      ${coupons.map(c => `<div class="admin-row"><div><b>${esc(c.code)}</b> — ${c.type === 'percent' ? c.value + '%' : fmt(c.value)} · استُخدم ${c.uses || 0}${c.maxUses ? '/' + c.maxUses : ''} مرة ${c.expiresAt ? '· ينتهي ' + String(c.expiresAt).slice(0, 10) : ''} · ${c.active !== false ? 'مفعّل' : 'موقوف'}</div>
      <div><button class="ghost" onclick="toggleCoupon(${c.id},${c.active === false})">${c.active === false ? 'تفعيل' : 'إيقاف'}</button> <button class="ghost" onclick="delCoupon(${c.id})">حذف</button></div></div>`).join('') || '<p class="muted">لا كوبونات بعد.</p>'}
      <div class="addr-form"><input id="cpCode" placeholder="رمز الكوبون (مثال: WELCOME10)">
      <select id="cpType"><option value="percent">خصم نسبة %</option><option value="fixed">خصم مبلغ ثابت</option></select>
      <input id="cpValue" type="number" placeholder="القيمة">
      <input id="cpExp" type="date"><input id="cpMax" type="number" placeholder="أقصى عدد استخدامات (0 = بلا حد)">
      <button onclick="createCoupon()">إنشاء كوبون</button><p class="err" id="cpErr2"></p></div></div>
    <div class="panel" id="admZones"><h4>📍 مناطق التوصيل</h4>
      ${zones.map(z => `<div class="admin-row"><div><b>${esc(z.name)}</b> — ${fmt(z.fee)} · ${z.active !== false ? 'مفعّلة' : 'موقوفة'}</div>
      <div><button class="ghost" onclick="toggleZone(${z.id},${z.active === false})">${z.active === false ? 'تفعيل' : 'إيقاف'}</button> <button class="ghost" onclick="delZone(${z.id})">حذف</button></div></div>`).join('') || '<p class="muted">لا مناطق بعد — تُستخدم الرسوم الافتراضية.</p>'}
      <div class="addr-form"><input id="zName" placeholder="اسم المنطقة (مثال: الكرادة)"><input id="zFee" type="number" placeholder="أجور التوصيل للمنطقة">
      <button onclick="createZone()">إضافة منطقة</button><p class="err" id="zErr"></p></div></div>
    <div class="panel" id="admOrders"><h4>📦 كل الطلبات</h4><table><tr><th>#</th><th>المجموع</th><th>الطريقة</th><th>الحالة</th></tr>
      ${d.orders.map(o => `<tr><td>${o.id}</td><td>${fmt(o.total)}</td><td>${o.method}${o.zoneName ? ' · ' + esc(o.zoneName) : ''}</td><td>${STATUS_AR[o.status] || o.status}</td></tr>`).join('')}</table></div>
    <div class="panel" id="admSettings"><h4>⚙️ إعدادات المنصة</h4>
      <input id="sName" value="${esc(s.appName)}" placeholder="اسم التطبيق">
      <label>اللون الأساسي <input id="sPrimary" type="color" value="${esc(s.primary)}"></label>
      <label>لون التمييز <input id="sAccent" type="color" value="${esc(s.accent)}"></label>
      <input id="sComm" type="number" value="${s.commission}" placeholder="العمولة الافتراضية %">
      <input id="sFee" type="number" value="${s.deliveryFee}" placeholder="أجور التوصيل الافتراضية">
      <label><input type="checkbox" id="sChat" ${s.supportChat ? 'checked' : ''} style="display:inline;width:auto"> دعم: محادثة داخل التطبيق</label>
      <label><input type="checkbox" id="sWa" ${s.supportWhatsapp ? 'checked' : ''} style="display:inline;width:auto"> دعم: واتساب</label>
      <label><input type="checkbox" id="sEm" ${s.supportEmail ? 'checked' : ''} style="display:inline;width:auto"> دعم: بريد</label>
      <button onclick="saveSettings()">حفظ الإعدادات</button></div>
    </div></div>`;
}
window.approveSeller = id => api(`/api/admin/sellers/${id}/approve`, { method: 'POST' }).then(viewAdmin);
window.verifySeller = id => api(`/api/admin/sellers/${id}/verify`, { method: 'POST' }).then(viewAdmin);
window.courierVerify = (id, status) => api(`/api/admin/couriers/${id}/verify`, { method: 'POST', body: JSON.stringify({ status }) }).then(viewAdmin);
window.createCoupon = async () => { try { await api('/api/admin/coupons', { method: 'POST', body: JSON.stringify({ code: $('#cpCode').value, type: $('#cpType').value, value: $('#cpValue').value, expiresAt: $('#cpExp').value || null, maxUses: $('#cpMax').value || 0 }) }); viewAdmin(); } catch (e) { $('#cpErr2').textContent = e.message; } };
window.toggleCoupon = (id, active) => api(`/api/admin/coupons/${id}`, { method: 'PUT', body: JSON.stringify({ active }) }).then(viewAdmin);
window.delCoupon = id => api(`/api/admin/coupons/${id}`, { method: 'DELETE' }).then(viewAdmin);
window.createZone = async () => { try { zonesCache = null; await api('/api/admin/zones', { method: 'POST', body: JSON.stringify({ name: $('#zName').value, fee: $('#zFee').value }) }); viewAdmin(); } catch (e) { $('#zErr').textContent = e.message; } };
window.toggleZone = async (id, active) => { zonesCache = null; await api(`/api/admin/zones/${id}`, { method: 'PUT', body: JSON.stringify({ active }) }); viewAdmin(); };
window.delZone = async id => { zonesCache = null; await api(`/api/admin/zones/${id}`, { method: 'DELETE' }); viewAdmin(); };
window.saveSettings = async () => { settings = await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ appName: $('#sName').value, primary: $('#sPrimary').value, accent: $('#sAccent').value, commission: $('#sComm').value, deliveryFee: $('#sFee').value, supportChat: $('#sChat').checked, supportWhatsapp: $('#sWa').checked, supportEmail: $('#sEm').checked }) }); applySettings(); alert('تم الحفظ — انعكس على كل المستخدمين'); };

/* ---------- shell ---------- */
const ROLE_HASHES = { '#admin': 'owner', '#seller': 'seller', '#courier': 'courier' };
function route() {
  if (window._poll) { clearInterval(window._poll); window._poll = null; }
  const h = location.hash;
  $('#notifPanel')?.classList.add('hidden');
  $('#suggest')?.classList.add('hidden');
  const role = ROLE_HASHES[h];
  document.body.classList.toggle('role-app', !!role);
  $('#authBtn').textContent = me ? ('خروج · ' + (me.name || me.phone)) : 'دخول';
  if (role === 'owner') return roleGate('owner', viewAdmin);
  if (role === 'seller') return roleGate('seller', viewSeller);
  if (role === 'courier') return roleGate('courier', viewCourier);
  if (h === '#auth') return viewAuth();
  if (h === '#chat') return viewChats();
  if (h.startsWith('#chat/')) return viewChat(Number(h.split('/')[1]));
  if (h.startsWith('#listing/')) return viewDetail(Number(h.split('/')[1]));
  if (h.startsWith('#store/')) return viewShop(Number(h.split('/')[1]));
  return viewStore();
}
$('#cartBtn').onclick = () => toggleCart($('#cartDrawer').classList.contains('hidden'));
$('#notifBtn').onclick = () => toggleNotifs();
$('#themeBtn').onclick = () => { const d = document.documentElement; const t = d.dataset.theme === 'dark' ? 'light' : 'dark'; d.dataset.theme = t; localStorage.setItem('lg_theme', t); };
$('#authBtn').onclick = () => { if (me) { clearSession(); location.hash = ''; route(); } else location.hash = '#auth'; };
$('#logo').onclick = () => { location.hash = ''; route(); };
window.addEventListener('hashchange', route);
/* search suggestions */
let sugTimer = null;
$('#search').addEventListener('input', () => {
  clearTimeout(sugTimer);
  const q = $('#search').value.trim();
  const box = $('#suggest');
  if (!q) { box.classList.add('hidden'); return; }
  sugTimer = setTimeout(async () => {
    const items = await api('/api/search/suggest?q=' + encodeURIComponent(q)).catch(() => []);
    if (!items.length) { box.classList.add('hidden'); return; }
    box.innerHTML = items.map(it => it.type === 'category'
      ? `<div class="sug-item" onclick="sugCategory('${esc(it.name)}')">🗂️ صنف: ${esc(it.name)}</div>`
      : `<div class="sug-item" onclick="goListing(${it.id})">🏷️ ${esc(it.title)} — ${fmt(it.price)}</div>`).join('');
    box.classList.remove('hidden');
  }, 200);
});
window.sugCategory = name => { filter.category = name; $('#suggest').classList.add('hidden'); if (location.hash) location.hash = ''; else viewStore(); };
document.addEventListener('click', e => { if (!e.target.closest('#suggest') && e.target.id !== 'search') $('#suggest')?.classList.add('hidden'); if (!e.target.closest('#notifPanel') && e.target.id !== 'notifBtn' && !e.target.closest('#notifBtn')) $('#notifPanel')?.classList.add('hidden'); });
(async () => {
  document.documentElement.dataset.theme = localStorage.getItem('lg_theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  settings = await api('/api/settings').catch(() => ({}));
  applySettings(); saveCart();
  if (token) me = await api('/api/me').catch(() => null);
  refreshNotifBadge();
  setInterval(refreshNotifBadge, 30000);
  route();
})();
