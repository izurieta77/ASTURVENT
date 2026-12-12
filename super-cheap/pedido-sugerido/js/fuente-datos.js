/*
  Fuente de datos: de dónde salen las existencias y las ventas.

  FASE 1 (esta versión): FuenteExcel, con los tres reportes exportados de SICAR.
  FASE 2 (preparada, sin implementar): FuenteMySQLSicar, un script local que lee directo
  de la base MySQL de SICAR con un usuario de SOLO LECTURA. Ver fase2/README.md.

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
   * Fase 2, SIN IMPLEMENTAR. Leerá directo de la base MySQL local de SICAR.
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

  return { DIAS_PERMITIDOS, FuenteExcel, FuenteMySQLSicar, esFuenteDeDatos, leerTodo, esConsultaSoloLectura };
});
