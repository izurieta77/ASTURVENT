// Pruebas de existencias en tiempo real y de la lectura para "Pedido sugerido".
// Corre con:  node --test pruebas/   (desde super-cheap/)
//
// Google Sheets se simula en memoria, incluido el error real de Sheets al escribir
// fuera del tamaño de la pestaña, para probar el flujo completo sin tocar datos reales.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const FN = path.join(__dirname, '..', 'netlify', 'functions');
process.env.SC_STORAGE = 'sheets';
process.env.SC_SHEETS_ID = 'hoja-de-prueba';
process.env.SICAR_INGEST_TOKEN = 'token-ingesta-prueba';
process.env.AUTH_SECRET = 'secreto-de-sesion-de-prueba-123456';

const sheets = require(path.join(FN, '_sheets_store.js'));
const existencias = require(path.join(FN, '_existencias_store.js'));
const ingest = require(path.join(FN, 'sc-existencias-ingest.js'));
const datos = require(path.join(FN, 'sc-data-sheets.js'));
const pedido = require(path.join(FN, '_pedido_sicar.js'));
const { signToken } = require(path.join(FN, '_lib.js'));

/* ───────────── Google Sheets falso ───────────── */
function colNum(letras) { let n = 0; for (const ch of letras) n = n * 26 + (ch.charCodeAt(0) - 64); return n; }
function parseRango(r, tabs) {
  const [tab, ref] = decodeURIComponent(r).split('!');
  if (!tabs[tab]) throw new Error(`Unable to parse range: ${decodeURIComponent(r)}`);
  const m = /^([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$/.exec(ref);
  return { tab, c1: colNum(m[1]), r1: Number(m[2] || 1), c2: colNum(m[3] || m[1]), r2: m[4] ? Number(m[4]) : null };
}
function crearSheetsFalso() {
  const tabs = {};
  let nextId = 1;
  const llamadas = [];
  async function request(method, url, data) {
    llamadas.push(method + ' ' + url.replace(/\?.*/, ''));
    const u = new URL(url);
    const p = decodeURIComponent(u.pathname);
    if (method === 'GET' && /\/spreadsheets\/[^/]+$/.test(u.pathname)) {
      return { sheets: Object.entries(tabs).map(([title, t]) => ({ properties: { sheetId: t.id, title, gridProperties: { rowCount: t.rows, columnCount: t.cols } } })) };
    }
    if (method === 'POST' && p.endsWith(':batchUpdate')) {
      for (const rq of data.requests) {
        if (rq.addSheet) {
          const pr = rq.addSheet.properties;
          tabs[pr.title] = { id: nextId++, rows: pr.gridProperties.rowCount, cols: pr.gridProperties.columnCount, values: [] };
        } else if (rq.updateSheetProperties) {
          const t = Object.values(tabs).find((x) => x.id === rq.updateSheetProperties.properties.sheetId);
          Object.assign(t, { rows: rq.updateSheetProperties.properties.gridProperties.rowCount, cols: rq.updateSheetProperties.properties.gridProperties.columnCount });
        }
      }
      return {};
    }
    const mv = /\/values\/(.+?)(:clear)?$/.exec(u.pathname);
    if (!mv) throw new Error('ruta no simulada: ' + url);
    const R = parseRango(mv[1], tabs);
    const t = tabs[R.tab];
    if (method === 'PUT') {
      const r2 = R.r1 + data.values.length - 1;
      if (r2 > t.rows || R.c2 > t.cols) throw new Error(`Range (${R.tab}!...) exceeds grid limits. Max rows: ${t.rows}, max columns: ${t.cols}`);
      data.values.forEach((fila, i) => { t.values[R.r1 - 1 + i] = fila.slice(); });
      return {};
    }
    if (method === 'POST' && mv[2]) {
      for (let r = R.r1; r <= Math.min(R.r2 || t.values.length, t.values.length); r++) t.values[r - 1] = [];
      return {};
    }
    if (method === 'GET') {
      const hasta = R.r2 || t.values.length;
      const filas = [];
      for (let r = R.r1; r <= hasta && r <= t.values.length; r++) filas.push((t.values[r - 1] || []).slice(R.c1 - 1, R.c2));
      while (filas.length && filas[filas.length - 1].every((v) => v === '' || v === undefined)) filas.pop();
      if (u.searchParams.get('majorDimension') === 'COLUMNS') return { values: filas.length ? [filas.map((f) => f[0])] : [] };
      return { values: filas };
    }
    throw new Error('metodo no simulado');
  }
  return { tabs, request, llamadas };
}

let falso;
const original = { request: sheets.request, readAll: sheets.readAll };
function reiniciar() {
  falso = crearSheetsFalso();
  sheets.request = falso.request;
  sheets.readAll = original.readAll;
}

function post(body, token = 'token-ingesta-prueba') {
  return ingest.handler({ httpMethod: 'POST', headers: { 'x-ingest-token': token }, body: JSON.stringify(body) });
}
const art = (n, extra = {}) => ({ clave: 'CL' + n, descripcion: 'ARTICULO ' + n, existencia: n, inv_min: 1, inv_max: 10, factor: 12, precio_compra: 120, pre_compra_prom: 100, categoria: 'ABARROTES', art_id: n, ...extra });
const lote = (n) => Array.from({ length: n }, (_, i) => art(i + 1));

/* ───────────── normalización ───────────── */
test('el costo queda POR PIEZA: precioCompra entre factor (algodón del HANDOFF)', () => {
  const a = existencias.normalizarArticulo({ clave: '7501', descripcion: 'ALGODON', existencia: 47, factor: 50, precio_compra: 870.69, inv_min: 0, inv_max: 0 });
  assert.equal(a.precio_compra, 17.4138);
  assert.equal(a.factor, 50);
  assert.equal(a.existencia, 47);
});

test('sin precioCompra usa el costo promedio; factor 0 o vacío cuenta como 1', () => {
  assert.equal(existencias.normalizarArticulo({ clave: 'A', existencia: 1, factor: 0, precio_compra: 0, pre_compra_prom: 9.5 }).precio_compra, 9.5);
  assert.equal(existencias.normalizarArticulo({ clave: 'B', existencia: 1, precio_compra: 30 }).precio_compra, 30);
  assert.equal(existencias.normalizarArticulo({ clave: 'C', existencia: 1 }).precio_compra, null);
});

test('existencia negativa se conserva; sin clave ni descripción o sin existencia se descarta', () => {
  assert.equal(existencias.normalizarArticulo({ clave: 'N', existencia: -4 }).existencia, -4);
  assert.equal(existencias.normalizarArticulo({ existencia: 3 }), null);
  assert.equal(existencias.normalizarArticulo({ clave: 'X', existencia: '' }), null);
});

test('lote: quita claves repetidas (sin importar mayúsculas)', () => {
  const r = existencias.normalizarLote([art(1), { ...art(1), clave: 'cl1' }, art(2), { existencia: 1 }]);
  assert.equal(r.articulos.length, 2);
  assert.equal(r.repetidos, 1);
  assert.equal(r.descartados, 1);
});

/* ───────────── endpoint de ingesta ───────────── */
test('ingesta: rechaza token malo, método malo y almacén que no es Sheets', async () => {
  reiniciar();
  assert.equal((await post({ articulos: lote(3) }, 'otro')).statusCode, 401);
  assert.equal((await ingest.handler({ httpMethod: 'GET', headers: {} })).statusCode, 405);
  process.env.SC_STORAGE = 'bigquery';
  assert.equal((await post({ articulos: lote(3) })).statusCode, 501);
  process.env.SC_STORAGE = 'sheets';
  assert.equal(Object.keys(falso.tabs).length, 0);
});

test('ingesta: crea la pestaña, guarda la foto y la lectura la devuelve igual', async () => {
  reiniciar();
  const r = await post({ articulos: lote(5), sync_ts: '2026-12-12T20:00:00.000Z' });
  const b = JSON.parse(r.body);
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(b.guardados, 5);
  assert.equal(b.anteriores, 0);
  const foto = await existencias.leerFoto({ force: true });
  assert.equal(foto.sync_ts, '2026-12-12T20:00:00.000Z');
  assert.equal(foto.articulos.length, 5);
  assert.deepEqual(foto.articulos[2], { clave: 'CL3', descripcion: 'ARTICULO 3', existencia: 3, minimo: 1, maximo: 10, factor: 12, precio_compra: 10, departamento: 'ABARROTES', clave_alterna: '', art_id: '3' });
});

test('ingesta: 5,000 artículos agrandan la pestaña sin error de límites', async () => {
  reiniciar();
  await post({ articulos: lote(10) });
  const r = await post({ articulos: lote(5000) });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal((await existencias.leerFoto({ force: true })).articulos.length, 5000);
});

test('ingesta: una foto nueva más chica borra los renglones sobrantes (no quedan artículos viejos)', async () => {
  reiniciar();
  await post({ articulos: lote(300) });
  const r = await post({ articulos: lote(200) });
  assert.equal(r.statusCode, 200, r.body);
  const foto = await existencias.leerFoto({ force: true });
  assert.equal(foto.articulos.length, 200);
  assert.equal(foto.articulos.find((a) => a.clave === 'CL250'), undefined);
});

test('ingesta: protege contra una foto incompleta (menos de la mitad) salvo forzar', async () => {
  reiniciar();
  await post({ articulos: lote(400) });
  const r = await post({ articulos: lote(150) });
  assert.equal(r.statusCode, 409);
  assert.equal((await existencias.leerFoto({ force: true })).articulos.length, 400);
  const f = await post({ articulos: lote(150), forzar: true });
  assert.equal(f.statusCode, 200, f.body);
  assert.equal((await existencias.leerFoto({ force: true })).articulos.length, 150);
});

test('ingesta: foto vacía o inválida no borra nada', async () => {
  reiniciar();
  await post({ articulos: lote(20) });
  assert.equal((await post({ articulos: [] })).statusCode, 422);
  assert.equal((await post({ articulos: [{ existencia: 1 }] })).statusCode, 422);
  assert.equal((await post({})).statusCode, 400);
  assert.equal((await existencias.leerFoto({ force: true })).articulos.length, 20);
});

test('lectura sin pestaña todavía: foto vacía, sin error', async () => {
  reiniciar();
  const foto = await existencias.leerFoto({ force: true });
  assert.deepEqual(foto, { sync_ts: null, articulos: [] });
});

/* ───────────── armado de datos para el pedido ───────────── */
const linea = (fecha, clave, producto, cantidad, extra = {}) => ({ fecha, hora: '10:00:00', clave, producto, cantidad, linea_key: extra.linea_key || [fecha, clave, producto, cantidad, Math.random()].join('|'), activo: true, ...extra });

test('ventas de 7 y 15 días: ventanas correctas, hoy incluido', () => {
  const lineas = [
    linea('2026-12-12', 'T1', 'TEQUILA', 5),   // hoy
    linea('2026-12-06', 'T1', 'TEQUILA', 10),  // día 7 → entra en 7
    linea('2026-12-05', 'T1', 'TEQUILA', 20),  // día 8 → solo 15
    linea('2026-11-28', 'T1', 'TEQUILA', 40),  // día 15 → entra en 15
    linea('2026-11-27', 'T1', 'TEQUILA', 80),  // día 16 → fuera
  ];
  const r = pedido.armarDatosPedido({ ventasArticulos: lineas, foto: null, hoy: '2026-12-12' });
  assert.deepEqual([r.ventas[7].desde, r.ventas[7].hasta], ['2026-12-06', '2026-12-12']);
  assert.deepEqual([r.ventas[15].desde, r.ventas[15].hasta], ['2026-11-28', '2026-12-12']);
  assert.equal(r.ventas[7].articulos[0].cantidad, 15);
  assert.equal(r.ventas[15].articulos[0].cantidad, 75);
});

test('ventas: una línea repetida en la hoja cuenta una vez; inactivas no cuentan', () => {
  const lineas = [
    linea('2026-12-10', 'A', 'AGUA', 3, { linea_key: 'L1' }),
    linea('2026-12-10', 'A', 'AGUA', 3, { linea_key: 'L1' }),
    linea('2026-12-10', 'A', 'AGUA', 2, { linea_key: 'L2', activo: false }),
    linea('2026-12-10', 'A', 'AGUA', 1, { linea_key: 'L3', activo: 'FALSE' }),
  ];
  const r = pedido.armarDatosPedido({ ventasArticulos: lineas, foto: null, hoy: '2026-12-12' });
  assert.equal(r.ventas[7].articulos[0].cantidad, 3);
});

test('ventas: agrupa por clave (sin importar mayúsculas) y, sin clave, por descripción', () => {
  const lineas = [
    linea('2026-12-11', 'x1', 'PAPAS', 1), linea('2026-12-11', 'X1', 'PAPAS SAL', 2),
    linea('2026-12-11', '', 'Hielo 5kg', 4), linea('2026-12-11', '', 'HIELO 5KG', 1),
  ];
  const r = pedido.armarDatosPedido({ ventasArticulos: lineas, foto: null, hoy: '2026-12-12' });
  const por = Object.fromEntries(r.ventas[7].articulos.map((a) => [a.clave || a.descripcion.toLowerCase(), a.cantidad]));
  assert.equal(por.x1, 3);
  assert.equal(por['hielo 5kg'], 5);
});

test('existencias salen con el contrato de la app (precioCompra por pieza, departamento = categoría)', () => {
  const foto = { sync_ts: 'T', articulos: [{ clave: 'C1', descripcion: 'COCA', existencia: 22, minimo: 5, maximo: 50, factor: 24, precio_compra: 14.5, departamento: 'BEBIDAS' }] };
  const r = pedido.armarDatosPedido({ ventasArticulos: [], foto, hoy: '2026-12-12' });
  assert.deepEqual(r.existencias.articulos[0], { clave: 'C1', descripcion: 'COCA', existencia: 22, minimo: 5, maximo: 50, precioCompra: 14.5, factor: 24, proveedor: '', departamento: 'BEBIDAS', sinExistencia7: null, sinExistencia15: null });
  assert.equal(r.existencias.sync_ts, 'T');
});

test('última venta registrada (para saber qué tan al día está)', () => {
  const r = pedido.armarDatosPedido({ ventasArticulos: [linea('2026-12-12', 'A', 'A', 1, { hora: '19:42:10' }), linea('2026-12-12', 'B', 'B', 1, { hora: '08:00:00' })], foto: null, hoy: '2026-12-12' });
  assert.deepEqual(r.ultima_venta, { fecha: '2026-12-12', hora: '19:42:10' });
});

/* ───────────── punta a punta por el dashboard ───────────── */
test('pedido_sicar: pide sesión; con sesión entrega existencias guardadas + ventas', async () => {
  reiniciar();
  await post({ articulos: [art(1, { clave: 'TEQ', descripcion: 'TEQUILA BLANCO', existencia: 14, factor: 12, precio_compra: 1200 })], sync_ts: '2026-12-12T20:00:00.000Z' });
  sheets.readAll = async () => ({ ventas_articulos: [linea('2026-12-11', 'TEQ', 'TEQUILA BLANCO', 41)] });

  const sinSesion = await datos.handler({ httpMethod: 'GET', headers: {}, queryStringParameters: { action: 'pedido_sicar' } });
  assert.equal(sinSesion.statusCode, 401);

  const token = signToken({ tipo: 'sc', exp: Date.now() + 60000 }, process.env.AUTH_SECRET);
  const r = await datos.handler({ httpMethod: 'GET', headers: { authorization: 'Bearer ' + token }, queryStringParameters: { action: 'pedido_sicar' } });
  assert.equal(r.statusCode, 200, r.body);
  const b = JSON.parse(r.body);
  assert.equal(b.existencias.total, 1);
  assert.equal(b.existencias.articulos[0].precioCompra, 100);
  assert.equal(b.existencias.sync_ts, '2026-12-12T20:00:00.000Z');
  assert.ok(Array.isArray(b.ventas[7].articulos));
  sheets.readAll = original.readAll;
});

/* ───────────── días sin existencia ───────────── */
const agotados = require(path.join(FN, '_agotados_store.js'));

test('días sin existencia: cuenta solo existencia 0 (los negativos no), junta el día y empieza otro', () => {
  const { combinar } = agotados._test;
  let r = combinar(new Map(), [{ clave: 'a1', existencia: 0 }, { clave: 'B', existencia: 5 }, { clave: 'C', existencia: -3 }], '2026-12-12T18:00:00Z');
  assert.equal(r.fecha, '2026-12-12');
  assert.deepEqual(Array.from(r.dias.get('2026-12-12').llaves), ['C:A1']);
  // misma fecha: se suma B, A se queda aunque ya se surtió
  r = combinar(r.dias, [{ clave: 'A1', existencia: 9 }, { clave: 'B', existencia: 0 }], '2026-12-12T23:00:00Z');
  assert.equal(r.cambio, true);
  assert.deepEqual(Array.from(r.dias.get('2026-12-12').llaves).sort(), ['C:A1', 'C:B']);
  // sin nada nuevo no se reescribe la hoja
  assert.equal(combinar(r.dias, [{ clave: 'B', existencia: 0 }], '2026-12-12T23:30:00Z').cambio, false);
  // 03:00 UTC del 13 sigue siendo 12 en México
  assert.equal(combinar(r.dias, [], '2026-12-13T03:00:00Z').fecha, '2026-12-12');
  // se borran los días de más de 40 días
  const viejo = new Map([['2026-10-01', { llaves: new Set(['C:X']), actualizado: '' }]]);
  assert.equal(combinar(viejo, [], '2026-12-12T18:00:00Z').dias.has('2026-10-01'), false);
});

test('días sin existencia: muchas claves se parten en varias celdas y se leen igual', () => {
  const { aValores, parsear } = agotados._test;
  const llaves = new Set(Array.from({ length: 6000 }, (_, i) => 'C:CLAVE-LARGA-' + String(i).padStart(6, '0')));
  const values = aValores(new Map([['2026-12-12', { llaves, actualizado: 'T' }]]));
  assert.ok(values[1].slice(3).filter(Boolean).length > 1);
  values[1].slice(3).forEach((c) => assert.ok(c.length <= 40000));
  assert.equal(parsear(values).get('2026-12-12').llaves.size, 6000);
});

test('pedido: días sin existencia por artículo en 7 y 15 días, y cuántos días hay registrados', () => {
  const ag = new Map([
    ['2026-12-12', new Set(['C:A'])],
    ['2026-12-10', new Set(['C:A', 'D:hielo'])],
    ['2026-12-01', new Set(['C:A'])], // dentro de 15, fuera de 7
    ['2026-11-20', new Set(['C:A'])], // fuera de las dos ventanas
  ]);
  const foto = { sync_ts: 'T', articulos: [
    { clave: 'a', descripcion: 'A', existencia: 0 }, { clave: '', descripcion: 'HIELO', existencia: 3 }, { clave: 'Z', descripcion: 'Z', existencia: 4 },
  ] };
  const r = pedido.armarDatosPedido({ ventasArticulos: [], foto, hoy: '2026-12-12', agotados: ag });
  const [a, hielo, z] = r.existencias.articulos;
  assert.deepEqual([a.sinExistencia7, a.sinExistencia15], [2, 3]);
  assert.deepEqual([hielo.sinExistencia7, hielo.sinExistencia15], [1, 1]);
  assert.deepEqual([z.sinExistencia7, z.sinExistencia15], [0, 0]);
  assert.deepEqual(r.sin_existencia, { registro_desde: '2026-11-20', registrados: { 7: 2, 15: 3 } });
  // sin registro todavía: null (la app no pone asterisco)
  const vacio = pedido.armarDatosPedido({ ventasArticulos: [], foto, hoy: '2026-12-12', agotados: new Map() });
  assert.equal(vacio.existencias.articulos[0].sinExistencia7, null);
});

test('punta a punta: cada foto anota los artículos en 0 y pedido_sicar los cuenta', async () => {
  reiniciar();
  const ahora = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const r1 = await post({ articulos: [art(1, { existencia: 0 }), art(2), art(3, { existencia: -2 })], sync_ts: iso(ahora - 86400000) });
  assert.equal(r1.statusCode, 200, r1.body);
  assert.equal(JSON.parse(r1.body).agotados.cambio, true);
  await post({ articulos: [art(1), art(2, { existencia: 0 }), art(3)], sync_ts: iso(ahora) });
  await post({ articulos: [art(1, { existencia: 0 }), art(2, { existencia: 0 }), art(3)], sync_ts: iso(ahora) });
  assert.ok(falso.tabs[agotados.TAB]);
  sheets.readAll = async () => ({ ventas_articulos: [] });
  const token = signToken({ tipo: 'sc', exp: Date.now() + 60000 }, process.env.AUTH_SECRET);
  const b = JSON.parse((await datos.handler({ httpMethod: 'GET', headers: { authorization: 'Bearer ' + token }, queryStringParameters: { action: 'pedido_sicar' } })).body);
  const por = Object.fromEntries(b.existencias.articulos.map((x) => [x.clave, x.sinExistencia7]));
  assert.deepEqual(por, { CL1: 2, CL2: 1, CL3: 0 });
  assert.equal(b.sin_existencia.registrados[7], 2);
});

test('si falla el registro de días sin existencia, la foto igual se guarda', async () => {
  reiniciar();
  const registrar = agotados.registrar;
  agotados.registrar = async () => { throw new Error('Sheets caído'); };
  try {
    const r = await post({ articulos: [art(1, { existencia: 0 })], sync_ts: new Date().toISOString() });
    assert.equal(r.statusCode, 200);
    assert.equal(JSON.parse(r.body).agotados.ok, false);
    assert.equal((await existencias.leerFoto({ force: true })).articulos.length, 1);
  } finally {
    agotados.registrar = registrar;
  }
});
