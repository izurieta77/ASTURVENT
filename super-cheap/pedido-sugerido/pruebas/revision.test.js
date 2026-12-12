'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const revision = require('../js/revision.js');
const pedido = require('../js/pedido.js');
const { unirDatos } = require('../js/union.js');

const { interpretarLinea } = revision;

function renglonesDePrueba() {
  const e = (clave, descripcion, existencia, factor) => ({
    clave, descripcion, existencia, minimo: null, maximo: null, precioCompra: null, factor: factor || null, proveedor: '', departamento: '',
  });
  const v = (clave, cantidad) => ({ clave, descripcion: '', cantidad });
  const { articulos } = unirDatos({
    existencias: [
      e('7501001', 'TEQUILA BLANCO 750 ML', 14, 12),      // la regla pide 28
      e('7501005', 'REFRESCO COLA 600 ML', 22, 24),        // pide 109
      e('7501006', 'REFRESCO COLA 2 L', 5, 8),             // pide 33
      e('7501007', 'AGUA NATURAL 1 L', 40, 12),            // no pide: alcanza
      e('7501016', 'VODKA 750 ML', 7),                     // no pide: sin venta
      e('7501013', 'LECHE ENTERA 1 L', 12),                // pide 19, sin piezas por caja
    ],
    ventas7: [v('7501001', 41), v('7501005', 130), v('7501006', 37), v('7501007', 25), v('7501013', 30), { clave: 'X9', descripcion: 'RON AÑEJO 750 ML', cantidad: 6 }],
    ventas15: null,
  });
  return pedido.armarPedido(articulos);
}

test('separa nombre y cantidad en los formatos comunes de una lista', () => {
  const casos = [
    ['24 tequila blanco', 'tequila blanco', 24, null],
    ['tequila blanco x 24', 'tequila blanco', 24, null],
    ['tequila blanco x24', 'tequila blanco', 24, null],
    ['Tequila blanco: 24', 'Tequila blanco', 24, null],
    ['tequila blanco - 24 pzas', 'tequila blanco', 24, 'piezas'],
    ['tequila blanco 24 pz', 'tequila blanco', 24, 'piezas'],
    ['24pz tequila blanco', 'tequila blanco', 24, 'piezas'],
    ['2 cajas de refresco cola 600', 'refresco cola 600', 2, 'cajas'],
    ['refresco cola 600 – 3 cajas', 'refresco cola 600', 3, 'cajas'],
    ['- 12 leche entera', 'leche entera', 12, null],
    ['• leche entera x 12', 'leche entera', 12, null],
    ['3) 12 leche entera', 'leche entera', 12, null],
    ['coca-cola 600ml - 12', 'coca-cola 600ml', 12, null],
    ['7501001 12', '7501001', 12, null],
    ['1.5 queso oaxaca', 'queso oaxaca', 1.5, null],
  ];
  casos.forEach(([linea, nombre, cantidad, unidad]) => {
    const r = interpretarLinea(linea);
    assert.equal(r.texto, nombre, linea);
    assert.equal(r.cantidad, cantidad, linea);
    assert.equal(r.unidad, unidad, linea);
  });
});

test('renglones sin cantidad o vacíos', () => {
  assert.equal(interpretarLinea(''), null);
  assert.equal(interpretarLinea('   '), null);
  assert.equal(interpretarLinea('-'), null);
  const sin = interpretarLinea('tequila blanco');
  assert.equal(sin.cantidad, null);
  assert.equal(sin.texto, 'tequila blanco');
  // Un código de barras solo no es una cantidad.
  assert.equal(interpretarLinea('7501001').cantidad, null);
});

test('un número suelto al final queda como cantidad dudosa', () => {
  const r = interpretarLinea('refresco cola 600');
  assert.equal(r.cantidad, 600);
  assert.equal(r.dudosa, true);
  assert.equal(r.textoCompleto, 'refresco cola 600');
});

test('encuentra el artículo por clave, por nombre parcial y con errores de dedo', () => {
  const renglones = renglonesDePrueba();
  const indice = revision.crearIndice(renglones);
  const mejor = (consulta) => {
    const c = revision.buscarArticulo(consulta, indice);
    return c.length ? c[0].renglon.descripcion : null;
  };
  assert.equal(mejor('7501001'), 'TEQUILA BLANCO 750 ML');
  assert.equal(mejor('tequila blanco'), 'TEQUILA BLANCO 750 ML');
  assert.equal(mejor('Tequíla Blanco de 750ml'), 'TEQUILA BLANCO 750 ML');
  assert.equal(mejor('tequla blanco'), 'TEQUILA BLANCO 750 ML');
  assert.equal(mejor('refresco cola 2 l'), 'REFRESCO COLA 2 L');
  assert.equal(mejor('refresco cola 600'), 'REFRESCO COLA 600 ML');
  assert.equal(mejor('leche'), 'LECHE ENTERA 1 L');
  assert.equal(mejor('mayonesa'), null);
  assert.equal(mejor('de la'), null);
  // "refresco cola" corresponde a dos artículos: los dos salen como candidatos.
  assert.equal(revision.buscarArticulo('refresco cola', indice).length, 2);
});

test('compara lo que piden contra la regla', () => {
  const renglones = renglonesDePrueba();
  const lista = [
    'tequila blanco x 28',          // igual que la regla
    '36 tequila blanco',            // de más: sobran 8
    'tequila blanco 12',            // de menos: faltan 16
    'agua natural 24',              // no hace falta: alcanza con lo que hay
    'vodka 6',                      // no hace falta: no se vendió
    '2 cajas de refresco cola 2 l', // 2 × 8 = 16, la regla dice 33
    '1 caja leche entera',          // no hay piezas por caja guardadas
    'leche entera',                 // sin cantidad, la regla sí pide
    'agua natural',                 // sin cantidad, la regla no pide
    'ron añejo 6',                  // vendió pero no viene en Existencias
    'mayonesa 4',                   // no existe
    '',
  ].join('\n');
  const { lineas, resumen } = revision.revisarLista(lista, renglones);
  assert.equal(lineas.length, 11);
  const ver = (i) => [lineas[i].estado, lineas[i].piezasPedidas, lineas[i].regla, lineas[i].diferencia];
  assert.deepEqual(ver(0), ['de_acuerdo', 28, 28, 0]);
  assert.deepEqual(ver(1), ['de_mas', 36, 28, 8]);
  assert.deepEqual(ver(2), ['de_menos', 12, 28, -16]);
  assert.deepEqual(ver(3), ['no_hace_falta', 24, 0, 24]);
  assert.deepEqual(ver(4), ['no_hace_falta', 6, 0, 6]);
  assert.deepEqual(ver(5), ['de_menos', 16, 33, -17]);
  assert.deepEqual(ver(6), ['falta_caja', null, 19, null]);
  assert.deepEqual(ver(7), ['sin_cantidad', null, 19, null]);
  assert.deepEqual(ver(8), ['no_hace_falta', null, 0, null]);
  assert.deepEqual(ver(9), ['sin_existencia', 6, null, null]);
  assert.deepEqual(ver(10), ['no_encontrado', 4, null, null]);
  assert.equal(lineas[0].elegido.clave, '7501001');
  assert.equal(lineas[10].elegido, null);
  assert.deepEqual(resumen, {
    total: 11, de_acuerdo: 1, de_mas: 1, de_menos: 2, no_hace_falta: 3, sin_cantidad: 1,
    no_encontrado: 1, sin_existencia: 1, falta_caja: 1,
  });
});

test('el número que es parte del nombre no se toma como cantidad', () => {
  const renglones = renglonesDePrueba();
  const { lineas } = revision.revisarLista('refresco cola 600\nrefresco cola 600 48\ntequila blanco 750', renglones);
  assert.equal(lineas[0].elegido.descripcion, 'REFRESCO COLA 600 ML');
  assert.equal(lineas[0].cantidad, null);
  assert.equal(lineas[0].estado, 'sin_cantidad');
  assert.equal(lineas[1].elegido.descripcion, 'REFRESCO COLA 600 ML');
  assert.equal(lineas[1].piezasPedidas, 48);
  assert.equal(lineas[1].estado, 'de_menos');
  assert.equal(lineas[2].cantidad, null);
  assert.equal(lineas[2].elegido.descripcion, 'TEQUILA BLANCO 750 ML');
});

test('lista lo que la regla pide y no viene en lo que me piden', () => {
  const renglones = renglonesDePrueba();
  const { faltantes } = revision.revisarLista('tequila blanco 28\nleche entera 5', renglones);
  assert.deepEqual(faltantes.map((r) => [r.descripcion, r.pedir]), [
    ['REFRESCO COLA 600 ML', 109],
    ['REFRESCO COLA 2 L', 33],
  ]);
});

test('marca como dudoso cuando dos artículos se parecen igual y deja corregir', () => {
  const renglones = renglonesDePrueba();
  const { lineas } = revision.revisarLista('refresco cola 20', renglones);
  assert.equal(lineas[0].candidatos.length, 2);
  assert.equal(lineas[0].dudoso, true);
  // Al corregir a mano el artículo, la comparación se vuelve a hacer con el elegido.
  const otro = lineas[0].candidatos[1].renglon;
  const corregido = revision.evaluar(lineas[0], otro);
  assert.equal(corregido.regla, otro.pedir);
  assert.equal(corregido.diferencia, 20 - otro.pedir);
});
