/*
  Une Existencias, Ventas de 7 días y Ventas de 15 días en una sola lista de artículos.
  Se une por clave; cuando no hay clave (o la clave no aparece), por descripción normalizada.
*/
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica(require('./texto.js'));
  else { raiz.PS = raiz.PS || {}; raiz.PS.union = fabrica(raiz.PS.texto); }
})(typeof self !== 'undefined' ? self : this, function (texto) {
  'use strict';

  const { normalizarTexto, limpiarDecimales } = texto;

  function primero(a, b) {
    return a === null || a === undefined || a === '' ? b : a;
  }

  /**
   * @param {object} datos
   * @param {Array} datos.existencias  Renglones del reporte de Existencias.
   * @param {Array} datos.ventas7      Renglones del reporte de Ventas de 7 días.
   * @param {Array|null} [datos.ventas15]  Renglones de Ventas de 15 días; null si no se cargó.
   * @returns {{articulos: Array, avisos: object}}
   */
  function unirDatos(datos) {
    const existencias = (datos && datos.existencias) || [];
    const ventas7 = (datos && datos.ventas7) || [];
    const ventas15 = datos && Array.isArray(datos.ventas15) ? datos.ventas15 : null;

    const articulos = [];
    const porClave = new Map();
    const porDescripcion = new Map();
    const avisos = { duplicadosExistencias: 0, soloEnVentas: 0, ambiguos: 0, venta7MayorQue15: 0 };

    // Artículos que solo aparecen en ventas y no traen clave, por descripción.
    const soloVentasSinClave = new Map();

    function registrar(articulo) {
      articulos.push(articulo);
      if (articulo.clave) porClave.set(articulo.clave, articulo);
      const d = normalizarTexto(articulo.descripcion);
      if (!d) return;
      if (articulo.enExistencias) {
        if (!porDescripcion.has(d)) porDescripcion.set(d, []);
        porDescripcion.get(d).push(articulo);
      } else if (!articulo.clave) {
        soloVentasSinClave.set(d, articulo);
      }
    }

    function nuevoArticulo(r, enExistencias) {
      const d = normalizarTexto(r.descripcion);
      return {
        id: r.clave ? 'c:' + r.clave : 'd:' + d,
        clave: r.clave || '',
        descripcion: r.descripcion || r.clave || '',
        existencia: enExistencias ? r.existencia : null,
        minimo: primero(r.minimo, null),
        maximo: primero(r.maximo, null),
        precioCompra: primero(r.precioCompra, null),
        factor: primero(r.factor, null),
        proveedor: r.proveedor || '',
        departamento: r.departamento || '',
        // Días sin existencia (solo con SICAR en vivo; con Excel no se sabe: null).
        sinExistencia7: enExistencias && typeof r.sinExistencia7 === 'number' ? r.sinExistencia7 : null,
        sinExistencia15: enExistencias && typeof r.sinExistencia15 === 'number' ? r.sinExistencia15 : null,
        venta7: 0,
        venta15: ventas15 ? 0 : null,
        enExistencias,
      };
    }

    // 1. Existencias: un artículo por clave (o por descripción si no trae clave).
    existencias.forEach((r) => {
      const d = normalizarTexto(r.descripcion);
      if (!r.clave && !d) return;
      let actual = null;
      if (r.clave) actual = porClave.get(r.clave) || null;
      else {
        const mismos = (porDescripcion.get(d) || []).filter((a) => !a.clave);
        actual = mismos.length ? mismos[0] : null;
      }
      if (actual) {
        // El mismo artículo en dos renglones (por ejemplo, dos almacenes): se suma la existencia.
        avisos.duplicadosExistencias++;
        actual.existencia = limpiarDecimales(actual.existencia + r.existencia);
        actual.minimo = primero(actual.minimo, r.minimo);
        actual.maximo = primero(actual.maximo, r.maximo);
        actual.precioCompra = primero(actual.precioCompra, r.precioCompra);
        actual.factor = primero(actual.factor, r.factor);
        actual.proveedor = primero(actual.proveedor, r.proveedor || '');
        actual.departamento = primero(actual.departamento, r.departamento || '');
        return;
      }
      registrar(nuevoArticulo(r, true));
    });

    // 2. Ventas: cada renglón se busca por clave. La descripción solo se usa cuando falta la
    //    clave de un lado: dos artículos con claves distintas no se juntan por llamarse igual.
    function buscar(r) {
      if (r.clave && porClave.has(r.clave)) return { articulo: porClave.get(r.clave) };
      const d = normalizarTexto(r.descripcion);
      if (!d) return { articulo: null };
      let iguales = porDescripcion.get(d) || [];
      if (r.clave) iguales = iguales.filter((a) => !a.clave);
      if (iguales.length === 1) return { articulo: iguales[0] };
      const ambiguo = iguales.length > 1;
      if (!r.clave && soloVentasSinClave.has(d)) return { articulo: soloVentasSinClave.get(d), ambiguo };
      return { articulo: null, ambiguo };
    }

    function sumarVentas(renglones, campo) {
      renglones.forEach((r) => {
        if (!r.clave && !normalizarTexto(r.descripcion)) return;
        const encontrado = buscar(r);
        let articulo = encontrado.articulo;
        if (!articulo) {
          // Varios artículos se llaman igual y no hay clave para saber cuál es: se deja aparte.
          if (encontrado.ambiguo) avisos.ambiguos++;
          articulo = nuevoArticulo(r, false);
          registrar(articulo);
        }
        articulo[campo] = limpiarDecimales((articulo[campo] || 0) + r.cantidad);
      });
    }

    sumarVentas(ventas7, 'venta7');
    if (ventas15) sumarVentas(ventas15, 'venta15');

    articulos.forEach((a) => {
      if (!a.enExistencias && a.venta7 > 0) avisos.soloEnVentas++;
      if (a.venta15 !== null && a.venta7 > a.venta15) avisos.venta7MayorQue15++;
    });

    return { articulos, avisos };
  }

  return { unirDatos };
});
