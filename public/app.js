'use strict';
/* لگطة frontend — storefront + seller + courier + owner (#admin), one file, no build step. */
const $ = s => document.querySelector(s);
let token = localStorage.getItem('lg_token') || '';
let me = null;
let settings = {};
let cart = JSON.parse(localStorage.getItem('lg_cart') || '[]'); // [{listingId, qty, title, price, sellerName}]
let filter = { category: '', sort: '' };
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
function esc(s) { return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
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
    <div class="grid" id="grid">${skels(6)}</div>
    <div class="panel"><h3>طلباتي</h3><div id="myOrders">${me ? 'جارٍ التحميل…' : 'سجّل الدخول لعرض طلباتك'}</div></div>`;
  document.querySelectorAll('[data-cat]').forEach(el => el.onclick = () => { filter.category = el.dataset.cat; viewStore(); });
  const reload = () => loadListings();
  $('#fGov').onchange = reload; $('#fMax').oninput = reload; $('#fInsp').onchange = reload; $('#fVer').onchange = reload;
  $('#fSort').onchange = e => { filter.sort = e.target.value; reload(); };
  $('#search').oninput = reload;
  loadListings();
  if (me) loadMyOrders();
}
async function loadListings() {
  const q = new URLSearchParams();
  if (filter.category) q.set('category', filter.category);
  if (filter.sort) q.set('sort', filter.sort);
  const gov = $('#fGov')?.value; if (gov) q.set('governorate', gov);
  const max = $('#fMax')?.value; if (max) q.set('maxPrice', max);
  if ($('#fInsp')?.checked) q.set('inspected', '1');
  if ($('#fVer')?.checked) q.set('verified', '1');
  const s = $('#search').value; if (s) q.set('search', s);
  const list = await api('/api/listings?' + q);
  $('#grid').innerHTML = list.length ? list.map(l => { const tot = (l.qty || 0) + (l.sold || 0); const pct = tot ? Math.round((l.sold || 0) / tot * 100) : 0; const cd = countdown(l.expiresAt); return `
    <div class="card">
      <div class="card-img">
        ${l.image ? `<img src="${esc(l.image)}" alt="${esc(l.title)}" loading="lazy" onerror="this.remove()">` : ''}
        <span class="disc">-${l.discount}%</span>
      </div>
      <div class="pad">
        <b>${esc(l.title)}</b>
        <div>${l.inspected ? '<span class="badge insp">مفحوص ✓</span>' : ''} ${l.sellerVerified ? '<span class="badge">بائع موثّق</span>' : ''}</div>
        <div class="price"><s>${fmt(l.marketPrice)}</s> <b>${fmt(l.price)}</b></div>
        <div class="seller-row">${l.sellerVerified ? '<span class="star">★</span>' : ''}<span>${esc(l.sellerName)} · ${esc(l.sellerArea)}</span></div>
        <div class="stock"><i style="width:${pct}%"></i></div>
        <div class="stock-txt">انباع +${l.sold || 0} · باقي ${l.qty} فقط</div>
        ${cd ? `<span class="time-chip">${cd}</span>` : ''}
        <div class="card-actions">
          <button onclick="addCart(${l.id})">أضف للسلة 🛒</button>
          ${me ? `<button class="ghost fav-btn" onclick="fav(${l.id})">♥</button>` : ''}
        </div>
      </div>
    </div>`; }).join('') : '<div class="empty"><span class="e-ico">🧺</span><b>لا توجد لگطات مطابقة حالياً</b><p>البائعون الحقيقيون ينشرون من لوحة البائع — ارجع بعد شوية وتلكى صفقات جديدة.</p></div>';
}
window.addCart = id => api('/api/listings').then(list => { const l = list.find(x => x.id === id); if (!l) return; const ex = cart.find(i => i.listingId === id); if (ex) ex.qty++; else cart.push({ listingId: id, qty: 1, title: l.title, price: l.price, sellerName: l.sellerName }); saveCart(); renderCart(); });
window.fav = id => api('/api/favorites/' + id, { method: 'POST' }).then(() => alert('تم تحديث المفضلة'));
async function loadMyOrders() {
  const orders = await api('/api/orders/my');
  $('#myOrders').innerHTML = orders.length ? orders.map(o => `<div class="panel"><b>طلب #${o.id}</b> — ${fmt(o.total)} (${o.method === 'delivery' ? 'توصيل' : 'استلام'})<br>${timeline(o)}<br><span class="muted">${o.items.map(i => esc(i.title) + ' ×' + i.qty).join('، ')}</span> ${!['delivered','completed','cancelled'].includes(o.status) ? `<button class="ghost" onclick="cancelOrder(${o.id})">إلغاء</button>` : ''}</div>`).join('') : 'لا توجد طلبات بعد';
  if (me) $('#favBar').innerHTML = `<span class="muted">كود دعوتي: <b>${me.referralCode}</b> · نقاطي: <b>${me.points}</b></span>`;
}
window.cancelOrder = id => api(`/api/orders/${id}/cancel`, { method: 'POST' }).then(loadMyOrders);

/* ---------- cart ---------- */
function renderCart() {
  const d = $('#cartDrawer');
  const groups = {};
  cart.forEach(i => { (groups[i.sellerName] = groups[i.sellerName] || []).push(i); });
  const sub = cart.reduce((a, i) => a + i.qty * i.price, 0);
  d.innerHTML = `<h3>سلة التسوق</h3>` + Object.entries(groups).map(([s, items]) => `<b>${esc(s)}</b>` + items.map(i => `<div>${esc(i.title)} × ${i.qty} — ${fmt(i.qty * i.price)} <button class="ghost" onclick="rmCart(${i.listingId})">حذف</button></div>`).join('')).join('')
    + `<p>المجموع: <b>${fmt(sub)}</b></p>
       <label>طريقة الاستلام <select id="ckMethod"><option value="pickup">استلام (مجاني)</option><option value="delivery">توصيل (${fmt(settings.deliveryFee || 3000)} — مرة واحدة)</option></select></label>
       <input id="ckAddr" placeholder="عنوان التوصيل (عند اختيار التوصيل)">
       <button onclick="checkout()">إتمام الطلب</button> <button class="ghost" onclick="toggleCart(false)">إغلاق</button><p class="err" id="ckErr"></p>`;
}
window.rmCart = id => { cart = cart.filter(i => i.listingId !== id); saveCart(); renderCart(); };
window.checkout = async () => {
  try {
    const o = await api('/api/orders', { method: 'POST', body: JSON.stringify({ items: cart.map(i => ({ listingId: i.listingId, qty: i.qty })), method: $('#ckMethod').value, address: $('#ckAddr').value }) });
    cart = []; saveCart(); toggleCart(false);
    alert('تم الطلب #' + o.id + ' — المجموع ' + fmt(o.total));
    viewStore();
  } catch (e) { $('#ckErr').textContent = e.message; }
};
function toggleCart(open) { $('#cartDrawer').classList.toggle('hidden', !open); if (open) renderCart(); }

/* ---------- auth ---------- */
function viewAuth() {
  $('#app').innerHTML = `<div class="panel"><h3>تسجيل الدخول / إنشاء حساب</h3>
    <input id="aPhone" placeholder="رقم الموبايل"><input id="aName" placeholder="الاسم (للحساب الجديد)">
    <input id="aPass" type="password" placeholder="كلمة المرور">
    <select id="aRole"><option value="customer">زبون</option><option value="seller">بائع</option><option value="courier">مندوب توصيل</option></select>
    <input id="aShop" placeholder="اسم المتجر (للبائع)"><input id="aArea" placeholder="المنطقة (للبائع)"><input id="aGov" placeholder="المحافظة (للبائع)">
    <button onclick="doLogin()">دخول</button> <button class="ghost" onclick="doRegister()">إنشاء حساب</button>
    <p class="err" id="aErr"></p><p class="muted">لا يوجد خيار «مالك» بالتسجيل — حساب المالك واحد ويُنشأ من إعدادات الخادم.</p></div>`;
}
window.doLogin = async () => { try { const d = await api('/api/login', { method: 'POST', body: JSON.stringify({ phone: $('#aPhone').value, password: $('#aPass').value }) }); setSession(d); } catch (e) { $('#aErr').textContent = e.message; } };
window.doRegister = async () => { try { const d = await api('/api/register', { method: 'POST', body: JSON.stringify({ phone: $('#aPhone').value, password: $('#aPass').value, name: $('#aName').value, role: $('#aRole').value, shopName: $('#aShop').value, area: $('#aArea').value, governorate: $('#aGov').value }) }); setSession(d); } catch (e) { $('#aErr').textContent = e.message; } };
function setSession(d) { token = d.token; localStorage.setItem('lg_token', token); me = d.user; route(); }

/* ---------- seller ---------- */
async function viewSeller() {
  if (!me) return viewAuth();
  if (me.role !== 'seller') { $('#app').innerHTML = '<div class="panel">هذه الصفحة للبائع فقط.</div>'; return; }
  const d = await api('/api/seller/dashboard');
  $('#app').innerHTML = `<div class="panel"><h3>لوحة البائع — ${esc(d.seller.name)}</h3>
    <p>${d.seller.approved ? '✅ متجر معتمد' : '⏳ بانتظار موافقة المالك — لا يمكنك النشر بعد'} ${d.seller.verified ? '· موثّق ✓' : ''}<br>
    أرباحي بعد عمولة ${d.commission}%: <b>${fmt(d.earnings)}</b> (إجمالي المبيعات ${fmt(d.gross)})</p></div>
    <div class="panel"><h4>لگطة جديدة</h4>
    <input id="lTitle" placeholder="العنوان"><input id="lImg" placeholder="رابط صورة">
    <select id="lCat">${(await api('/api/categories')).map(c => `<option>${c}</option>`).join('')}</select>
    <input id="lMarket" type="number" placeholder="سعر السوق"><input id="lPrice" type="number" placeholder="سعر اللگطة"><input id="lQty" type="number" placeholder="الكمية" value="1">
    <input id="lExp" type="datetime-local"><label><input type="checkbox" id="lInsp" style="display:inline;width:auto"> مفحوص</label>
    <button onclick="createListing()">نشر</button><p class="err" id="lErr"></p></div>
    <div class="panel"><h4>لگطاتي</h4>${d.listings.map(l => `<div>${esc(l.title)} — ${fmt(l.price)} · باقي ${l.qty} <button class="ghost" onclick="delListing(${l.id})">حذف</button></div>`).join('') || 'لا شيء بعد'}</div>
    <div class="panel"><h4>طلبات متجري</h4>${d.orders.map(o => `<div>طلب #${o.id} — ${STATUS_AR[o.status] || o.status} ${o.status === 'placed' ? `<button onclick="sellerPickup(${o.id})">${o.method === 'pickup' ? 'تم الاستلام' : 'جاهز للمندوب'}</button>` : ''}</div>`).join('') || 'لا توجد طلبات'}</div>`;
}
window.createListing = async () => { try { await api('/api/listings', { method: 'POST', body: JSON.stringify({ title: $('#lTitle').value, image: $('#lImg').value, category: $('#lCat').value, marketPrice: $('#lMarket').value, price: $('#lPrice').value, qty: $('#lQty').value, expiresAt: $('#lExp').value || null, inspected: $('#lInsp').checked }) }); viewSeller(); } catch (e) { $('#lErr').textContent = e.message; } };
window.delListing = id => api('/api/listings/' + id, { method: 'DELETE' }).then(viewSeller);
window.sellerPickup = id => api(`/api/seller/orders/${id}/pickup`, { method: 'POST' }).then(viewSeller);

/* ---------- courier ---------- */
async function viewCourier() {
  if (!me) return viewAuth();
  if (me.role !== 'courier') { $('#app').innerHTML = '<div class="panel">هذه الصفحة لمندوب التوصيل فقط.</div>'; return; }
  const d = await api('/api/courier/board');
  $('#app').innerHTML = `<div class="panel"><h3>لوحة التوصيل</h3><p>أرباحي: <b>${fmt(d.earnings)}</b> · توصيلات منجزة: ${d.deliveredCount}</p></div>
  <div class="panel"><h4>طلبات التوصيل</h4>${d.board.map(o => `<div>طلب #${o.id} — ${fmt(o.total)} · ${esc(o.address || '')} · ${STATUS_AR[o.status] || o.status}
    ${!o.courierId ? `<button onclick="claim(${o.id})">استلام الطلب</button>` : `<button onclick="advance(${o.id})">تقديم الحالة</button>`}</div>`).join('') || 'لا توجد طلبات توصيل حالياً'}</div>`;
}
window.claim = id => api(`/api/courier/orders/${id}/claim`, { method: 'POST' }).then(viewCourier);
window.advance = id => api(`/api/courier/orders/${id}/advance`, { method: 'POST' }).then(viewCourier);

/* ---------- admin ---------- */
async function viewAdmin() {
  if (!me) return viewAuth();
  if (me.role !== 'owner') { $('#app').innerHTML = '<div class="panel">هذه الصفحة للمالك فقط.</div>'; return; }
  const d = await api('/api/admin/overview');
  const s = d.settings;
  $('#app').innerHTML = `<div class="panel"><h3>داش بورد المالك — ${esc(s.appName)}</h3>
    <p>مستخدمون: ${d.users} · لگطات: ${d.listings} · مبيعات: <b>${fmt(d.gross)}</b> · إيراد توصيل: ${fmt(d.deliveryRevenue)}</p></div>
    <div class="panel"><h4>البائعون</h4>${d.sellers.map(x => `<div>${esc(x.name)} — ${x.approved ? 'معتمد' : 'بانتظار الموافقة'} ${x.verified ? '· موثّق' : ''}
      ${!x.approved ? `<button onclick="approveSeller(${x.id})">موافقة</button>` : ''} ${!x.verified ? `<button class="ghost" onclick="verifySeller(${x.id})">توثيق</button>` : ''}</div>`).join('') || 'لا بائعون بعد'}</div>
    <div class="panel"><h4>كل الطلبات</h4><table><tr><th>#</th><th>المجموع</th><th>الطريقة</th><th>الحالة</th></tr>
      ${d.orders.map(o => `<tr><td>${o.id}</td><td>${fmt(o.total)}</td><td>${o.method}</td><td>${STATUS_AR[o.status] || o.status}</td></tr>`).join('')}</table></div>
    <div class="panel"><h4>إعدادات المنصة</h4>
      <input id="sName" value="${esc(s.appName)}" placeholder="اسم التطبيق">
      <label>اللون الأساسي <input id="sPrimary" type="color" value="${esc(s.primary)}"></label>
      <label>لون التمييز <input id="sAccent" type="color" value="${esc(s.accent)}"></label>
      <input id="sComm" type="number" value="${s.commission}" placeholder="العمولة %">
      <input id="sFee" type="number" value="${s.deliveryFee}" placeholder="أجور التوصيل">
      <label><input type="checkbox" id="sChat" ${s.supportChat ? 'checked' : ''} style="display:inline;width:auto"> دعم: محادثة داخل التطبيق</label>
      <label><input type="checkbox" id="sWa" ${s.supportWhatsapp ? 'checked' : ''} style="display:inline;width:auto"> دعم: واتساب</label>
      <label><input type="checkbox" id="sEm" ${s.supportEmail ? 'checked' : ''} style="display:inline;width:auto"> دعم: بريد</label>
      <button onclick="saveSettings()">حفظ الإعدادات</button></div>`;
}
window.approveSeller = id => api(`/api/admin/sellers/${id}/approve`, { method: 'POST' }).then(viewAdmin);
window.verifySeller = id => api(`/api/admin/sellers/${id}/verify`, { method: 'POST' }).then(viewAdmin);
window.saveSettings = async () => { settings = await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ appName: $('#sName').value, primary: $('#sPrimary').value, accent: $('#sAccent').value, commission: $('#sComm').value, deliveryFee: $('#sFee').value, supportChat: $('#sChat').checked, supportWhatsapp: $('#sWa').checked, supportEmail: $('#sEm').checked }) }); applySettings(); alert('تم الحفظ — انعكس على كل المستخدمين'); };

/* ---------- shell ---------- */
function route() {
  const h = location.hash;
  $('#authBtn').textContent = me ? ('خروج · ' + (me.name || me.phone)) : 'دخول';
  if (h === '#admin') return viewAdmin();
  if (h === '#seller') return viewSeller();
  if (h === '#courier') return viewCourier();
  if (h === '#auth') return viewAuth();
  return viewStore();
}
$('#cartBtn').onclick = () => toggleCart($('#cartDrawer').classList.contains('hidden'));
$('#themeBtn').onclick = () => { const d = document.documentElement; const t = d.dataset.theme === 'dark' ? 'light' : 'dark'; d.dataset.theme = t; localStorage.setItem('lg_theme', t); };
$('#authBtn').onclick = () => { if (me) { token = ''; me = null; localStorage.removeItem('lg_token'); location.hash = ''; route(); } else location.hash = '#auth'; };
$('#logo').onclick = () => { location.hash = ''; route(); };
window.addEventListener('hashchange', route);
(async () => {
  document.documentElement.dataset.theme = localStorage.getItem('lg_theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  settings = await api('/api/settings').catch(() => ({}));
  applySettings(); saveCart();
  if (token) me = await api('/api/me').catch(() => null);
  route();
})();
