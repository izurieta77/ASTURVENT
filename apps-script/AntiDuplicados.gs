/**
 * ════════════════════════════════════════════════════════════════════
 *  SGM · GUARDIA ANTI-DUPLICADOS para Despachos_SGM_APP
 * ════════════════════════════════════════════════════════════════════
 *
 *  QUÉ HACE
 *  La app SGM manda cada despacho con un ID_REGISTRO único. Si la señal
 *  del celular es mala, la app reintenta el envío y el despacho quedaba
 *  escrito DOS veces. Esta guardia revisa, antes de escribir, si ese
 *  ID_REGISTRO ya está en la hoja Despachos_SGM_APP del cliente.
 *  Si ya está, NO lo vuelve a escribir.
 *
 *  - Solo actúa en la acción "append" (registrar despacho).
 *  - uploadPhoto, saveSaldos, getSaldos y todo lo demás pasa igual que hoy.
 *  - Usa un candado (LockService) para que dos envíos que llegan al mismo
 *    tiempo no se cuelen los dos.
 *  - Si algo falla en la guardia, deja pasar el registro (nunca se pierde
 *    un despacho por culpa de la guardia).
 *
 *  INSTALACIÓN (ver apps-script/INSTRUCCIONES.md)
 *  1. En tu proyecto de Apps Script, renombra tu función
 *        function doPost(e) {
 *     a
 *        function doPostOriginal_(e) {
 *  2. Crea un archivo nuevo "AntiDuplicados" y pega TODO este código.
 *  3. Implementar → Administrar implementaciones → ✏️ → Versión: Nueva → Implementar.
 *     (Misma URL /exec; la app no cambia.)
 * ════════════════════════════════════════════════════════════════════
 */

// Pestaña donde la app escribe los despachos.
var SGM_HOJA_DESPACHOS = 'Despachos_SGM_APP';

// Cliente (PREFIX) → spreadsheet. Copia de CLIENTE_SHEETS en index.html.
// Si das de alta un cliente nuevo en la app, agrégalo también aquí.
var SGM_CLIENTE_SHEETS = {
  'TGIO':       '1xLF7C5A6p7dxlXDx7EiuQiR1MtEnwGeWRargX0tL5qE',
  'TALF':       '1gvG1BLhADJsfh1HiSrzoLGrOqcOgS-MEnLOn6NPpHb0',
  'GAJ':        '1yGDhpQtC_jIH7DbQQZd-oxwsGcS3q6hLM0OJ3lQjYQs',
  'DEH':        '1N5nIQd3zJDh-_tJidXBjD7VHJSv_7W0FhzF9WimhsOs',
  'DHAR':       '1tbtLrtW4m_uGvt7niyU6RtBzAS5vl8yYBB2mNj-YlVw',
  'RECA':       '1x1wxGCjtH7h1mFZBYZH3YC09lUrahE4W6YgwGeQKzMs',
  'MAC':        '1EblV9OeZNbv8JV72C2Ebahe9PsPsJCDy7-QU-FzCdqc',
  'ATZ':        '110sk87iQtj340XoCRM4kvJOjKPSmRdyhODxJquZkc7A',
  'SERI':       '1lyiW86RfNeJhj2cl_3v6z1aeFdTu6u8IrlWgpbnm1y4',
  'DEL':        '1J6JmQfbqptBIMxO-hgMNSRFH04vyGkrHaqr6VQ7d-34',
  'ECOM':       '19Cfn1CKmcqycV1gmByEQCeHSzE9zzn727B4uFoIhgAk',
  'LMAN':       '1p7SIxuTew9zvxsidhLNxKs3TGoPh4cCGMxtMAk1XLXQ',
  'LTOL':       '1GtblBP16gAau_rabpTJJ-hWz0c_eKG0rL5aMEmtSlHA',
  'PANF':       '1seX3vC7cMd9VGCZxhMeBS8MIlrE97l5VnNG4Zg-zBy4',
  'CEMI':       '1inNYu9wgaHla2rGa2dt0VG-YNtumx0M7WVYgiMRNBWw',
  'PORTUR':     '139uURtkXpEpiZQTD4ER6VfsWs6mw4nPFKc3Wxb6ly74',
  'TECNO':      '15X4vSljJxS9l3srhsCht4vNUPsPXMbhooPHa6v9InCo',
  'PUROSON':    '1dc67vnTRdBxjx6hnC6k0u6_58HqHU9A0iSpQV98wPXg',
  'AST':        '1avOiXQLECGG6ruy_YTAzngYvht7YZkAwzXsuNPq9NTM',
  'GZAR':       '1-130dHpLzOe1ZXU9FtOlJ8D-XmR-A1ph-LkZaVTaIzE',
  'GRUV':       '1pKBVQicx7vsc40r0D9CF48jk2DJ9QQcDyBe1jfMNHXU',
  'ISM':        '1UtgLrMwPvqMip3wTJ-n_6uOBXwhsIdvft5YfoAVJhSo',
  'ISA':        '174YYRnjF118YJtQvUoGCbAy3G2TDk0VfrQv_LsFo7O0',
  'ROG':        '1wK8cYumTqCvsYD4-esHwJbLoHxKjnNSO0GdtMxpyEQc',
  'VENETIAMOT': '1kmSyj5MJHQTcMKbvO0epfKBvYCZB_PuHjiPyY9l6Vbg',
  'TOLUT':      '101Oe1Ud9rzGWIPNoc8b_xIcbR4be4WeqOqjzDyNVlHE',
  'AMSC':       '1mrc-VBY1_kKLUcK3A052kRuVzikVGJMcN9PW72Omfbc'
};

/* ─────────────────────────── ENTRADA ─────────────────────────── */

function doPost(e) {
  var payload = sgmLeerPayload_(e);

  // Todo lo que NO es registrar despacho pasa directo, sin cambios.
  if (!payload || payload.action !== 'append' || !payload.row) {
    return doPostOriginal_(e);
  }

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);
  } catch (errLock) {
    // Sin candado no arriesgamos perder el despacho: se escribe como hoy.
    console.warn('[SGM-DUP] Sin candado, se escribe sin revisar: ' + errLock);
    return doPostOriginal_(e);
  }

  try {
    var row = payload.row;
    var id = sgmTexto_(row.ID_REGISTRO || row.id_registro || row.id);
    var prefix = sgmTexto_(row.PREFIX || row.prefix).toUpperCase();

    // La try/catch cubre SOLO la revisión. Si la revisión falla, se escribe
    // como hoy (nunca perder un despacho). La escritura va fuera, para que
    // un error al escribir jamás provoque un segundo intento aquí dentro.
    var duplicado = false;
    try {
      var hoja = id ? sgmHojaDespachos_(prefix) : null;
      duplicado = !!(hoja && sgmExisteId_(hoja, id));
    } catch (errRevision) {
      console.error('[SGM-DUP] Error al revisar, se escribe sin revisar: ' + errRevision);
    }

    if (duplicado) {
      console.log('[SGM-DUP] Duplicado bloqueado: ' + prefix + ' ' + id);
      return sgmJson_({ ok: true, duplicated: true, skipped: true, id: id });
    }

    var salida = doPostOriginal_(e);
    SpreadsheetApp.flush(); // que el siguiente envío ya vea esta fila
    return salida;
  } finally {
    lock.releaseLock();
  }
}

/* ─────────────────────────── AYUDANTES ─────────────────────────── */

function sgmLeerPayload_(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) return null;
    return JSON.parse(e.postData.contents);
  } catch (_) {
    return null;
  }
}

function sgmTexto_(v) {
  return (v === undefined || v === null) ? '' : String(v).trim();
}

function sgmJson_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function sgmHojaDespachos_(prefix) {
  var sheetId = SGM_CLIENTE_SHEETS[prefix];
  if (!sheetId) return null; // cliente desconocido: no se revisa
  return SpreadsheetApp.openById(sheetId).getSheetByName(SGM_HOJA_DESPACHOS);
}

/** Número de columna (1-based) de ID_REGISTRO, leyendo los títulos. */
function sgmColumnaId_(hoja) {
  var ultCol = hoja.getLastColumn();
  if (ultCol < 1) return 0;
  var titulos = hoja.getRange(1, 1, 1, ultCol).getValues()[0];
  var buscados = ['ID_REGISTRO', 'IDREGISTRO', 'ID REGISTRO'];
  for (var i = 0; i < titulos.length; i++) {
    var t = sgmTexto_(titulos[i]).toUpperCase();
    if (buscados.indexOf(t) !== -1) return i + 1;
  }
  return 18; // columna R, la que usa la app para confirmar
}

/** ¿Ya existe este ID_REGISTRO en la hoja? (coincidencia exacta de celda) */
function sgmExisteId_(hoja, id) {
  var ultFila = hoja.getLastRow();
  if (ultFila < 2) return false;
  var col = sgmColumnaId_(hoja);
  if (!col) return false;
  var celda = hoja.getRange(2, col, ultFila - 1, 1)
    .createTextFinder(id)
    .matchEntireCell(true)
    .matchCase(true)
    .findNext();
  return celda !== null;
}

/* ═══════════════ LIMPIEZA DE LOS DUPLICADOS QUE YA EXISTEN ═══════════════
 *
 *  1) Ejecuta  revisarDuplicados   → solo REPORTA (no borra nada).
 *     Ver resultado: Ejecuciones / Registro.
 *  2) Si estás de acuerdo, ejecuta  limpiarDuplicados.
 *     Deja la PRIMERA fila de cada ID_REGISTRO y quita las repetidas.
 *     Antes de borrar, copia cada fila quitada a la pestaña
 *     "Duplicados_eliminados" del mismo archivo (respaldo).
 * ═════════════════════════════════════════════════════════════════════ */

function revisarDuplicados() {
  return sgmProcesarDuplicados_(false);
}

function limpiarDuplicados() {
  return sgmProcesarDuplicados_(true);
}

function sgmProcesarDuplicados_(borrar) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  var resumen = [];
  try {
    Object.keys(SGM_CLIENTE_SHEETS).forEach(function (prefix) {
      var ss, hoja;
      try {
        ss = SpreadsheetApp.openById(SGM_CLIENTE_SHEETS[prefix]);
        hoja = ss.getSheetByName(SGM_HOJA_DESPACHOS);
      } catch (errAbrir) {
        resumen.push(prefix + ': no se pudo abrir (' + errAbrir + ')');
        return;
      }
      if (!hoja || hoja.getLastRow() < 2) return;

      var col = sgmColumnaId_(hoja);
      var datos = hoja.getDataRange().getValues();
      var vistos = {};
      var repetidas = []; // números de fila (1-based)
      for (var r = 1; r < datos.length; r++) {
        var id = sgmTexto_(datos[r][col - 1]);
        if (!id) continue;
        if (vistos[id]) repetidas.push(r + 1);
        else vistos[id] = r + 1;
      }
      if (!repetidas.length) return;

      resumen.push(prefix + ': ' + repetidas.length + ' fila(s) repetida(s) → filas ' + repetidas.join(', '));

      if (borrar) {
        var respaldo = ss.getSheetByName('Duplicados_eliminados') || ss.insertSheet('Duplicados_eliminados');
        if (respaldo.getLastRow() === 0) {
          respaldo.appendRow(datos[0].concat(['ELIMINADO_EL', 'FILA_ORIGINAL']));
        }
        var ahora = new Date();
        repetidas.forEach(function (fila) {
          respaldo.appendRow(datos[fila - 1].concat([ahora, fila]));
        });
        // De abajo hacia arriba para no mover los números de fila.
        repetidas.slice().sort(function (a, b) { return b - a; })
          .forEach(function (fila) { hoja.deleteRow(fila); });
      }
    });
  } finally {
    lock.releaseLock();
  }

  var texto = (borrar ? 'LIMPIEZA HECHA' : 'REVISIÓN (no se borró nada)') + '\n' +
    (resumen.length ? resumen.join('\n') : 'Sin duplicados. ✅');
  console.log(texto);
  return texto;
}
