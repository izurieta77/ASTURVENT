'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const regla = require('../js/regla.js');
const { calcularPedido, calcularTendencia } = regla;

test('ejemplo del tequila blanco: existencia 14, venta 7 d 41, venta 15 d 92, caja de 12 → 28 piezas ≈ 2.3 cajas', () => {
  const r = calcularPedido({ existencia: 14, venta7: 41, venta15: 92, piezasPorCaja: 12 });
  assert.equal(r.pedir, 28);
  assert.equal(r.motivo, 'pedir');
  // Las cajas son solo un dato: 28 ÷ 12 = 2.333…, sin redondear a cajas completas.
  assert.equal(r.cajas, 28 / 12);
  assert.equal(r.cajas.toFixed(1), '2.3');
  // La semana (41) quedó cerca de lo normal (92 × 7 ÷ 15 = 42.9): no lleva flecha.
  assert.equal(r.tendencia, 'normal');
});

test('la cuenta es venta de 7 días + 1 pieza − existencia', () => {
  assert.equal(calcularPedido({ existencia: 0, venta7: 10 }).pedir, 11);
  assert.equal(calcularPedido({ existencia: 3, venta7: 10 }).pedir, 8);
  assert.equal(calcularPedido({ existencia: 10, venta7: 10 }).pedir, 1);
  assert.equal(calcularPedido({ existencia: 1, venta7: 1 }).pedir, 1);
});

test('si la cuenta da 0 o menos, no se pide', () => {
  const justo = calcularPedido({ existencia: 11, venta7: 10 });
  assert.equal(justo.pedir, 0);
  assert.equal(justo.motivo, 'suficiente');
  const sobrado = calcularPedido({ existencia: 50, venta7: 10 });
  assert.equal(sobrado.pedir, 0);
  assert.equal(sobrado.motivo, 'suficiente');
  assert.equal(sobrado.cajas, null);
});

test('si no hubo venta en la semana, no se pide aunque no haya existencia', () => {
  for (const existencia of [0, 5, -3, null]) {
    const r = calcularPedido({ existencia, venta7: 0, venta15: 30, piezasPorCaja: 12 });
    assert.equal(r.pedir, 0, 'existencia ' + existencia);
    assert.equal(r.motivo, 'sin_venta');
  }
  assert.equal(calcularPedido({ existencia: 0, venta7: null }).pedir, 0);
  assert.equal(calcularPedido({ existencia: 0 }).pedir, 0);
  // Una semana con más devoluciones que ventas tampoco genera pedido.
  assert.equal(calcularPedido({ existencia: 0, venta7: -2 }).pedir, 0);
});

test('el extra nunca pasa de 1 pieza', () => {
  assert.equal(regla.EXTRA_PIEZAS, 1);
  for (let venta7 = 0; venta7 <= 60; venta7++) {
    for (let existencia = -10; existencia <= 70; existencia++) {
      for (const venta15 of [null, 0, venta7, venta7 * 2, venta7 * 5]) {
        const r = calcularPedido({ existencia, venta7, venta15, piezasPorCaja: 12, minimo: 500, maximo: 900 });
        const faltante = venta7 - existencia;
        assert.ok(r.pedir <= Math.max(0, faltante + 1), `venta ${venta7}, existencia ${existencia}: pidió ${r.pedir}`);
        if (r.pedir > 0) assert.equal(r.pedir - faltante, 1, `venta ${venta7}, existencia ${existencia}`);
      }
    }
  }
});

test('el extra tampoco pasa de 1 pieza con cantidades al azar y con decimales', () => {
  let semilla = 20261212;
  const azar = () => { semilla = (semilla * 1103515245 + 12345) % 2147483648; return semilla / 2147483648; };
  for (let i = 0; i < 20000; i++) {
    const venta7 = Math.round(azar() * 5000) / 10;
    const existencia = Math.round((azar() * 600 - 50) * 10) / 10;
    const r = calcularPedido({ existencia, venta7, venta15: venta7 * (1 + azar() * 3), piezasPorCaja: 1 + Math.floor(azar() * 48) });
    const extra = r.pedir - (venta7 - existencia);
    if (r.pedir > 0) assert.ok(Math.abs(extra - 1) < 1e-6, `venta ${venta7}, existencia ${existencia}: extra ${extra}`);
    else assert.equal(r.pedir, 0);
  }
});

test('no usa el mínimo ni el máximo de SICAR, días de entrega ni colchón', () => {
  const base = calcularPedido({ existencia: 14, venta7: 41, venta15: 92, piezasPorCaja: 12 });
  const conExtras = calcularPedido({
    existencia: 14, venta7: 41, venta15: 92, piezasPorCaja: 12,
    minimo: 100, maximo: 400, diasEntrega: 5, colchon: 20, factor: 24,
  });
  assert.deepEqual(conExtras, base);
  // Con existencia por debajo del mínimo de SICAR pero sin venta, tampoco se pide.
  assert.equal(calcularPedido({ existencia: 2, venta7: 0, minimo: 24 }).pedir, 0);
});

test('la venta de 15 días no cambia el pedido, solo la flecha', () => {
  const pedidos = [null, 0, 41, 60, 92, 300].map((venta15) => calcularPedido({ existencia: 14, venta7: 41, venta15 }).pedir);
  assert.deepEqual(pedidos, [28, 28, 28, 28, 28, 28]);
});

test('el pedido va en piezas exactas y las cajas no se redondean', () => {
  const r = calcularPedido({ existencia: 14, venta7: 41, piezasPorCaja: 24 });
  assert.equal(r.pedir, 28);
  assert.ok(Math.abs(r.cajas - 1.1666666) < 1e-6);
  const una = calcularPedido({ existencia: 0, venta7: 3, piezasPorCaja: 24 });
  assert.equal(una.pedir, 4);
  assert.ok(una.cajas < 1, 'menos de una caja se queda como fracción');
  // Las piezas por caja no cambian las piezas a pedir.
  assert.equal(calcularPedido({ existencia: 14, venta7: 41, piezasPorCaja: 6 }).pedir, 28);
  assert.equal(calcularPedido({ existencia: 14, venta7: 41 }).cajas, null);
  assert.equal(calcularPedido({ existencia: 14, venta7: 41, piezasPorCaja: 0 }).cajas, null);
});

test('con decimales (granel) la cuenta es la misma, sin ruido de punto flotante', () => {
  assert.equal(calcularPedido({ existencia: 1.2, venta7: 3.5 }).pedir, 3.3);
  assert.equal(calcularPedido({ existencia: 0.3, venta7: 0.1 }).pedir, 0.8);
});

test('la existencia negativa entra a la cuenta tal como viene de SICAR', () => {
  assert.equal(calcularPedido({ existencia: -3, venta7: 5 }).pedir, 9);
});

test('si el artículo vendió pero no vino en Existencias, no se inventa el pedido', () => {
  const r = calcularPedido({ existencia: null, venta7: 5, piezasPorCaja: 12 });
  assert.equal(r.pedir, null);
  assert.equal(r.motivo, 'sin_existencia');
  assert.equal(r.cajas, null);
  assert.equal(calcularPedido({ existencia: undefined, venta7: 5 }).motivo, 'sin_existencia');
  assert.equal(calcularPedido({ existencia: NaN, venta7: 5 }).motivo, 'sin_existencia');
});

test('flecha: la semana vino 30% o más arriba o abajo de lo normal', () => {
  // Con 150 piezas en 15 días, lo normal para 7 días son 70.
  assert.equal(calcularTendencia(70, 150).tendencia, 'normal');
  assert.equal(calcularTendencia(70, 150).ventaNormal, 70);
  assert.equal(calcularTendencia(90, 150).tendencia, 'normal');
  assert.equal(calcularTendencia(91, 150).tendencia, 'arriba'); // +30% exacto
  assert.equal(calcularTendencia(120, 150).tendencia, 'arriba');
  assert.equal(calcularTendencia(50, 150).tendencia, 'normal');
  assert.equal(calcularTendencia(49, 150).tendencia, 'abajo'); // −30% exacto
  assert.equal(calcularTendencia(0, 150).tendencia, 'abajo');
  assert.ok(Math.abs(calcularTendencia(91, 150).variacion - 0.3) < 1e-9);
  assert.ok(Math.abs(calcularTendencia(49, 150).variacion + 0.3) < 1e-9);
});

test('flecha: sin venta de 15 días, o con un dato imposible, no se marca nada', () => {
  assert.equal(calcularTendencia(10, null).tendencia, 'sin_dato');
  assert.equal(calcularTendencia(10, undefined).tendencia, 'sin_dato');
  assert.equal(calcularTendencia(10, 0).tendencia, 'sin_dato');
  // Los 15 días incluyen a los 7: no pueden traer menos venta.
  assert.equal(calcularTendencia(10, 6).tendencia, 'sin_dato');
  assert.equal(calcularTendencia(10, 6).variacion, null);
});
