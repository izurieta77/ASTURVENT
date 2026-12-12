/*
  Datos de ejemplo, inventados, para probar la app sin los reportes reales. Vienen con la
  misma forma que un reporte exportado: títulos arriba, renglón de columnas y totales abajo,
  así que pasan por el mismo lector que los archivos de SICAR.
*/
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica(require('./texto.js'));
  else { raiz.PS = raiz.PS || {}; raiz.PS.ejemplo = fabrica(raiz.PS.texto); }
})(typeof self !== 'undefined' ? self : this, function (texto) {
  'use strict';

  // clave, descripción, departamento, proveedor, existencia, mínimo, máximo, precio de compra, factor, venta 7 d, venta 15 d
  const ARTICULOS = [
    ['7501001', 'TEQUILA BLANCO 750 ML', 'Vinos y licores', 'Vinos y Licores del Centro', 14, 12, 48, 189.5, 12, 41, 92],
    ['7501002', 'TEQUILA REPOSADO 750 ML', 'Vinos y licores', 'Vinos y Licores del Centro', 9, 6, 24, 235, 12, 12, 18],
    ['7501016', 'VODKA 750 ML', 'Vinos y licores', 'Vinos y Licores del Centro', 7, 6, 24, 162, 12, 0, 0],
    ['7501003', 'CERVEZA CLARA LATA 355 ML', 'Cervezas', 'Cervecería Regional', 96, 48, 240, 14.2, 24, 210, 395],
    ['7501004', 'CERVEZA OSCURA BOTELLA 355 ML', 'Cervezas', 'Cervecería Regional', 60, 24, 120, 16.8, 24, 18, 88],
    ['7501005', 'REFRESCO COLA 600 ML', 'Bebidas', 'Refrescos del Bajío', 22, 24, 96, 11.5, 24, 130, 250],
    ['7501006', 'REFRESCO COLA 2 L', 'Bebidas', 'Refrescos del Bajío', 5, 8, 40, 24, 8, 37, 50],
    ['7501007', 'AGUA NATURAL 1 L', 'Bebidas', 'Refrescos del Bajío', 40, 12, 60, 7.2, 12, 25, 61],
    ['7501008', 'PAPAS SAL 45 G', 'Botanas', 'Botanas Selectas', 3, 10, 50, 12.3, 10, 28, 66],
    ['7501009', 'CACAHUATE JAPONÉS 180 G', 'Botanas', 'Botanas Selectas', 18, 6, 30, 21, 20, 0, 9],
    ['7501010', 'CIGARROS CAJETILLA 20', 'Cigarros', 'Tabacos y Más', -4, 10, 50, 68, 10, 33, 70],
    ['7501011', 'HIELO BOLSA 5 KG', 'Hielo', '', 0, 5, 30, 18, 1, 44, 71],
    ['7501012', 'PAN DE CAJA BLANCO 680 G', 'Abarrotes', '', 6, 4, 16, 38.5, 1, 5, 14],
    ['7501013', 'LECHE ENTERA 1 L', 'Lácteos', 'Lácteos La Vaquita', 12, 12, 48, 21.9, 12, 30, 64],
    ['7501014', 'QUESO OAXACA GRANEL KG', 'Lácteos', 'Lácteos La Vaquita', 1.25, 2, 8, 142, 1, 3.4, 7.1],
  ];
  // Vendió, pero no viene en el reporte de Existencias.
  const SOLO_EN_VENTAS = [['7501015', 'RON AÑEJO 750 ML', 6, 11]];

  const DIA = 86400000;

  function ventas(hoy, dias, columna) {
    const hasta = new Date(hoy.getTime() - DIA);
    const desde = new Date(hoy.getTime() - dias * DIA);
    const filas = [
      ['SUPER CHEAP MARKET'],
      ['Reporte de Ventas por Artículo'],
      ['Del ' + texto.formatoFecha(desde) + ' al ' + texto.formatoFecha(hasta)],
      [],
      ['Clave', 'Descripción', 'Cantidad', 'Importe'],
    ];
    let piezas = 0;
    let importe = 0;
    const agregar = (clave, descripcion, cantidad, precio) => {
      if (!(cantidad > 0)) return;
      const total = Math.round(cantidad * precio * 100) / 100;
      filas.push([clave, descripcion, cantidad, total]);
      piezas += cantidad;
      importe += total;
    };
    ARTICULOS.forEach((a) => agregar(a[0], a[1], a[columna], a[7] * 1.3));
    SOLO_EN_VENTAS.forEach((a) => agregar(a[0], a[1], a[columna === 9 ? 2 : 3], 210));
    filas.push([]);
    filas.push(['', 'Total', Math.round(piezas * 100) / 100, Math.round(importe * 100) / 100]);
    return filas;
  }

  /**
   * @param {Date} [hoy]
   * @returns {{existencias: Array<Array>, ventas7: Array<Array>, ventas15: Array<Array>}}
   */
  function matrices(hoy) {
    const fecha = hoy instanceof Date ? hoy : new Date();
    const existencias = [
      ['SUPER CHEAP MARKET'],
      ['Reporte de Inventario'],
      ['Fecha: ' + texto.formatoFecha(fecha)],
      [],
      ['Clave', 'Descripción', 'Departamento', 'Proveedor', 'Existencia', 'Mínimo', 'Máximo', 'Precio de compra', 'Factor'],
    ];
    let suma = 0;
    ARTICULOS.forEach((a) => {
      existencias.push([a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8]]);
      suma += a[4];
    });
    existencias.push([]);
    existencias.push(['', 'Totales', '', '', suma, '', '', '', '']);
    return { existencias, ventas7: ventas(fecha, 7, 9), ventas15: ventas(fecha, 15, 10) };
  }

  return { matrices };
});
