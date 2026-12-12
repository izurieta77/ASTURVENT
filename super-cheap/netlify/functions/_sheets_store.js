const { JWT } = require('google-auth-library');

const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
const HEADERS = {
  ventas: ['id', 'fecha', 'ticket_id', 'total', 'forma_pago', 'items', 'fuente', 'activo', 'ts'],
  ventas_articulos: ['id', 'fecha', 'ticket_id', 'linea_key', 'caja', 'hora', 'producto', 'clave', 'cantidad', 'precio', 'importe', 'forma_pago', 'departamento', 'categoria', 'fuente', 'activo', 'ts'],
  compras: ['id', 'fecha', 'hora', 'proveedor', 'subtotal', 'iva', 'ieps', 'total', 'impuestos_estimados', 'categoria', 'clasificacion', 'conceptos', 'foto_url', 'fotos', 'raw_ocr', 'activo', 'ts'],
  gastos: ['id', 'fecha', 'hora', 'concepto', 'categoria', 'clasificacion', 'subtotal', 'iva', 'ieps', 'total', 'impuestos_estimados', 'foto_url', 'fotos', 'activo', 'ts'],
  nomina: ['id', 'periodo', 'fecha', 'empleado', 'monto', 'tipo', 'activo', 'ts'],
  meta: ['key', 'value'],
};

const NUMERIC = new Set(['subtotal', 'iva', 'ieps', 'total', 'monto', 'cantidad', 'precio', 'importe', 'items']);
let authClient = null;
let cache = null;
let cacheAt = 0;
const CACHE_MS = Math.max(5000, Number(process.env.SC_SHEETS_CACHE_MS) || 30000);

function enabled() {
  return String(process.env.SC_STORAGE || '').toLowerCase() === 'sheets';
}

function spreadsheetId() {
  const id = String(process.env.SC_SHEETS_ID || process.env.SHEETS_SPREADSHEET_ID || '').trim();
  if (!id) throw new Error('Falta SC_SHEETS_ID en Netlify para usar Google Sheets.');
  return id;
}

function credentials() {
  const raw = process.env.GCP_SA_KEY;
  if (!raw) throw new Error('Falta GCP_SA_KEY para usar Google Sheets.');
  const txt = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
  return JSON.parse(txt);
}

function auth() {
  if (authClient) return authClient;
  const c = credentials();
  authClient = new JWT({
    email: c.client_email,
    key: c.private_key,
    scopes: [
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/drive',
    ],
  });
  return authClient;
}

async function request(method, url, data) {
  const res = await auth().request({ url, method, data });
  return res.data;
}

function q(s) {
  return encodeURIComponent(String(s));
}

function rangeA1(sheet, suffix = 'A1:ZZ') {
  return `${sheet}!${suffix}`;
}

function toBool(v) {
  if (v === undefined || v === null || v === '') return true;
  if (typeof v === 'boolean') return v;
  const s = String(v).trim().toLowerCase();
  return !['false', '0', 'no', 'n', 'inactivo'].includes(s);
}

function toNumber(v) {
  if (v === undefined || v === null || v === '') return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const n = Number(String(v).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function normalizeValue(col, v) {
  if (NUMERIC.has(col)) return toNumber(v);
  if (col === 'activo' || col === 'impuestos_estimados') return toBool(v);
  if (v === undefined || v === null) return '';
  return String(v);
}

function parseSheet(tabla, values) {
  const rows = Array.isArray(values) ? values : [];
  const header = rows[0] && rows[0].length ? rows[0].map(String) : (HEADERS[tabla] || []);
  return rows.slice(1).map((line, idx) => {
    const obj = { _rowNumber: idx + 2 };
    header.forEach((col, i) => {
      if (!col) return;
      obj[col] = normalizeValue(col, line[i]);
    });
    return obj;
  }).filter((row) => Object.keys(row).some((k) => !k.startsWith('_') && row[k] !== '' && row[k] !== 0));
}

async function readAll(opts = {}) {
  const now = Date.now();
  if (!opts.force && cache && now - cacheAt < CACHE_MS) return cache;
  const id = spreadsheetId();
  const params = new URLSearchParams();
  Object.keys(HEADERS).forEach((tab) => params.append('ranges', rangeA1(tab)));
  params.set('majorDimension', 'ROWS');
  const data = await request('GET', `${SHEETS_API}/${q(id)}/values:batchGet?${params.toString()}`);
  const out = {};
  for (const tab of Object.keys(HEADERS)) out[tab] = [];
  for (const vr of data.valueRanges || []) {
    const tab = String(vr.range || '').split('!')[0].replace(/^'|'$/g, '');
    if (HEADERS[tab]) out[tab] = parseSheet(tab, vr.values || []);
  }
  cache = out;
  cacheAt = now;
  return out;
}

function clearCache() {
  cache = null;
  cacheAt = 0;
}

function valueForSheet(col, value) {
  if (value === undefined || value === null) return '';
  if (col === 'activo' || col === 'impuestos_estimados') return Boolean(value);
  if (NUMERIC.has(col)) return Number(value) || 0;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function rowValues(tabla, row) {
  return HEADERS[tabla].map((col) => valueForSheet(col, row[col]));
}

async function appendRows(tabla, rows) {
  if (!HEADERS[tabla]) throw new Error('Tabla Sheets invalida: ' + tabla);
  const lista = Array.isArray(rows) ? rows : [rows];
  if (!lista.length) return { insertados: 0 };
  const ts = new Date().toISOString();
  const values = lista.map((row) => rowValues(tabla, { ...row, ts: row.ts || ts }));
  const id = spreadsheetId();
  await request(
    'POST',
    `${SHEETS_API}/${q(id)}/values/${q(rangeA1(tabla, 'A1'))}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    { values },
  );
  clearCache();
  return { insertados: lista.length };
}

async function readColumnValues(tabla, column) {
  if (!HEADERS[tabla]) throw new Error('Tabla Sheets invalida: ' + tabla);
  const id = spreadsheetId();
  const data = await request(
    'GET',
    `${SHEETS_API}/${q(id)}/values/${q(rangeA1(tabla, `${column}2:${column}`))}?majorDimension=COLUMNS`,
  );
  return ((data.values && data.values[0]) || []).map(String).filter(Boolean);
}

async function updateRow(tabla, rowNumber, row) {
  if (!HEADERS[tabla]) throw new Error('Tabla Sheets invalida: ' + tabla);
  const id = spreadsheetId();
  const lastCol = columnLetter(HEADERS[tabla].length);
  await request(
    'PUT',
    `${SHEETS_API}/${q(id)}/values/${q(rangeA1(tabla, `A${rowNumber}:${lastCol}${rowNumber}`))}?valueInputOption=RAW`,
    { values: [rowValues(tabla, row)] },
  );
  clearCache();
  return { actualizados: 1 };
}

function columnLetter(n) {
  let out = '';
  let x = n;
  while (x > 0) {
    const rem = (x - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    x = Math.floor((x - 1) / 26);
  }
  return out;
}

function isActive(row) {
  return toBool(row && row.activo);
}

function between(row, desde, hasta) {
  const f = String(row.fecha || '').slice(0, 10);
  if (desde && f < desde) return false;
  if (hasta && f > hasta) return false;
  return true;
}

async function updateById(tabla, id, fields) {
  const data = await readAll({ force: true });
  const row = (data[tabla] || []).find((r) => String(r.id) === String(id));
  if (!row) throw new Error('No encontre id en Sheets: ' + id);
  const merged = { ...row, ...fields, id: row.id, ts: row.ts || new Date().toISOString() };
  delete merged._rowNumber;
  return updateRow(tabla, row._rowNumber, merged);
}

async function softDelete(tabla, id) {
  return updateById(tabla, id, { activo: false });
}

function selectNewSalesRows(normalizadas, existingTicketIds, existingLineKeys, fuente) {
  const ticketsExistentes = new Set((existingTicketIds || []).map(String));
  const lineasExistentes = new Set((existingLineKeys || []).map(String));
  const sales = (normalizadas.filas || [])
    .filter((fila) => !ticketsExistentes.has(String(fila.ticket_id)))
    .map((fila) => ({ ...fila, id: fila.id || cryptoRandom(), fuente, activo: true }));
  const details = (normalizadas.articulos || [])
    .filter((fila) => !lineasExistentes.has(String(fila.linea_key)))
    .map((fila) => ({ ...fila, id: fila.id || cryptoRandom(), fuente, activo: true }));
  return { sales, details };
}

async function insertVentasNormalizadas(normalizadas, opts = {}) {
  const fuente = String(opts.fuente || 'sicar');
  const [existingTicketIds, existingLineKeys] = await Promise.all([
    readColumnValues('ventas', 'C'),
    readColumnValues('ventas_articulos', 'D'),
  ]);
  const { sales: nuevas, details: detalles } = selectNewSalesRows(
    normalizadas,
    existingTicketIds,
    existingLineKeys,
    fuente,
  );
  if (nuevas.length) await appendRows('ventas', nuevas);
  if (detalles.length) await appendRows('ventas_articulos', detalles);
  return {
    ok: true,
    recibidos: normalizadas.recibidos,
    validos: normalizadas.validos,
    descartados: normalizadas.descartados,
    detalle_validos: (normalizadas.articulos || []).length,
    insertados: nuevas.length,
    duplicados: (normalizadas.filas || []).length - nuevas.length,
    articulos_insertados: detalles.length,
    detalle_disponible: true,
    storage: 'sheets',
  };
}

async function insertComprasDedupe(rows) {
  const data = await readAll({ force: true });
  const existentes = new Set((data.compras || []).map((r) => String(r.raw_ocr || '')).filter(Boolean));
  const nuevas = (rows || [])
    .filter((row) => !row.raw_ocr || !existentes.has(String(row.raw_ocr)))
    .map((row) => ({ ...row, id: row.id || cryptoRandom(), activo: row.activo !== false }));
  if (nuevas.length) await appendRows('compras', nuevas);
  return {
    ok: true,
    insertados: nuevas.length,
    duplicados: (rows || []).length - nuevas.length,
    storage: 'sheets',
  };
}

function cryptoRandom() {
  return require('crypto').randomUUID();
}

module.exports = {
  HEADERS,
  NUMERIC,
  enabled,
  readAll,
  appendRows,
  updateById,
  softDelete,
  isActive,
  between,
  insertVentasNormalizadas,
  insertComprasDedupe,
  // Utilidades de bajo nivel para otros almacenes en la misma hoja (p. ej. existencias).
  request,
  spreadsheetId,
  columnLetter,
  SHEETS_API,
  _test: { parseSheet, rowValues, toNumber, toBool, selectNewSalesRows },
};
