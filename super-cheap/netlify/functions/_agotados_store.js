// Días sin existencia por artículo, para la app "Pedido sugerido".
//
// SICAR solo da la existencia de este momento, no la de días pasados. Por eso cada
// foto que manda el puente (cada 5 min cuando algo cambia, y al menos cada hora)
// anota aquí qué artículos estaban en 0 ese día. Un artículo cuenta como "sin
// existencia" un día si en alguna foto de ese día tenía existencia 0.
// Las existencias negativas NO cuentan: en SICAR un negativo quiere decir que se
// vendió mercancía que entró sin registrarse, o sea que sí había producto.
//
// Pestaña `existencias_agotados`, un renglón por día (hora de México):
//   fecha | total | actualizado | claves_1 | claves_2 | ...
// Las llaves de artículo van separadas por salto de línea, partidas en varias
// celdas para no pasar el límite de 50,000 caracteres por celda.
// Se guardan los últimos DIAS_GUARDADOS días.

const sheets = require('./_sheets_store');

const TAB = 'existencias_agotados';
const COLUMNAS_CLAVES = 12;
const HEADERS = ['fecha', 'total', 'actualizado'].concat(
  Array.from({ length: COLUMNAS_CLAVES }, (_, i) => `claves_${i + 1}`),
);
const MAX_CELDA = 40000;
const DIAS_GUARDADOS = 40;
const MX_OFFSET_MS = 6 * 60 * 60 * 1000;
const CACHE_MS = 60000;

let cache = null;
let cacheAt = 0;

function texto(v) {
  if (v === undefined || v === null) return '';
  return String(v).trim();
}

/** Misma llave que usa _pedido_sicar para unir ventas y existencias. */
function llaveArticulo(clave, descripcion) {
  const c = texto(clave);
  if (c) return 'C:' + c.toUpperCase();
  const d = texto(descripcion).toLowerCase();
  return d ? 'D:' + d : '';
}

function fechaMX(iso) {
  const t = Date.parse(iso || '');
  const base = Number.isFinite(t) ? t : Date.now();
  return new Date(base - MX_OFFSET_MS).toISOString().slice(0, 10);
}

function restarDiasISO(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

function estaEnCero(existencia) {
  const n = typeof existencia === 'number' ? existencia : Number(existencia);
  return Number.isFinite(n) && Math.abs(n) < 1e-9;
}

/** Llaves de los artículos con existencia 0 en una foto. */
function llavesEnCero(articulos) {
  const llaves = new Set();
  for (const a of articulos || []) {
    if (!estaEnCero(a.existencia)) continue;
    const llave = llaveArticulo(a.clave, a.descripcion);
    if (llave) llaves.add(llave);
  }
  return llaves;
}

function partirEnCeldas(llaves) {
  const celdas = [];
  let actual = '';
  for (const llave of Array.from(llaves).sort()) {
    const siguiente = actual ? actual + '\n' + llave : llave;
    if (siguiente.length > MAX_CELDA) {
      celdas.push(actual);
      actual = llave;
    } else {
      actual = siguiente;
    }
  }
  if (actual) celdas.push(actual);
  if (celdas.length > COLUMNAS_CLAVES) throw new Error('Demasiados articulos sin existencia para guardar en un dia.');
  return celdas;
}

/** values (renglones de la hoja) -> Map fecha -> { llaves:Set, actualizado } */
function parsear(values) {
  const dias = new Map();
  const rows = Array.isArray(values) ? values : [];
  for (const row of rows.slice(1)) {
    const fecha = texto(row[0]).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) continue;
    const llaves = new Set();
    for (const celda of row.slice(3)) {
      for (const l of texto(celda).split('\n')) if (l.trim()) llaves.add(l.trim());
    }
    dias.set(fecha, { llaves, actualizado: texto(row[2]) });
  }
  return dias;
}

function aValores(dias) {
  const fechas = Array.from(dias.keys()).sort();
  return [HEADERS.slice()].concat(fechas.map((f) => {
    const d = dias.get(f);
    const celdas = partirEnCeldas(d.llaves);
    const fila = [f, d.llaves.size, d.actualizado];
    for (let i = 0; i < COLUMNAS_CLAVES; i++) fila.push(celdas[i] || '');
    return fila;
  }));
}

/**
 * Junta lo nuevo con lo guardado. Devuelve { dias, cambio } sin tocar la hoja
 * (separado para poder probarlo sin Google).
 */
function combinar(diasGuardados, articulos, syncTs) {
  const dias = new Map(diasGuardados);
  const fecha = fechaMX(syncTs);
  const limite = restarDiasISO(fecha, DIAS_GUARDADOS - 1);
  let cambio = false;
  for (const f of Array.from(dias.keys())) {
    if (f < limite) { dias.delete(f); cambio = true; }
  }
  const enCero = llavesEnCero(articulos);
  const previo = dias.get(fecha);
  if (!previo) {
    dias.set(fecha, { llaves: enCero, actualizado: syncTs || new Date().toISOString() });
    cambio = true;
  } else {
    const antes = previo.llaves.size;
    const llaves = new Set(previo.llaves);
    enCero.forEach((l) => llaves.add(l));
    if (llaves.size !== antes) {
      dias.set(fecha, { llaves, actualizado: syncTs || new Date().toISOString() });
      cambio = true;
    }
  }
  return { dias, cambio, fecha };
}

async function leerValores() {
  const id = sheets.spreadsheetId();
  try {
    const data = await sheets.request(
      'GET',
      `${sheets.SHEETS_API}/${encodeURIComponent(id)}/values/${encodeURIComponent(`${TAB}!A1:${sheets.columnLetter(HEADERS.length)}`)}?majorDimension=ROWS&valueRenderOption=UNFORMATTED_VALUE`,
    );
    return { existe: true, values: data.values || [] };
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (!/Unable to parse range|400/i.test(msg)) throw e;
    return { existe: false, values: [] };
  }
}

async function crearPestana() {
  const id = sheets.spreadsheetId();
  await sheets.request('POST', `${sheets.SHEETS_API}/${encodeURIComponent(id)}:batchUpdate`, {
    requests: [{ addSheet: { properties: { title: TAB, gridProperties: { rowCount: DIAS_GUARDADOS + 20, columnCount: HEADERS.length, frozenRowCount: 1 } } } }],
  });
}

/** Anota los artículos en 0 de esta foto. Nunca debe tumbar la recepción de la foto. */
async function registrar(articulos, syncTs) {
  const { existe, values } = await leerValores();
  const { dias, cambio, fecha } = combinar(parsear(values), articulos, syncTs);
  if (!cambio) return { cambio: false, fecha, dias: dias.size };
  if (!existe) await crearPestana();
  const id = sheets.spreadsheetId();
  const nuevos = aValores(dias);
  const ultimaCol = sheets.columnLetter(HEADERS.length);
  await sheets.request(
    'PUT',
    `${sheets.SHEETS_API}/${encodeURIComponent(id)}/values/${encodeURIComponent(`${TAB}!A1:${ultimaCol}${nuevos.length}`)}?valueInputOption=RAW`,
    { values: nuevos },
  );
  if (values.length > nuevos.length) {
    await sheets.request(
      'POST',
      `${sheets.SHEETS_API}/${encodeURIComponent(id)}/values/${encodeURIComponent(`${TAB}!A${nuevos.length + 1}:${ultimaCol}${values.length}`)}:clear`,
      {},
    );
  }
  cache = null;
  cacheAt = 0;
  return { cambio: true, fecha, dias: dias.size, enCero: dias.get(fecha).llaves.size };
}

/** Map fecha -> Set de llaves en cero (vacío si aún no hay registro). */
async function leer(opts = {}) {
  const ahora = Date.now();
  if (!opts.force && cache && ahora - cacheAt < CACHE_MS) return cache;
  const { values } = await leerValores();
  const dias = parsear(values);
  const resultado = new Map();
  dias.forEach((d, f) => resultado.set(f, d.llaves));
  cache = resultado;
  cacheAt = ahora;
  return cache;
}

module.exports = {
  TAB,
  HEADERS,
  DIAS_GUARDADOS,
  llaveArticulo,
  registrar,
  leer,
  _test: { combinar, parsear, aValores, llavesEnCero, fechaMX, partirEnCeldas },
};
