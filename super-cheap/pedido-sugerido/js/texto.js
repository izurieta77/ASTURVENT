/* Utilidades de texto y números. Sin dependencias: corre igual en el navegador y en Node. */
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica();
  else { raiz.PS = raiz.PS || {}; raiz.PS.texto = fabrica(); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function sinAcentos(v) {
    return String(v).normalize('NFD').replace(/[̀-ͯ]/g, '');
  }

  /** "  Tequila  Blanco 750ML. " -> "tequila blanco 750ml". Sirve para comparar descripciones. */
  function normalizarTexto(v) {
    if (v === null || v === undefined) return '';
    return sinAcentos(v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  /** Clave de artículo comparable: texto sin espacios sobrantes y en mayúsculas. */
  function normalizarClave(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
    if (v instanceof Date) return '';
    return String(v).replace(/\s+/g, ' ').trim().toUpperCase();
  }

  /** Palabras de una descripción; separa letras de números ("600ml" -> "600", "ml"). */
  function palabras(v) {
    const limpio = normalizarTexto(v).replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2');
    return limpio ? limpio.split(' ') : [];
  }

  /**
   * Convierte una celda a número. Acepta números, "1,234.50", "$ 12.00", "(3)" y "12,5".
   * Devuelve null si la celda no trae un número.
   */
  function aNumero(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (typeof v !== 'string') return null;
    let s = v.trim();
    if (!s) return null;
    let signo = 1;
    if (/^\(.*\)$/.test(s)) { signo = -1; s = s.slice(1, -1); }
    s = s.replace(/[$\s]/g, '');
    if (/^-/.test(s)) { signo = -signo; s = s.slice(1); }
    const coma = s.lastIndexOf(',');
    const punto = s.lastIndexOf('.');
    if (coma >= 0 && punto >= 0) {
      // El separador que aparece al final es el decimal.
      s = coma > punto ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    } else if (coma >= 0) {
      if (/^\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, '');
      else if (s.indexOf(',') === coma) s = s.replace(',', '.');
      else s = s.replace(/,/g, '');
    }
    if (!/^(\d+\.?\d*|\.\d+)$/.test(s)) return null;
    return signo * Number(s);
  }

  /** Quita el ruido de punto flotante (0.1 + 0.2) sin redondear cantidades reales. */
  function limpiarDecimales(n) {
    return Math.round(n * 1e6) / 1e6;
  }

  const fmtCantidad = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 3 });
  const fmtUnDecimal = new Intl.NumberFormat('es-MX', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const fmtMoneda = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
  const fmtPorcentaje = new Intl.NumberFormat('es-MX', { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' });

  /** 28 -> "28", 1234 -> "1,234", 3.25 -> "3.25". */
  function formatoCantidad(n) {
    return n === null || n === undefined || !Number.isFinite(n) ? '—' : fmtCantidad.format(n);
  }

  /** Cajas equivalentes con un decimal, solo como dato: 2.3333 -> "2.3". */
  function formatoCajas(n) {
    return n === null || n === undefined || !Number.isFinite(n) ? '—' : fmtUnDecimal.format(n);
  }

  function formatoMoneda(n) {
    return n === null || n === undefined || !Number.isFinite(n) ? '—' : fmtMoneda.format(n);
  }

  /** 0.31 -> "+31%", -0.45 -> "-45%". */
  function formatoPorcentaje(n) {
    return n === null || n === undefined || !Number.isFinite(n) ? '—' : fmtPorcentaje.format(n);
  }

  /** Fecha local como dd/mm/aaaa. */
  function formatoFecha(fecha) {
    const d = fecha instanceof Date ? fecha : new Date(fecha);
    if (Number.isNaN(d.getTime())) return '';
    const dos = (x) => String(x).padStart(2, '0');
    return dos(d.getDate()) + '/' + dos(d.getMonth() + 1) + '/' + d.getFullYear();
  }

  /** Fecha local como aaaa-mm-dd (para nombres de archivo). */
  function fechaISO(fecha) {
    const d = fecha instanceof Date ? fecha : new Date(fecha);
    if (Number.isNaN(d.getTime())) return '';
    const dos = (x) => String(x).padStart(2, '0');
    return d.getFullYear() + '-' + dos(d.getMonth() + 1) + '-' + dos(d.getDate());
  }

  return {
    sinAcentos, normalizarTexto, normalizarClave, palabras, aNumero, limpiarDecimales,
    formatoCantidad, formatoCajas, formatoMoneda, formatoPorcentaje, formatoFecha, fechaISO,
  };
});
