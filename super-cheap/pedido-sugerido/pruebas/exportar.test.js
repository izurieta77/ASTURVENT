'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('../vendor/xlsx.full.min.js');
const exportar = require('../js/exportar.js');
const pedido = require('../js/pedido.js');
const reportes = require('../js/reportes.js');
const { unirDatos } = require('../js/union.js');
const ejemplo = require('../js/ejemplo.js');

const FECHA = new Date(2026, 11, 12);

function pedidoDeEjemplo() {
  const m = ejemplo.matrices(FECHA);
  const { articulos } = unirDatos({
    existencias: reportes.analizarMatriz(m.existencias, 'existencias').renglones,
    ventas7: reportes.analizarMatriz(m.ventas7, 'ventas').renglones,
    ventas15: reportes.analizarMatriz(m.ventas15, 'ventas').renglones,
  });
  return pedido.armarPedido(articulos);
}

test('agrupa por proveedor en orden alfabético, con "Sin proveedor" al final y solo lo que se pide', () => {
  const grupos = exportar.agruparPorProveedor(pedidoDeEjemplo());
  assert.deepEqual(grupos.map((g) => [g.proveedor, g.renglones.length]), [
    ['Botanas Selectas', 1],
    ['Cervecería Regional', 1],
    ['Lácteos La Vaquita', 2],
    ['Refrescos del Bajío', 2],
    ['Tabacos y Más', 1],
    ['Vinos y Licores del Centro', 2],
    ['Sin proveedor', 1],
  ]);
  const licores = grupos[5];
  assert.deepEqual(licores.renglones.map((r) => [r.descripcion, r.pedir]), [
    ['TEQUILA BLANCO 750 ML', 28],
    ['TEQUILA REPOSADO 750 ML', 4],
  ]);
  assert.equal(licores.piezas, 32);
  assert.equal(licores.importe, 28 * 189.5 + 4 * 235);
  assert.ok(grupos.every((g) => g.renglones.every((r) => r.pedir > 0)));
});

test('texto para WhatsApp: piezas exactas y cajas solo como dato', () => {
  const t = exportar.textoWhatsApp(pedidoDeEjemplo(), { fecha: FECHA });
  const lineas = t.split('\n');
  assert.equal(lineas[0], '*Pedido sugerido · Super Cheap Market*');
  assert.ok(lineas[1].startsWith('12/12/2026 · 10 artículos · '));
  assert.ok(t.includes('*Vinos y Licores del Centro* (2)\n• 28 pz · TEQUILA BLANCO 750 ML (≈ 2.3 cajas de 12)\n• 4 pz · TEQUILA REPOSADO 750 ML (≈ 0.3 cajas de 12)'));
  assert.ok(t.includes('*Sin proveedor* (1)\n• 45 pz · HIELO BOLSA 5 KG'));
  assert.ok(t.includes('• 3.15 pz · QUESO OAXACA GRANEL KG'));
  assert.ok(!t.includes('VODKA'), 'lo que no se pide no sale');
  assert.ok(!t.includes('RON AÑEJO'));
});

test('texto para WhatsApp de un solo proveedor sin nombre no pone encabezado de grupo', () => {
  const t = exportar.textoWhatsApp([{ descripcion: 'JABÓN', pedir: 3, proveedor: '', piezasPorCaja: null, cajas: null }], { fecha: FECHA });
  assert.equal(t, '*Pedido sugerido · Super Cheap Market*\n12/12/2026 · 1 artículo · 3 piezas\n\n• 3 pz · JABÓN');
});

test('tablas de Excel: hoja general agrupada con totales y una hoja por proveedor', () => {
  const renglones = pedidoDeEjemplo();
  const tablas = exportar.tablasExcel(renglones, { fecha: FECHA });
  assert.deepEqual(tablas.map((t) => t.nombre), [
    'Pedido', 'Botanas Selectas', 'Cervecería Regional', 'Lácteos La Vaquita', 'Refrescos del Bajío',
    'Tabacos y Más', 'Vinos y Licores del Centro', 'Sin proveedor',
  ]);
  const general = tablas[0].filas;
  assert.deepEqual(general[3], exportar.TITULOS);
  const tequila = general.find((f) => f[2] === 'TEQUILA BLANCO 750 ML');
  assert.deepEqual(tequila, ['Vinos y Licores del Centro', '7501001', 'TEQUILA BLANCO 750 ML', 14, 41, 92, '', 28, 12, 2.3, 189.5, 5306]);
  const totalLicores = general.find((f) => f[0] === 'Total Vinos y Licores del Centro');
  assert.equal(totalLicores[7], 32);
  const total = general[general.length - 1];
  assert.equal(total[0], 'TOTAL DEL PEDIDO');
  assert.equal(total[7], pedido.resumir(renglones).piezas);
  assert.equal(total[11], pedido.resumir(renglones).importe);
  const reposado = general.find((f) => f[2] === 'TEQUILA REPOSADO 750 ML');
  assert.equal(reposado[6], '↑ arriba');
});

test('el libro de Excel se puede escribir y volver a leer', () => {
  const libro = exportar.libroExcel(XLSX, pedidoDeEjemplo(), { fecha: FECHA });
  const archivo = XLSX.write(libro, { type: 'array', bookType: 'xlsx' });
  const leido = XLSX.read(archivo, { type: 'array' });
  assert.equal(leido.SheetNames[0], 'Pedido');
  assert.equal(leido.SheetNames.length, 8);
  const filas = XLSX.utils.sheet_to_json(leido.Sheets.Pedido, { header: 1, defval: '' });
  const tequila = filas.find((f) => f[2] === 'TEQUILA BLANCO 750 ML');
  assert.equal(tequila[7], 28);
  assert.equal(tequila[9], 2.3);
});

test('nombres de hoja válidos para Excel y sin repetir', () => {
  const renglones = [
    { descripcion: 'A', pedir: 1, proveedor: 'Distribuidora de Abarrotes y Vinos del Centro S.A. de C.V.' },
    { descripcion: 'B', pedir: 1, proveedor: 'Distribuidora de Abarrotes y Vinos del Centro Sucursal Norte' },
    { descripcion: 'C', pedir: 1, proveedor: 'Pan/Dulce: [La Espiga]*?' },
    { descripcion: 'D', pedir: 1, proveedor: 'PEDIDO' },
  ];
  const nombres = exportar.tablasExcel(renglones, { fecha: FECHA }).map((t) => t.nombre);
  assert.equal(new Set(nombres.map((n) => n.toLowerCase())).size, nombres.length);
  nombres.forEach((n) => {
    assert.ok(n.length <= 31, n);
    assert.ok(!/[\[\]:*?\/\\]/.test(n), n);
  });
  // El libro se arma sin errores con esos nombres.
  exportar.libroExcel(XLSX, renglones, { fecha: FECHA });
});

test('nombre del archivo con la fecha del día', () => {
  assert.equal(exportar.nombreArchivo(FECHA), 'pedido-sugerido-2026-12-12.xlsx');
});
