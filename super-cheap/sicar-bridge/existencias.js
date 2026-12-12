/*
   SUPER CHEAP - Existencias completas de SICAR (foto del inventario)

   Lee de la base de SICAR (SOLO LECTURA, un SELECT) todos los articulos de
   inventario con su existencia actual y manda la foto completa a
   /.netlify/functions/sc-existencias-ingest. La usa la app "Pedido sugerido".

   Cuándo se manda (lo decide sync.js):
     - Solo en la corrida de HOY (el daemon corre sync.js para varias fechas).
     - Solo si la foto cambió desde el último envío, o si pasó 1 hora (latido),
       para que el panel sepa que el puente sigue vivo.

   Columnas: las vistas en la base real (ver super-cheap/HANDOFF.md, sección 3).
   Se puede reemplazar la consulta con "sqlExistencias" en config.json, o
   apagar todo con "existenciasCompletas": false.
*/

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ESTADO_FILE = path.join(__dirname, 'existencias-state.json');
const LATIDO_MINUTOS = 60;
const DEFAULT_HTTP_TIMEOUT_SECONDS = 45;

// articulo y categoria: columnas confirmadas con SHOW COLUMNS en la base `sicar`.
// status = 1 AND servicio = 0 es el inventario principal (mismo criterio del Excel de noviembre).
const SQL_EXISTENCIAS = `
SELECT a.art_id        AS art_id,
       a.clave         AS clave,
       a.claveAlterna  AS clave_alterna,
       a.descripcion   AS descripcion,
       a.existencia    AS existencia,
       a.invMin        AS inv_min,
       a.invMax        AS inv_max,
       a.factor        AS factor,
       a.precioCompra  AS precio_compra,
       a.preCompraProm AS pre_compra_prom,
       c.nombre        AS categoria
  FROM articulo a
  LEFT JOIN categoria c ON c.cat_id = a.cat_id
 WHERE a.status = 1
   AND a.servicio = 0`;

// Segunda barrera además del usuario de MySQL: solo se ejecuta UN SELECT.
const PALABRAS_QUE_ESCRIBEN = /\b(insert|update|delete|merge|drop|alter|create|truncate|rename|grant|revoke|call|handler|lock|unlock|commit|rollback|savepoint|prepare|execute|deallocate|into|outfile|dumpfile)\b|\breplace\b(?!\s*\()/i;
function esSoloLectura(sql) {
  if (typeof sql !== 'string') return false;
  const limpio = sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(--|#)[^\n]*/g, ' ')
    .replace(/'(?:[^'\\]|\\.|'')*'/g, "''")
    .replace(/"(?:[^"\\]|\\.|"")*"/g, '""')
    .replace(/`[^`]*`/g, '``')
    .trim()
    .replace(/;\s*$/, '');
  if (!limpio || limpio.includes(';')) return false;
  if (!/^(select|with)\b/i.test(limpio)) return false;
  return !PALABRAS_QUE_ESCRIBEN.test(limpio);
}

function activa(sql) {
  return typeof sql === 'string' && sql.trim() !== '' && !sql.trim().startsWith('--');
}

function consultaConfigurada(cfg) {
  return activa(cfg && cfg.sqlExistencias) ? cfg.sqlExistencias : SQL_EXISTENCIAS;
}

function habilitado(cfg) {
  return !(cfg && cfg.existenciasCompletas === false);
}

function texto(v) {
  if (v === undefined || v === null) return '';
  return String(v).trim();
}

function num(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** Deja cada renglón de MySQL con los nombres que espera sc-existencias-ingest. */
function aRenglon(r) {
  return {
    art_id: texto(r.art_id),
    clave: texto(r.clave),
    clave_alterna: texto(r.clave_alterna),
    descripcion: texto(r.descripcion),
    existencia: num(r.existencia),
    inv_min: num(r.inv_min),
    inv_max: num(r.inv_max),
    factor: num(r.factor),
    precio_compra: num(r.precio_compra),
    pre_compra_prom: num(r.pre_compra_prom),
    categoria: texto(r.categoria),
  };
}

/** Huella de la foto: si no cambia, no se vuelve a mandar. */
function huella(articulos) {
  const orden = articulos.slice().sort((a, b) => (a.clave + '|' + a.art_id).localeCompare(b.clave + '|' + b.art_id));
  return crypto.createHash('sha1').update(JSON.stringify(orden)).digest('hex');
}

function leerEstado(archivo = ESTADO_FILE) {
  try { return JSON.parse(fs.readFileSync(archivo, 'utf8')); } catch (_) { return {}; }
}

function guardarEstado(estado, archivo = ESTADO_FILE) {
  try { fs.writeFileSync(archivo, JSON.stringify(estado, null, 2)); } catch (_) { /* no es crítico */ }
}

function debeEnviar(hash, estado, ahoraMs, latidoMin = LATIDO_MINUTOS) {
  if (!estado || estado.hash !== hash) return { enviar: true, motivo: 'cambio' };
  const ultimo = Date.parse(estado.enviado_ts || '');
  if (!Number.isFinite(ultimo) || ahoraMs - ultimo >= latidoMin * 60 * 1000) return { enviar: true, motivo: 'latido' };
  return { enviar: false, motivo: 'sin cambios' };
}

async function leerDeMysql(cfg, mysql) {
  const sql = consultaConfigurada(cfg);
  if (!esSoloLectura(sql)) throw new Error('sqlExistencias no es un solo SELECT de lectura; no se ejecuta.');
  if (!cfg.mysql || !cfg.mysql.host || !cfg.mysql.database || !cfg.mysql.user) {
    throw new Error('Falta mysql.host/user/database en config.json.');
  }
  const conn = await mysql.createConnection({
    host: cfg.mysql.host,
    port: cfg.mysql.port || 3306,
    user: cfg.mysql.user,
    password: cfg.mysql.password,
    database: cfg.mysql.database,
  });
  try {
    const [rows] = await conn.query(sql);
    return rows.map(aRenglon);
  } finally {
    await conn.end().catch(() => {});
  }
}

async function enviar(cfg, articulos, syncTs, opts = {}) {
  const fetchFn = opts.fetch || fetch;
  if (!cfg.ingestToken) throw new Error('Falta ingestToken en config.json.');
  const siteUrl = String(cfg.siteUrl || 'https://supercheapp.netlify.app').replace(/\/+$/, '');
  const url = siteUrl + '/.netlify/functions/sc-existencias-ingest';
  const timeoutSeconds = Math.min(300, Math.max(10, Number(process.env.SC_SYNC_HTTP_TIMEOUT_SECONDS) || DEFAULT_HTTP_TIMEOUT_SECONDS));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutSeconds * 1000);
  let res;
  try {
    res = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Ingest-Token': cfg.ingestToken },
      body: JSON.stringify({ articulos, sync_ts: syncTs }),
      signal: controller.signal,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error(`Tiempo agotado enviando existencias (${timeoutSeconds}s).`);
    throw new Error('No pude conectar con Netlify para existencias: ' + (err.message || String(err)));
  } finally {
    clearTimeout(timer);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(`Netlify rechazo existencias (HTTP ${res.status}): ${data.error || 'sin detalle'}`);
  }
  return data;
}

/**
 * Paso completo. Nunca lanza: devuelve { ok, ... } para que un problema aquí
 * no impida que se sincronicen las ventas.
 */
async function sincronizar({ cfg, mysql, log, dryRun = false, forzar = false, ahoraMs = Date.now(), archivoEstado = ESTADO_FILE, fetch: fetchFn }) {
  const escribir = log || (() => {});
  if (!habilitado(cfg)) {
    escribir('Existencias completas desactivadas en config.json (existenciasCompletas: false).');
    return { ok: true, omitido: 'desactivado' };
  }
  try {
    const leidoTs = new Date(ahoraMs).toISOString();
    const articulos = await leerDeMysql(cfg, mysql);
    escribir(`Existencias: SICAR devolvio ${articulos.length} articulo(s).`);
    if (!articulos.length) return { ok: false, error: 'SICAR devolvio 0 articulos; no se envia nada.' };

    const hash = huella(articulos);
    const estado = leerEstado(archivoEstado);
    const decision = forzar ? { enviar: true, motivo: 'forzado' } : debeEnviar(hash, estado, ahoraMs);
    if (!decision.enviar) {
      escribir('Existencias sin cambios desde el ultimo envio; no se reenvian.');
      return { ok: true, omitido: 'sin cambios', articulos: articulos.length };
    }
    if (dryRun) {
      escribir('Dry-run: no se enviaron existencias. Muestra: ' + JSON.stringify(articulos.slice(0, 3)));
      return { ok: true, dryRun: true, articulos: articulos.length, motivo: decision.motivo };
    }
    const r = await enviar(cfg, articulos, leidoTs, { fetch: fetchFn });
    guardarEstado({ hash, enviado_ts: leidoTs, articulos: articulos.length }, archivoEstado);
    escribir(`OK existencias (${decision.motivo}). Guardados: ${r.guardados ?? '?'}, descartados: ${r.descartados ?? 0}, repetidos: ${r.repetidos ?? 0}.`);
    return { ok: true, enviados: articulos.length, motivo: decision.motivo, respuesta: r };
  } catch (e) {
    escribir('Existencias no se pudieron sincronizar (las ventas siguen normal): ' + (e.message || String(e)), 'WARN');
    return { ok: false, error: e.message || String(e) };
  }
}

module.exports = {
  SQL_EXISTENCIAS,
  ESTADO_FILE,
  LATIDO_MINUTOS,
  esSoloLectura,
  consultaConfigurada,
  habilitado,
  aRenglon,
  huella,
  debeEnviar,
  leerDeMysql,
  enviar,
  sincronizar,
};
