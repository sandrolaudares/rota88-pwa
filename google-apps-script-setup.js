/**
 * ═══════════════════════════════════════════════════════════════
 * ROTA 88 - GOOGLE APPS SCRIPT PARA REGISTRO DE PEDIDOS
 * ═══════════════════════════════════════════════════════════════
 *
 * Este script recebe os dados dos pedidos do servidor Rota 88 e
 * grava automaticamente na planilha Google Sheets.
 *
 * PLANILHA DESTINO:
 * https://docs.google.com/spreadsheets/d/1i9urWRy1gRID-_kTCAU98TonO9u6ztQUzaBYsejLv9I/edit
 *
 * ═══════════════════════════════════════════════════════════════
 * INSTRUÇÕES DE CONFIGURAÇÃO:
 * ═══════════════════════════════════════════════════════════════
 *
 * 1. Abra a planilha no Google Sheets:
 *    https://docs.google.com/spreadsheets/d/1i9urWRy1gRID-_kTCAU98TonO9u6ztQUzaBYsejLv9I/edit
 *
 * 2. Vá em: Extensões → Apps Script
 *
 * 3. Apague qualquer código existente e cole TODO o código abaixo
 *    (da linha "// === INÍCIO DO CÓDIGO ===" até "// === FIM DO CÓDIGO ===")
 *
 * 4. Clique em "Salvar" (Ctrl+S)
 *
 * 5. Clique em "Implantar" → "Nova implantação"
 *
 * 6. Configurações:
 *    - Tipo: "App da web"
 *    - Executar como: "Eu" (sua conta Google)
 *    - Quem tem acesso: "Qualquer pessoa"
 *
 * 7. Clique em "Implantar"
 *    - Se pedir permissão, autorize o acesso
 *
 * 8. Copie a URL gerada (algo como:
 *    https://script.google.com/macros/s/XXXXXXXXXXXX/exec)
 *
 * 9. No arquivo .env do servidor Rota 88, configure:
 *    GOOGLE_SHEETS_WEBHOOK_URL=https://script.google.com/macros/s/XXXXXXXXXXXX/exec
 *
 * 10. Reinicie o servidor. Pronto! Os pedidos agora serão gravados
 *     automaticamente na planilha.
 *
 * ═══════════════════════════════════════════════════════════════
 */

// === INÍCIO DO CÓDIGO (copie a partir daqui) ===

/**
 * doPost - Recebe dados de pedido via HTTP POST e grava na planilha.
 * Esta função é chamada automaticamente pelo Google Apps Script
 * quando o servidor Rota 88 envia um pedido.
 */
function doPost(e) {
  try {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
    var data = JSON.parse(e.postData.contents);

    // Cria cabeçalhos se a planilha estiver vazia
    if (sheet.getLastRow() === 0) {
      sheet.appendRow([
        'Data/Hora',
        'ID Pedido',
        'Cliente',
        'Telefone',
        'Itens',
        'Endereço',
        'Pagamento',
        'Subtotal',
        'Taxa Entrega',
        'Total',
        'Observações',
        'Origem',
        'Modo'
      ]);

      // Formata cabeçalho
      var headerRange = sheet.getRange(1, 1, 1, 13);
      headerRange.setFontWeight('bold');
      headerRange.setBackground('#F5B841');
      headerRange.setFontColor('#1a1a1a');
      sheet.setFrozenRows(1);
    }

    // Adiciona linha com dados do pedido
    sheet.appendRow([
      data.timestamp || new Date().toLocaleString('pt-BR'),
      data.orderId || '',
      data.customerName || '',
      data.customerPhone || '',
      data.items || '',
      data.address || '',
      data.paymentMethod || '',
      data.subtotal || 0,
      data.deliveryFee || 0,
      data.total || 0,
      data.notes || '',
      data.source || '',
      data.mode || ''
    ]);

    return ContentService
      .createTextOutput(JSON.stringify({ success: true, message: 'Registro salvo' }))
      .setMimeType(ContentService.MimeType.JSON);

  } catch (error) {
    return ContentService
      .createTextOutput(JSON.stringify({ success: false, error: error.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

/**
 * doGet - Endpoint de teste. Acesse a URL no navegador para
 * verificar se o script está funcionando.
 */
function doGet(e) {
  return ContentService
    .createTextOutput(JSON.stringify({
      status: 'online',
      message: 'Rota 88 - Google Sheets Webhook ativo!',
      timestamp: new Date().toLocaleString('pt-BR')
    }))
    .setMimeType(ContentService.MimeType.JSON);
}

// === FIM DO CÓDIGO (copie até aqui) ===
