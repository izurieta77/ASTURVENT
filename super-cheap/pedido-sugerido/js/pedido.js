/*
  Arma el pedido sugerido: aplica la regla a cada artículo y calcula indicadores,
  filtros y orden. Aquí no hay ninguna cuenta de pedido: todas salen de regla.js.
*/
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica(require('./texto.js'), require('./regla.js'));
  else { raiz.PS = raiz.PS || {}; raiz.PS.pedido = fabrica(raiz.PS.texto, raiz.PS.regla); }
})(typeof self !== 'undefined' ? self : this, function (texto, regla) {
  'use strict';

  const { normalizarTexto, limpiarDecimales } = texto;

  const SIN_PROVEEDOR = 'Sin proveedor';

  function numeroPositivo(v) {
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
  }

  /**
   * @param {Array} articulos  Salida de union.unirDatos().
   * @param {object} [opciones]
   * @param {Object<string, number>} [opciones.piezasPorCaja]  Piezas por caja guardadas, por id de artículo.
   * @param {Object<string, string>} [opciones.proveedores]    Proveedor guardado, por id de artículo.
   * @param {boolean} [opciones.faltantesComoCero]  Contar con existencia 0 los artículos que vendieron
   *                                                y no vinieron en el reporte de Existencias.
   */
  function armarPedido(articulos, opciones) {
    const op = opciones || {};
    const cajasGuardadas = op.piezasPorCaja || {};
    const proveedoresGuardados = op.proveedores || {};

    return (articulos || []).map((a) => {
      const guardada = numeroPositivo(cajasGuardadas[a.id]);
      // El Factor de SICAR sirve de piezas por caja mientras no se guarde otro valor.
      const delFactor = a.factor !== null && a.factor > 1 ? a.factor : null;
      const piezasPorCaja = guardada !== null ? guardada : delFactor;

      let existencia = a.existencia;
      let existenciaSupuesta = false;
      if (existencia === null && op.faltantesComoCero && a.venta7 > 0) {
        existencia = 0;
        existenciaSupuesta = true;
      }

      const cuenta = regla.calcularPedido({ existencia, venta7: a.venta7, venta15: a.venta15, piezasPorCaja });
      const importe = cuenta.pedir > 0 && a.precioCompra !== null && a.precioCompra > 0
        ? limpiarDecimales(cuenta.pedir * a.precioCompra)
        : null;

      return Object.assign({}, a, cuenta, {
        existenciaUsada: existencia,
        existenciaSupuesta,
        existenciaNegativa: existencia !== null && existencia < 0,
        piezasPorCaja,
        cajaGuardada: guardada !== null,
        proveedor: (proveedoresGuardados[a.id] || a.proveedor || '').trim(),
        importe,
        busqueda: normalizarTexto(a.descripcion + ' ' + a.clave),
      });
    });
  }

  /** Indicadores de la pantalla de pedido. */
  function resumir(renglones) {
    const r = {
      articulos: renglones.length, aPedir: 0, piezas: 0, importe: 0, sinCosto: 0,
      arriba: 0, abajo: 0, sinVenta: 0, suficiente: 0, sinExistencia: 0, negativas: 0,
    };
    renglones.forEach((x) => {
      if (x.motivo === 'pedir') {
        r.aPedir++;
        r.piezas += x.pedir;
        if (x.importe === null) r.sinCosto++;
        else r.importe += x.importe;
        if (x.existenciaNegativa) r.negativas++;
      } else if (x.motivo === 'sin_venta') r.sinVenta++;
      else if (x.motivo === 'suficiente') r.suficiente++;
      else if (x.motivo === 'sin_existencia') r.sinExistencia++;
      if (x.tendencia === 'arriba') r.arriba++;
      else if (x.tendencia === 'abajo') r.abajo++;
    });
    r.piezas = limpiarDecimales(r.piezas);
    r.importe = limpiarDecimales(r.importe);
    return r;
  }

  /**
   * @param {object} filtros
   * @param {'pedir'|'no_pedir'|'revisar'|'todos'} [filtros.estado]
   * @param {''|'arriba'|'abajo'} [filtros.tendencia]
   * @param {string} [filtros.proveedor]     '' = todos
   * @param {string} [filtros.departamento]  '' = todos
   * @param {string} [filtros.texto]         Búsqueda por descripción o clave.
   */
  function filtrar(renglones, filtros) {
    const f = filtros || {};
    const palabras = normalizarTexto(f.texto || '').split(' ').filter(Boolean);
    return renglones.filter((x) => {
      if (f.estado === 'pedir' && x.motivo !== 'pedir') return false;
      if (f.estado === 'no_pedir' && x.motivo !== 'sin_venta' && x.motivo !== 'suficiente') return false;
      if (f.estado === 'revisar' && x.motivo !== 'sin_existencia' && !(x.motivo === 'pedir' && (x.existenciaNegativa || x.existenciaSupuesta))) return false;
      if (f.tendencia && x.tendencia !== f.tendencia) return false;
      if (f.proveedor && (x.proveedor || SIN_PROVEEDOR) !== f.proveedor) return false;
      if (f.departamento && x.departamento !== f.departamento) return false;
      return palabras.every((p) => x.busqueda.includes(p));
    });
  }

  const comparadores = {
    pedir: (a, b) => (b.pedir || 0) - (a.pedir || 0) || a.descripcion.localeCompare(b.descripcion, 'es'),
    descripcion: (a, b) => a.descripcion.localeCompare(b.descripcion, 'es'),
    proveedor: (a, b) => (a.proveedor || '￿').localeCompare(b.proveedor || '￿', 'es') || a.descripcion.localeCompare(b.descripcion, 'es'),
    importe: (a, b) => (b.importe || 0) - (a.importe || 0) || a.descripcion.localeCompare(b.descripcion, 'es'),
    venta: (a, b) => b.venta7 - a.venta7 || a.descripcion.localeCompare(b.descripcion, 'es'),
  };

  function ordenar(renglones, orden) {
    return renglones.slice().sort(comparadores[orden] || comparadores.pedir);
  }

  /** Valores distintos de un campo, para llenar los menús de filtros. */
  function opcionesDe(renglones, campo) {
    const valores = new Set();
    let hayVacios = false;
    renglones.forEach((x) => {
      if (x[campo]) valores.add(x[campo]);
      else hayVacios = true;
    });
    const lista = Array.from(valores).sort((a, b) => a.localeCompare(b, 'es'));
    if (campo === 'proveedor' && hayVacios && lista.length) lista.push(SIN_PROVEEDOR);
    return lista;
  }

  return { SIN_PROVEEDOR, armarPedido, resumir, filtrar, ordenar, opcionesDe };
});
