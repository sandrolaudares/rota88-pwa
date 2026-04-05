/**
 * ROTA 88 BARREIRO - App PWA
 * Integração com Saipos Order API (Open Delivery)
 * v5.1 - CORRIGIDO: addToCart via data-id (sem JSON inline no HTML)
 */

'use strict';

// ═══════════════════════════════════════════════════
// CONFIGURAÇÕES
// ═══════════════════════════════════════════════════
const CONFIG = {
  backendUrl: (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ? `http://${window.location.hostname}:3000`
    : window.location.origin,

  merchant: {
    name: 'Rota 88 - Barreiro',
    whatsapp: '5531364632140',
    phone: '3136463214',
    address: 'Rua Servílio de Moro, 176 - Santa Helena (Barreiro), BH/MG',
    deliveryFee: 5.00,
    minOrder: 20.00,
  },

  apiTimeout: 15000,
};

// ═══════════════════════════════════════════════════
// PWA INSTALL PROMPT
// ═══════════════════════════════════════════════════
let _deferredInstallPrompt = null;

// Capture the native install prompt event (Chrome/Edge/Android)
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  _deferredInstallPrompt = e;
  // If install overlay is visible, show the native install button
  const nativeBtn = document.getElementById('installNativeBtn');
  if (nativeBtn) nativeBtn.classList.remove('hidden');
});

// Detect if app is already installed (standalone mode)
function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches
    || window.navigator.standalone === true;
}

function isIos() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
}

function shouldShowInstallPrompt() {
  // Never show if already installed as PWA
  if (isStandalone()) return false;
  // Check if user has dismissed before
  const dismissed = localStorage.getItem('rota88_install_dismissed');
  if (dismissed) return false;
  return true;
}

function showInstallOverlay() {
  const overlay = document.getElementById('installOverlay');
  if (!overlay) return;
  overlay.classList.remove('hidden');

  const nativeBtn = document.getElementById('installNativeBtn');
  const iosInst = document.getElementById('installIosInstructions');
  const genericInst = document.getElementById('installGenericInstructions');

  if (_deferredInstallPrompt && nativeBtn) {
    // Android / Desktop Chrome — show native install button
    nativeBtn.classList.remove('hidden');
  } else if (isIos()) {
    // iOS Safari — show manual instructions
    if (iosInst) iosInst.classList.remove('hidden');
  } else {
    // Other browsers — show generic instructions
    if (genericInst) genericInst.classList.remove('hidden');
  }
}

async function triggerNativeInstall() {
  if (!_deferredInstallPrompt) return;
  _deferredInstallPrompt.prompt();
  const result = await _deferredInstallPrompt.userChoice;
  _deferredInstallPrompt = null;
  if (result.outcome === 'accepted') {
    localStorage.setItem('rota88_install_dismissed', '1');
    const overlay = document.getElementById('installOverlay');
    if (overlay) overlay.classList.add('hidden');
    toast('✅ App instalado!', 'success', 2500);
  }
}

function dismissInstall() {
  localStorage.setItem('rota88_install_dismissed', '1');
  const overlay = document.getElementById('installOverlay');
  if (overlay) overlay.classList.add('hidden');
}

// ═══════════════════════════════════════════════════
// ESTADO
// ═══════════════════════════════════════════════════
const State = {
  catalog: [],
  itemsMap: {},           // ← lookup por id: { id: itemObj }
  cart: [],
  favorite: null,
  currentCategory: 'all',
  searchQuery: '',
  lastOrderData: null,
  apiStatus: 'connecting',
  previousScreen: 'homeScreen',
};

// ═══════════════════════════════════════════════════
// PERSISTÊNCIA
// ═══════════════════════════════════════════════════
const Storage = {
  load() {
    try {
      State.cart     = JSON.parse(localStorage.getItem('rota88_cart')     || '[]');
      State.favorite = JSON.parse(localStorage.getItem('rota88_favorite') || 'null');
    } catch {
      State.cart = []; State.favorite = null;
    }
  },
  saveCart()          { localStorage.setItem('rota88_cart',     JSON.stringify(State.cart));     },
  saveFavorite(fav)   { State.favorite = fav; localStorage.setItem('rota88_favorite', JSON.stringify(fav)); },
};

// ═══════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════
function fmtBRL(v) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v || 0);
}

function esc(s) {
  if (!s) return '';
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

let _toastTimer = null;
function toast(msg, type = '', ms = 2500) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.className = `toast ${type}`;
  if (_toastTimer) clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => { el.className = 'toast hidden'; }, ms);
}

function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  const s = document.getElementById(id);
  if (s) { s.classList.add('active'); s.scrollTop = 0; }
  window.scrollTo(0, 0);
}

function updateCartBadge() {
  const n = State.cart.reduce((s, i) => s + i.quantity, 0);
  ['cartCount','cartCount2'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    if (n > 0) { el.textContent = n > 99 ? '99+' : n; el.classList.remove('hidden'); }
    else el.classList.add('hidden');
  });
}

// ═══════════════════════════════════════════════════
// API CLIENT
// ═══════════════════════════════════════════════════
const ApiClient = {
  async request(method, path, body = null) {
    const url  = `${CONFIG.backendUrl}${path}`;
    const opts = { method, headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(CONFIG.apiTimeout) };
    if (body) opts.body = JSON.stringify(body);
    const r    = await fetch(url, opts);
    const data = await r.json();
    if (!r.ok) throw new Error(data.message || `HTTP ${r.status}`);
    return data;
  },
  getStatus()        { return this.request('GET',  '/api/status'); },
  getCatalog()       { return this.request('GET',  '/api/catalog'); },
  createOrder(p)     { return this.request('POST', '/api/orders', p); },
};

// ═══════════════════════════════════════════════════
// STATUS API
// ═══════════════════════════════════════════════════
function updateApiBadge(status, text) {
  const el = document.getElementById('apiStatusBadge');
  if (!el) return;
  el.className = `api-badge ${status}`;
  const dot = el.querySelector('.badge-text');
  if (dot) dot.textContent = text;
}

async function checkApiStatus() {
  try {
    const d = await ApiClient.getStatus();
    State.apiStatus = d.configured ? 'online' : 'demo';
    updateApiBadge(State.apiStatus, d.configured ? '✅ Saipos Conectado' : '⚠️ Modo Demo');
  } catch {
    State.apiStatus = 'offline';
    updateApiBadge('offline', '🔴 Sem servidor');
  }
}

// ═══════════════════════════════════════════════════
// CARDÁPIO — CARREGAR
// ═══════════════════════════════════════════════════
async function loadCatalog() {
  const menuEl = document.getElementById('menuItems');
  menuEl.innerHTML = `<div class="loading-state"><div class="spinner"></div><p>Carregando cardápio...</p></div>`;

  let categories = null;

  // 1. Tenta via backend (Saipos ou local via server)
  try {
    const data = await ApiClient.getCatalog();
    categories = data.catalog?.categories || data.catalog || null;
    if (data.source !== 'saipos') toast('📋 Cardápio local', '', 1800);
  } catch (_) { /* backend indisponível */ }

  // 2. Fallback: busca catalog.json direto (sem servidor)
  if (!categories) {
    try {
      // tenta URL relativa — funciona quando servido pelo Node ou por qualquer HTTP
      const r = await fetch('./catalog.json');
      if (r.ok) {
        const raw = await r.json();
        categories = raw.categories || [];
        toast('📋 Cardápio offline carregado', '', 1800);
      }
    } catch (_) { /* sem rede */ }
  }

  // 3. Cardápio embutido de emergência
  if (!categories || categories.length === 0) {
    categories = getEmbeddedCatalog();
    toast('📋 Cardápio padrão carregado', '', 1800);
  }

  State.catalog = categories;

  // Constrói mapa id → item para addToCart rápido e seguro
  State.itemsMap = {};
  categories.forEach(cat => {
    (cat.items || []).forEach(item => {
      State.itemsMap[item.id] = item;
    });
  });

  renderCategoryTabs();
  renderMenuItems('all');
}

// ═══════════════════════════════════════════════════
// CARDÁPIO — RENDERIZAR
// ═══════════════════════════════════════════════════
function renderCategoryTabs() {
  const tabs = document.getElementById('categoryTabs');
  if (!tabs) return;
  const all = `<button class="cat-tab active" onclick="App.filterByCategory('all', this)">Todos</button>`;
  const cats = State.catalog.map(c =>
    `<button class="cat-tab" onclick="App.filterByCategory('${esc(c.id)}', this)">${esc(c.name)}</button>`
  ).join('');
  tabs.innerHTML = all + cats;
}

function renderMenuItems(categoryId = 'all') {
  const container = document.getElementById('menuItems');
  if (!container) return;
  const q = State.searchQuery.toLowerCase();

  const cats = categoryId === 'all'
    ? State.catalog
    : State.catalog.filter(c => c.id === categoryId);

  let html = '';

  cats.forEach(cat => {
    const items = (cat.items || []).filter(item =>
      item.available !== false &&
      (!q || item.name.toLowerCase().includes(q) || (item.description||'').toLowerCase().includes(q))
    );
    if (!items.length) return;

    html += `<div class="category-group"><div class="category-title">${esc(cat.name)}</div>`;

    items.forEach(item => {
      const thumbHtml = item.image
        ? `<div class="item-thumb"><img src="${esc(item.image)}" alt="${esc(item.name)}" loading="lazy" onerror="this.parentElement.innerHTML='<div class=item-thumb-placeholder>🍽️</div>'"/></div>`
        : `<div class="item-thumb"><div class="item-thumb-placeholder">🍽️</div></div>`;

      html += `
        <div class="item-card">
          ${thumbHtml}
          <div class="item-body">
            <div class="item-info">
              <div class="item-name">${esc(item.name)}</div>
              ${item.description ? `<div class="item-desc">${esc(item.description)}</div>` : ''}
            </div>
            <div class="item-bottom">
              <div class="item-price">${fmtBRL(item.price)}</div>
              <button
                class="item-add-btn"
                data-item-id="${esc(item.id)}"
                aria-label="Adicionar ${esc(item.name)}"
              >+</button>
            </div>
          </div>
        </div>`;
    });

    html += '</div>';
  });

  if (!html) {
    container.innerHTML = `<div class="empty-state"><div style="font-size:2rem">🔍</div><p>Nenhum item encontrado</p></div>`;
  } else {
    container.innerHTML = html;
  }
}

// ─── DELEGAÇÃO DE EVENTOS para o cardápio (evita onclick inline) ───
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-item-id]');
  if (btn) {
    const itemId = btn.dataset.itemId;
    const item   = State.itemsMap[itemId];
    if (item) addToCart(item);
  }
});

// ═══════════════════════════════════════════════════
// CARRINHO
// ═══════════════════════════════════════════════════
function addToCart(item) {
  const existing = State.cart.find(i => i.id === item.id);
  if (existing) {
    existing.quantity += 1;
  } else {
    State.cart.push({ id: item.id, name: item.name, price: item.price, externalCode: item.externalCode || '', quantity: 1 });
  }
  Storage.saveCart();
  updateCartBadge();

  // Feedback visual: pisca o botão
  const btn = document.querySelector(`[data-item-id="${item.id}"]`);
  if (btn) {
    btn.textContent = '✓';
    btn.style.background = '#27ae60';
    setTimeout(() => { btn.textContent = '+'; btn.style.background = ''; }, 700);
  }

  toast(`✅ ${item.name} adicionado!`, 'success', 1600);
}

function removeFromCart(itemId) {
  State.cart = State.cart.filter(i => i.id !== itemId);
  Storage.saveCart();
  renderCart();
  updateCartBadge();
}

function updateQty(itemId, delta) {
  const item = State.cart.find(i => i.id === itemId);
  if (!item) return;
  item.quantity += delta;
  if (item.quantity <= 0) { removeFromCart(itemId); return; }
  Storage.saveCart();
  renderCart();
  updateCartBadge();
}

function getCartTotals() {
  const subtotal    = State.cart.reduce((s, i) => s + (i.price * i.quantity), 0);
  const deliveryFee = CONFIG.merchant.deliveryFee;
  return { subtotal, deliveryFee, total: subtotal + deliveryFee };
}

function renderCart() {
  const container = document.getElementById('cartItems');
  const emptyEl   = document.getElementById('cartEmpty');
  const summaryEl = document.getElementById('cartSummary');
  if (!container) return;

  if (State.cart.length === 0) {
    container.innerHTML = '';
    emptyEl?.classList.remove('hidden');
    summaryEl?.classList.add('hidden');
    return;
  }

  emptyEl?.classList.add('hidden');
  summaryEl?.classList.remove('hidden');

  container.innerHTML = State.cart.map(item => `
    <div class="cart-item">
      <div class="cart-item-info">
        <div class="cart-item-name">${esc(item.name)}</div>
        <div class="cart-item-price">${fmtBRL(item.price * item.quantity)}</div>
      </div>
      <div class="qty-controls">
        <button class="qty-btn" data-qty-id="${esc(item.id)}" data-delta="-1">−</button>
        <span class="qty-display">${item.quantity}</span>
        <button class="qty-btn" data-qty-id="${esc(item.id)}" data-delta="1">+</button>
      </div>
      <button class="remove-btn" data-remove-id="${esc(item.id)}" aria-label="Remover">🗑️</button>
    </div>`).join('');

  const { subtotal, deliveryFee, total } = getCartTotals();
  const s = id => document.getElementById(id);
  if (s('subtotalValue'))   s('subtotalValue').textContent   = fmtBRL(subtotal);
  if (s('deliveryFeeValue'))s('deliveryFeeValue').textContent= fmtBRL(deliveryFee);
  if (s('totalValue'))      s('totalValue').textContent      = fmtBRL(total);
}

// Delegação para qty e remover (sem onclick inline)
document.addEventListener('click', (e) => {
  const qtyBtn = e.target.closest('[data-qty-id]');
  if (qtyBtn) { updateQty(qtyBtn.dataset.qtyId, parseInt(qtyBtn.dataset.delta)); return; }

  const rmBtn = e.target.closest('[data-remove-id]');
  if (rmBtn) { removeFromCart(rmBtn.dataset.removeId); }
});

// ═══════════════════════════════════════════════════
// FAVORITO
// ═══════════════════════════════════════════════════
function saveFavorite() {
  if (!State.cart.length) { toast('⚠️ Carrinho vazio!', 'error'); return; }
  Storage.saveFavorite({ items: JSON.parse(JSON.stringify(State.cart)), savedAt: new Date().toISOString() });
  toast('⭐ Pedido favorito salvo!', 'gold');
  updateFavoritePreview();
}

function updateFavoritePreview() {
  const preview    = document.getElementById('favoritePreview');
  const itemsEl    = document.getElementById('favoriteItems');
  const totalEl    = document.getElementById('favoriteTotalDisplay');
  const hintEl     = document.getElementById('panicHint');
  const subtitleEl = document.getElementById('panicSubtitle');

  if (!State.favorite?.items?.length) {
    preview?.classList.add('hidden');
    if (hintEl)     hintEl.textContent     = 'Monte seu pedido favorito no carrinho e salve aqui ⚡';
    if (subtitleEl) subtitleEl.textContent = 'Toque para pedir!';
    return;
  }

  const items    = State.favorite.items;
  const subtotal = items.reduce((s, i) => s + i.price * i.quantity, 0);
  const total    = subtotal + CONFIG.merchant.deliveryFee;
  const names    = items.slice(0, 2).map(i => `${i.quantity}x ${i.name}`).join(', ');
  const extra    = items.length > 2 ? ` +${items.length - 2}` : '';

  if (itemsEl)    itemsEl.textContent    = names + extra;
  if (totalEl)    totalEl.textContent    = fmtBRL(total);
  preview?.classList.remove('hidden');
  if (subtitleEl) subtitleEl.textContent = 'Repetir pedido favorito!';
  if (hintEl)     hintEl.textContent     = 'Um clique para pedir o mesmo de sempre 🚀';
}

// ═══════════════════════════════════════════════════
// PIZZA PANIC
// ═══════════════════════════════════════════════════
function handlePanicButton() {
  if (State.favorite?.items?.length) {
    State.cart = JSON.parse(JSON.stringify(State.favorite.items));
    Storage.saveCart();
    updateCartBadge();
    toast('⚡ Pedido favorito carregado!', 'gold');
    setTimeout(() => { fillCheckoutSummary(); showScreen('checkoutScreen'); }, 600);
  } else {
    toast('🍕 Monte seu pedido primeiro!', '', 1800);
    App.goToMenu();
  }
}

// ═══════════════════════════════════════════════════
// CHECKOUT
// ═══════════════════════════════════════════════════
function fillCheckoutSummary() {
  const summaryEl  = document.getElementById('checkoutSummaryItems');
  const subtotalEl = document.getElementById('checkoutSubtotal');
  const totalEl    = document.getElementById('checkoutTotal');
  if (!summaryEl) return;

  summaryEl.innerHTML = State.cart.map(i =>
    `<div class="summary-item"><span>${i.quantity}x ${esc(i.name)}</span><span>${fmtBRL(i.price * i.quantity)}</span></div>`
  ).join('');

  const { subtotal, total } = getCartTotals();
  if (subtotalEl) subtotalEl.textContent = fmtBRL(subtotal);
  if (totalEl)    totalEl.textContent    = fmtBRL(total);
}

// troco visível só para dinheiro
document.addEventListener('change', e => {
  if (e.target.name === 'payment') {
    const cs = document.getElementById('changeSection');
    if (cs) cs.style.display = e.target.value === 'CASH' ? 'block' : 'none';
  }
});

// ═══════════════════════════════════════════════════
// ENVIAR PEDIDO → SAIPOS
// ═══════════════════════════════════════════════════
async function submitOrder(event) {
  event.preventDefault();
  if (!State.cart.length) { toast('⚠️ Carrinho vazio!', 'error'); return; }

  const g  = id => document.getElementById(id)?.value?.trim() || '';
  const { subtotal, deliveryFee, total } = getCartTotals();

  const payload = {
    customer: { name: g('customerName'), phone: g('customerPhone') },
    items: State.cart.map(i => ({
      id: i.id, externalCode: i.externalCode || i.id,
      name: i.name, quantity: i.quantity,
      unitPrice: i.price, price: i.price, totalPrice: i.price * i.quantity,
    })),
    delivery: {
      street: g('street'), number: g('number'), complement: g('complement'),
      district: g('district'), city: 'Belo Horizonte', state: 'MG',
      zipCode: g('zipCode'), reference: g('reference'),
    },
    payment: {
      method: document.querySelector('input[name="payment"]:checked')?.value || 'CASH',
      changeFor: parseFloat(document.getElementById('changeFor')?.value || 0),
    },
    total: { itemsPrice: subtotal, deliveryFee, orderAmount: total, discount: 0 },
    notes: g('orderNotes'),
    type: 'DELIVERY',
    source: 'PIZZA_PANIC_PWA',
  };

  State.lastOrderData = {
    customer: payload.customer,
    items: State.cart,
    delivery: payload.delivery,
    payment: payload.payment,
    total,
    notes: payload.notes,
  };

  // Loading
  const btn        = document.getElementById('submitOrderBtn');
  const btnText    = document.getElementById('submitBtnText');
  const btnLoading = document.getElementById('submitBtnLoading');
  if (btn)        btn.disabled               = true;
  if (btnText)    btnText.style.display      = 'none';
  if (btnLoading) btnLoading.style.display   = 'inline';

  try {
    const result = await ApiClient.createOrder(payload);

    State.cart = [];
    Storage.saveCart();
    updateCartBadge();

    const msg = result.mode === 'demo'
      ? '⚠️ Modo demo: pedido simulado. Configure as credenciais Saipos no servidor.'
      : '✅ Pedido enviado ao PDV da Saipos!';

    const msgEl = document.getElementById('successMessage');
    if (msgEl) msgEl.textContent = msg;

    const idEl = document.getElementById('orderIdDisplay');
    if (idEl) { idEl.textContent = result.orderId ? `Pedido #${result.orderId}` : ''; idEl.style.display = result.orderId ? 'block' : 'none'; }

    document.getElementById('successModal')?.classList.remove('hidden');
  } catch (err) {
    const errEl = document.getElementById('errorMessage');
    if (errEl) errEl.textContent = `${err.message}\n\nVocê pode pedir pelo WhatsApp.`;
    document.getElementById('errorModal')?.classList.remove('hidden');
  } finally {
    if (btn)        btn.disabled             = false;
    if (btnText)    btnText.style.display    = 'inline';
    if (btnLoading) btnLoading.style.display = 'none';
  }
}

// ═══════════════════════════════════════════════════
// FALLBACK WHATSAPP
// ═══════════════════════════════════════════════════
function sendWhatsApp() {
  const o = State.lastOrderData;
  if (!o) { window.open(`https://wa.me/${CONFIG.merchant.whatsapp}`, '_blank'); return; }
  let m = `🍕 *NOVO PEDIDO - ROTA 88 BARREIRO*\n\n`;
  m += `👤 *Cliente:* ${o.customer.name}\n📞 *Telefone:* ${o.customer.phone}\n\n`;
  m += `📦 *ITENS:*\n`;
  o.items.forEach(i => { m += `  • ${i.quantity}x ${i.name} — ${fmtBRL(i.price * i.quantity)}\n`; });
  m += `\n📍 *ENTREGA:*\n  ${o.delivery.street}, ${o.delivery.number}`;
  if (o.delivery.complement) m += ` - ${o.delivery.complement}`;
  m += `\n  ${o.delivery.district} - BH/MG`;
  if (o.delivery.reference) m += `\n  Ref: ${o.delivery.reference}`;
  m += `\n\n💳 *PAGAMENTO:* ${o.payment.method}`;
  if (o.payment.method === 'CASH' && o.payment.changeFor > 0) m += ` (troco p/ ${fmtBRL(o.payment.changeFor)})`;
  m += `\n\n💰 *TOTAL:* ${fmtBRL(o.total)}`;
  if (o.notes) m += `\n\n📝 *OBS:* ${o.notes}`;
  window.open(`https://wa.me/${CONFIG.merchant.whatsapp}?text=${encodeURIComponent(m)}`, '_blank');
}

// ═══════════════════════════════════════════════════
// CARDÁPIO EMBUTIDO (fallback quando não há servidor nem arquivo)
// ═══════════════════════════════════════════════════
function getEmbeddedCatalog() {
  return [
    { id:'cat-combos', name:'🔥 Combos', items:[
      {id:'combo-familia-g3',   externalCode:'C001', name:'Combo Família G3 Burguer + Fritas', description:'3 hambúrgueres artesanais + porção de fritas família', price:115.00, available:true, image:'https://anotaai.s3.us-west-2.amazonaws.com/produtos/Combo%20Fam%C3%ADlia%20%283%20Burguers%20%2B%203%20Fritas%20%2B%20Refri%291678214640660blob'},
      {id:'combo-prime-bacon',  externalCode:'C002', name:'Combo Prime Bacon',                  description:'Hambúrguer Prime Bacon + batata + bebida',            price:47.90,  available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/-1726181245075blob'},
      {id:'combo-americano',    externalCode:'C003', name:'Combo Americano',                    description:'Burguer Americano + batata + bebida',                 price:45.90,  available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/-1726181323758blob'},
      {id:'combo-rota88-melt',  externalCode:'C004', name:'Combo Rota 88 Melt + Fritas',        description:'Rota 88 Melt Burguer + porção de fritas',             price:35.90,  available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/-1726181303812blob'},
      {id:'combo-blue-cheese',  externalCode:'C005', name:'Combo Rota 88 Blue Cheese + Fritas', description:'Blue Cheese Burguer + porção de fritas',              price:35.90,  available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/-1726181271721blob'},
    ]},
    { id:'cat-burgers', name:'🍔 Hambúrgueres Artesanais', items:[
      {id:'burguer-blue-cheese',externalCode:'B001', name:'Burguer Rota 88 Blue Cheese',  description:'Blend artesanal, queijo blue cheese, alface, tomate',      price:39.90, available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/-1726181552397blob'},
      {id:'prime-bacon',        externalCode:'B002', name:'Prime Bacon',                  description:'Blend premium com bacon crocante e queijo cheddar',         price:36.90, available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/-1726181543960blob'},
      {id:'burguer-americano',  externalCode:'B003', name:'Burger Americano',             description:'Smash burger estilo americano com cheddar derretido',       price:36.90, available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/-1726181538338blob'},
      {id:'rota88-melt',        externalCode:'B004', name:'Rota 88 Melt',                 description:'Blend especial com queijo melt e molho da casa',            price:33.90, available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/-1726181527640blob'},
      {id:'onion-bacon',        externalCode:'B005', name:'Rota 88 Onion Bacon',          description:'Blend com cebola caramelizada e bacon crocante',            price:36.90, available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/-1726181578672blob'},
      {id:'da-canastra',        externalCode:'B006', name:'Da Canastra',                  description:'Blend com queijo Canastra artesanal de Minas',              price:36.90, available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/-1726181534146blob'},
      {id:'rota88-kids',        externalCode:'B007', name:'Rota 88 Kids',                 description:'Mini hambúrguer especial para os pequenos',                 price:24.90, available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/-1726181613667blob'},
    ]},
    { id:'cat-pizzas', name:'🍕 Pizzas', items:[
      {id:'pizza-gigante-calabresa',externalCode:'P001', name:'Calabresa Gigante (8 Fatias)', description:'Pizza gigante de calabresa com cebola e azeitona',      price:57.90, available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/6408d0e00295da74f7a8f44f/6408d0e00295da0de9a8f49d-1690825927009blob'},
      {id:'pizza-gigante',          externalCode:'P002', name:'Pizza Gigante (8 Fatias)',     description:'Pizza gigante 35cm, escolha seu sabor',                 price:66.90, available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/6408d0e00295da1326a8f456/6408d0e00295da10b8a8f4a1-1690826012996blob'},
      {id:'pizza-pequena',          externalCode:'P003', name:'Pizza Pequena (4 Fatias)',     description:'Pizza individual 25cm, escolha seu sabor',              price:49.90, available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/6408d0e00295da1326a8f456/6408d0e00295da4a7ea8f4a4-1690826038801blob'},
      {id:'pizza-grande',           externalCode:'P004', name:'Pizza Grande (6 Fatias)',      description:'Pizza 30cm, escolha seu sabor',                         price:55.90, available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/6408d0e00295da1326a8f456/6408d0e00295da6472a8f4a2-1690825988331blob'},
      {id:'pizza-imperial',         externalCode:'P005', name:'Imperial',                     description:'Pizza exclusiva com ingredientes premium da casa',       price:89.90, available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/6408d0e00295da5f5aa8f461/6408d0e00295da95eaa8f4a7-1690826076274blob'},
      {id:'pizza-pepperoni',        externalCode:'P006', name:'Pepperoni',                    description:'Pizza especial recheada de pepperoni selecionado',       price:89.90, available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/6408d0e00295da5f5aa8f461/6408d0e00295da1c58a8f4a3-1690826090459blob'},
      {id:'pizza-sertaneja',        externalCode:'P007', name:'Sertaneja (Carne Sol)',         description:'Pizza com carne de sol, queijo coalho e cebola',        price:89.90, available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/6408d0e00295da5f5aa8f461/6408d0e00295dadd5ea8f4a6-1690826101831blob'},
    ]},
    { id:'cat-ofertas', name:'⚡ Ofertas', items:[
      {id:'oferta-gigante-coca',    externalCode:'O001', name:'Pizza Gigante + Coca 2L',             description:'Pizza gigante 8 fatias + Coca-Cola 2 litros',           price:83.90,  available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/6408d0e00295da3c1fa8f469/6408d0e00295da0bf9a8f4a9-1690826176915blob'},
      {id:'oferta-combo-galera',    externalCode:'O002', name:'Combo Galera (2 Pizzas Grandes)',     description:'Duas pizzas grandes de 6 fatias cada',                  price:189.00, available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/6408d0e00295da3c1fa8f469/6408d0e00295da53afa8f4a8-1690826123021blob'},
      {id:'oferta-festa-casa',      externalCode:'O003', name:'Festa Em Casa (Pague 2 Leve 3)',      description:'3 pizzas de 8 fatias 35cm pelo preço de 2',             price:153.80, available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/6408d0e00295da3c1fa8f469/6408d0e00295dad0cca8f4ad-1690826158463blob'},
      {id:'oferta-gigante-catupiry',externalCode:'O004', name:'Pizza Gigante + Borda de Catupiry',   description:'Pizza gigante 8 fatias com borda recheada de catupiry', price:82.90,  available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/6408d0e00295da3c1fa8f469/6408d0e00295da3729a8f4ab-1690826223777blob'},
      {id:'oferta-grande-guarana',  externalCode:'O005', name:'Pizza Grande + Guaraná Antarctica 2L',description:'Pizza grande 6 fatias + Guaraná Antarctica 2 litros',   price:79.90,  available:true, image:'https://client-assets.anota.ai/produtos/5f05e41d0437bf002290567c/6408d0e00295da74f7a8f44f/6408d0e00295dac749a8f49e-1690825786832blob'},
    ]},
    { id:'cat-bebidas', name:'🥤 Bebidas', items:[
      {id:'refri-600ml',externalCode:'D001', name:'Refrigerante 600ml',     description:'Coca-Cola, Guaraná, Sprite',     price:8.00, available:true, image:'https://legacy-assets.anota.ai/produtos/1675969348779a40adfcd-2d48-4178-8d0f-41c5e2f59616'},
      {id:'refri-lata', externalCode:'D002', name:'Refrigerante Lata 350ml',description:'Coca-Cola, Guaraná, Sprite',     price:6.00, available:true, image:'https://legacy-assets.anota.ai/produtos/1675969346435965c7a1b-1e39-4add-a41f-b04845a73dc3'},
      {id:'agua',       externalCode:'D003', name:'Água Mineral 500ml',     description:'Água mineral sem gás gelada',    price:4.00, available:true, image:''},
      {id:'suco',       externalCode:'D004', name:'Suco Natural',           description:'Laranja, limão ou maracujá',     price:9.00, available:true, image:''},
    ]},
  ];
}

// ═══════════════════════════════════════════════════
// APP — INTERFACE PÚBLICA
// ═══════════════════════════════════════════════════
const App = {
  goHome()        { updateFavoritePreview(); showScreen('homeScreen'); },
  goToMenu()      { State.previousScreen = document.querySelector('.screen.active')?.id || 'homeScreen'; showScreen('menuScreen'); loadCatalog(); },
  goToCart()      { State.previousScreen = document.querySelector('.screen.active')?.id || 'homeScreen'; renderCart(); showScreen('cartScreen'); },
  goBack()        { const p = State.previousScreen || 'homeScreen'; if (p === 'cartScreen') { renderCart(); showScreen('cartScreen'); } else showScreen(p); },
  goToCheckout()  {
    if (!State.cart.length) { toast('⚠️ Carrinho vazio!', 'error'); return; }
    const { total } = getCartTotals();
    if (total < CONFIG.merchant.minOrder) { toast(`⚠️ Mínimo: ${fmtBRL(CONFIG.merchant.minOrder)}`, 'error'); return; }
    State.previousScreen = 'cartScreen';
    fillCheckoutSummary();
    showScreen('checkoutScreen');
  },

  filterByCategory(id, btn) {
    State.currentCategory = id;
    document.querySelectorAll('.cat-tab').forEach(t => t.classList.remove('active'));
    if (btn) btn.classList.add('active');
    renderMenuItems(id);
  },
  filterMenu(q)   { State.searchQuery = q; renderMenuItems(State.currentCategory); },

  addToCart(item) { addToCart(item); },
  clearCart()     { State.cart = []; Storage.saveCart(); renderCart(); updateCartBadge(); toast('🗑️ Carrinho limpo','',1500); },
  saveFavorite()  { saveFavorite(); },
  handlePanicButton() { handlePanicButton(); },

  submitOrder(e)  { submitOrder(e); },

  closeModal()    { document.getElementById('successModal')?.classList.add('hidden'); showScreen('homeScreen'); updateFavoritePreview(); },
  closeErrorModal(){ document.getElementById('errorModal')?.classList.add('hidden'); },
  sendWhatsApp()  { sendWhatsApp(); },

  // PWA Install
  installPWA()     { triggerNativeInstall(); },
  dismissInstall() { dismissInstall(); },
};

// ═══════════════════════════════════════════════════
// INIT
// ═══════════════════════════════════════════════════
document.addEventListener('DOMContentLoaded', () => {
  Storage.load();
  updateCartBadge();
  updateFavoritePreview();
  checkApiStatus();
  setInterval(checkApiStatus, 30000);

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  // Show install prompt on first visit (after short delay for page to load)
  setTimeout(() => {
    if (shouldShowInstallPrompt()) showInstallOverlay();
  }, 1200);

  console.log('🍕 Rota 88 PWA v5.1 | backend:', CONFIG.backendUrl);
});
