const crypto = require('crypto');
const { corsHeaders, json, verifyToken, bearer } = require('./_lib');
const gcs = require('./_gcs');
const store = require('./_sheets_store');
const ventasIngest = require('./_ventas_ingest');
const { createReadCache, resolvePlanComprasDesde } = require('./_cost_controls');
const existenciasStore = require('./_existencias_store');
const agotadosStore = require('./_agotados_store');
const { armarDatosPedido } = require('./_pedido_sicar');

const TABLAS_LISTA = ['ventas', 'ventas_articulos', 'compras', 'gastos', 'nomina'];
const TABLAS_INSERTAR = ['compras', 'gastos', 'nomina'];
const REQUERIDOS = {
  compras: ['fecha', 'proveedor', 'total'],
  gastos: ['fecha', 'concepto', 'categoria', 'total'],
  nomina: ['periodo', 'fecha', 'empleado', 'monto'],
};
const COLUMNAS = {
  compras: ['id', 'fecha', 'hora', 'proveedor', 'subtotal', 'iva', 'ieps', 'total', 'impuestos_estimados', 'categoria', 'clasificacion', 'conceptos', 'foto_url', 'fotos', 'raw_ocr', 'activo'],
  gastos: ['id', 'fecha', 'hora', 'concepto', 'categoria', 'clasificacion', 'subtotal', 'iva', 'ieps', 'total', 'impuestos_estimados', 'foto_url', 'fotos', 'activo'],
  nomina: ['id', 'periodo', 'fecha', 'empleado', 'monto', 'tipo', 'activo'],
};
const COLS_NUMERIC = new Set(['subtotal', 'iva', 'ieps', 'total', 'monto', 'cantidad', 'precio', 'importe', 'items']);
const META_MARGEN = Number(process.env.META_MARGEN) || 20;
const READ_CACHE = createReadCache();
const READ_TTL_MS = Math.max(30000, Number(process.env.SC_READ_CACHE_MS) || 5 * 60 * 1000);
const ALERTAS_TTL_MS = Math.max(15000, Number(process.env.SC_ALERTAS_CACHE_MS) || 60 * 1000);
const PLAN_COMPRAS_TTL_MS = Math.max(60000, Number(process.env.SC_PLAN_COMPRAS_CACHE_MS) || 6 * 60 * 60 * 1000);
const PLAN_COMPRAS_LOOKBACK_DAYS = Math.max(30, Number(process.env.SC_PLAN_COMPRAS_LOOKBACK_DAYS) || 120);
const AJUSTE_INVENTARIO_OLVIDADO_PREFIX = 'sicar_inventory_forgotten:';
const AJUSTE_INVENTARIO_GENERAL = 0.02;
const AJUSTE_INVENTARIO_VINOS_LICORES = 0.01;
const PATRON_VINOS_LICORES = [
  'vino', 'vinos', 'licor', 'licores', 'tequila', 'mezcal', 'whisky', 'whiskey',
  'ron', 'vodka', 'brandy', 'cognac', 'ginebra', 'gin', 'champagne', 'champana',
  'champaña', 'sidra', 'cerveza', 'cervezas', 'bacardi', 'buchanan', 'cuervo',
  'herradura', 'smirnoff', 'absolut', 'baileys', 'aperol', 'campari',
  'modelo', 'victoria', 'tecate', 'pacifico', 'stella', 'miller', 'new mix',
].join('|');

const CATEGORIAS_PLAN_COMPRA = [
  { categoria: 'Vinos y licores', re: new RegExp(PATRON_VINOS_LICORES, 'i') },
  { categoria: 'Comida preparada', re: /\b(torta|sandwich|baguette|cargo por porcion|mezcla de la casa)\b/i },
  { categoria: 'Bebidas', re: /\b(coca|cocacola|pepsi|sprite|fanta|fresca|sidral|jarrito|boing|jumex|del valle|gatorade|powerade|suero|electrolit|agua|ciel|bonafont|refresco|jugo|leche|yogurt|yakult|amper|monster|fuze|delaware|penafiel|selz|vive 100|red bull|hielo)\b/i },
  { categoria: 'Dulces y botanas', re: /\b(sabrita|ruffles|dorito|doritos|cheeto|cheetos|takis|chips|papas|cacahuate|botana|palomita|dulce|chocolate|mazapan|paleta|chicle|gomita|galleta|marinela|pinguino|gansito|submarino|bubu|kinder|snicker|m&m|panditas|bolzaza|churrumais|clorets|tutsi|picafresa|pikaros|kiyakis|pollitos|trident|orbit|alfajor|canasta)\b/i },
  { categoria: 'Pan y reposteria', re: /\b(pan|bimbo|tortilla|tortillina|cuernito|concha|bolillo|telera|pastel|panque|reposteria|donita|donitas|donas|roles|nito|duo nito|rebanadas|crossantines|croissantines)\b/i },
  { categoria: 'Abarrotes', re: /\b(arroz|frijol|aceite|atun|sardina|sopa|pasta|azucar|sal|cafe|huevo|mayonesa|catsup|salsa|lata|conserva|harina|cereal|avena|consome|knorr)\b/i },
  { categoria: 'Limpieza', re: /\b(cloro|detergente|fabuloso|pinol|suavitel|jabon|escoba|trapeador|bolsa basura|limpiador|desinfectante|servitoalla)\b/i },
  { categoria: 'Cuidado personal', re: /\b(shampoo|desodorante|pasta dental|cepillo|crema|rastrillo|papel higienico|toalla femenina|panal|panales|gel|talco)\b/i },
  { categoria: 'Cigarros', re: /\b(cigarro|cigarros|marlboro|pall mall|camel|chesterfield|delicados|montana|lucky|faritos)\b/i },
  { categoria: 'Papeleria y varios', re: /\b(estampa|estampas|sobre|pluma|lapiz|cuaderno|cinta|encendedor|vaso|plato|servilleta|popote|bolsa)\b/i },
];

const GASTOS_FIJOS_MENSUALES = [
  { key: 'luz', concepto: 'Luz mensual', categoria: 'servicios', total: 15000 },
  { key: 'mantenimiento_equipo', concepto: 'Mantenimiento de equipo mensual', categoria: 'mantenimiento', total: 2000 },
  { key: 'limpieza', concepto: 'Productos de limpieza mensual', categoria: 'limpieza', total: 1200 },
];
const NOMINA_AUTOMATICA = [
  { key: 'encargada_tienda_extra', empleado: 'Encargada de tienda extra', tipo: 'sueldo_extra_encargada', meses: 28, mensual: 13000 },
  { key: 'ayudante_adicional', empleado: 'Ayudante adicional', tipo: 'ayudante_adicional', meses: 27, semanal: 2300 },
];

function r2(n) {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}
function fechaValida(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}
const MX_OFFSET_MS = 6 * 60 * 60 * 1000;
function ahoraMX() { return new Date(Date.now() - MX_OFFSET_MS); }
function hoyISO() { return ahoraMX().toISOString().slice(0, 10); }
function ayerISO() {
  const d = ahoraMX();
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
function restarDiasISO(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}
function sumarDiasISO(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function diasEntre(desdeISO, hastaISO) {
  const a = new Date(`${desdeISO}T00:00:00Z`);
  const b = new Date(`${hastaISO}T00:00:00Z`);
  return Math.max(1, Math.round((b - a) / 86400000) + 1);
}
function inicioMesISO(iso) { return `${iso.slice(0, 7)}-01`; }
function sumarMesISO(inicioMes, n = 1) {
  const d = new Date(`${inicioMes}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}
function finMesISO(inicioMes) { return restarDiasISO(sumarMesISO(inicioMes, 1), 1); }
function maxISO(a, b) { return !a ? b : (!b ? a : (a > b ? a : b)); }
function minISO(a, b) { return !a ? b : (!b ? a : (a < b ? a : b)); }
function cacheRead(key, ttlMs, loader) { return READ_CACHE.getOrSet(key, ttlMs, loader); }
function cacheKey(prefix, parts) { return `${prefix}:${parts.map((p) => JSON.stringify(p ?? null)).join('|')}`; }
function txt(s) { return String(s || '').trim(); }
function textoSinAcentos(s) { return txt(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
function textoPlanKey(s) { return textoSinAcentos(s).replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim(); }
function clavePlanKey(s) { return textoPlanKey(s).replace(/\s+/g, ''); }
function categoriaPlanCompra(categoria, producto, clave) {
  const cat = txt(categoria);
  if (cat && !/^sin categor/i.test(textoSinAcentos(cat))) return cat;
  const texto = textoSinAcentos([producto, clave].filter(Boolean).join(' '));
  const match = CATEGORIAS_PLAN_COMPRA.find((c) => c.re.test(texto));
  return match ? match.categoria : 'Sin categoria';
}
function parseJsonArraySeguro(s) {
  if (!s) return [];
  try { const v = JSON.parse(String(s)); return Array.isArray(v) ? v : []; } catch (_) { return []; }
}

async function dataRows(tabla, desde, hasta) {
  const all = await store.readAll();
  return (all[tabla] || []).filter((r) => store.isActive(r) && store.between(r, desde, hasta));
}
function groupBy(rows, keyFn) {
  const map = new Map();
  rows.forEach((row) => {
    const key = keyFn(row);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(row);
  });
  return map;
}

async function gastosFijosRango(desde, hasta) {
  if (!desde || !hasta || desde > hasta) return { total: 0, filas: [], categorias: [] };
  const filas = [];
  let mes = inicioMesISO(desde);
  const fin = inicioMesISO(hasta);
  while (mes <= fin) {
    const ini = mes;
    const finM = finMesISO(mes);
    const traslapeDesde = maxISO(desde, ini);
    const traslapeHasta = minISO(hasta, finM);
    if (traslapeDesde <= traslapeHasta) {
      const diasMes = diasEntre(ini, finM);
      const dias = diasEntre(traslapeDesde, traslapeHasta);
      for (const g of GASTOS_FIJOS_MENSUALES) {
        const total = r2(g.total * dias / diasMes);
        filas.push({
          id: `auto:${g.key}:${mes}`,
          fecha: traslapeHasta,
          concepto: `${g.concepto} (${mes})`,
          categoria: g.categoria,
          total,
          activo: true,
          automatico: true,
        });
      }
    }
    mes = sumarMesISO(mes, 1);
  }
  const categorias = Array.from(groupBy(filas, (r) => r.categoria), ([categoria, rs]) => ({
    categoria,
    total: r2(rs.reduce((sum, r) => sum + Number(r.total || 0), 0)),
  }));
  return { total: r2(filas.reduce((sum, r) => sum + Number(r.total || 0), 0)), filas, categorias };
}

async function nominaAutomaticaRango(desde, hasta) {
  if (!desde || !hasta || desde > hasta) return { total: 0, filas: [] };
  const primerMes = await primerMesConVentas();
  if (!primerMes) return { total: 0, filas: [] };
  const startMonth = inicioMesISO(primerMes);
  const filas = [];
  for (const item of NOMINA_AUTOMATICA) {
    for (let i = 0; i < item.meses; i += 1) {
      const mes = sumarMesISO(startMonth, i);
      const fecha = finMesISO(mes);
      if (fecha < desde || fecha > hasta) continue;
      const monto = item.mensual ? item.mensual : r2((item.semanal || 0) * 52 / 12);
      filas.push({
        id: `auto:${item.key}:${mes}`,
        periodo: mes.slice(0, 7),
        fecha,
        empleado: item.empleado,
        monto,
        tipo: item.tipo,
        activo: true,
        automatico: true,
      });
    }
  }
  return { total: r2(filas.reduce((sum, r) => sum + Number(r.monto || 0), 0)), filas };
}

async function primerDiaOperacion() {
  const all = await store.readAll();
  const fechas = []
    .concat((all.ventas || []), (all.compras || []))
    .filter(store.isActive)
    .map((r) => txt(r.fecha).slice(0, 10))
    .filter(fechaValida)
    .sort();
  return fechas[0] || null;
}
async function primerMesConVentas() {
  const f = await primerDiaOperacion();
  return f ? inicioMesISO(f) : null;
}

async function kpisRango(desde, hasta) {
  return cacheRead(cacheKey('sheets:kpisRango', [desde, hasta]), READ_TTL_MS, async () => {
    const [ventas, compras, gastos, nomina, gastosFijos, nominaAuto] = await Promise.all([
      dataRows('ventas', desde, hasta),
      dataRows('compras', desde, hasta),
      dataRows('gastos', desde, hasta),
      dataRows('nomina', desde, hasta),
      gastosFijosRango(desde, hasta),
      nominaAutomaticaRango(desde, hasta),
    ]);
    const totalVentas = r2(ventas.reduce((s, r) => s + Number(r.total || 0), 0));
    const totalCompras = r2(compras.reduce((s, r) => s + Number(r.total || 0), 0));
    const totalGastos = r2(gastos.reduce((s, r) => s + Number(r.total || 0), 0) + gastosFijos.total);
    const totalNomina = r2(nomina.reduce((s, r) => s + Number(r.monto || 0), 0) + nominaAuto.total);
    const utilidad = r2(totalVentas - totalCompras - totalGastos - totalNomina);
    return {
      ventas: totalVentas,
      compras: totalCompras,
      gastos: totalGastos,
      nomina: totalNomina,
      utilidad,
      margen: totalVentas > 0 ? (utilidad / totalVentas) * 100 : 0,
      iva_compras: r2(compras.reduce((s, r) => s + Number(r.iva || 0), 0)),
      ieps_compras: r2(compras.reduce((s, r) => s + Number(r.ieps || 0), 0)),
    };
  });
}

async function serieVentas(desde, hasta) {
  return cacheRead(cacheKey('sheets:serieVentas', [desde, hasta]), READ_TTL_MS, async () => {
    const ventas = await dataRows('ventas', desde, hasta);
    return Array.from(groupBy(ventas, (r) => r.fecha), ([fecha, rows]) => ({
      fecha,
      total: r2(rows.reduce((s, r) => s + Number(r.total || 0), 0)),
    })).sort((a, b) => a.fecha.localeCompare(b.fecha));
  });
}

async function topProveedores(desde, hasta, limite = 10) {
  const compras = await dataRows('compras', desde, hasta);
  return Array.from(groupBy(compras, (r) => txt(r.proveedor) || 'Sin proveedor'), ([proveedor, rows]) => ({
    proveedor,
    total: r2(rows.reduce((s, r) => s + Number(r.total || 0), 0)),
    conteo: rows.length,
  })).sort((a, b) => b.total - a.total).slice(0, limite);
}

async function topCategoriasGasto(desde, hasta, limite = 10) {
  const [gastos, fijos] = await Promise.all([dataRows('gastos', desde, hasta), gastosFijosRango(desde, hasta)]);
  const map = new Map();
  gastos.forEach((r) => map.set(txt(r.categoria) || 'Sin categoria', r2((map.get(txt(r.categoria) || 'Sin categoria') || 0) + Number(r.total || 0))));
  fijos.categorias.forEach((r) => map.set(r.categoria, r2((map.get(r.categoria) || 0) + r.total)));
  return Array.from(map, ([categoria, total]) => ({ categoria, total })).sort((a, b) => b.total - a.total).slice(0, limite);
}

async function resumen(cors, q) {
  const { desde, hasta } = q;
  if (!fechaValida(desde) || !fechaValida(hasta)) return json(400, cors, { ok: false, error: 'desde/hasta deben ser fechas YYYY-MM-DD' });
  const [k, serie, gastosCatRows] = await Promise.all([kpisRango(desde, hasta), serieVentas(desde, hasta), topCategoriasGasto(desde, hasta, 100)]);
  return json(200, cors, {
    ok: true,
    kpis: {
      ventas: k.ventas, compras: k.compras, gastos: k.gastos, nomina: k.nomina,
      utilidad: k.utilidad, margen: k.margen, iva_compras: k.iva_compras, ieps_compras: k.ieps_compras,
    },
    serie_ventas: serie,
    gastos_por_categoria: gastosCatRows,
    storage: 'sheets',
  });
}

async function tendenciaComprasVentas(cors, q) {
  const agrupar = String(q.agrupar || 'mes').toLowerCase();
  const hasta = fechaValida(q.hasta) ? q.hasta : hoyISO();
  const desde = fechaValida(q.desde) ? q.desde : (await primerDiaOperacion() || inicioMesISO(hasta));
  if (!['mes', 'dia'].includes(agrupar)) return json(400, cors, { ok: false, error: 'agrupar debe ser mes o dia' });
  const [ventas, compras] = await Promise.all([dataRows('ventas', desde, hasta), dataRows('compras', desde, hasta)]);
  const map = new Map();
  function item(periodo) {
    if (!map.has(periodo)) map.set(periodo, {
      periodo, ventas: 0, tickets: 0, compras: 0, compras_registros: 0, compras_manual: 0,
      compras_inventario_sicar: 0, compras_ajuste_olvidado: 0, compras_existencia_negativa: 0, compras_otras_sicar: 0,
    });
    return map.get(periodo);
  }
  const period = (f) => agrupar === 'dia' ? f : String(f).slice(0, 7);
  ventas.forEach((r) => { const p = item(period(r.fecha)); p.ventas += Number(r.total || 0); p.tickets += 1; });
  compras.forEach((r) => {
    const p = item(period(r.fecha));
    const total = Number(r.total || 0);
    const raw = String(r.raw_ocr || '');
    p.compras += total;
    p.compras_registros += 1;
    if (raw.startsWith('sicar_inventory:')) p.compras_inventario_sicar += total;
    else if (raw.startsWith(AJUSTE_INVENTARIO_OLVIDADO_PREFIX)) p.compras_ajuste_olvidado += total;
    else if (raw.startsWith('sicar_negative_stock:')) p.compras_existencia_negativa += total;
    else if (raw.startsWith('sicar_')) p.compras_otras_sicar += total;
    else p.compras_manual += total;
  });
  const periodos = Array.from(map.values()).sort((a, b) => a.periodo.localeCompare(b.periodo)).map((r) => {
    const ventasTotal = r2(r.ventas);
    const comprasTotal = r2(r.compras);
    return {
      ...r,
      ventas: ventasTotal,
      compras: comprasTotal,
      compras_manual: r2(r.compras_manual),
      compras_inventario_sicar: r2(r.compras_inventario_sicar),
      compras_ajuste_olvidado: r2(r.compras_ajuste_olvidado),
      compras_existencia_negativa: r2(r.compras_existencia_negativa),
      compras_otras_sicar: r2(r.compras_otras_sicar),
      brecha: r2(ventasTotal - comprasTotal),
      utilidad_bruta_antes_gastos: r2(ventasTotal - comprasTotal),
      compras_pct_ventas: ventasTotal > 0 ? r2((comprasTotal / ventasTotal) * 100) : null,
      compras_mayores_ventas: comprasTotal > ventasTotal,
      sin_ventas_con_compras: ventasTotal === 0 && comprasTotal > 0,
    };
  });
  const resumenOut = periodos.reduce((acc, r) => {
    acc.total_ventas = r2(acc.total_ventas + r.ventas);
    acc.total_compras = r2(acc.total_compras + r.compras);
    acc.compras_manual = r2(acc.compras_manual + r.compras_manual);
    acc.compras_inventario_sicar = r2(acc.compras_inventario_sicar + r.compras_inventario_sicar);
    acc.compras_ajuste_olvidado = r2(acc.compras_ajuste_olvidado + r.compras_ajuste_olvidado);
    acc.compras_existencia_negativa = r2(acc.compras_existencia_negativa + r.compras_existencia_negativa);
    acc.compras_otras_sicar = r2(acc.compras_otras_sicar + r.compras_otras_sicar);
    if (r.compras_mayores_ventas) acc.periodos_compras_mayores_ventas += 1;
    if (r.sin_ventas_con_compras) acc.periodos_sin_ventas_con_compras += 1;
    if (!acc.peor_periodo || r.brecha < acc.peor_periodo.brecha) acc.peor_periodo = { periodo: r.periodo, ventas: r.ventas, compras: r.compras, brecha: r.brecha };
    return acc;
  }, { total_ventas: 0, total_compras: 0, compras_manual: 0, compras_inventario_sicar: 0, compras_ajuste_olvidado: 0, compras_existencia_negativa: 0, compras_otras_sicar: 0, periodos_compras_mayores_ventas: 0, periodos_sin_ventas_con_compras: 0, peor_periodo: null });
  resumenOut.total_brecha = r2(resumenOut.total_ventas - resumenOut.total_compras);
  resumenOut.compras_pct_ventas = resumenOut.total_ventas > 0 ? r2((resumenOut.total_compras / resumenOut.total_ventas) * 100) : null;
  resumenOut.periodos = periodos.length;
  return json(200, cors, { ok: true, filtros: { desde, hasta, agrupar }, resumen: resumenOut, periodos, storage: 'sheets' });
}

async function ventasPanel(cors, q) {
  const { desde, hasta } = q;
  const caja = txt(q.caja);
  const pago = txt(q.pago);
  const limite = Math.min(50, Math.max(5, Number(q.limite) || 10));
  if (!fechaValida(desde) || !fechaValida(hasta)) return json(400, cors, { ok: false, error: 'desde/hasta deben ser fechas YYYY-MM-DD' });
  const [baseKpis, ventasRaw, detalleRaw] = await Promise.all([kpisRango(desde, hasta), dataRows('ventas', desde, hasta), dataRows('ventas_articulos', desde, hasta)]);
  const ventas = ventasRaw.filter((r) => !pago || r.forma_pago === pago);
  const detalle = detalleRaw.filter((r) => (!caja || r.caja === caja) && (!pago || r.forma_pago === pago));
  const useDetalle = Boolean(caja);
  const base = useDetalle ? detalle : ventas;
  const totalVentas = r2(base.reduce((s, r) => s + Number(useDetalle ? r.importe : r.total || 0), 0));
  const tickets = new Set(base.map((r) => r.ticket_id || r.id)).size;
  const items = r2(base.reduce((s, r) => s + Number(useDetalle ? r.cantidad : r.items || 0), 0));
  const serie = Array.from(groupBy(base, (r) => r.fecha), ([fecha, rows]) => ({
    fecha,
    total: r2(rows.reduce((s, r) => s + Number(useDetalle ? r.importe : r.total || 0), 0)),
    tickets: new Set(rows.map((r) => r.ticket_id || r.id)).size,
    items: r2(rows.reduce((s, r) => s + Number(useDetalle ? r.cantidad : r.items || 0), 0)),
  })).sort((a, b) => a.fecha.localeCompare(b.fecha));
  const top = Array.from(groupBy(detalle, (r) => `${r.producto || r.clave}|${r.clave || ''}`), ([key, rows]) => ({
    producto: rows[0]?.producto || rows[0]?.clave || 'Sin nombre',
    clave: rows[0]?.clave || '',
    cantidad: r2(rows.reduce((s, r) => s + Number(r.cantidad || 0), 0)),
    importe: r2(rows.reduce((s, r) => s + Number(r.importe || 0), 0)),
    tickets: new Set(rows.map((r) => r.ticket_id)).size,
  })).sort((a, b) => b.importe - a.importe).slice(0, limite);
  const pagoRows = Array.from(groupBy(useDetalle ? detalle : ventas, (r) => r.forma_pago || 'desconocido'), ([forma_pago, rows]) => ({
    forma_pago,
    total: r2(rows.reduce((s, r) => s + Number(useDetalle ? r.importe : r.total || 0), 0)),
    tickets: new Set(rows.map((r) => r.ticket_id || r.id)).size,
  })).sort((a, b) => b.total - a.total);
  const pagosTotal = pagoRows.reduce((s, r) => s + r.total, 0) || 1;
  const horas = Array.from(groupBy(detalle.filter((r) => r.hora), (r) => String(r.hora).slice(0, 2)), ([hora, rows]) => ({
    hora: `${String(hora).padStart(2, '0')}:00`,
    total: r2(rows.reduce((s, r) => s + Number(r.importe || 0), 0)),
    tickets: new Set(rows.map((r) => r.ticket_id)).size,
  })).sort((a, b) => a.hora.localeCompare(b.hora));
  const ultima = base.map((r) => r.ts).filter(Boolean).sort().slice(-1)[0] || null;
  return json(200, cors, {
    ok: true,
    detalle_disponible: true,
    filtros: { desde, hasta, caja, pago },
    kpis: {
      ...baseKpis,
      ventas: totalVentas,
      utilidad: r2(totalVentas - baseKpis.compras - baseKpis.gastos - baseKpis.nomina),
      margen: totalVentas > 0 ? ((totalVentas - baseKpis.compras - baseKpis.gastos - baseKpis.nomina) / totalVentas) * 100 : 0,
      tickets,
      items,
      ticket_promedio: tickets > 0 ? totalVentas / tickets : 0,
    },
    serie_ventas: serie,
    top_articulos: top,
    formas_pago: pagoRows.map((r) => ({ ...r, pct: Number(((r.total / pagosTotal) * 100).toFixed(1)) })),
    por_hora: horas,
    cajas: Array.from(new Set(detalleRaw.map((r) => r.caja).filter(Boolean))).sort(),
    pagos: Array.from(new Set(ventasRaw.map((r) => r.forma_pago || 'desconocido'))).sort(),
    ultima_venta: ultima,
    storage: 'sheets',
  });
}

function costoDesdeConcepto(concepto) {
  if (!concepto || typeof concepto !== 'object') return null;
  const directo = Number(concepto.costo_unitario ?? concepto.costo ?? concepto.precio_compra ?? concepto.ultimo_costo ?? concepto.costo_promedio);
  if (Number.isFinite(directo) && directo > 0) return directo;
  const importe = Number(concepto.importe ?? concepto.total ?? concepto.monto);
  const cantidad = Number(concepto.cantidad);
  return Number.isFinite(importe) && importe > 0 && Number.isFinite(cantidad) && cantidad > 0 ? importe / cantidad : null;
}
function productoClaveDesdeConcepto(concepto) {
  const desc = txt(concepto && concepto.descripcion).replace(/^\s*[\d.,]+\s+unidad(?:es)?\s*/i, '').trim();
  let clave = txt(concepto && (concepto.clave || concepto.codigo || concepto.sku));
  let producto = desc;
  const m = /\(([^()]+)\)\s*$/.exec(producto);
  if (m) {
    if (!clave) clave = m[1].trim();
    producto = producto.slice(0, m.index).trim();
  }
  return { producto, clave };
}
async function costosUnitariosPlanCompra(hasta) {
  const compras = (await dataRows('compras', '', hasta)).filter((r) => r.conceptos);
  compras.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  const porClave = new Map();
  const porProducto = new Map();
  for (const row of compras.slice(0, 20000)) {
    for (const c of parseJsonArraySeguro(row.conceptos)) {
      const costo = costoDesdeConcepto(c);
      if (!(costo > 0)) continue;
      const info = productoClaveDesdeConcepto(c);
      const dato = { costo: r2(costo), fecha: row.fecha || null, proveedor: row.proveedor || '', origen: String(row.raw_ocr || '').startsWith('sicar_') ? 'SICAR' : 'ticket' };
      const ck = clavePlanKey(info.clave);
      const pk = textoPlanKey(info.producto);
      if (ck && !porClave.has(ck)) porClave.set(ck, { ...dato, metodo: 'clave' });
      if (pk && !porProducto.has(pk)) porProducto.set(pk, { ...dato, metodo: 'producto' });
    }
  }
  return { porClave, porProducto };
}

async function planComprasSemanal(cors, q) {
  const hoy = hoyISO();
  const hasta = fechaValida(q.hasta) ? q.hasta : hoy;
  const desde = resolvePlanComprasDesde({ desde: q.desde, hasta, hoy, maxLookbackDays: PLAN_COMPRAS_LOOKBACK_DAYS });
  const limite = Math.min(3000, Math.max(50, Number(q.limite) || 1500));
  if (desde > hasta) return json(400, cors, { ok: false, error: 'desde no puede ser mayor que hasta' });
  const semanasPeriodo = Math.max(1, Math.ceil(diasEntre(desde, hasta) / 7));
  const [detalle, costos] = await Promise.all([dataRows('ventas_articulos', desde, hasta), costosUnitariosPlanCompra(hasta)]);
  const groups = new Map();
  detalle.filter((r) => r.producto || r.clave).forEach((r) => {
    const key = `${r.categoria || r.departamento || ''}|${r.producto || r.clave}|${r.clave || ''}`;
    if (!groups.has(key)) groups.set(key, { categoria: r.categoria || r.departamento || 'Sin categoria', producto: r.producto || r.clave || 'Sin nombre', clave: r.clave || '', cantidad: 0, importe: 0, fechas: new Set(), tickets: new Set() });
    const g = groups.get(key);
    g.cantidad += Number(r.cantidad || 0);
    g.importe += Number(r.importe || 0);
    if (r.fecha) g.fechas.add(r.fecha);
    if (r.ticket_id) g.tickets.add(r.ticket_id);
  });
  const productos = Array.from(groups.values()).map((g) => {
    const precioPromedio = g.cantidad > 0 ? r2(g.importe / g.cantidad) : 0;
    const piezasSemana = r2(g.cantidad / semanasPeriodo);
    const baseCompra = piezasSemana >= 0.25 ? Math.ceil(piezasSemana) : 0;
    const colchon = precioPromedio > 0 && precioPromedio <= 100 ? (piezasSemana >= 2 ? 2 : (piezasSemana >= 1 ? 1 : 0)) : 0;
    const compraSugerida = baseCompra + colchon;
    const categoria = categoriaPlanCompra(g.categoria, g.producto, g.clave);
    const costo = costos.porClave.get(clavePlanKey(g.clave)) || (!g.clave ? costos.porProducto.get(textoPlanKey(g.producto)) : null);
    const costoUnitario = costo && costo.costo > 0 ? r2(costo.costo) : null;
    const costoSemana = costoUnitario !== null && compraSugerida > 0 ? r2(costoUnitario * compraSugerida) : null;
    const semanasConVenta = new Set(Array.from(g.fechas).map((f) => `${f.slice(0, 4)}-${f.slice(5, 7)}-${Math.ceil(Number(f.slice(8, 10)) / 7)}`)).size;
    return {
      categoria, producto: g.producto, clave: g.clave, unidades_anio: r2(g.cantidad), importe_anio: r2(g.importe),
      semanas_con_venta: semanasConVenta, dias_con_venta: g.fechas.size, tickets: g.tickets.size,
      piezas_semana: piezasSemana, precio_promedio: precioPromedio, compra_base_semana: baseCompra,
      colchon_piezas: colchon, compra_sugerida_semana: compraSugerida, costo_unitario: costoUnitario,
      costo_semana: costoSemana, costo_fecha: costo ? costo.fecha : null, costo_origen: costo ? costo.origen : '',
      costo_proveedor: costo ? costo.proveedor : '', costo_metodo: costo ? costo.metodo : '',
      costo_confianza: costoUnitario === null ? 'sin_costo' : (costo.metodo === 'clave' && costo.origen === 'SICAR' ? 'alta' : (costo.metodo === 'clave' ? 'media' : 'baja')),
      prioridad: (piezasSemana >= 5 || semanasConVenta >= Math.max(4, semanasPeriodo * 0.55)) ? 'alta' : (piezasSemana >= 1 || semanasConVenta >= 2 ? 'media' : 'baja'),
    };
  }).sort((a, b) => a.categoria.localeCompare(b.categoria) || b.piezas_semana - a.piezas_semana || b.importe_anio - a.importe_anio).slice(0, limite);
  const porCategoria = new Map();
  const resumenOut = productos.reduce((acc, p) => {
    acc.total_productos += 1;
    if (p.compra_sugerida_semana > 0) acc.productos_sugeridos += 1;
    acc.piezas_semana_total = r2(acc.piezas_semana_total + p.piezas_semana);
    acc.compra_sugerida_total += p.compra_sugerida_semana;
    if (p.colchon_piezas > 0) acc.productos_colchon += 1;
    if (p.costo_semana !== null) { acc.costo_estimado_semana = r2(acc.costo_estimado_semana + p.costo_semana); if (p.compra_sugerida_semana > 0) acc.productos_con_costo += 1; }
    else if (p.compra_sugerida_semana > 0) acc.productos_sin_costo += 1;
    const cat = porCategoria.get(p.categoria) || { categoria: p.categoria, productos: 0, piezas_semana: 0, compra_sugerida_semana: 0, importe_anio: 0, costo_estimado_semana: 0, productos_sin_costo: 0 };
    cat.productos += 1; cat.piezas_semana = r2(cat.piezas_semana + p.piezas_semana); cat.compra_sugerida_semana += p.compra_sugerida_semana; cat.importe_anio = r2(cat.importe_anio + p.importe_anio);
    if (p.costo_semana !== null) cat.costo_estimado_semana = r2(cat.costo_estimado_semana + p.costo_semana); else if (p.compra_sugerida_semana > 0) cat.productos_sin_costo += 1;
    porCategoria.set(p.categoria, cat);
    return acc;
  }, { total_productos: 0, productos_sugeridos: 0, categorias: 0, semanas_periodo: semanasPeriodo, piezas_semana_total: 0, compra_sugerida_total: 0, productos_colchon: 0, costo_estimado_semana: 0, productos_con_costo: 0, productos_sin_costo: 0 });
  resumenOut.categorias = porCategoria.size;
  return json(200, cors, {
    ok: true, detalle_disponible: true, filtros: { desde, hasta, limite },
    regla: { base: 'ceil(piezas vendidas por semana en el periodo)', colchon: '+2 maximo si precio promedio no excede 100 pesos: +2 desde 2 pzas/sem, +1 desde 1 pza/sem, 0 si rota menos' },
    resumen: resumenOut,
    categorias: Array.from(porCategoria.values()).sort((a, b) => b.compra_sugerida_semana - a.compra_sugerida_semana || a.categoria.localeCompare(b.categoria)),
    productos,
    storage: 'sheets',
  });
}

function normalizarFila(row) {
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (k.startsWith('_')) continue;
    out[k] = COLS_NUMERIC.has(k) ? Number(v || 0) : v;
  }
  return out;
}
async function lista(cors, q) {
  const tabla = String(q.tabla || '');
  const desde = q.desde;
  const hasta = q.hasta;
  if (!TABLAS_LISTA.includes(tabla)) return json(400, cors, { ok: false, error: 'tabla invalida (ventas|ventas_articulos|compras|gastos|nomina)' });
  if ((desde && !fechaValida(desde)) || (hasta && !fechaValida(hasta))) return json(400, cors, { ok: false, error: 'desde/hasta deben ser fechas YYYY-MM-DD' });
  let rows = (await dataRows(tabla, desde, hasta)).map(normalizarFila).sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || ''))).slice(0, 1000);
  const primerMes = await primerMesConVentas();
  const rangoDesde = desde || primerMes;
  const rangoHasta = hasta || hoyISO();
  if (tabla === 'gastos' && rangoDesde && rangoHasta) rows = rows.concat((await gastosFijosRango(rangoDesde, rangoHasta)).filas);
  if (tabla === 'nomina' && rangoDesde && rangoHasta) rows = rows.concat((await nominaAutomaticaRango(rangoDesde, rangoHasta)).filas);
  rows.sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
  return json(200, cors, { ok: true, filas: rows, storage: 'sheets' });
}

async function resumenInventarioSicar(cors, q) {
  const { desde, hasta } = q;
  const agrupar = String(q.agrupar || 'mes').toLowerCase();
  if (!fechaValida(desde) || !fechaValida(hasta)) return json(400, cors, { ok: false, error: 'desde/hasta deben ser fechas YYYY-MM-DD' });
  const rows = (await dataRows('compras', desde, hasta)).filter((r) => String(r.raw_ocr || '').startsWith('sicar_inventory:'));
  const grupos = Array.from(groupBy(rows, (r) => agrupar === 'dia' ? r.fecha : String(r.fecha).slice(0, 7)), ([periodo, rs]) => ({
    periodo, movimientos: rs.length, total: r2(rs.reduce((s, r) => s + Number(r.total || 0), 0)),
    primera: rs.map((r) => r.fecha).sort()[0] || null, ultima: rs.map((r) => r.fecha).sort().slice(-1)[0] || null,
    max_total: r2(Math.max(0, ...rs.map((r) => Number(r.total || 0)))),
  })).sort((a, b) => a.periodo.localeCompare(b.periodo));
  return json(200, cors, {
    ok: true,
    resumen: {
      movimientos: rows.length,
      total: r2(rows.reduce((s, r) => s + Number(r.total || 0), 0)),
      primera: rows.map((r) => r.fecha).sort()[0] || null,
      ultima: rows.map((r) => r.fecha).sort().slice(-1)[0] || null,
      max_total: r2(Math.max(0, ...rows.map((r) => Number(r.total || 0)))),
    },
    periodos: grupos,
    storage: 'sheets',
  });
}

function esVinosLicores(row) {
  return new RegExp(PATRON_VINOS_LICORES, 'i').test(`${row.categoria || ''} ${row.clasificacion || ''} ${row.conceptos || ''}`);
}
async function calcularAjusteInventarioOlvidado(desde, hasta) {
  const rows = (await dataRows('compras', desde, hasta)).filter((r) => String(r.raw_ocr || '').startsWith('sicar_inventory:') && Number(r.total || 0) > 0);
  const map = new Map();
  rows.forEach((r) => {
    const periodo = String(r.fecha).slice(0, 7);
    const segmento = esVinosLicores(r) ? 'vinos_licores' : 'general';
    const porcentaje = segmento === 'vinos_licores' ? AJUSTE_INVENTARIO_VINOS_LICORES : AJUSTE_INVENTARIO_GENERAL;
    const key = `${periodo}|${segmento}`;
    const cur = map.get(key) || { periodo, segmento, porcentaje, movimientos: 0, base_total: 0, ajuste_total: 0, primera: r.fecha, ultima: r.fecha };
    cur.movimientos += 1;
    cur.base_total = r2(cur.base_total + Number(r.total || 0));
    cur.ajuste_total = r2(cur.ajuste_total + Number(r.total || 0) * porcentaje);
    cur.primera = minISO(cur.primera, r.fecha);
    cur.ultima = maxISO(cur.ultima, r.fecha);
    map.set(key, cur);
  });
  const periodos = Array.from(map.values()).filter((r) => r.ajuste_total > 0).sort((a, b) => a.periodo.localeCompare(b.periodo) || a.segmento.localeCompare(b.segmento));
  return {
    resumen: {
      movimientos: periodos.reduce((s, r) => s + r.movimientos, 0),
      base_total: r2(periodos.reduce((s, r) => s + r.base_total, 0)),
      ajuste_total: r2(periodos.reduce((s, r) => s + r.ajuste_total, 0)),
      primera: periodos.map((r) => r.primera).filter(Boolean).sort()[0] || null,
      ultima: periodos.map((r) => r.ultima).filter(Boolean).sort().slice(-1)[0] || null,
      filas_ajuste: periodos.length,
    },
    periodos,
  };
}
async function resumenAjusteInventarioOlvidado(cors, q) {
  const { desde, hasta } = q;
  if (!fechaValida(desde) || !fechaValida(hasta)) return json(400, cors, { ok: false, error: 'desde/hasta deben ser fechas YYYY-MM-DD' });
  return json(200, cors, { ok: true, ...(await calcularAjusteInventarioOlvidado(desde, hasta)), storage: 'sheets' });
}
function filaCompraAjusteInventario(r) {
  const total = r2(r.ajuste_total);
  return {
    id: crypto.randomUUID(),
    fecha: r.ultima,
    hora: '23:59:00',
    proveedor: 'Ajuste inventario SICAR',
    subtotal: r2(total / 1.16),
    iva: r2(total - r2(total / 1.16)),
    ieps: 0,
    total,
    impuestos_estimados: true,
    categoria: r.segmento === 'vinos_licores' ? 'inventario_olvidado_vinos_licores' : 'inventario_olvidado_general',
    clasificacion: 'reventa',
    conceptos: JSON.stringify([{ descripcion: `Ajuste ${Math.round(Number(r.porcentaje || 0) * 100)}% por compras olvidadas de inventario SICAR - ${r.periodo}`, importe: total, uso: 'reventa' }]),
    raw_ocr: `${AJUSTE_INVENTARIO_OLVIDADO_PREFIX}${r.periodo}:${r.segmento}`,
    activo: true,
  };
}
async function generarAjusteInventarioOlvidado(cors, body) {
  const { desde, hasta } = body;
  if (!fechaValida(desde) || !fechaValida(hasta)) return json(400, cors, { ok: false, error: 'desde/hasta deben ser fechas YYYY-MM-DD' });
  const calc = await calcularAjusteInventarioOlvidado(desde, hasta);
  const rows = calc.periodos.map(filaCompraAjusteInventario);
  const result = await store.insertComprasDedupe(rows);
  return json(200, cors, { ok: true, ...calc, insertados: result.insertados, duplicados: result.duplicados, storage: 'sheets' });
}

async function analitica(cors, q) {
  const { desde, hasta } = q;
  if (!fechaValida(desde) || !fechaValida(hasta)) return json(400, cors, { ok: false, error: 'desde/hasta deben ser fechas YYYY-MM-DD' });
  const ndias = diasEntre(desde, hasta);
  const hastaAnt = restarDiasISO(desde, 1);
  const desdeAnt = restarDiasISO(hastaAnt, ndias - 1);
  const [kAct, kAnt, tProv, tCat] = await Promise.all([kpisRango(desde, hasta), kpisRango(desdeAnt, hastaAnt), topProveedores(desde, hasta), topCategoriasGasto(desde, hasta)]);
  const pct = (a, b) => b === 0 ? (a === 0 ? 0 : 100) : ((a - b) / Math.abs(b)) * 100;
  const hoy = hoyISO();
  const inicioMes = `${hoy.slice(0, 7)}-01`;
  const dias_mes = new Date(Date.UTC(Number(hoy.slice(0, 4)), Number(hoy.slice(5, 7)), 0)).getUTCDate();
  const dias_transcurridos = Number(hoy.slice(8, 10));
  const kMes = await kpisRango(inicioMes, hoy);
  const factor = dias_transcurridos > 0 ? dias_mes / dias_transcurridos : 0;
  return json(200, cors, {
    ok: true,
    comparativo: {
      actual: { ventas: kAct.ventas, compras: kAct.compras, gastos: kAct.gastos, nomina: kAct.nomina, utilidad: kAct.utilidad },
      anterior: { ventas: kAnt.ventas, compras: kAnt.compras, gastos: kAnt.gastos, nomina: kAnt.nomina, utilidad: kAnt.utilidad },
      cambio_pct: { ventas: pct(kAct.ventas, kAnt.ventas), compras: pct(kAct.compras, kAnt.compras), gastos: pct(kAct.gastos, kAnt.gastos), nomina: pct(kAct.nomina, kAnt.nomina), utilidad: pct(kAct.utilidad, kAnt.utilidad) },
    },
    top_proveedores: tProv,
    top_categorias_gasto: tCat,
    proyeccion_mes: { ventas_proy: kMes.ventas * factor, utilidad_proy: kMes.utilidad * factor, dias_transcurridos, dias_mes },
    storage: 'sheets',
  });
}

async function calcularAlertas() {
  const out = [];
  const hoy = hoyISO();
  const ayer = ayerISO();
  const inicioMes = `${hoy.slice(0, 7)}-01`;
  const haceSemana = restarDiasISO(ayer, 7);
  const kMes = await kpisRango(inicioMes, hoy);
  if (kMes.ventas > 0 && kMes.margen < META_MARGEN) out.push({ nivel: 'alto', tipo: 'margen', mensaje: `El margen del mes (${kMes.margen.toFixed(1)}%) esta por debajo de la meta (${META_MARGEN}%).` });
  const [hoyK, vAyerRows, vSemanaRows, ventasSicar] = await Promise.all([
    kpisRango(hoy, hoy),
    dataRows('ventas', ayer, ayer),
    dataRows('ventas', haceSemana, haceSemana),
    dataRows('ventas', ayer, hoy),
  ]);
  const promDiario = Number(hoy.slice(8, 10)) > 0 ? (kMes.compras + kMes.gastos) / Number(hoy.slice(8, 10)) : 0;
  const egresoHoy = hoyK.compras + hoyK.gastos;
  if (promDiario > 0 && egresoHoy > 2 * promDiario) out.push({ nivel: 'warn', tipo: 'egreso_dia', mensaje: `Los egresos de hoy ($${egresoHoy.toFixed(2)}) superan el doble del promedio diario del mes ($${promDiario.toFixed(2)}).` });
  const vAyer = vAyerRows.reduce((s, r) => s + Number(r.total || 0), 0);
  const vSemana = vSemanaRows.reduce((s, r) => s + Number(r.total || 0), 0);
  if (vSemana > 0 && vAyer < 0.6 * vSemana) out.push({ nivel: 'warn', tipo: 'caida_ventas', mensaje: `Las ventas de ayer ($${vAyer.toFixed(2)}) cayeron por debajo del 60% del mismo dia de la semana pasada ($${vSemana.toFixed(2)}).` });
  if (!ventasSicar.some((r) => r.fuente === 'sicar')) out.push({ nivel: 'alto', tipo: 'sicar', mensaje: 'No se han recibido ventas desde SICAR ayer ni hoy. Revisa que el bridge este corriendo.' });
  return out;
}
async function alertas(cors) {
  const listaAlertas = await cacheRead('sheets:alertas', ALERTAS_TTL_MS, calcularAlertas);
  return json(200, cors, { ok: true, alertas: listaAlertas, storage: 'sheets' });
}

function filtrarColumnas(tabla, fila) {
  const out = {};
  for (const col of COLUMNAS[tabla]) {
    if (col === 'id' || col === 'activo') continue;
    if (!(col in fila) || fila[col] === undefined || fila[col] === null) continue;
    if (COLS_NUMERIC.has(col)) out[col] = Number(fila[col]) || 0;
    else if (col === 'impuestos_estimados') out[col] = Boolean(fila[col]);
    else if ((col === 'conceptos' || col === 'fotos') && typeof fila[col] === 'object') out[col] = JSON.stringify(fila[col]);
    else out[col] = String(fila[col]);
  }
  return out;
}
async function insertar(cors, body) {
  const tabla = String(body.tabla || '');
  const fila = body.fila;
  if (!TABLAS_INSERTAR.includes(tabla)) return json(400, cors, { ok: false, error: 'tabla invalida (compras|gastos|nomina)' });
  if (!fila || typeof fila !== 'object' || Array.isArray(fila)) return json(400, cors, { ok: false, error: 'Falta fila (objeto)' });
  if (!fechaValida(fila.fecha)) return json(400, cors, { ok: false, error: 'fila.fecha debe ser YYYY-MM-DD' });
  const faltan = REQUERIDOS[tabla].filter((c) => fila[c] === undefined || fila[c] === null || fila[c] === '');
  if (faltan.length) return json(400, cors, { ok: false, error: 'Faltan campos requeridos: ' + faltan.join(', ') });
  const registro = filtrarColumnas(tabla, fila);
  registro.id = crypto.randomUUID();
  registro.activo = true;
  if (tabla === 'compras' && registro.raw_ocr && registro.raw_ocr.startsWith('foto_hash:')) {
    const compras = await dataRows('compras');
    const existente = compras.find((r) => r.raw_ocr === registro.raw_ocr);
    if (existente) return json(200, cors, { ok: true, insertados: 0, duplicado: true, id: existente.id });
  }
  const imgs = Array.isArray(body.imagenes_base64) ? body.imagenes_base64 : null;
  if (imgs && imgs.length && (tabla === 'compras' || tabla === 'gastos')) {
    try {
      const urls = await gcs.subirImagenes(imgs, tabla);
      if (urls && urls.length) { registro.fotos = JSON.stringify(urls); registro.foto_url = urls[0]; }
    } catch (_) {}
  }
  await store.appendRows(tabla, [registro]);
  return json(200, cors, { ok: true, insertados: 1, storage: 'sheets' });
}
async function actualizar(cors, body) {
  const tabla = String(body.tabla || '');
  const { id, fila } = body;
  if (!TABLAS_INSERTAR.includes(tabla)) return json(400, cors, { ok: false, error: 'tabla invalida (compras|gastos|nomina)' });
  if (!id || typeof id !== 'string') return json(400, cors, { ok: false, error: 'Falta id (string)' });
  if (!fila || typeof fila !== 'object' || Array.isArray(fila)) return json(400, cors, { ok: false, error: 'Falta fila (objeto)' });
  if (fila.fecha !== undefined && fila.fecha !== null && !fechaValida(fila.fecha)) return json(400, cors, { ok: false, error: 'fila.fecha debe ser YYYY-MM-DD' });
  const campos = filtrarColumnas(tabla, fila);
  await store.updateById(tabla, id, campos);
  return json(200, cors, { ok: true, actualizados: 1, storage: 'sheets' });
}
async function eliminar(cors, body) {
  const tabla = String(body.tabla || '');
  const id = body.id;
  if (!TABLAS_INSERTAR.includes(tabla)) return json(400, cors, { ok: false, error: 'tabla invalida (compras|gastos|nomina)' });
  if (!id || typeof id !== 'string') return json(400, cors, { ok: false, error: 'Falta id (string)' });
  await store.softDelete(tabla, id);
  return json(200, cors, { ok: true, eliminados: 1, storage: 'sheets' });
}
async function importarVentas(cors, body) {
  const ventas = Array.isArray(body.ventas) ? body.ventas : null;
  if (!ventas) return json(400, cors, { ok: false, error: 'Falta ventas (arreglo)' });
  const resultado = await ventasIngest.insertarVentas(ventas, { fuente: 'excel', replaceFecha: String(body.replaceFecha || body.replaceDate || '').trim() });
  return json(200, cors, resultado);
}
async function eliminarInventarioSicar(cors, body) {
  const { desde, hasta } = body;
  if (!fechaValida(desde) || !fechaValida(hasta)) return json(400, cors, { ok: false, error: 'desde/hasta deben ser fechas YYYY-MM-DD' });
  const compras = (await dataRows('compras', desde, hasta)).filter((r) => String(r.raw_ocr || '').startsWith('sicar_inventory:'));
  for (const r of compras) await store.softDelete('compras', r.id);
  return json(200, cors, { ok: true, eliminados: compras.length, storage: 'sheets' });
}

// GET action=pedido_sicar
// Existencias actuales + piezas vendidas en 7 y 15 dias, por articulo, para la app
// "Pedido sugerido". Todo viene de lo que el puente SICAR ya sube; nada se escribe.
async function pedidoSicar(cors) {
  const [all, foto, agotados] = await Promise.all([
    store.readAll(),
    existenciasStore.leerFoto(),
    agotadosStore.leer().catch(() => new Map()),
  ]);
  return json(200, cors, armarDatosPedido({
    ventasArticulos: all.ventas_articulos || [],
    foto,
    hoy: hoyISO(),
    agotados,
  }));
}

async function handler(event) {
  const cors = corsHeaders(event);
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: cors, body: '' };
  const secret = process.env.AUTH_SECRET;
  if (!secret) return json(500, cors, { ok: false, error: 'AUTH_SECRET no configurada en Netlify' });
  if (!verifyToken(bearer(event), secret)) return json(401, cors, { ok: false, error: 'No autorizado' });
  try {
    if (event.httpMethod === 'GET') {
      const q = event.queryStringParameters || {};
      const action = String(q.action || '');
      if (action === 'resumen') return await resumen(cors, q);
      if (action === 'tendencia_compras_ventas' || action === 'tendencia_operativa') return await tendenciaComprasVentas(cors, q);
      if (action === 'ventas_panel') return await ventasPanel(cors, q);
      if (action === 'plan_compras_semanal') return await planComprasSemanal(cors, q);
      if (action === 'lista') return await lista(cors, q);
      if (action === 'resumen_inventario_sicar') return await resumenInventarioSicar(cors, q);
      if (action === 'resumen_ajuste_inventario_olvidado') return await resumenAjusteInventarioOlvidado(cors, q);
      if (action === 'analitica') return await analitica(cors, q);
      if (action === 'alertas') return await alertas(cors);
      if (action === 'pedido_sicar') return await pedidoSicar(cors);
      if (action === 'foto') {
        const url = await gcs.firmarUrl(String(q.ref || ''), 60);
        return json(url ? 200 : 404, cors, url ? { ok: true, url } : { ok: false, error: 'Foto no disponible' });
      }
      return json(400, cors, { ok: false, error: 'action invalida' });
    }
    if (event.httpMethod === 'POST') {
      let body;
      try { body = JSON.parse(event.body || '{}'); } catch (_) { return json(400, cors, { ok: false, error: 'JSON invalido' }); }
      const action = String(body.action || '');
      if (action === 'insertar') return await insertar(cors, body);
      if (action === 'actualizar') return await actualizar(cors, body);
      if (action === 'eliminar') return await eliminar(cors, body);
      if (action === 'eliminar_inventario_sicar') return await eliminarInventarioSicar(cors, body);
      if (action === 'generar_ajuste_inventario_olvidado') return await generarAjusteInventarioOlvidado(cors, body);
      if (action === 'importar_ventas') return await importarVentas(cors, body);
      return json(400, cors, { ok: false, error: 'action invalida' });
    }
    return json(405, cors, { ok: false, error: 'Method not allowed' });
  } catch (e) {
    return json(502, cors, { ok: false, error: 'Error de datos Sheets: ' + (e.message || String(e)) });
  }
}

module.exports = {
  handler,
  calcularAlertas,
  kpisRango,
  serieVentas,
  topProveedores,
  topCategoriasGasto,
  hoyISO,
  ayerISO,
  restarDiasISO,
  _test: { kpisRango, planComprasSemanal, tendenciaComprasVentas },
};
