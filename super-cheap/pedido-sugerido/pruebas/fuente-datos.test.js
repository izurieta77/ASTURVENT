'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fuenteDatos = require('../js/fuente-datos.js');
const { unirDatos } = require('../js/union.js');
const pedido = require('../js/pedido.js');

const { FuenteExcel, FuenteMySQLSicar, esFuenteDeDatos, leerTodo, esConsultaSoloLectura } = fuenteDatos;

test('la fuente de Excel cumple el contrato y alimenta el pedido', async () => {
  const fuente = new FuenteExcel({
    existencias: [{ clave: '7501001', descripcion: 'TEQUILA BLANCO 750 ML', existencia: 14, factor: 12 }],
    ventas7: [{ clave: '7501001', descripcion: 'TEQUILA BLANCO 750 ML', cantidad: 41 }],
    ventas15: [{ clave: '7501001', descripcion: 'TEQUILA BLANCO 750 ML', cantidad: 92 }],
  });
  assert.equal(esFuenteDeDatos(fuente), true);
  assert.equal(fuente.soloLectura, true);
  const datos = await leerTodo(fuente);
  const renglones = pedido.armarPedido(unirDatos(datos).articulos);
  assert.equal(renglones[0].pedir, 28);
  await assert.rejects(() => fuente.leerVentas(30), /7 o de 15/);
});

test('sin reporte de 15 días la fuente entrega null y el pedido sale igual', async () => {
  const fuente = new FuenteExcel({
    existencias: [{ clave: 'A1', descripcion: 'JABÓN', existencia: 2 }],
    ventas7: [{ clave: 'A1', descripcion: 'JABÓN', cantidad: 5 }],
  });
  const datos = await leerTodo(fuente);
  assert.equal(datos.ventas15, null);
  const renglon = pedido.armarPedido(unirDatos(datos).articulos)[0];
  assert.equal(renglon.pedir, 4);
  assert.equal(renglon.tendencia, 'sin_dato');
});

test('la fuente de MySQL de la fase 2 está preparada pero no implementada', async () => {
  const fuente = new FuenteMySQLSicar({});
  assert.equal(esFuenteDeDatos(fuente), true);
  assert.equal(fuente.soloLectura, true);
  await assert.rejects(() => fuente.leerExistencias(), /no está implementada/);
  await assert.rejects(() => fuente.leerVentas(7), /no está implementada/);
});

test('una fuente que no se declara de solo lectura no se acepta', async () => {
  const mala = { nombre: 'x', soloLectura: false, leerExistencias: async () => [], leerVentas: async () => [] };
  assert.equal(esFuenteDeDatos(mala), false);
  assert.equal(esFuenteDeDatos(null), false);
  await assert.rejects(() => leerTodo(mala), /contrato/);
});

test('candado de solo lectura: acepta un SELECT y rechaza todo lo que escribe', () => {
  const aceptadas = [
    'SELECT 1',
    'select a.clave, a.descripcion from tabla a where a.activo = 1;',
    "SELECT REPLACE(descripcion, 'x', 'y') AS d, DATE_ADD(:fecha, INTERVAL 1 DAY) FROM t -- comentario con delete",
    "SELECT 'drop table x; delete' AS texto FROM t",
    'SELECT `update`, created_at, update_time FROM t /* insert */',
    'WITH v AS (SELECT clave, SUM(cantidad) AS cantidad FROM d GROUP BY clave) SELECT * FROM v',
  ];
  aceptadas.forEach((sql) => assert.equal(esConsultaSoloLectura(sql), true, sql));

  const rechazadas = [
    '', '   ', null, undefined, 42,
    'UPDATE articulo SET existencia = 0',
    'DELETE FROM venta',
    "INSERT INTO t VALUES (1)",
    'REPLACE INTO t VALUES (1)',
    'DROP TABLE t',
    'TRUNCATE t',
    'ALTER TABLE t ADD c INT',
    'CREATE TABLE t (c INT)',
    'SELECT 1; DELETE FROM t',
    'SELECT 1; SELECT 2',
    "SELECT * FROM t INTO OUTFILE '/tmp/x'",
    'SELECT * FROM t FOR UPDATE',
    'SELECT * FROM t LOCK IN SHARE MODE',
    'SELECT * FROM t FOR SHARE',
    'WITH v AS (SELECT 1) DELETE FROM t',
    'CALL procedimiento()',
    'SET @a = 1',
    'GRANT ALL ON *.* TO x',
    '/* SELECT */ UPDATE t SET a = 1',
  ];
  rechazadas.forEach((sql) => assert.equal(esConsultaSoloLectura(sql), false, String(sql)));
});
