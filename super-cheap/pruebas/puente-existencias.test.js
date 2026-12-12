// Pruebas del puente SICAR para existencias completas.
//
// Las pruebas "con MySQL" necesitan un MySQL/MariaDB local con la base `sicar`
// (tablas articulo y categoria) y un usuario de SOLO LECTURA. Se configuran con:
//   SC_TEST_MYSQL_USER, SC_TEST_MYSQL_PASSWORD, SC_TEST_MYSQL_DB (default sicar)
// Si no están, esas pruebas se saltan; las demás corren siempre.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFile } = require('child_process');

const PUENTE = path.join(__dirname, '..', 'sicar-bridge');
const ex = require(path.join(PUENTE, 'existencias.js'));
const sync = require(path.join(PUENTE, 'sync.js'));
const mysql = require(path.join(PUENTE, 'node_modules', 'mysql2', 'promise'));

const MYSQL = process.env.SC_TEST_MYSQL_USER ? {
  host: '127.0.0.1', port: 3306,
  user: process.env.SC_TEST_MYSQL_USER,
  password: process.env.SC_TEST_MYSQL_PASSWORD || '',
  database: process.env.SC_TEST_MYSQL_DB || 'sicar',
} : null;
const conMysql = { skip: MYSQL ? false : 'sin MySQL de prueba (SC_TEST_MYSQL_USER)' };

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sc-exist-'));
const logs = [];
const log = (m, nivel = 'INFO') => logs.push(nivel + ' ' + m);

/* ───────────── sin MySQL ───────────── */
test('la consulta por defecto es un solo SELECT de lectura y usa solo columnas confirmadas', () => {
  assert.ok(ex.esSoloLectura(ex.SQL_EXISTENCIAS));
  for (const col of ['art_id', 'clave', 'claveAlterna', 'descripcion', 'existencia', 'invMin', 'invMax', 'factor', 'precioCompra', 'preCompraProm', 'cat_id', 'status', 'servicio']) {
    assert.match(ex.SQL_EXISTENCIAS, new RegExp('\\ba\\.' + col + '\\b'));
  }
  assert.match(ex.SQL_EXISTENCIAS, /c\.nombre/);
});

test('candado de solo lectura: rechaza escrituras, varias instrucciones e INTO OUTFILE', () => {
  assert.equal(ex.esSoloLectura('UPDATE articulo SET existencia = 0'), false);
  assert.equal(ex.esSoloLectura('SELECT 1; DELETE FROM articulo'), false);
  assert.equal(ex.esSoloLectura("SELECT * FROM articulo INTO OUTFILE '/tmp/x'"), false);
  assert.equal(ex.esSoloLectura("SELECT REPLACE(descripcion,'a','b') FROM articulo"), true);
  assert.equal(ex.esSoloLectura("SELECT 'update' AS x FROM articulo"), true);
});

test('config: sqlExistencias propia reemplaza la de fábrica; existenciasCompletas:false apaga', () => {
  assert.equal(ex.consultaConfigurada({}), ex.SQL_EXISTENCIAS);
  assert.equal(ex.consultaConfigurada({ sqlExistencias: '-- comentario' }), ex.SQL_EXISTENCIAS);
  assert.equal(ex.consultaConfigurada({ sqlExistencias: 'SELECT 1' }), 'SELECT 1');
  assert.equal(ex.habilitado({ existenciasCompletas: false }), false);
  assert.equal(ex.habilitado({}), true);
});

test('envío: solo si cambió la foto o pasó una hora (latido)', () => {
  const ahora = Date.parse('2026-12-12T20:00:00Z');
  assert.equal(ex.debeEnviar('a', {}, ahora).motivo, 'cambio');
  assert.equal(ex.debeEnviar('b', { hash: 'a', enviado_ts: '2026-12-12T19:59:00Z' }, ahora).motivo, 'cambio');
  assert.equal(ex.debeEnviar('a', { hash: 'a', enviado_ts: '2026-12-12T19:30:00Z' }, ahora).enviar, false);
  assert.equal(ex.debeEnviar('a', { hash: 'a', enviado_ts: '2026-12-12T19:00:00Z' }, ahora).motivo, 'latido');
});

test('la huella no depende del orden en que MySQL devuelve los renglones', () => {
  const a = [{ clave: 'A', art_id: '1', existencia: 1 }, { clave: 'B', art_id: '2', existencia: 2 }];
  assert.equal(ex.huella(a), ex.huella(a.slice().reverse()));
  assert.notEqual(ex.huella(a), ex.huella([{ ...a[0], existencia: 9 }, a[1]]));
});

test('sync.js: banderas nuevas y compatibilidad con las de antes', () => {
  const normal = sync.leerArgs(['2026-12-12']);
  assert.equal(normal.existencias, true);
  assert.equal(normal.existenciasOnly, false);
  assert.equal(sync.leerArgs(['--sales-only']).existencias, false);
  assert.equal(sync.leerArgs(['--sin-existencias']).existencias, false);
  const solo = sync.leerArgs(['--existencias-only', '--forzar-existencias']);
  assert.deepEqual([solo.existenciasOnly, solo.inventarioOnly, solo.inventario, solo.existenciasNegativas, solo.forzarExistencias], [true, true, false, false, true]);
  const inv = sync.leerArgs(['--inventario-only']);
  assert.deepEqual([inv.inventarioOnly, inv.existencias], [true, true]);
});

test('sync.js: la foto solo se manda en la corrida de HOY (el daemon corre varias fechas)', async () => {
  const llamadas = [];
  const original = ex.sincronizar;
  ex.sincronizar = async (o) => { llamadas.push(o); return { ok: true }; };
  try {
    const d = new Date();
    const hoy = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    await sync.pasoExistencias({}, sync.leerArgs(['2026-01-02']));
    await sync.pasoExistencias({}, sync.leerArgs(['--excel', 'x.xlsx']));
    await sync.pasoExistencias({}, sync.leerArgs([hoy, '--sin-existencias']));
    assert.equal(llamadas.length, 0);
    await sync.pasoExistencias({}, sync.leerArgs([hoy]));
    await sync.pasoExistencias({}, sync.leerArgs(['2026-01-02', '--existencias-only']));
    assert.equal(llamadas.length, 2);
  } finally {
    ex.sincronizar = original;
  }
});

test('si MySQL falla, el paso NO lanza error (las ventas siguen) y no guarda estado', async () => {
  const dir = tmp();
  const falsoMysql = { createConnection: async () => { throw new Error('ECONNREFUSED'); } };
  const r = await ex.sincronizar({ cfg: { mysql: { host: 'x', user: 'u', database: 'sicar' }, ingestToken: 't' }, mysql: falsoMysql, log, archivoEstado: path.join(dir, 'e.json') });
  assert.equal(r.ok, false);
  assert.match(r.error, /ECONNREFUSED/);
  assert.equal(fs.existsSync(path.join(dir, 'e.json')), false);
});

/* ───────────── con MySQL real (MariaDB) ───────────── */
const cfgBase = (extra = {}) => ({ mysql: MYSQL, ingestToken: 'token-ingesta-prueba', siteUrl: 'http://127.0.0.1:1', ...extra });

test('MySQL real: lee solo inventario principal, con decimales como números y categoría', conMysql, async () => {
  const filas = await ex.leerDeMysql(cfgBase(), mysql);
  const por = Object.fromEntries(filas.map((f) => [f.descripcion, f]));
  assert.equal(filas.length, 4);
  assert.equal(por['RECARGA TELEFONICA'], undefined);     // servicio
  assert.equal(por['PRODUCTO DADO DE BAJA'], undefined);  // status -1
  assert.deepEqual(por.ALGODON, { art_id: '10', clave: '7501001', clave_alterna: '', descripcion: 'ALGODON', existencia: 47, inv_min: 0, inv_max: 0, factor: 50, precio_compra: 870.69, pre_compra_prom: 860, categoria: 'FARMACIA' });
  assert.equal(por['REFRESCO COLA 600 ML'].existencia, -4);
  assert.equal(por['HIELO BOLSA 5 KG'].categoria, '');      // sin categoría (LEFT JOIN)
});

test('MySQL real: el usuario de solo lectura basta (no se necesita root)', conMysql, async () => {
  const filas = await ex.leerDeMysql(cfgBase(), mysql);
  assert.ok(filas.length > 0);
});

test('MySQL real: una sqlExistencias que escribe NO se ejecuta', conMysql, async () => {
  await assert.rejects(ex.leerDeMysql(cfgBase({ sqlExistencias: 'UPDATE articulo SET existencia = 0' }), mysql), /no es un solo SELECT/);
});

test('MySQL real + Netlify simulado: manda, no reenvía sin cambios, reenvía con latido; un 409 no guarda estado', conMysql, async () => {
  const dir = tmp();
  const archivoEstado = path.join(dir, 'existencias-state.json');
  const envios = [];
  let respuesta = { status: 200, body: { ok: true, guardados: 4 } };
  const fetchFalso = async (url, op) => { envios.push({ url, op }); return { ok: respuesta.status < 300, status: respuesta.status, json: async () => respuesta.body }; };
  const t0 = Date.parse('2026-12-12T20:00:00Z');

  const r1 = await ex.sincronizar({ cfg: cfgBase(), mysql, log, archivoEstado, fetch: fetchFalso, ahoraMs: t0 });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assert.equal(envios.length, 1);
  assert.match(envios[0].url, /\/\.netlify\/functions\/sc-existencias-ingest$/);
  assert.equal(envios[0].op.headers['X-Ingest-Token'], 'token-ingesta-prueba');
  const cuerpo = JSON.parse(envios[0].op.body);
  assert.equal(cuerpo.articulos.length, 4);
  assert.equal(cuerpo.sync_ts, '2026-12-12T20:00:00.000Z');

  const r2 = await ex.sincronizar({ cfg: cfgBase(), mysql, log, archivoEstado, fetch: fetchFalso, ahoraMs: t0 + 5 * 60000 });
  assert.equal(r2.omitido, 'sin cambios');
  assert.equal(envios.length, 1);

  const r3 = await ex.sincronizar({ cfg: cfgBase(), mysql, log, archivoEstado, fetch: fetchFalso, ahoraMs: t0 + 61 * 60000 });
  assert.equal(r3.motivo, 'latido');
  assert.equal(envios.length, 2);

  const estadoAntes = fs.readFileSync(archivoEstado, 'utf8');
  respuesta = { status: 409, body: { ok: false, error: 'Parece incompleta' } };
  const r4 = await ex.sincronizar({ cfg: cfgBase(), mysql, log, archivoEstado, fetch: fetchFalso, ahoraMs: t0 + 200 * 60000, forzar: true });
  assert.equal(r4.ok, false);
  assert.match(r4.error, /409/);
  assert.equal(fs.readFileSync(archivoEstado, 'utf8'), estadoAntes);
});

test('PUNTA A PUNTA: node sync.js --existencias-only (como en la PC) → endpoint real → hoja → pedido_sicar', conMysql, async () => {
  // Backend real con Google Sheets simulado
  process.env.SC_STORAGE = 'sheets';
  process.env.SC_SHEETS_ID = 'hoja-e2e';
  process.env.SICAR_INGEST_TOKEN = 'token-ingesta-prueba';
  process.env.AUTH_SECRET = 'secreto-de-sesion-de-prueba-123456';
  const FN = path.join(__dirname, '..', 'netlify', 'functions');
  const sheets = require(path.join(FN, '_sheets_store.js'));
  const memoria = {};
  sheets.request = async (method, url, data) => {   // mini Sheets: una pestaña, valores completos
    const u = new URL(url);
    if (method === 'GET' && !u.pathname.includes('/values/')) return { sheets: memoria.existencias ? [{ properties: { sheetId: 1, title: 'existencias', gridProperties: { rowCount: 99999, columnCount: 26 } } }] : [] };
    if (u.pathname.endsWith(':batchUpdate')) { memoria.existencias = memoria.existencias || []; return {}; }
    if (u.pathname.endsWith(':clear')) return {};
    if (method === 'PUT') { memoria.existencias = data.values; return {}; }
    if (!memoria.existencias) throw new Error('Unable to parse range');
    if (u.searchParams.get('majorDimension') === 'COLUMNS') return { values: [memoria.existencias.slice(1).map((r) => r[0])] };
    return { values: memoria.existencias };
  };
  sheets.readAll = async () => ({ ventas_articulos: [] });
  const ingest = require(path.join(FN, 'sc-existencias-ingest.js'));
  const datos = require(path.join(FN, 'sc-data-sheets.js'));
  const { signToken } = require(path.join(FN, '_lib.js'));

  const servidor = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', async () => {
      const r = await ingest.handler({ httpMethod: req.method, headers: req.headers, body });
      res.writeHead(r.statusCode, r.headers);
      res.end(r.body);
    });
  });
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  const puerto = servidor.address().port;

  // Copia del puente con su config.json (como C:\super-cheap)
  const dir = tmp();
  for (const f of ['sync.js', 'existencias.js', 'package.json']) fs.copyFileSync(path.join(PUENTE, f), path.join(dir, f));
  fs.symlinkSync(path.join(PUENTE, 'node_modules'), path.join(dir, 'node_modules'));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ mysql: MYSQL, siteUrl: `http://127.0.0.1:${puerto}`, ingestToken: 'token-ingesta-prueba' }));

  const correr = (args) => new Promise((ok) => execFile(process.execPath, ['sync.js', ...args], { cwd: dir, env: { ...process.env, HTTPS_PROXY: '', HTTP_PROXY: '', https_proxy: '', http_proxy: '', NO_PROXY: '*' } }, (err, stdout, stderr) => ok({ code: err ? err.code : 0, salida: stdout + stderr })));

  try {
    const r1 = await correr(['--existencias-only']);
    assert.equal(r1.code, 0, r1.salida);
    assert.match(r1.salida, /SICAR devolvio 4 articulo/);
    assert.match(r1.salida, /OK existencias \(cambio\)\. Guardados: 4/);
    assert.ok(fs.existsSync(path.join(dir, 'existencias-state.json')));

    const r2 = await correr(['--existencias-only']);
    assert.match(r2.salida, /sin cambios/);

    const token = signToken({ tipo: 'sc', exp: Date.now() + 60000 }, process.env.AUTH_SECRET);
    const resp = await datos.handler({ httpMethod: 'GET', headers: { authorization: 'Bearer ' + token }, queryStringParameters: { action: 'pedido_sicar' } });
    const b = JSON.parse(resp.body);
    assert.equal(resp.statusCode, 200, resp.body);
    const teq = b.existencias.articulos.find((a) => a.clave === '7501002');
    assert.deepEqual(teq, { clave: '7501002', descripcion: 'TEQUILA BLANCO 750 ML', existencia: 14, minimo: 6, maximo: 30, precioCompra: 120, factor: 12, proveedor: '', departamento: 'VINOS Y LICORES' });
    const cola = b.existencias.articulos.find((a) => a.clave === '7501003');
    assert.equal(cola.precioCompra, 13); // sin precioCompra → promedio 312 / 24
    assert.equal(cola.existencia, -4);
  } finally {
    servidor.close();
  }
});
