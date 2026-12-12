// Prueba del archivo AntiDuplicados.gs con simulación de Google Apps Script.
'use strict';
const fs = require('fs');
const vm = require('vm');
const assert = require('node:assert/strict');

const GS = process.argv[2];
const HEADER = ['FECHA','HORA','CLIENTE','PREFIX','FOLIO_VALE','CODIGO_AUTZ','TIPO_DOCUMENTO','TICKET_EGAS','CHOFER','PLACAS','PRODUCTO','CANTIDAD','MONTO','PRECIO_UNIT','ODOMETRO','AGENTE','ISLA','ID_REGISTRO','ORIGEN','TIMESTAMP_MS'];

function crearEntorno(opts = {}) {
  const libros = {};           // sheetId -> { hojas: {nombre: sheet} }
  const estado = { lockHeld: 0, originalCalls: 0, flushes: 0, lockFail: !!opts.lockFail, abrirFalla: opts.abrirFalla || null, originalThrows: false };

  function crearHoja(filas) {
    const h = {
      filas,
      getLastRow: () => h.filas.length,
      getLastColumn: () => (h.filas[0] || []).length,
      getRange: (r, c, nr, nc) => ({
        getValues: () => h.filas.slice(r - 1, r - 1 + nr).map(f => f.slice(c - 1, c - 1 + (nc || 1))),
        createTextFinder: (txt) => {
          const tf = { entera: false, caso: false,
            matchEntireCell(v) { tf.entera = v; return tf; },
            matchCase(v) { tf.caso = v; return tf; },
            findNext() {
              for (let i = r - 1; i < r - 1 + nr && i < h.filas.length; i++) {
                const v = String(h.filas[i][c - 1] ?? '');
                const a = tf.caso ? v : v.toLowerCase(), b = tf.caso ? txt : txt.toLowerCase();
                if (tf.entera ? a === b : a.includes(b)) return { fila: i + 1 };
              }
              return null;
            } };
          return tf;
        }
      }),
      getDataRange: () => ({ getValues: () => h.filas.map(f => f.slice()) }),
      appendRow: (arr) => { h.filas.push(arr.slice()); },
      deleteRow: (n) => { h.filas.splice(n - 1, 1); }
    };
    return h;
  }

  function libro(id) {
    if (!libros[id]) libros[id] = { hojas: { 'Despachos_SGM_APP': crearHoja([HEADER.slice()]) } };
    return libros[id];
  }

  const ctx = {
    console: { log() {}, warn() {}, error() {} },
    JSON, Object, String, Date,
    LockService: { getScriptLock: () => ({
      waitLock: () => { if (estado.lockFail) throw new Error('timeout'); estado.lockHeld++; },
      releaseLock: () => { if (estado.lockHeld > 0) estado.lockHeld--; }
    }) },
    SpreadsheetApp: {
      openById: (id) => {
        if (estado.abrirFalla && id === estado.abrirFalla) throw new Error('sin permiso');
        const L = libro(id);
        return {
          getSheetByName: (n) => L.hojas[n] || null,
          insertSheet: (n) => (L.hojas[n] = crearHoja([]))
        };
      },
      flush: () => { estado.flushes++; }
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ texto: t, setMimeType() { return this; } }) }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(GS, 'utf8'), ctx);

  // Imita al doPost actual del usuario: escribe por títulos en la hoja del cliente.
  ctx.doPostOriginal_ = function (e) {
    estado.originalCalls++;
    let p; try { p = JSON.parse(e.postData.contents); } catch (_) { return { texto: '{"ok":false}', setMimeType() { return this; } }; }
    if (p.action === 'append') {
      const sid = ctx.SGM_CLIENTE_SHEETS[String(p.row.PREFIX).toUpperCase()];
      if (sid) {
        const h = libro(sid).hojas['Despachos_SGM_APP'];
        h.appendRow(h.filas[0].map(t => p.row[t] ?? ''));
      }
      if (estado.originalThrows) throw new Error('falló al responder después de escribir');
    }
    return { texto: JSON.stringify({ ok: true, original: p.action }), setMimeType() { return this; } };
  };

  const hoja = (prefix) => libro(ctx.SGM_CLIENTE_SHEETS[prefix]).hojas['Despachos_SGM_APP'];
  const post = (obj) => ctx.doPost({ postData: { contents: JSON.stringify(obj) } });
  return { ctx, estado, hoja, post, libro };
}

const reg = (id, prefix = 'DEH', extra = {}) => ({ action: 'append', sheet: 'BITACORA', row: Object.assign({
  FECHA: '12/12/2026', HORA: '10:15', CLIENTE: 'X', PREFIX: prefix, TICKET_EGAS: '88123', CHOFER: 'JUAN', PLACAS: 'ABC123',
  CANTIDAD: 283.53, MONTO: 7513.55, ID_REGISTRO: id, ORIGEN: 'APP', FOTO_TICKET: 'https://drive/x' + Math.random() }, extra) });

let ok = 0; const t = (nombre, fn) => { fn(); ok++; console.log('  ✓ ' + nombre); };

t('registro nuevo se escribe', () => {
  const E = crearEntorno();
  const r = E.post(reg('DES-MJ1K2ABC'));
  assert.equal(E.hoja('DEH').filas.length, 2);
  assert.equal(JSON.parse(r.texto).original, 'append');
  assert.equal(E.estado.lockHeld, 0);
  assert.equal(E.estado.flushes, 1);
});

t('reintento con el mismo ID_REGISTRO NO se escribe (aunque las fotos tengan otra URL)', () => {
  const E = crearEntorno();
  E.post(reg('DES-MJ1K2ABC'));
  const r = E.post(reg('DES-MJ1K2ABC'));
  assert.equal(E.hoja('DEH').filas.length, 2);
  assert.deepEqual(JSON.parse(r.texto), { ok: true, duplicated: true, skipped: true, id: 'DES-MJ1K2ABC' });
  assert.equal(E.estado.originalCalls, 1);
  assert.equal(E.estado.lockHeld, 0);
});

t('5 reintentos seguidos → 1 sola fila', () => {
  const E = crearEntorno();
  for (let i = 0; i < 5; i++) E.post(reg('DES-RAFAGA1'));
  assert.equal(E.hoja('DEH').filas.length, 2);
});

t('IDs distintos sí se escriben todos', () => {
  const E = crearEntorno();
  E.post(reg('DES-A1')); E.post(reg('DES-A2')); E.post(reg('DES-A3'));
  assert.equal(E.hoja('DEH').filas.length, 4);
});

t('mismo ID en OTRO cliente no se bloquea (cada cliente su hoja)', () => {
  const E = crearEntorno();
  E.post(reg('DES-Z9', 'DEH')); E.post(reg('DES-Z9', 'TGIO'));
  assert.equal(E.hoja('DEH').filas.length, 2);
  assert.equal(E.hoja('TGIO').filas.length, 2);
});

t('ID parecido pero no idéntico no se confunde (celda exacta)', () => {
  const E = crearEntorno();
  E.post(reg('DES-ABC1')); E.post(reg('DES-ABC')); E.post(reg('des-abc1'));
  assert.equal(E.hoja('DEH').filas.length, 4);
});

t('prefix en minúsculas se reconoce', () => {
  const E = crearEntorno();
  E.post(reg('DES-LOW', 'deh')); E.post(reg('DES-LOW', 'deh'));
  assert.equal(E.hoja('DEH').filas.length, 2);
});

t('uploadPhoto / saveSaldos pasan directo al script original', () => {
  const E = crearEntorno();
  const r1 = E.post({ action: 'uploadPhoto', data: 'base64...' });
  const r2 = E.post({ action: 'saveSaldos', saldos: {} });
  assert.equal(JSON.parse(r1.texto).original, 'uploadPhoto');
  assert.equal(JSON.parse(r2.texto).original, 'saveSaldos');
  assert.equal(E.estado.originalCalls, 2);
  assert.equal(E.estado.flushes, 0);
});

t('cuerpo vacío o no-JSON pasa al original sin romper', () => {
  const E = crearEntorno();
  E.ctx.doPost({ postData: { contents: 'no soy json' } });
  E.ctx.doPost({});
  assert.equal(E.estado.originalCalls, 2);
});

t('cliente desconocido o sin ID: se escribe como hoy', () => {
  const E = crearEntorno();
  E.post(reg('DES-Q1', 'NUEVOCLIENTE'));
  E.post(reg('', 'DEH')); E.post(reg('', 'DEH'));
  assert.equal(E.estado.originalCalls, 3);
});

t('si no se puede abrir la hoja para revisar, NO se pierde el despacho', () => {
  const E = crearEntorno({ abrirFalla: '1N5nIQd3zJDh-_tJidXBjD7VHJSv_7W0FhzF9WimhsOs' });
  E.estado.abrirFalla = null; E.libro('1N5nIQd3zJDh-_tJidXBjD7VHJSv_7W0FhzF9WimhsOs'); // crea la hoja
  E.estado.abrirFalla = '1N5nIQd3zJDh-_tJidXBjD7VHJSv_7W0FhzF9WimhsOs';
  // el original escribe usando su propio acceso (simulado sin falla):
  const orig = E.ctx.doPostOriginal_;
  E.ctx.doPostOriginal_ = (e) => { const f = E.estado.abrirFalla; E.estado.abrirFalla = null; try { return orig(e); } finally { E.estado.abrirFalla = f; } };
  E.post(reg('DES-F1'));
  assert.equal(E.estado.originalCalls, 1);
  assert.equal(E.estado.lockHeld, 0);
});

t('si el script original truena DESPUÉS de escribir, NO se reintenta (sin doble fila) y se suelta el candado', () => {
  const E = crearEntorno();
  E.estado.originalThrows = true;
  assert.throws(() => E.post(reg('DES-T1')));
  assert.equal(E.estado.originalCalls, 1);
  assert.equal(E.hoja('DEH').filas.length, 2);
  assert.equal(E.estado.lockHeld, 0);
  E.estado.originalThrows = false;
  E.post(reg('DES-T1')); // el reintento de la app ya no duplica
  assert.equal(E.hoja('DEH').filas.length, 2);
});

t('si el candado no se consigue, se escribe igual (no se pierde)', () => {
  const E = crearEntorno({ lockFail: true });
  E.post(reg('DES-L1'));
  assert.equal(E.estado.originalCalls, 1);
});

t('hoja sin título ID_REGISTRO usa la columna R (la que usa la app)', () => {
  const E = crearEntorno();
  const h = E.hoja('DEH'); h.filas[0] = h.filas[0].map((x, i) => i === 17 ? 'ID' : x);
  h.appendRow(HEADER.map((_, i) => i === 17 ? 'DES-COLR' : 'v'));
  const n = h.filas.length;
  E.ctx.doPostOriginal_ = () => { E.estado.originalCalls++; h.appendRow(['x']); return {}; };
  E.post(reg('DES-COLR'));
  assert.equal(h.filas.length, n);
});

t('revisarDuplicados solo reporta; limpiarDuplicados deja la 1ª, respalda y borra las repetidas', () => {
  const E = crearEntorno();
  const h = E.hoja('PORTUR');
  const fila = (id, extra) => HEADER.map(t => t === 'ID_REGISTRO' ? id : t === 'PREFIX' ? 'PORTUR' : (t === 'MONTO' ? extra : 'v'));
  h.appendRow(fila('DES-1', 100)); h.appendRow(fila('DES-2', 200)); h.appendRow(fila('DES-1', 101));
  h.appendRow(fila('DES-3', 300)); h.appendRow(fila('DES-2', 201)); h.appendRow(fila('DES-1', 102));
  const tec = E.hoja('TECNO'); tec.appendRow(fila('DES-9', 9));

  const rep = E.ctx.revisarDuplicados();
  assert.match(rep, /REVISIÓN/);
  assert.match(rep, /PORTUR: 3 fila\(s\) repetida\(s\) → filas 4, 6, 7/);
  assert.equal(h.filas.length, 7);

  const lim = E.ctx.limpiarDuplicados();
  assert.match(lim, /LIMPIEZA HECHA/);
  assert.deepEqual(h.filas.slice(1).map(f => f[17]), ['DES-1', 'DES-2', 'DES-3']);
  assert.deepEqual(h.filas.slice(1).map(f => f[12]), [100, 200, 300]); // se quedan las primeras
  const resp = E.libro(E.ctx.SGM_CLIENTE_SHEETS.PORTUR).hojas['Duplicados_eliminados'];
  assert.equal(resp.filas.length, 4); // título + 3
  assert.deepEqual(resp.filas.slice(1).map(f => f[f.length - 1]), [4, 6, 7]);
  assert.equal(tec.filas.length, 2);
  assert.match(E.ctx.revisarDuplicados(), /Sin duplicados/);
  assert.equal(E.estado.lockHeld, 0);
});

t('el mapa de clientes del .gs es idéntico al CLIENTE_SHEETS de la app', () => {
  const E = crearEntorno();
  const html = fs.readFileSync(process.argv[3], 'utf8');
  const bloque = html.slice(html.indexOf('CLIENTE_SHEETS: {'), html.indexOf('CLIENTES: {'));
  const app = {}; bloque.replace(/"([A-Z]+)":\s*\{\s*sheetId:\s*"([^"]+)"/g, (_, k, v) => (app[k] = v));
  assert.ok(Object.keys(app).length >= 26);
  assert.deepEqual(Object.assign({}, E.ctx.SGM_CLIENTE_SHEETS), app);
});

console.log('\n' + ok + ' pruebas: todas bien.');
