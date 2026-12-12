'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('../vendor/xlsx.full.min.js');
const reportes = require('../js/reportes.js');
const texto = require('../js/texto.js');

const EXISTENCIAS = [
  ['SUPER CHEAP MARKET'],
  ['Reporte de Existencias por Artículo'],
  ['Fecha de impresión: 12/12/2026'],
  [],
  ['Clave', 'Descripción', 'Existencia', 'Mínimo', 'Máximo', 'Precio de compra', 'Factor'],
  ['7501001', 'TEQUILA BLANCO 750 ML', 14, 12, 48, 189.5, 12],
  ['7501002', 'TEQUILA REPOSADO 750 ML', 9, 6, 24, 235, 12],
  [7501003, 'CERVEZA CLARA LATA 355 ML', '96', '48', '240', '$ 14.20', 24],
  [],
  ['', 'Totales', 119, '', '', '', ''],
];

const VENTAS = [
  ['SUPER CHEAP MARKET'],
  ['Reporte de Ventas por Artículo'],
  ['Del 05/12/2026 al 11/12/2026'],
  [],
  ['Clave', 'Descripción', 'Cantidad', 'Importe'],
  ['7501001', 'TEQUILA BLANCO 750 ML', 41, 10106.5],
  ['7501003', 'CERVEZA CLARA LATA 355 ML', 210, 3885],
  ['', 'Total', 251, 13991.5],
];

test('encuentra solo el renglón de títulos aunque haya títulos del reporte arriba', () => {
  const e = reportes.detectarEncabezado(EXISTENCIAS, 'existencias');
  assert.equal(e.fila, 4);
  assert.deepEqual(e.columnas, {
    clave: 0, descripcion: 1, existencia: 2, minimo: 3, maximo: 4, precioCompra: 5, factor: 6,
    proveedor: null, departamento: null,
  });
  const v = reportes.detectarEncabezado(VENTAS, 'ventas');
  assert.equal(v.fila, 4);
  assert.deepEqual(v.columnas, { clave: 0, descripcion: 1, cantidad: 2 });
});

test('lee los artículos y se salta los totales de abajo', () => {
  const r = reportes.analizarMatriz(EXISTENCIAS, 'existencias');
  assert.equal(r.valido, true);
  assert.equal(r.renglones.length, 3);
  assert.equal(r.ignorados, 1);
  assert.deepEqual(r.renglones[0], {
    fila: 6, clave: '7501001', descripcion: 'TEQUILA BLANCO 750 ML', existencia: 14,
    minimo: 12, maximo: 48, precioCompra: 189.5, factor: 12, proveedor: '', departamento: '',
  });
  // La clave numérica y los números escritos como texto se leen igual.
  assert.equal(r.renglones[2].clave, '7501003');
  assert.equal(r.renglones[2].existencia, 96);
  assert.equal(r.renglones[2].precioCompra, 14.2);

  const v = reportes.analizarMatriz(VENTAS, 'ventas');
  assert.equal(v.renglones.length, 2);
  assert.equal(v.ignorados, 1);
  assert.deepEqual(v.renglones[0], { fila: 6, clave: '7501001', descripcion: 'TEQUILA BLANCO 750 ML', cantidad: 41 });
});

test('reconoce las columnas con otros nombres, mayúsculas y acentos', () => {
  const columnas = reportes.reconocerColumnas(
    ['CÓDIGO', 'ARTÍCULO', 'EXISTENCIA ACTUAL', 'INV. MÍN.', 'INV. MÁX.', 'P. COMPRA', 'FACTOR', 'PROVEEDOR', 'DEPTO', 'PRECIO VENTA'],
    'existencias'
  );
  assert.deepEqual(columnas, {
    clave: 0, descripcion: 1, existencia: 2, minimo: 3, maximo: 4, precioCompra: 5, factor: 6,
    proveedor: 7, departamento: 8,
  });
  assert.deepEqual(reportes.reconocerColumnas(['Producto', 'Cant.', 'Total'], 'ventas'), { clave: null, descripcion: 0, cantidad: 1 });
});

test('prefiere "Clave" sobre "Clave alterna" y "Existencia" sobre "Existencia mínima"', () => {
  const columnas = reportes.reconocerColumnas(['Clave alterna', 'Clave', 'Descripción', 'Existencia mínima', 'Existencia'], 'existencias');
  assert.equal(columnas.clave, 1);
  assert.equal(columnas.existencia, 4);
  assert.equal(columnas.minimo, 3);
});

test('un título de reporte que menciona "existencias" no se confunde con el renglón de títulos', () => {
  const matriz = [['Existencias de artículos'], ['Clave', 'Descripción', 'Existencia'], ['A1', 'JABÓN', 3]];
  assert.equal(reportes.detectarEncabezado(matriz, 'existencias').fila, 1);
});

test('el renglón de títulos y las columnas se pueden corregir a mano', () => {
  const matriz = [
    ['Reporte'],
    ['Cod', 'Nombre largo del artículo', 'Hay', 'Costo'],
    ['A1', 'JABÓN DE BARRA', 7, 9.5],
    ['A2', 'CLORO 1 L', 2, 14],
  ];
  const auto = reportes.analizarMatriz(matriz, 'existencias');
  assert.equal(auto.valido, false);
  assert.ok(auto.problemas.length > 0);

  const manual = reportes.analizarMatriz(matriz, 'existencias', { filaEncabezado: 1, columnas: { descripcion: 1, existencia: 2 } });
  assert.equal(manual.valido, true);
  assert.equal(manual.automatico, false);
  assert.deepEqual(manual.renglones.map((x) => [x.clave, x.descripcion, x.existencia, x.precioCompra]), [
    ['A1', 'JABÓN DE BARRA', 7, 9.5],
    ['A2', 'CLORO 1 L', 2, 14],
  ]);
  assert.deepEqual(manual.encabezados.map((h) => h.letra + ' ' + h.texto), ['A Cod', 'B Nombre largo del artículo', 'C Hay', 'D Costo']);
});

test('al elegir a mano una columna ya usada, el otro campo la suelta', () => {
  const r = reportes.analizarMatriz(EXISTENCIAS, 'existencias', { columnas: { existencia: 3 } });
  assert.equal(r.columnas.existencia, 3);
  assert.equal(r.columnas.minimo, null);
  assert.equal(r.renglones[0].existencia, 12);
});

test('quitar una columna con el menú la deja sin usar', () => {
  const r = reportes.analizarMatriz(EXISTENCIAS, 'existencias', { columnas: { factor: null } });
  assert.equal(r.columnas.factor, null);
  assert.equal(r.renglones[0].factor, null);
});

test('se salta títulos repetidos, subtotales y renglones de grupo; conserva artículos que se llaman "Total…"', () => {
  const matriz = [
    ['Clave', 'Descripción', 'Cantidad'],
    ['', 'Departamento: ABARROTES', ''],
    ['A1', 'TOTAL CEREAL 500 G', 4],
    ['A2', 'ARROZ 1 KG', 6],
    ['', 'Subtotal', 10],
    ['Clave', 'Descripción', 'Cantidad'],
    ['A3', 'FRIJOL 1 KG', 3],
    ['', '', 13],
    ['Total general', '', 13],
  ];
  const r = reportes.analizarMatriz(matriz, 'ventas');
  assert.deepEqual(r.renglones.map((x) => x.descripcion), ['TOTAL CEREAL 500 G', 'ARROZ 1 KG', 'FRIJOL 1 KG']);
  assert.equal(r.ignorados, 5);
});

test('una existencia vacía en un renglón de artículo cuenta como 0 y se avisa', () => {
  const matriz = [['Clave', 'Descripción', 'Existencia'], ['A1', 'JABÓN', null], ['A2', 'CLORO', 5]];
  const r = reportes.analizarMatriz(matriz, 'existencias');
  assert.equal(r.vaciosComoCero, 1);
  assert.deepEqual(r.renglones.map((x) => x.existencia), [0, 5]);
});

test('lee existencias negativas y con decimales', () => {
  const matriz = [['Clave', 'Descripción', 'Existencia'], ['A1', 'CIGARROS', -4], ['A2', 'QUESO KG', '1.250'], ['A3', 'JAMÓN KG', '(2)']];
  const r = reportes.analizarMatriz(matriz, 'existencias');
  assert.deepEqual(r.renglones.map((x) => x.existencia), [-4, 1.25, -2]);
});

test('detecta el periodo que dice el reporte en sus títulos', () => {
  const p = reportes.analizarMatriz(VENTAS, 'ventas').periodo;
  assert.equal(p.dias, 7);
  assert.equal(new Date(p.desde).toISOString().slice(0, 10), '2026-12-05');
  assert.equal(new Date(p.hasta).toISOString().slice(0, 10), '2026-12-11');
  // Una sola fecha (la de impresión) no es un periodo.
  assert.equal(reportes.analizarMatriz(EXISTENCIAS, 'existencias').periodo, null);
  const conMes = [['Periodo: 27 de noviembre de 2026 al 11 de diciembre de 2026'], ['Clave', 'Descripción', 'Cantidad'], ['A1', 'X', 1]];
  assert.equal(reportes.analizarMatriz(conMes, 'ventas').periodo.dias, 15);
});

test('letras de columna como en Excel', () => {
  assert.deepEqual([0, 1, 25, 26, 27, 701, 702].map(reportes.letraColumna), ['A', 'B', 'Z', 'AA', 'AB', 'ZZ', 'AAA']);
});

test('lee un archivo .xlsx de verdad, con el reporte en la segunda hoja', () => {
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet([['Portada'], ['Generado por SICAR']]), 'Portada');
  XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet(EXISTENCIAS), 'Existencias');
  const archivo = XLSX.write(libro, { type: 'array', bookType: 'xlsx' });

  const leido = reportes.leerLibro(XLSX, archivo, 'existencias');
  assert.equal(leido.hoja, 'Existencias');
  assert.deepEqual(leido.hojas, ['Portada', 'Existencias']);
  const r = reportes.analizarMatriz(leido.matriz, 'existencias');
  assert.equal(r.filaEncabezado, 4);
  assert.equal(r.renglones.length, 3);
  assert.equal(r.renglones[0].fila, 6, 'el número de renglón es el de Excel');
});

test('lee un archivo .xls (formato viejo de Excel) y un .csv', () => {
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet(VENTAS), 'Ventas');
  const xls = XLSX.write(libro, { type: 'array', bookType: 'biff8' });
  const deXls = reportes.analizarMatriz(reportes.leerLibro(XLSX, xls, 'ventas').matriz, 'ventas');
  assert.deepEqual(deXls.renglones.map((x) => x.cantidad), [41, 210]);
  assert.equal(deXls.renglones[0].descripcion, 'TEQUILA BLANCO 750 ML');

  const csv = new TextEncoder().encode('﻿Clave,Descripción,Cantidad\nA1,JABÓN,3\nA2,CLORO,5\n');
  const deCsv = reportes.analizarMatriz(reportes.leerLibro(XLSX, csv, 'ventas').matriz, 'ventas');
  assert.deepEqual(deCsv.renglones.map((x) => [x.clave, x.descripcion, x.cantidad]), [['A1', 'JABÓN', 3], ['A2', 'CLORO', 5]]);
});

test('una hoja que no empieza en A1 conserva sus columnas y renglones', () => {
  const hoja = XLSX.utils.aoa_to_sheet([['Clave', 'Descripción', 'Cantidad'], ['A1', 'JABÓN', 3]], { origin: 'C5' });
  const matriz = reportes.matrizDeHoja(XLSX, hoja);
  const r = reportes.analizarMatriz(matriz, 'ventas');
  assert.equal(r.filaEncabezado, 4);
  assert.deepEqual(r.columnas, { clave: 2, descripcion: 3, cantidad: 4 });
  assert.equal(r.renglones[0].fila, 6);
});

test('conversión de celdas a número', () => {
  assert.equal(texto.aNumero(12), 12);
  assert.equal(texto.aNumero('1,234.50'), 1234.5);
  assert.equal(texto.aNumero('$ 12.00'), 12);
  assert.equal(texto.aNumero('1,234'), 1234);
  assert.equal(texto.aNumero('12,5'), 12.5);
  assert.equal(texto.aNumero('1.234,50'), 1234.5);
  assert.equal(texto.aNumero('-3'), -3);
  assert.equal(texto.aNumero('(3)'), -3);
  assert.equal(texto.aNumero(''), null);
  assert.equal(texto.aNumero('  '), null);
  assert.equal(texto.aNumero('N/A'), null);
  assert.equal(texto.aNumero(null), null);
  assert.equal(texto.aNumero('12 pzas'), null);
});
