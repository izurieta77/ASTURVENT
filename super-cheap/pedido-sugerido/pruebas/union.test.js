'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { unirDatos } = require('../js/union.js');
const pedido = require('../js/pedido.js');
const reportes = require('../js/reportes.js');
const ejemplo = require('../js/ejemplo.js');

const existencia = (clave, descripcion, cantidad, extra) => Object.assign({
  clave, descripcion, existencia: cantidad, minimo: null, maximo: null, precioCompra: null, factor: null, proveedor: '', departamento: '',
}, extra);
const venta = (clave, descripcion, cantidad) => ({ clave, descripcion, cantidad });
const buscar = (articulos, descripcion) => articulos.find((a) => a.descripcion === descripcion);

test('une los tres archivos por clave', () => {
  const { articulos, avisos } = unirDatos({
    existencias: [existencia('7501001', 'TEQUILA BLANCO 750 ML', 14, { factor: 12 }), existencia('7501002', 'VODKA 750 ML', 7)],
    ventas7: [venta('7501001', 'Tequila blanco 750ml (otro nombre)', 41)],
    ventas15: [venta('7501001', 'TEQUILA BLANCO 750 ML', 92)],
  });
  assert.equal(articulos.length, 2);
  const tequila = buscar(articulos, 'TEQUILA BLANCO 750 ML');
  assert.equal(tequila.id, 'c:7501001');
  assert.equal(tequila.existencia, 14);
  assert.equal(tequila.venta7, 41);
  assert.equal(tequila.venta15, 92);
  assert.equal(tequila.factor, 12);
  const vodka = buscar(articulos, 'VODKA 750 ML');
  assert.equal(vodka.venta7, 0, 'si no aparece en ventas, vendió 0');
  assert.equal(vodka.venta15, 0);
  assert.deepEqual(avisos, { duplicadosExistencias: 0, soloEnVentas: 0, ambiguos: 0, venta7MayorQue15: 0 });
});

test('si no hay clave, une por descripción normalizada', () => {
  const { articulos } = unirDatos({
    existencias: [existencia('', 'Tequila Blanco 750 ML', 14), existencia('', 'Café Soluble 200 g', 3)],
    ventas7: [venta('', '  TEQUILA   BLANCO 750 ml. ', 41), venta('', 'CAFE SOLUBLE 200 G', 5)],
    ventas15: [venta('', 'tequila blanco 750 ml', 92)],
  });
  assert.equal(articulos.length, 2);
  assert.equal(articulos[0].id, 'd:tequila blanco 750 ml');
  assert.equal(articulos[0].venta7, 41);
  assert.equal(articulos[0].venta15, 92);
  assert.equal(articulos[1].venta7, 5);
});

test('el reporte de ventas sin columna de clave se une por descripción con existencias que sí traen clave', () => {
  const { articulos } = unirDatos({
    existencias: [existencia('7501001', 'TEQUILA BLANCO 750 ML', 14)],
    ventas7: [venta('', 'TEQUILA BLANCO 750 ML', 41)],
    ventas15: null,
  });
  assert.equal(articulos.length, 1);
  assert.equal(articulos[0].venta7, 41);
  assert.equal(articulos[0].venta15, null, 'sin reporte de 15 días no hay dato');
});

test('dos artículos con claves distintas no se juntan por llamarse igual', () => {
  const { articulos, avisos } = unirDatos({
    existencias: [existencia('A1', 'REFRESCO COLA 600 ML', 10)],
    ventas7: [venta('B9', 'REFRESCO COLA 600 ML', 8)],
    ventas15: [venta('B9', 'REFRESCO COLA 600 ML', 15)],
  });
  assert.equal(articulos.length, 2);
  assert.equal(articulos[0].venta7, 0);
  assert.equal(articulos[1].clave, 'B9');
  assert.equal(articulos[1].existencia, null);
  assert.equal(articulos[1].enExistencias, false);
  assert.equal(articulos[1].venta7, 8);
  assert.equal(articulos[1].venta15, 15);
  assert.equal(avisos.soloEnVentas, 1);
});

test('sin clave y con varios artículos del mismo nombre, la venta se deja aparte y se avisa', () => {
  const { articulos, avisos } = unirDatos({
    existencias: [existencia('A1', 'REFRESCO COLA', 10), existencia('A2', 'REFRESCO COLA', 4)],
    ventas7: [venta('', 'REFRESCO COLA', 8)],
    ventas15: [venta('', 'REFRESCO COLA', 15)],
  });
  assert.equal(articulos.length, 3);
  assert.equal(avisos.ambiguos, 1, 'se cuenta el artículo, no cada reporte donde aparece');
  const aparte = articulos[2];
  assert.equal(aparte.enExistencias, false);
  assert.equal(aparte.venta7, 8);
  assert.equal(aparte.venta15, 15, 'las ventas de 7 y de 15 días quedan en el mismo renglón');
});

test('suma los renglones repetidos del mismo artículo', () => {
  const { articulos, avisos } = unirDatos({
    existencias: [existencia('A1', 'JABÓN', 5), existencia('A1', 'JABÓN', 3, { precioCompra: 9.5 })],
    ventas7: [venta('A1', 'JABÓN', 2), venta('A1', 'JABÓN', 4), venta('A1', 'JABÓN', 0.5)],
    ventas15: null,
  });
  assert.equal(articulos.length, 1);
  assert.equal(articulos[0].existencia, 8);
  assert.equal(articulos[0].precioCompra, 9.5);
  assert.equal(articulos[0].venta7, 6.5);
  assert.equal(avisos.duplicadosExistencias, 1);
});

test('avisa cuando un artículo trae más venta en 7 días que en 15', () => {
  const { avisos } = unirDatos({
    existencias: [existencia('A1', 'JABÓN', 5)],
    ventas7: [venta('A1', 'JABÓN', 20)],
    ventas15: [venta('A1', 'JABÓN', 9)],
  });
  assert.equal(avisos.venta7MayorQue15, 1);
});

test('armado del pedido: aplica la regla, usa el Factor como piezas por caja y respeta lo guardado', () => {
  const { articulos } = unirDatos({
    existencias: [
      existencia('7501001', 'TEQUILA BLANCO 750 ML', 14, { factor: 12, precioCompra: 189.5, proveedor: 'Licores' }),
      existencia('7501002', 'VODKA 750 ML', 7, { factor: 1 }),
    ],
    ventas7: [venta('7501001', 'TEQUILA BLANCO 750 ML', 41), venta('7501002', 'VODKA 750 ML', 9)],
    ventas15: [venta('7501001', 'TEQUILA BLANCO 750 ML', 92), venta('7501002', 'VODKA 750 ML', 12)],
  });
  const renglones = pedido.armarPedido(articulos);
  assert.equal(renglones[0].pedir, 28);
  assert.equal(renglones[0].piezasPorCaja, 12);
  assert.equal(renglones[0].cajaGuardada, false);
  assert.equal(renglones[0].cajas.toFixed(1), '2.3');
  assert.equal(renglones[0].importe, 5306);
  assert.equal(renglones[0].proveedor, 'Licores');
  assert.equal(renglones[1].pedir, 3);
  assert.equal(renglones[1].piezasPorCaja, null, 'un Factor de 1 no es una caja');
  assert.equal(renglones[1].importe, null);

  const conGuardado = pedido.armarPedido(articulos, {
    piezasPorCaja: { 'c:7501001': 6, 'c:7501002': 24 },
    proveedores: { 'c:7501002': 'Otro proveedor' },
  });
  assert.equal(conGuardado[0].pedir, 28, 'las piezas por caja no cambian el pedido');
  assert.equal(conGuardado[0].piezasPorCaja, 6);
  assert.equal(conGuardado[0].cajaGuardada, true);
  assert.equal(conGuardado[1].piezasPorCaja, 24);
  assert.equal(conGuardado[1].proveedor, 'Otro proveedor');
});

test('artículos que vendieron y no vienen en Existencias: no se pide, salvo que se elija contarlos con 0', () => {
  const { articulos } = unirDatos({ existencias: [], ventas7: [venta('X1', 'RON AÑEJO', 6)], ventas15: null });
  const normal = pedido.armarPedido(articulos)[0];
  assert.equal(normal.pedir, null);
  assert.equal(normal.motivo, 'sin_existencia');
  const comoCero = pedido.armarPedido(articulos, { faltantesComoCero: true })[0];
  assert.equal(comoCero.pedir, 7);
  assert.equal(comoCero.existenciaSupuesta, true);
});

test('indicadores, filtros y orden del pedido con los datos de ejemplo', () => {
  const m = ejemplo.matrices(new Date(2026, 11, 12));
  const e = reportes.analizarMatriz(m.existencias, 'existencias');
  const v7 = reportes.analizarMatriz(m.ventas7, 'ventas');
  const v15 = reportes.analizarMatriz(m.ventas15, 'ventas');
  assert.equal(e.valido && v7.valido && v15.valido, true);
  assert.equal(v7.periodo.dias, 7);
  assert.equal(v15.periodo.dias, 15);

  const { articulos, avisos } = unirDatos({ existencias: e.renglones, ventas7: v7.renglones, ventas15: v15.renglones });
  assert.equal(articulos.length, 16);
  assert.equal(avisos.soloEnVentas, 1);
  const renglones = pedido.armarPedido(articulos);
  const de = (descripcion) => renglones.find((r) => r.descripcion === descripcion);

  assert.equal(de('TEQUILA BLANCO 750 ML').pedir, 28);
  assert.equal(de('TEQUILA BLANCO 750 ML').cajas.toFixed(1), '2.3');
  assert.equal(de('TEQUILA BLANCO 750 ML').tendencia, 'normal');
  assert.equal(de('TEQUILA REPOSADO 750 ML').tendencia, 'arriba');
  assert.equal(de('CERVEZA OSCURA BOTELLA 355 ML').motivo, 'suficiente');
  assert.equal(de('CERVEZA OSCURA BOTELLA 355 ML').tendencia, 'abajo');
  assert.equal(de('VODKA 750 ML').motivo, 'sin_venta');
  assert.equal(de('CACAHUATE JAPONÉS 180 G').motivo, 'sin_venta');
  assert.equal(de('PAN DE CAJA BLANCO 680 G').pedir, 0);
  assert.equal(de('CIGARROS CAJETILLA 20').pedir, 38);
  assert.equal(de('CIGARROS CAJETILLA 20').existenciaNegativa, true);
  assert.equal(de('QUESO OAXACA GRANEL KG').pedir, 3.15);
  assert.equal(de('RON AÑEJO 750 ML').motivo, 'sin_existencia');

  const resumen = pedido.resumir(renglones);
  assert.equal(resumen.articulos, 16);
  assert.equal(resumen.aPedir, 10);
  assert.equal(resumen.sinVenta, 2);
  assert.equal(resumen.suficiente, 3);
  assert.equal(resumen.sinExistencia, 1);
  assert.equal(resumen.negativas, 1);
  assert.equal(resumen.piezas, renglones.reduce((n, r) => n + (r.pedir || 0), 0));

  assert.equal(pedido.filtrar(renglones, { estado: 'pedir' }).length, 10);
  assert.equal(pedido.filtrar(renglones, { estado: 'no_pedir' }).length, 5);
  assert.equal(pedido.filtrar(renglones, { estado: 'revisar' }).length, 2);
  assert.equal(pedido.filtrar(renglones, { estado: 'todos' }).length, 16);
  assert.deepEqual(pedido.filtrar(renglones, { texto: 'tequíla blan' }).map((r) => r.clave), ['7501001']);
  assert.deepEqual(pedido.filtrar(renglones, { texto: '7501016' }).map((r) => r.descripcion), ['VODKA 750 ML']);
  assert.equal(pedido.filtrar(renglones, { proveedor: 'Cervecería Regional' }).length, 2);
  assert.equal(pedido.filtrar(renglones, { proveedor: pedido.SIN_PROVEEDOR }).length, 3);
  assert.equal(pedido.filtrar(renglones, { departamento: 'Bebidas', estado: 'pedir' }).length, 2);
  assert.ok(pedido.filtrar(renglones, { tendencia: 'arriba' }).every((r) => r.tendencia === 'arriba'));

  const porPiezas = pedido.ordenar(pedido.filtrar(renglones, { estado: 'pedir' }), 'pedir');
  assert.equal(porPiezas[0].descripcion, 'CERVEZA CLARA LATA 355 ML');
  assert.ok(porPiezas.every((r, i) => i === 0 || porPiezas[i - 1].pedir >= r.pedir));
  assert.deepEqual(pedido.opcionesDe(renglones, 'proveedor').slice(-1), [pedido.SIN_PROVEEDOR]);
});
