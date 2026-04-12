/**
 * ROTA 88 - BARREIRO
 * Backend Node.js - Proxy para API Saipos (Open Delivery)
 * 
 * Este servidor age como proxy entre o PWA e a API da Saipos,
 * protegendo as credenciais secretas no servidor.
 */

const express = require('express');
const cors = require('cors');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

// ═══════════════════════════════════════
// GOOGLE SHEETS - Configuração
// ═══════════════════════════════════════
const GOOGLE_SHEETS_WEBHOOK_URL = process.env.GOOGLE_SHEETS_WEBHOOK_URL || '';

function loadLocalCatalog() {
  const raw = fs.readFileSync(path.join(__dirname, 'catalog.json'), 'utf-8');
  return JSON.parse(raw);
}

const app = express();
const PORT = process.env.PORT || 3000;

// ═══════════════════════════════════════
// CONFIGURAÇÕES
// ═══════════════════════════════════════
const SAIPOS_CONFIG = {
  // Modo: 'homolog' para testes, 'production' para produção
  mode: process.env.SAIPOS_MODE || 'homolog',
  
  // Endpoints da Saipos Order API
  homologBaseUrl: 'https://homolog-order-api.saipos.com',
  productionBaseUrl: 'https://order-api.saipos.com',

  // Open Delivery (Abrasel)
  openDeliveryBaseUrl: 'https://api.opendelivery.com.br',

  // Credenciais (configurar no .env)
  idPartner: process.env.SAIPOS_ID_PARTNER || '',
  secret: process.env.SAIPOS_SECRET || '',
  merchantId: process.env.SAIPOS_MERCHANT_ID || '',
};

// Seleciona o baseUrl conforme o modo
SAIPOS_CONFIG.baseUrl = SAIPOS_CONFIG.mode === 'production'
  ? SAIPOS_CONFIG.productionBaseUrl
  : SAIPOS_CONFIG.homologBaseUrl;

// Cache de token (evita re-autenticar a cada pedido)
let tokenCache = {
  token: null,
  expiresAt: null,
};

// ═══════════════════════════════════════
// MIDDLEWARES
// ═══════════════════════════════════════
app.use(cors({
  origin: '*', // Em produção, restringir para o domínio do PWA
  methods: ['GET', 'POST', 'PUT', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));
app.use(express.json());
app.use(express.static('public')); // Serve os arquivos do PWA

// Log de requisições
app.use((req, res, next) => {
  const timestamp = new Date().toISOString();
  console.log(`[${timestamp}] ${req.method} ${req.path}`);
  next();
});

// ═══════════════════════════════════════
// FUNÇÃO: Obter Token Saipos
// ═══════════════════════════════════════
async function getSaiposToken() {
  // Verifica se o token ainda é válido (margem de 5 min)
  if (tokenCache.token && tokenCache.expiresAt > Date.now() + 300000) {
    return tokenCache.token;
  }

  if (!SAIPOS_CONFIG.idPartner || !SAIPOS_CONFIG.secret) {
    throw new Error('Credenciais da Saipos não configuradas. Verifique o arquivo .env');
  }

  try {
    console.log(`[Auth] Autenticando na Saipos API (${SAIPOS_CONFIG.mode})...`);
    
    const response = await axios.post(`${SAIPOS_CONFIG.baseUrl}/auth`, {
      idPartner: SAIPOS_CONFIG.idPartner,
      secret: SAIPOS_CONFIG.secret,
    }, {
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      timeout: 10000,
    });

    const { token, expiresIn } = response.data;
    
    // Armazena token em cache
    tokenCache.token = token;
    tokenCache.expiresAt = Date.now() + (expiresIn * 1000 || 3600000); // default 1h
    
    console.log('[Auth] ✅ Token obtido com sucesso');
    return token;
  } catch (error) {
    console.error('[Auth] ❌ Erro ao autenticar:', error.response?.data || error.message);
    throw new Error(`Erro ao autenticar na Saipos: ${error.response?.data?.message || error.message}`);
  }
}

// ═══════════════════════════════════════
// ROTAS - STATUS
// ═══════════════════════════════════════
app.get('/api/status', (req, res) => {
  const configured = !!(SAIPOS_CONFIG.idPartner && SAIPOS_CONFIG.secret);
  res.json({
    status: 'online',
    mode: SAIPOS_CONFIG.mode,
    configured,
    merchantId: SAIPOS_CONFIG.merchantId || null,
    version: '1.0.0',
    message: configured 
      ? '✅ API Saipos configurada' 
      : '⚠️ Configure SAIPOS_ID_PARTNER e SAIPOS_SECRET no .env',
  });
});

// ═══════════════════════════════════════
// ROTAS - AUTENTICAÇÃO (teste)
// ═══════════════════════════════════════
app.post('/api/auth/test', async (req, res) => {
  try {
    const token = await getSaiposToken();
    res.json({
      success: true,
      message: '✅ Autenticação bem-sucedida!',
      tokenPreview: token ? `${token.substring(0, 20)}...` : null,
    });
  } catch (error) {
    res.status(401).json({
      success: false,
      message: error.message,
    });
  }
});

// ═══════════════════════════════════════
// ROTAS - CARDÁPIO (Open Delivery)
// ═══════════════════════════════════════
app.get('/api/catalog', async (req, res) => {
  try {
    // Se não tiver merchantId configurado, retorna cardápio local
    if (!SAIPOS_CONFIG.merchantId) {
      const localCatalog = loadLocalCatalog();
      return res.json({
        source: 'local',
        message: 'Cardápio local (configure SAIPOS_MERCHANT_ID para buscar da API)',
        catalog: localCatalog,
      });
    }

    const token = await getSaiposToken();

    // Tenta buscar cardápio via Open Delivery
    const response = await axios.get(
      `${SAIPOS_CONFIG.baseUrl}/merchants/${SAIPOS_CONFIG.merchantId}/catalog`,
      {
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/json',
        },
        timeout: 15000,
      }
    );

    res.json({
      source: 'saipos',
      catalog: response.data,
    });
  } catch (error) {
    console.error('[Catalog] Erro:', error.message);
    
    // Fallback para cardápio local
    try {
      const localCatalog = loadLocalCatalog();
      res.json({
        source: 'local_fallback',
        message: 'Usando cardápio local (erro ao buscar da API)',
        error: error.message,
        catalog: localCatalog,
      });
    } catch (e) {
      res.status(500).json({
        success: false,
        message: 'Erro ao carregar cardápio',
        error: error.message,
      });
    }
  }
});

// ═══════════════════════════════════════
// ROTAS - CRIAR PEDIDO (Saipos Order API)
// ═══════════════════════════════════════
app.post('/api/orders', async (req, res) => {
  try {
    const orderData = req.body;

    // Validação básica
    if (!orderData.items || !Array.isArray(orderData.items) || orderData.items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'O pedido deve ter pelo menos 1 item',
      });
    }

    if (!orderData.customer || !orderData.customer.name) {
      return res.status(400).json({
        success: false,
        message: 'Dados do cliente são obrigatórios',
      });
    }

    // Se não tiver credenciais configuradas, retorna simulação
    if (!SAIPOS_CONFIG.idPartner || !SAIPOS_CONFIG.secret) {
      console.log('[Order] ⚠️ Modo demonstração (sem credenciais Saipos)');
      const mockOrderId = `MOCK-${Date.now()}`;
      const demoPayload = buildSaiposPayload(orderData);

      // Salva no Google Sheets (não bloqueia a resposta)
      appendOrderToGoogleSheets(demoPayload, mockOrderId, 'demo').catch(() => {});

      return res.json({
        success: true,
        mode: 'demo',
        message: '⚠️ Pedido simulado (configure as credenciais Saipos no .env para envio real)',
        orderId: mockOrderId,
        order: demoPayload,
      });
    }

    // Obtém token
    const token = await getSaiposToken();

    // Monta payload no formato Saipos Order API
    const saiposPayload = buildSaiposPayload(orderData);
    
    console.log('[Order] Enviando pedido para Saipos:', JSON.stringify(saiposPayload, null, 2));

    // Envia pedido para a Saipos
    const response = await axios.post(
      `${SAIPOS_CONFIG.baseUrl}/orders`,
      saiposPayload,
      {
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        timeout: 15000,
      }
    );

    console.log('[Order] ✅ Pedido criado:', response.data);

    const createdOrderId = response.data.id || response.data.orderId;

    // Salva no Google Sheets (não bloqueia a resposta)
    appendOrderToGoogleSheets(saiposPayload, createdOrderId, SAIPOS_CONFIG.mode).catch(() => {});

    res.json({
      success: true,
      mode: SAIPOS_CONFIG.mode,
      message: '✅ Pedido enviado para a Saipos com sucesso!',
      orderId: createdOrderId,
      data: response.data,
    });

  } catch (error) {
    console.error('[Order] ❌ Erro ao criar pedido:', error.response?.data || error.message);
    
    res.status(500).json({
      success: false,
      message: `Erro ao enviar pedido: ${error.response?.data?.message || error.message}`,
      details: error.response?.data || null,
    });
  }
});

// ═══════════════════════════════════════
// FUNÇÃO: Montar Payload Saipos
// ═══════════════════════════════════════
function buildSaiposPayload(orderData) {
  const { items, customer, delivery, payment, notes, total } = orderData;

  // Mapeia itens para o formato Saipos
  const saiposItems = items.map(item => ({
    integration_code: item.id || String(item.externalCode || '0'),
    desc_item: item.name,
    quantity: item.quantity,
    unit_price: parseFloat(item.unitPrice || item.price || 0),
    notes: item.specialInstructions || item.notes || '',
    choice_items: (item.options || []).map(opt => ({
      integration_code: opt.id || '0',
      desc_item: opt.name,
      quantity: opt.quantity || 1,
      unit_price: parseFloat(opt.unitPrice || opt.price || 0),
    })),
  }));

  // Monta pedido completo
  return {
    // Dados do cliente
    client_name: customer.name,
    client_phone: customer.phone || '',
    client_document: customer.document || '',
    
    // Endereço de entrega
    delivery_address: delivery ? {
      street: delivery.street || '',
      number: delivery.number || '',
      complement: delivery.complement || '',
      district: delivery.district || '',
      city: delivery.city || 'Belo Horizonte',
      state: delivery.state || 'MG',
      zip_code: delivery.zipCode || '',
      reference: delivery.reference || '',
    } : null,

    // Tipo de entrega
    order_type: delivery ? 'DELIVERY' : 'TAKEOUT',

    // Itens do pedido
    items: saiposItems,

    // Forma de pagamento
    payment_method: payment?.method || 'CASH',
    payment_value: parseFloat(total?.orderAmount || 0),
    change_for: payment?.changeFor || 0,

    // Totais
    subtotal: parseFloat(total?.itemsPrice || 0),
    delivery_fee: parseFloat(total?.deliveryFee || 5.00),
    total: parseFloat(total?.orderAmount || 0),
    discount: parseFloat(total?.discount || 0),

    // Observações
    notes: notes || '',

    // Metadados
    source: 'PIZZA_PANIC_PWA',
    created_at: new Date().toISOString(),
  };
}

// ═══════════════════════════════════════
// ROTAS - STATUS DO PEDIDO
// ═══════════════════════════════════════
app.get('/api/orders/:orderId', async (req, res) => {
  const { orderId } = req.params;
  
  try {
    const token = await getSaiposToken();
    
    const response = await axios.get(
      `${SAIPOS_CONFIG.baseUrl}/orders/${orderId}`,
      {
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/json',
        },
        timeout: 10000,
      }
    );

    res.json({
      success: true,
      order: response.data,
    });
  } catch (error) {
    res.status(404).json({
      success: false,
      message: `Pedido não encontrado: ${error.message}`,
    });
  }
});

// ═══════════════════════════════════════
// ROTAS - OPEN DELIVERY (padrão Abrasel)
// ═══════════════════════════════════════

// Endpoint compatível com padrão Open Delivery v1.x
app.post('/api/opendelivery/orders', async (req, res) => {
  try {
    const openDeliveryOrder = req.body;
    
    // Converte formato Open Delivery para formato Saipos
    const convertedOrder = convertOpenDeliveryToSaipos(openDeliveryOrder);
    
    // Redireciona para o endpoint de pedidos Saipos
    req.body = convertedOrder;
    
    // Se não tiver credenciais, retorna simulação
    if (!SAIPOS_CONFIG.idPartner || !SAIPOS_CONFIG.secret) {
      return res.json({
        success: true,
        mode: 'demo',
        orderId: `OD-${Date.now()}`,
        message: 'Pedido Open Delivery simulado',
        convertedPayload: convertedOrder,
      });
    }

    const token = await getSaiposToken();
    const response = await axios.post(
      `${SAIPOS_CONFIG.baseUrl}/orders`,
      convertedOrder,
      {
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        timeout: 15000,
      }
    );

    res.json({
      success: true,
      orderId: response.data.id,
      data: response.data,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

// ═══════════════════════════════════════
// FUNÇÃO: Converter Open Delivery → Saipos
// ═══════════════════════════════════════
function convertOpenDeliveryToSaipos(odOrder) {
  const items = (odOrder.items || []).map(item => ({
    integration_code: item.externalCode || item.id || '0',
    desc_item: item.name,
    quantity: item.quantity,
    unit_price: item.unitPrice?.value || 0,
    notes: item.specialInstructions || '',
    choice_items: (item.options || []).map(opt => ({
      integration_code: opt.externalCode || opt.id || '0',
      desc_item: opt.name,
      quantity: opt.quantity || 1,
      unit_price: opt.unitPrice?.value || 0,
    })),
  }));

  return {
    client_name: odOrder.customer?.name || '',
    client_phone: odOrder.customer?.phone?.number || '',
    delivery_address: odOrder.delivery?.deliveryAddress ? {
      street: odOrder.delivery.deliveryAddress.street,
      number: odOrder.delivery.deliveryAddress.number,
      complement: odOrder.delivery.deliveryAddress.complement || '',
      district: odOrder.delivery.deliveryAddress.district || '',
      city: odOrder.delivery.deliveryAddress.city || 'Belo Horizonte',
      state: 'MG',
      zip_code: odOrder.delivery.deliveryAddress.postalCode || '',
    } : null,
    order_type: odOrder.type || 'DELIVERY',
    items,
    payment_method: odOrder.payments?.methods?.[0]?.method || 'CASH',
    payment_value: odOrder.total?.orderAmount?.value || 0,
    subtotal: odOrder.total?.itemsPrice?.value || 0,
    delivery_fee: odOrder.total?.otherFees?.value || 5.00,
    total: odOrder.total?.orderAmount?.value || 0,
    notes: odOrder.extraInfo || '',
    source: 'OPEN_DELIVERY_PWA',
  };
}

// ═══════════════════════════════════════
// GOOGLE SHEETS - Salvar Registro de Pedido
// ═══════════════════════════════════════
async function appendOrderToGoogleSheets(orderData, orderId, mode) {
  if (!GOOGLE_SHEETS_WEBHOOK_URL) {
    console.log('[Sheets] ⚠️ GOOGLE_SHEETS_WEBHOOK_URL não configurada - registro não salvo');
    return;
  }

  try {
    const items = (orderData.items || []).map(i =>
      `${i.quantity}x ${i.desc_item || i.name || ''}`
    ).join(', ');

    const address = orderData.delivery_address
      ? `${orderData.delivery_address.street}, ${orderData.delivery_address.number} - ${orderData.delivery_address.district}, ${orderData.delivery_address.city}/${orderData.delivery_address.state}`
      : '';

    const row = {
      timestamp: new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }),
      orderId: orderId || '',
      customerName: orderData.client_name || '',
      customerPhone: orderData.client_phone || '',
      items: items,
      address: address,
      paymentMethod: orderData.payment_method || '',
      subtotal: orderData.subtotal || 0,
      deliveryFee: orderData.delivery_fee || 0,
      total: orderData.total || 0,
      notes: orderData.notes || '',
      source: orderData.source || 'PIZZA_PANIC_PWA',
      mode: mode || 'unknown',
    };

    await axios.post(GOOGLE_SHEETS_WEBHOOK_URL, row, {
      headers: { 'Content-Type': 'application/json' },
      timeout: 10000,
    });

    console.log('[Sheets] ✅ Registro do pedido salvo no Google Sheets');
  } catch (error) {
    console.error('[Sheets] ❌ Erro ao salvar no Google Sheets:', error.message);
  }
}

// ═══════════════════════════════════════
// ROTA PRINCIPAL - Serve o PWA
// ═══════════════════════════════════════
app.get('/', (req, res) => {
  res.sendFile(__dirname + '/public/index.html');
});

// Fallback para SPA
app.get('*', (req, res) => {
  if (!req.path.startsWith('/api/')) {
    res.sendFile(__dirname + '/public/index.html');
  }
});

// ═══════════════════════════════════════
// INICIAR SERVIDOR
// ═══════════════════════════════════════
app.listen(PORT, () => {
  console.log('\n🍕 ═══════════════════════════════════════════');
  console.log('   ROTA 88 BARREIRO - SERVIDOR INICIADO');
  console.log('═══════════════════════════════════════════════');
  console.log(`\n🚀 Servidor rodando em: http://localhost:${PORT}`);
  console.log(`📋 Modo Saipos: ${SAIPOS_CONFIG.mode}`);
  console.log(`🔑 Credenciais: ${SAIPOS_CONFIG.idPartner ? '✅ Configuradas' : '⚠️ NÃO configuradas'}`);
  console.log(`🏪 Merchant ID: ${SAIPOS_CONFIG.merchantId || 'Não informado'}`);
  console.log(`📊 Google Sheets: ${GOOGLE_SHEETS_WEBHOOK_URL ? '✅ Configurado' : '⚠️ NÃO configurado'}`);
  console.log('\n📡 Endpoints disponíveis:');
  console.log(`   GET  http://localhost:${PORT}/api/status`);
  console.log(`   POST http://localhost:${PORT}/api/auth/test`);
  console.log(`   GET  http://localhost:${PORT}/api/catalog`);
  console.log(`   POST http://localhost:${PORT}/api/orders`);
  console.log(`   POST http://localhost:${PORT}/api/opendelivery/orders`);
  console.log('\n════════════════════════════════════════════════\n');
});

module.exports = app;
