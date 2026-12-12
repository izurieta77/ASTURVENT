// Recibe la foto completa de existencias de SICAR desde el puente local.
//
// Lo llama sicar-bridge (no el navegador), con el mismo token compartido que
// sc-ingest: header X-Ingest-Token == SICAR_INGEST_TOKEN.
//
//   POST {
//     articulos: [{ clave, descripcion, existencia, inv_min, inv_max, factor,
//                   precio_compra, pre_compra_prom, categoria, clave_alterna, art_id }],
//     sync_ts: '2026-12-12T20:15:00.000Z',     // cuándo se leyó SICAR (opcional)
//     forzar: false                            // ver protección de abajo
//   }
//
// Protecciones (para no borrar un inventario bueno con una lectura mala):
//   - Una foto sin artículos válidos se rechaza.
//   - Si ya hay 100 o más artículos guardados y la foto nueva trae menos de la
//     mitad, se rechaza con 409, salvo `forzar: true`.

const { corsHeaders, json, safeEqual } = require('./_lib');
const existencias = require('./_existencias_store');
const agotados = require('./_agotados_store');

const MIN_PARA_PROTEGER = 100;

exports.handler = async (event) => {
  const cors = corsHeaders(event);

  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: cors, body: '' };
  if (event.httpMethod !== 'POST') return json(405, cors, { ok: false, error: 'Method not allowed' });

  const expected = process.env.SICAR_INGEST_TOKEN;
  if (!expected) return json(500, cors, { ok: false, error: 'SICAR_INGEST_TOKEN no configurada en Netlify' });
  const token = event.headers?.['x-ingest-token'] || event.headers?.['X-Ingest-Token'] || '';
  if (!safeEqual(token, expected)) return json(401, cors, { ok: false, error: 'Token de ingestion invalido' });

  if (String(process.env.SC_STORAGE || '').toLowerCase() !== 'sheets') {
    return json(501, cors, { ok: false, error: 'Las existencias completas solo se guardan con SC_STORAGE=sheets.' });
  }

  let body;
  try { body = JSON.parse(event.body || '{}'); }
  catch { return json(400, cors, { ok: false, error: 'JSON invalido' }); }

  const recibidos = Array.isArray(body.articulos) ? body.articulos : null;
  if (!recibidos) return json(400, cors, { ok: false, error: 'Falta articulos (arreglo)' });
  if (recibidos.length > existencias.MAX_ARTICULOS) {
    return json(413, cors, { ok: false, error: `Demasiados articulos (${recibidos.length}); maximo ${existencias.MAX_ARTICULOS}.` });
  }

  const { articulos, descartados, repetidos } = existencias.normalizarLote(recibidos);
  if (!articulos.length) {
    return json(422, cors, { ok: false, error: 'La foto no trae articulos validos; no se reemplazo nada.', recibidos: recibidos.length, descartados });
  }

  try {
    const anteriores = await existencias.contarGuardados();
    if (!body.forzar && anteriores >= MIN_PARA_PROTEGER && articulos.length < anteriores / 2) {
      return json(409, cors, {
        ok: false,
        error: `La foto trae ${articulos.length} articulos y hay ${anteriores} guardados. Parece incompleta; no se reemplazo nada.`,
        anteriores,
        validos: articulos.length,
      });
    }
    const syncTs = typeof body.sync_ts === 'string' && !Number.isNaN(Date.parse(body.sync_ts)) ? body.sync_ts : null;
    const r = await existencias.guardarFoto(articulos, syncTs);
    // Días sin existencia: si falla, la foto ya quedó guardada; solo se informa.
    let registroAgotados;
    try { registroAgotados = await agotados.registrar(articulos, r.sync_ts); }
    catch (e) { registroAgotados = { ok: false, error: String((e && e.message) || e) }; }
    return json(200, cors, {
      ok: true,
      recibidos: recibidos.length,
      validos: articulos.length,
      descartados,
      repetidos,
      anteriores,
      guardados: r.guardados,
      sync_ts: r.sync_ts,
      agotados: registroAgotados,
      storage: 'sheets',
    });
  } catch (e) {
    return json(502, cors, { ok: false, error: 'Error de datos: ' + (e.message || String(e)) });
  }
};
