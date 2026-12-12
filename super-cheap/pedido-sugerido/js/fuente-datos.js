/*
  Fuente de datos: de dónde salen las existencias y las ventas.

  FuenteExcel: los tres reportes exportados de SICAR (respaldo, funciona sin internet).
  FuenteSicarEnVivo: lo que el puente de SICAR sube solo al panel de Super Cheap
    (existencias completas + ventas por artículo). La app la pide a
    /.netlify/functions/sc-data?action=pedido_sicar con la sesión del panel.

  Contrato que cumple cualquier fuente:

    fuente.nombre                 Texto para mostrar ("Reportes de Excel", "SICAR en vivo").
    fuente.soloLectura            Siempre true. Ninguna fuente escribe en SICAR.
    await fuente.leerExistencias()
        -> [{ clave, descripcion, existencia, minimo, maximo, precioCompra, factor, proveedor, departamento }]
    await fuente.leerVentas(dias)       dias = 7 o 15
        -> [{ clave, descripcion, cantidad }]     cantidad = piezas vendidas en esos días

  Los números van como number (o null si no hay dato) y los textos como string.
  La app no sabe de dónde vienen los datos: junta lo que entregue la fuente y aplica la regla.
*/
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica();
  else { raiz.PS = raiz.PS || {}; raiz.PS.fuenteDatos = fabrica(); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DIAS_PERMITIDOS = [7, 15];

  /** Fase 1: los tres reportes de Excel ya leídos por reportes.analizarMatriz(). */
  class FuenteExcel {
    /**
     * @param {object} reportes
     * @param {Array} reportes.existencias        Renglones del reporte de Existencias.
     * @param {Array} reportes.ventas7            Renglones de Ventas de los últimos 7 días.
     * @param {Array|null} [reportes.ventas15]    Renglones de Ventas de los últimos 15 días.
     */
    constructor(reportes) {
      const r = reportes || {};
      this.nombre = 'Reportes de Excel de SICAR';
      this.soloLectura = true;
      this._existencias = r.existencias || [];
      this._ventas = { 7: r.ventas7 || [], 15: Array.isArray(r.ventas15) ? r.ventas15 : null };
    }

    async leerExistencias() {
      return this._existencias;
    }

    /** @returns {Promise<Array|null>} null cuando no se cargó el reporte de esos días. */
    async leerVentas(dias) {
      if (!DIAS_PERMITIDOS.includes(dias)) throw new Error('Solo hay ventas de 7 o de 15 días.');
      return this._ventas[dias];
    }
  }

  /**
   * SICAR en vivo: la respuesta de sc-data?action=pedido_sicar.
   *   { existencias: { sync_ts, articulos:[...] }, ventas: { 7:{desde,hasta,articulos}, 15:{...} }, ultima_venta }
   * Las existencias las manda el puente de la PC de SICAR (foto completa, cada 5 min si cambian)
   * y las ventas salen de las líneas de venta que el mismo puente ya sube.
   */
  class FuenteSicarEnVivo {
    constructor(respuesta) {
      const r = respuesta || {};
      if (!r.existencias || !Array.isArray(r.existencias.articulos) || !r.ventas) {
        throw new Error('La respuesta de SICAR en vivo no trae existencias y ventas.');
      }
      this.nombre = 'SICAR en vivo';
      this.soloLectura = true;
      this.respuesta = r;
    }

    async leerExistencias() {
      return this.respuesta.existencias.articulos;
    }

    async leerVentas(dias) {
      if (!DIAS_PERMITIDOS.includes(dias)) throw new Error('Solo hay ventas de 7 o de 15 días.');
      const v = this.respuesta.ventas[dias] || this.respuesta.ventas[String(dias)];
      return v && Array.isArray(v.articulos) ? v.articulos : null;
    }
  }

  const URL_PEDIDO_SICAR = '/.netlify/functions/sc-data?action=pedido_sicar';
  const URL_SESION = '/.netlify/functions/auth';

  function errorConCodigo(codigo, mensaje) {
    const e = new Error(mensaje);
    e.codigo = codigo;
    return e;
  }

  /**
   * Pide los datos en vivo al panel. Errores con .codigo:
   *   SIN_SESION     falta iniciar sesión o venció (401)
   *   NO_DISPONIBLE  este sitio no tiene el panel de Super Cheap (404/501)
   *   SIN_CONEXION   no hubo respuesta (sin internet)
   *   ERROR          el panel respondió con error
   */
  async function pedirDatosSicar(opciones) {
    const op = opciones || {};
    const pedir = op.fetch || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    if (!pedir) throw errorConCodigo('NO_DISPONIBLE', 'Este navegador no puede pedir datos.');
    // Sin token también se pregunta: así un sitio sin SICAR en vivo responde 404 y la app
    // no pide un PIN que no sirve ahí; el panel responde 401 y entonces sí se pide.
    let res;
    try {
      res = await pedir(op.url || URL_PEDIDO_SICAR, { headers: op.token ? { Authorization: 'Bearer ' + op.token } : {}, cache: 'no-store' });
    } catch (e) {
      throw errorConCodigo('SIN_CONEXION', 'No hay conexión con el panel.');
    }
    if (res.status === 401 || res.status === 403) {
      throw errorConCodigo('SIN_SESION', op.token ? 'La sesión venció: vuelve a poner el PIN.' : 'Inicia sesión con el PIN del panel.');
    }
    if (res.status === 404 || res.status === 501) throw errorConCodigo('NO_DISPONIBLE', 'Este sitio no tiene SICAR en vivo.');
    let datos = null;
    try { datos = await res.json(); } catch (e) { datos = null; }
    if (!res.ok || !datos || datos.ok === false) {
      throw errorConCodigo('ERROR', (datos && datos.error) || ('El panel respondió con error ' + res.status + '.'));
    }
    new FuenteSicarEnVivo(datos); // valida la forma
    return datos;
  }

  /** Inicia sesión con el mismo PIN del panel. Devuelve el token. */
  async function iniciarSesionSicar(opciones) {
    const op = opciones || {};
    const pedir = op.fetch || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    let res;
    try {
      res = await pedir(op.url || URL_SESION, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: String(op.pin || '').trim() }),
      });
    } catch (e) {
      throw errorConCodigo('SIN_CONEXION', 'No hay conexión con el panel.');
    }
    const datos = await res.json().catch(() => null);
    if (res.status === 401) throw errorConCodigo('PIN_INCORRECTO', 'PIN incorrecto.');
    if (!res.ok || !datos || !datos.token) throw errorConCodigo('ERROR', (datos && datos.error) || 'No se pudo iniciar sesión.');
    return datos.token;
  }

  /**
   * Respaldo para quien quiera leer MySQL desde su propio equipo; la app ya no la usa.
   * Leerá directo de la base MySQL local de SICAR.
   *
   * No lleva consultas escritas a propósito: los nombres de tablas y columnas de
   * existencia, mínimo, máximo, precio de compra y factor no están documentados y no se
   * inventan. Se llenan en la configuración después de explorar la base (ver fase2/README.md).
   */
  class FuenteMySQLSicar {
    /**
     * @param {object} configuracion
     * @param {string} configuracion.sqlExistencias  SELECT que devuelve las columnas del contrato.
     * @param {string} configuracion.sqlVentas       SELECT con el parámetro :dias.
     */
    constructor(configuracion) {
      this.nombre = 'SICAR en vivo (MySQL, solo lectura)';
      this.soloLectura = true;
      this.configuracion = configuracion || {};
    }

    async leerExistencias() {
      throw new Error('FuenteMySQLSicar todavía no está implementada (fase 2).');
    }

    async leerVentas() {
      throw new Error('FuenteMySQLSicar todavía no está implementada (fase 2).');
    }
  }

  /** Comprueba que un objeto cumple el contrato de fuente de datos. */
  function esFuenteDeDatos(fuente) {
    return Boolean(fuente)
      && typeof fuente.nombre === 'string'
      && fuente.soloLectura === true
      && typeof fuente.leerExistencias === 'function'
      && typeof fuente.leerVentas === 'function';
  }

  /** Lee todo lo que necesita la app de una fuente, en el formato que espera union.unirDatos(). */
  async function leerTodo(fuente) {
    if (!esFuenteDeDatos(fuente)) throw new Error('La fuente de datos no cumple el contrato.');
    const [existencias, ventas7, ventas15] = await Promise.all([
      fuente.leerExistencias(), fuente.leerVentas(7), fuente.leerVentas(15),
    ]);
    return { existencias: existencias || [], ventas7: ventas7 || [], ventas15: Array.isArray(ventas15) ? ventas15 : null };
  }

  // Palabras que no pueden aparecer en un SELECT que solo lee. REPLACE se permite únicamente
  // como función, REPLACE(...), y se rechaza como instrucción.
  const PALABRAS_QUE_ESCRIBEN = /\b(insert|update|delete|merge|drop|alter|create|truncate|rename|grant|revoke|call|handler|lock|unlock|commit|rollback|savepoint|prepare|execute|deallocate|into|outfile|dumpfile)\b|\breplace\b(?!\s*\()/i;

  /**
   * Candado para la fase 2: una consulta solo se acepta si es UN solo SELECT que no
   * escribe nada. Así, aunque alguien pegue otra cosa en la configuración, no se ejecuta.
   * Es una segunda barrera; la primera es que el usuario de MySQL solo tenga permiso SELECT.
   */
  function esConsultaSoloLectura(sql) {
    if (typeof sql !== 'string') return false;
    // Se quitan comentarios y el contenido de los textos entre comillas antes de revisar.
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
    if (PALABRAS_QUE_ESCRIBEN.test(limpio)) return false;
    if (/\bfor\s+share\b/i.test(limpio)) return false;
    return true;
  }

  return {
    DIAS_PERMITIDOS, FuenteExcel, FuenteSicarEnVivo, FuenteMySQLSicar, esFuenteDeDatos, leerTodo, esConsultaSoloLectura,
    pedirDatosSicar, iniciarSesionSicar, URL_PEDIDO_SICAR, URL_SESION,
  };
});
