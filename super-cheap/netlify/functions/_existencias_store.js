// Existencias actuales de SICAR (foto completa del inventario) en Google Sheets.
//
// Vive en su propia pestaña `existencias` y NO forma parte de readAll() de
// _sheets_store: el dashboard no la lee en cada consulta. Solo la usan
// sc-existencias-ingest (escribe) y la acción pedido_sicar (lee).
//
// Cada envío del puente es la foto completa: se escribe encima y se limpian los
// renglones sobrantes. Así la pestaña siempre refleja SICAR, sin acumular historial.

const sheets = require('./_sheets_store');

const TAB = 'existencias';
const HEADERS = [
  'clave', 'descripcion', 'existencia', 'minimo', 'maximo', 'factor',
  'precio_compra', 'departamento', 'clave_alterna', 'art_id', 'sync_ts',
];
const NUMERICOS = new Set(['existencia', 'minimo', 'maximo', 'factor', 'precio_compra']);
const MAX_ARTICULOS = 30000;
const CACHE_MS = 20000;

let cache = null;
let cacheAt = 0;

function texto(v) {
  if (v === undefined || v === null) return '';
  return String(v).trim();
}

function numero(v) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const n = Number(String(v).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function redondear(n, dec) {
  if (n === null) return null;
  const f = Math.pow(10, dec);
  return Math.round(n * f) / f;
}

/**
 * Convierte un renglón crudo del puente (alias de la consulta a `articulo`) al
 * formato de la pestaña. El costo queda POR PIEZA: en SICAR `precioCompra` es por
 * unidad de compra, así que se divide entre `factor` (igual que el reporte de Excel).
 * Si no hay precioCompra se usa el costo promedio (`preCompraProm`).
 */
function normalizarArticulo(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const clave = texto(raw.clave);
  const descripcion = texto(raw.descripcion || raw.producto);
  if (!clave && !descripcion) return null;
  const existencia = numero(raw.existencia);
  if (existencia === null) return null;

  const factorCrudo = numero(raw.factor);
  const factor = factorCrudo !== null && factorCrudo > 0 ? factorCrudo : null;
  const pc = numero(raw.precio_compra);
  const prom = numero(raw.pre_compra_prom);
  const costoUnidadCompra = pc !== null && pc > 0 ? pc : (prom !== null && prom > 0 ? prom : null);
  const precioPieza = costoUnidadCompra !== null ? costoUnidadCompra / (factor || 1) : null;

  return {
    clave,
    descripcion,
    existencia: redondear(existencia, 4),
    minimo: redondear(numero(raw.minimo ?? raw.inv_min), 4),
    maximo: redondear(numero(raw.maximo ?? raw.inv_max), 4),
    factor: factor !== null ? redondear(factor, 4) : null,
    precio_compra: redondear(precioPieza, 4),
    departamento: texto(raw.departamento || raw.categoria),
    clave_alterna: texto(raw.clave_alterna),
    art_id: texto(raw.art_id),
  };
}

/** Normaliza y quita repetidos (misma clave, o misma descripción si no hay clave). */
function normalizarLote(lista) {
  const vistos = new Set();
  const articulos = [];
  let descartados = 0;
  let repetidos = 0;
  for (const raw of Array.isArray(lista) ? lista : []) {
    const a = normalizarArticulo(raw);
    if (!a) { descartados++; continue; }
    const llave = a.clave ? 'C:' + a.clave.toUpperCase() : 'D:' + a.descripcion.toLowerCase();
    if (vistos.has(llave)) { repetidos++; continue; }
    vistos.add(llave);
    articulos.push(a);
  }
  return { articulos, descartados, repetidos };
}

function rangoTab(sufijo) {
  return `${TAB}!${sufijo}`;
}

async function propiedadesTab() {
  const id = sheets.spreadsheetId();
  const data = await sheets.request(
    'GET',
    `${sheets.SHEETS_API}/${encodeURIComponent(id)}?fields=sheets.properties(sheetId,title,gridProperties)`,
  );
  const hoja = (data.sheets || []).map((s) => s.properties).find((p) => p && p.title === TAB);
  return hoja || null;
}

async function asegurarTamano(filasNecesarias) {
  const id = sheets.spreadsheetId();
  const props = await propiedadesTab();
  const columnas = HEADERS.length;
  if (!props) {
    await sheets.request('POST', `${sheets.SHEETS_API}/${encodeURIComponent(id)}:batchUpdate`, {
      requests: [{ addSheet: { properties: { title: TAB, gridProperties: { rowCount: filasNecesarias + 100, columnCount: columnas, frozenRowCount: 1 } } } }],
    });
    return { filasPrevias: 0, filasTab: filasNecesarias + 100 };
  }
  const grid = props.gridProperties || {};
  const filasTab = Number(grid.rowCount) || 0;
  const colsTab = Number(grid.columnCount) || 0;
  if (filasTab < filasNecesarias || colsTab < columnas) {
    const nuevas = { rowCount: Math.max(filasTab, filasNecesarias + 100), columnCount: Math.max(colsTab, columnas) };
    await sheets.request('POST', `${sheets.SHEETS_API}/${encodeURIComponent(id)}:batchUpdate`, {
      requests: [{ updateSheetProperties: { properties: { sheetId: props.sheetId, gridProperties: nuevas }, fields: 'gridProperties.rowCount,gridProperties.columnCount' } }],
    });
    return { filasTab: nuevas.rowCount };
  }
  return { filasTab };
}

/** Cuántos artículos hay hoy guardados (para no aceptar una foto incompleta). */
async function contarGuardados() {
  const id = sheets.spreadsheetId();
  try {
    const data = await sheets.request(
      'GET',
      `${sheets.SHEETS_API}/${encodeURIComponent(id)}/values/${encodeURIComponent(rangoTab('A2:A'))}?majorDimension=COLUMNS`,
    );
    return ((data.values && data.values[0]) || []).filter((v) => String(v || '').trim() !== '').length;
  } catch (_) {
    return 0; // la pestaña aún no existe
  }
}

/** Escribe la foto completa encima de la anterior y limpia lo que sobre. */
async function guardarFoto(articulos, syncTs) {
  if (!Array.isArray(articulos) || !articulos.length) throw new Error('Foto de existencias vacia.');
  if (articulos.length > MAX_ARTICULOS) throw new Error(`Demasiados articulos (${articulos.length}).`);
  const id = sheets.spreadsheetId();
  const ts = syncTs || new Date().toISOString();
  const filas = articulos.length + 1;
  const { filasTab } = await asegurarTamano(filas);
  const ultimaCol = sheets.columnLetter(HEADERS.length);
  const values = [HEADERS.slice()].concat(articulos.map((a) => HEADERS.map((col) => {
    if (col === 'sync_ts') return ts;
    const v = a[col];
    if (NUMERICOS.has(col)) return v === null || v === undefined ? '' : Number(v);
    return v === null || v === undefined ? '' : String(v);
  })));
  await sheets.request(
    'PUT',
    `${sheets.SHEETS_API}/${encodeURIComponent(id)}/values/${encodeURIComponent(rangoTab(`A1:${ultimaCol}${filas}`))}?valueInputOption=RAW`,
    { values },
  );
  if (filasTab > filas) {
    await sheets.request(
      'POST',
      `${sheets.SHEETS_API}/${encodeURIComponent(id)}/values/${encodeURIComponent(rangoTab(`A${filas + 1}:${ultimaCol}${filasTab}`))}:clear`,
      {},
    );
  }
  cache = null;
  cacheAt = 0;
  return { guardados: articulos.length, sync_ts: ts };
}

function parsearFoto(values) {
  const rows = Array.isArray(values) ? values : [];
  if (!rows.length) return { sync_ts: null, articulos: [] };
  const header = rows[0].map((h) => String(h || '').trim());
  let syncTs = null;
  const articulos = [];
  for (const line of rows.slice(1)) {
    const o = {};
    header.forEach((col, i) => {
      if (!col) return;
      const v = line[i];
      o[col] = NUMERICOS.has(col) ? numero(v) : texto(v);
    });
    if (!o.clave && !o.descripcion) continue;
    if (!syncTs && o.sync_ts) syncTs = o.sync_ts;
    delete o.sync_ts;
    articulos.push(o);
  }
  return { sync_ts: syncTs, articulos };
}

async function leerFoto(opts = {}) {
  const ahora = Date.now();
  if (!opts.force && cache && ahora - cacheAt < CACHE_MS) return cache;
  const id = sheets.spreadsheetId();
  let values = [];
  try {
    const data = await sheets.request(
      'GET',
      `${sheets.SHEETS_API}/${encodeURIComponent(id)}/values/${encodeURIComponent(rangoTab(`A1:${sheets.columnLetter(HEADERS.length)}`))}?majorDimension=ROWS&valueRenderOption=UNFORMATTED_VALUE`,
    );
    values = data.values || [];
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (!/Unable to parse range|400/i.test(msg)) throw e;
    values = []; // la pestaña aún no existe: el puente todavía no ha mandado nada
  }
  cache = parsearFoto(values);
  cacheAt = ahora;
  return cache;
}

module.exports = {
  TAB,
  HEADERS,
  MAX_ARTICULOS,
  normalizarArticulo,
  normalizarLote,
  contarGuardados,
  guardarFoto,
  leerFoto,
  _test: { parsearFoto, numero },
};
