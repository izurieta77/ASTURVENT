/*
  Salidas del pedido: libro de Excel agrupado por proveedor y texto para WhatsApp.
  Solo salen los artículos que la regla pide (pedir > 0).
*/
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica(require('./texto.js'));
  else { raiz.PS = raiz.PS || {}; raiz.PS.exportar = fabrica(raiz.PS.texto); }
})(typeof self !== 'undefined' ? self : this, function (texto) {
  'use strict';

  const { formatoCantidad, formatoCajas, formatoFecha, fechaISO, limpiarDecimales } = texto;

  const SIN_PROVEEDOR = 'Sin proveedor';
  const TIENDA = 'Super Cheap Market';
  const REGLA_EN_TEXTO = 'Regla: venta de 7 días + 1 pieza − existencia';
  const HOJAS_POR_PROVEEDOR_MAXIMAS = 40;
  const FLECHAS = { arriba: '↑ arriba', abajo: '↓ abajo', normal: '', sin_dato: '' };

  function soloPedido(renglones) {
    return (renglones || []).filter((r) => r.pedir > 0);
  }

  /**
   * Agrupa el pedido por proveedor, en orden alfabético y con "Sin proveedor" al final.
   * @returns {Array<{proveedor: string, renglones: Array, piezas: number, importe: number, sinCosto: number}>}
   */
  function agruparPorProveedor(renglones) {
    const grupos = new Map();
    soloPedido(renglones).forEach((r) => {
      const nombre = (r.proveedor || '').trim() || SIN_PROVEEDOR;
      if (!grupos.has(nombre)) grupos.set(nombre, { proveedor: nombre, renglones: [], piezas: 0, importe: 0, sinCosto: 0 });
      const g = grupos.get(nombre);
      g.renglones.push(r);
      g.piezas += r.pedir;
      if (typeof r.importe === 'number') g.importe += r.importe;
      else g.sinCosto++;
    });
    const lista = Array.from(grupos.values());
    lista.forEach((g) => {
      g.renglones.sort((a, b) => a.descripcion.localeCompare(b.descripcion, 'es'));
      g.piezas = limpiarDecimales(g.piezas);
      g.importe = limpiarDecimales(g.importe);
    });
    lista.sort((a, b) => {
      if (a.proveedor === SIN_PROVEEDOR) return 1;
      if (b.proveedor === SIN_PROVEEDOR) return -1;
      return a.proveedor.localeCompare(b.proveedor, 'es');
    });
    return lista;
  }

  function cajasEnTexto(r) {
    if (!(r.piezasPorCaja > 1) || !(r.cajas > 0)) return '';
    return ' (≈ ' + formatoCajas(r.cajas) + ' cajas de ' + formatoCantidad(r.piezasPorCaja) + ')';
  }

  /** Texto listo para pegar en WhatsApp (los asteriscos son negritas). */
  function textoWhatsApp(renglones, opciones) {
    const op = opciones || {};
    const grupos = agruparPorProveedor(renglones);
    const total = grupos.reduce((n, g) => n + g.renglones.length, 0);
    const piezas = limpiarDecimales(grupos.reduce((n, g) => n + g.piezas, 0));
    const lineas = [
      '*Pedido sugerido · ' + TIENDA + '*',
      formatoFecha(op.fecha || new Date()) + ' · ' + total + (total === 1 ? ' artículo' : ' artículos') + ' · ' + formatoCantidad(piezas) + ' piezas',
    ];
    const unSoloGrupoSinNombre = grupos.length === 1 && grupos[0].proveedor === SIN_PROVEEDOR;
    grupos.forEach((g) => {
      lineas.push('');
      if (!unSoloGrupoSinNombre) lineas.push('*' + g.proveedor + '* (' + g.renglones.length + ')');
      g.renglones.forEach((r) => {
        lineas.push('• ' + formatoCantidad(r.pedir) + ' pz · ' + r.descripcion + cajasEnTexto(r));
      });
    });
    return lineas.join('\n');
  }

  const TITULOS = ['Proveedor', 'Clave', 'Descripción', 'Existencia', 'Venta 7 días', 'Venta 15 días', 'Semana',
    'Pedir (piezas)', 'Piezas por caja', 'Cajas (aprox.)', 'Precio de compra', 'Importe'];
  const ANCHOS = [24, 16, 44, 11, 12, 13, 10, 14, 15, 14, 16, 14];

  function filaDe(r, proveedor) {
    return [
      proveedor,
      r.clave || '',
      r.descripcion,
      typeof r.existenciaUsada === 'number' ? r.existenciaUsada : (typeof r.existencia === 'number' ? r.existencia : ''),
      r.venta7,
      typeof r.venta15 === 'number' ? r.venta15 : '',
      FLECHAS[r.tendencia] || '',
      r.pedir,
      r.piezasPorCaja > 0 ? r.piezasPorCaja : '',
      r.cajas > 0 ? Math.round(r.cajas * 10) / 10 : '',
      typeof r.precioCompra === 'number' ? r.precioCompra : '',
      typeof r.importe === 'number' ? r.importe : '',
    ];
  }

  function filaTotal(etiqueta, piezas, importe) {
    return [etiqueta, '', '', '', '', '', '', piezas, '', '', '', importe > 0 ? importe : ''];
  }

  /** Nombre de hoja válido en Excel: sin []:*?/\ y de 31 caracteres como máximo, sin repetir. */
  function nombreDeHoja(nombre, usados) {
    const base = (String(nombre).replace(/[\[\]:*?\/\\]/g, ' ').replace(/\s+/g, ' ').trim() || 'Hoja').slice(0, 31);
    let propuesta = base;
    let n = 2;
    while (usados.has(propuesta.toLowerCase())) {
      const sufijo = ' ' + n++;
      propuesta = base.slice(0, 31 - sufijo.length) + sufijo;
    }
    usados.add(propuesta.toLowerCase());
    return propuesta;
  }

  /**
   * Contenido del libro como tablas simples: una hoja "Pedido" con todo agrupado por
   * proveedor y, cuando hay varios proveedores, una hoja por cada uno para mandársela.
   * @returns {Array<{nombre: string, filas: Array<Array>, anchos: number[]}>}
   */
  function tablasExcel(renglones, opciones) {
    const op = opciones || {};
    const fecha = formatoFecha(op.fecha || new Date());
    const grupos = agruparPorProveedor(renglones);
    const usados = new Set();
    const tablas = [];

    const todo = [
      ['Pedido sugerido · ' + TIENDA],
      ['Fecha: ' + fecha, '', REGLA_EN_TEXTO],
      [],
      TITULOS,
    ];
    let piezas = 0;
    let importe = 0;
    grupos.forEach((g) => {
      g.renglones.forEach((r) => todo.push(filaDe(r, g.proveedor)));
      todo.push(filaTotal('Total ' + g.proveedor, g.piezas, g.importe));
      todo.push([]);
      piezas += g.piezas;
      importe += g.importe;
    });
    todo.push(filaTotal('TOTAL DEL PEDIDO', limpiarDecimales(piezas), limpiarDecimales(importe)));
    tablas.push({ nombre: nombreDeHoja('Pedido', usados), filas: todo, anchos: ANCHOS });

    if (grupos.length > 1 && grupos.length <= HOJAS_POR_PROVEEDOR_MAXIMAS) {
      grupos.forEach((g) => {
        const filas = [
          ['Pedido · ' + g.proveedor],
          ['Fecha: ' + fecha, '', TIENDA],
          [],
          TITULOS,
        ];
        g.renglones.forEach((r) => filas.push(filaDe(r, g.proveedor)));
        filas.push(filaTotal('Total', g.piezas, g.importe));
        tablas.push({ nombre: nombreDeHoja(g.proveedor, usados), filas, anchos: ANCHOS });
      });
    }
    return tablas;
  }

  /** Arma el libro de SheetJS listo para descargar. */
  function libroExcel(XLSX, renglones, opciones) {
    const libro = XLSX.utils.book_new();
    tablasExcel(renglones, opciones).forEach((tabla) => {
      const hoja = XLSX.utils.aoa_to_sheet(tabla.filas);
      hoja['!cols'] = tabla.anchos.map((wch) => ({ wch }));
      XLSX.utils.book_append_sheet(libro, hoja, tabla.nombre);
    });
    return libro;
  }

  function nombreArchivo(fecha) {
    return 'pedido-sugerido-' + fechaISO(fecha || new Date()) + '.xlsx';
  }

  return { SIN_PROVEEDOR, TITULOS, soloPedido, agruparPorProveedor, textoWhatsApp, tablasExcel, libroExcel, nombreArchivo };
});
