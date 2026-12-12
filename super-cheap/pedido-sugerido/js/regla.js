/*
  La regla de pedido. Este archivo es la única fuente de la cuenta; todo lo demás la llama.

      pedir = venta de los últimos 7 días + 1 pieza − existencia

    · Si no hubo venta en la semana, no se pide.
    · Si la cuenta da 0 o menos, no se pide.
    · No usa días de entrega, colchón ni el mínimo o el máximo de SICAR.
    · El pedido va en piezas exactas. Las cajas se calculan solo como dato y no se redondean.
    · La venta de 15 días no cambia el pedido: solo marca si la semana vino arriba o abajo.
*/
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica(require('./texto.js'));
  else { raiz.PS = raiz.PS || {}; raiz.PS.regla = fabrica(raiz.PS.texto); }
})(typeof self !== 'undefined' ? self : this, function (texto) {
  'use strict';

  /** La única pieza extra que se pide encima de lo vendido. No es configurable. */
  const EXTRA_PIEZAS = 1;
  const DIAS_VENTA = 7;
  const DIAS_REFERENCIA = 15;
  /** La semana se marca cuando se aleja 30% o más de lo normal. */
  const UMBRAL_TENDENCIA = 0.30;

  function numero(v) {
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  }

  /**
   * Compara la venta de la semana contra lo normal, que es lo que se vende en 7 días
   * al ritmo de los últimos 15 (venta15 × 7 ÷ 15).
   *
   * @returns {{tendencia: 'arriba'|'abajo'|'normal'|'sin_dato', variacion: number|null, ventaNormal: number|null}}
   */
  function calcularTendencia(venta7, venta15) {
    const v7 = numero(venta7) === null ? 0 : venta7;
    const v15 = numero(venta15);
    // Sin venta de 15 días no hay con qué comparar. Tampoco si trae menos que la de 7:
    // los 15 días incluyen a los 7, así que ese dato viene mal del reporte.
    if (v15 === null || v15 <= 0 || v15 < v7) {
      return { tendencia: 'sin_dato', variacion: null, ventaNormal: null };
    }
    const ventaNormal = (v15 * DIAS_VENTA) / DIAS_REFERENCIA;
    const variacion = (v7 - ventaNormal) / ventaNormal;
    // La comparación se hace con enteros para que el 30% exacto no dependa del redondeo.
    const izquierda = v7 * DIAS_REFERENCIA * 100;
    const base = v15 * DIAS_VENTA;
    let tendencia = 'normal';
    if (izquierda >= base * Math.round((1 + UMBRAL_TENDENCIA) * 100)) tendencia = 'arriba';
    else if (izquierda <= base * Math.round((1 - UMBRAL_TENDENCIA) * 100)) tendencia = 'abajo';
    return { tendencia, variacion, ventaNormal };
  }

  /**
   * Aplica la regla a un artículo.
   *
   * @param {object} datos
   * @param {number|null} datos.existencia     Piezas que hay hoy. null = el artículo no vino en Existencias.
   * @param {number|null} datos.venta7         Piezas vendidas en los últimos 7 días.
   * @param {number|null} [datos.venta15]      Piezas vendidas en los últimos 15 días (solo para la flecha).
   * @param {number|null} [datos.piezasPorCaja] Piezas que trae la caja (solo para mostrar cajas).
   * @returns {{
   *   pedir: number|null,
   *   motivo: 'pedir'|'sin_venta'|'suficiente'|'sin_existencia',
   *   cajas: number|null,
   *   tendencia: 'arriba'|'abajo'|'normal'|'sin_dato',
   *   variacion: number|null,
   *   ventaNormal: number|null
   * }}
   */
  function calcularPedido(datos) {
    const d = datos || {};
    const venta7 = numero(d.venta7) === null ? 0 : d.venta7;
    const existencia = numero(d.existencia);
    const flecha = calcularTendencia(venta7, d.venta15);

    let pedir;
    let motivo;
    if (venta7 <= 0) {
      pedir = 0;
      motivo = 'sin_venta';
    } else if (existencia === null) {
      pedir = null;
      motivo = 'sin_existencia';
    } else {
      const cuenta = texto.limpiarDecimales(venta7 + EXTRA_PIEZAS - existencia);
      if (cuenta <= 0) {
        pedir = 0;
        motivo = 'suficiente';
      } else {
        pedir = cuenta;
        motivo = 'pedir';
      }
    }

    const porCaja = numero(d.piezasPorCaja);
    const cajas = pedir !== null && pedir > 0 && porCaja !== null && porCaja > 0 ? pedir / porCaja : null;

    return {
      pedir, motivo, cajas,
      tendencia: flecha.tendencia, variacion: flecha.variacion, ventaNormal: flecha.ventaNormal,
    };
  }

  return { EXTRA_PIEZAS, DIAS_VENTA, DIAS_REFERENCIA, UMBRAL_TENDENCIA, calcularPedido, calcularTendencia };
});
