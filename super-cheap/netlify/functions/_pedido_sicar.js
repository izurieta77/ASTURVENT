// Datos para la app "Pedido sugerido" leídos de lo que el puente SICAR ya sube:
//   - existencias: foto completa de `articulo` (pestaña `existencias`)
//   - ventas de 7 y 15 días: suma de piezas por artículo de `ventas_articulos`
//
// Entrega el mismo contrato que los reportes de Excel (ver
// pedido-sugerido/js/fuente-datos.js), así la regla del pedido no cambia.

const DIAS = [7, 15];

function texto(v) {
  if (v === undefined || v === null) return '';
  return String(v).trim();
}

function numero(v) {
  if (v === undefined || v === null || v === '') return 0;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function restarDiasISO(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

function activo(row) {
  const v = row && row.activo;
  if (v === undefined || v === null || v === '') return true;
  if (typeof v === 'boolean') return v;
  return !['false', '0', 'no', 'n', 'inactivo'].includes(String(v).trim().toLowerCase());
}

function llaveArticulo(clave, descripcion) {
  const c = texto(clave);
  if (c) return 'C:' + c.toUpperCase();
  const d = texto(descripcion).toLowerCase();
  return d ? 'D:' + d : '';
}

/**
 * Suma piezas vendidas por artículo en [desde, hasta] (fechas YYYY-MM-DD inclusivas).
 * Cada línea de venta cuenta una sola vez aunque esté repetida en la hoja (linea_key).
 */
function sumarVentas(lineas, desde, hasta) {
  const porArticulo = new Map();
  const vistas = new Set();
  for (const l of lineas) {
    if (!activo(l)) continue;
    const f = texto(l.fecha).slice(0, 10);
    if (f < desde || f > hasta) continue;
    const idLinea = texto(l.linea_key) || texto(l.id);
    if (idLinea) {
      if (vistas.has(idLinea)) continue;
      vistas.add(idLinea);
    }
    const llave = llaveArticulo(l.clave, l.producto);
    if (!llave) continue;
    const cantidad = numero(l.cantidad);
    if (!cantidad) continue;
    const actual = porArticulo.get(llave);
    if (actual) actual.cantidad += cantidad;
    else porArticulo.set(llave, { clave: texto(l.clave), descripcion: texto(l.producto), cantidad });
  }
  return Array.from(porArticulo.values()).map((a) => ({ ...a, cantidad: Math.round(a.cantidad * 10000) / 10000 }));
}

/** Última fecha/hora de venta registrada (para saber qué tan al día viene la información). */
function ultimaVenta(lineas) {
  let mejor = null;
  for (const l of lineas) {
    if (!activo(l)) continue;
    const f = texto(l.fecha).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) continue;
    const h = texto(l.hora).slice(0, 8);
    const marca = f + ' ' + (h || '00:00:00');
    if (!mejor || marca > mejor.marca) mejor = { marca, fecha: f, hora: h || null };
  }
  return mejor ? { fecha: mejor.fecha, hora: mejor.hora } : null;
}

/**
 * @param {object} entrada
 * @param {Array} entrada.ventasArticulos   renglones de la pestaña ventas_articulos
 * @param {{sync_ts:string|null, articulos:Array}} entrada.foto  existencias guardadas
 * @param {string} entrada.hoy              YYYY-MM-DD en hora de México
 */
function armarDatosPedido({ ventasArticulos, foto, hoy }) {
  const lineas = Array.isArray(ventasArticulos) ? ventasArticulos : [];
  const ventas = {};
  for (const dias of DIAS) {
    const desde = restarDiasISO(hoy, dias - 1);
    ventas[dias] = { desde, hasta: hoy, articulos: sumarVentas(lineas, desde, hoy) };
  }
  const articulos = ((foto && foto.articulos) || []).map((a) => ({
    clave: texto(a.clave),
    descripcion: texto(a.descripcion),
    existencia: a.existencia ?? null,
    minimo: a.minimo ?? null,
    maximo: a.maximo ?? null,
    precioCompra: a.precio_compra ?? null,
    factor: a.factor ?? null,
    proveedor: '',
    departamento: texto(a.departamento),
  }));
  return {
    ok: true,
    fuente: 'sicar',
    hoy,
    existencias: { sync_ts: (foto && foto.sync_ts) || null, total: articulos.length, articulos },
    ventas,
    ultima_venta: ultimaVenta(lineas),
  };
}

module.exports = { armarDatosPedido, sumarVentas, ultimaVenta, llaveArticulo, restarDiasISO };
