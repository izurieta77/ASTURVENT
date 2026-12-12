/*
  Revisión de "lo que me piden": se pega una lista (de WhatsApp, de una libreta) y se
  compara cada renglón contra lo que dice la regla para ese artículo.
*/
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica(require('./texto.js'));
  else { raiz.PS = raiz.PS || {}; raiz.PS.revision = fabrica(raiz.PS.texto); }
})(typeof self !== 'undefined' ? self : this, function (texto) {
  'use strict';

  const { normalizarClave, palabras, aNumero, limpiarDecimales } = texto;

  const NUM = '(\\d+(?:[.,]\\d+)?)';
  const UNIDAD = '(piezas?|pzas?|pzs?|pz|unidades?|uds?|cajas?|cjas?|cjs?|cj)';
  const RE_FINAL_CON_MARCA = new RegExp('^(.+?)(?:\\s+x\\s*|\\s*[:=×*]\\s*|\\s+[-–—]\\s*)' + NUM + '\\s*' + UNIDAD + '?\\.?$', 'i');
  const RE_FINAL_CON_UNIDAD = new RegExp('^(.+?)\\s+' + NUM + '\\s*' + UNIDAD + '\\.?$', 'i');
  const RE_INICIO = new RegExp('^' + NUM + '\\s*' + UNIDAD + '?\\s+(?:de\\s+)?(.+)$', 'i');
  const RE_FINAL_SIMPLE = new RegExp('^(.+?)\\s+' + NUM + '$', 'i');

  const SIN_SIGNIFICADO = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'con', 'y', 'en', 'para', 'x']);
  const COINCIDENCIA_MINIMA = 0.6;
  const CANDIDATOS_MAXIMOS = 5;

  function unidadDe(s) {
    if (!s) return null;
    return /^c/i.test(s) ? 'cajas' : 'piezas';
  }

  /**
   * Separa un renglón pegado en nombre y cantidad.
   * "24 tequila blanco", "tequila blanco x 24", "coca 600 - 2 cajas", "7501055300075 12".
   *
   * @returns {{original: string, texto: string, cantidad: number|null, unidad: 'piezas'|'cajas'|null,
   *            dudosa: boolean, textoCompleto: string}|null}  null si el renglón viene vacío.
   */
  function interpretarLinea(linea) {
    const original = String(linea === null || linea === undefined ? '' : linea).replace(/\s+/g, ' ').trim();
    // Quita viñetas ("- ", "• ") y numeración de lista ("1) ", "2.- ").
    const limpio = original.replace(/^[-•*·>]+\s*/, '').replace(/^\d{1,3}(\)|\.-?)\s+/, '').trim();
    if (!limpio) return null;

    const sinCantidad = { original, texto: limpio, cantidad: null, unidad: null, dudosa: false, textoCompleto: limpio };
    const armar = (nombre, numero, unidad, dudosa) => {
      const cantidad = aNumero(numero);
      const nombreLimpio = String(nombre).replace(/[\s,;:.\-–—]+$/, '').trim();
      if (cantidad === null || !nombreLimpio) return null;
      return { original, texto: nombreLimpio, cantidad, unidad: unidadDe(unidad), dudosa: Boolean(dudosa), textoCompleto: limpio };
    };

    let m = RE_FINAL_CON_MARCA.exec(limpio);
    if (m) { const r = armar(m[1], m[2], m[3], false); if (r) return r; }
    m = RE_FINAL_CON_UNIDAD.exec(limpio);
    if (m) { const r = armar(m[1], m[2], m[3], false); if (r) return r; }
    m = RE_INICIO.exec(limpio);
    // Un número largo al inicio es un código de barras, no una cantidad.
    if (m && m[1].replace(/[.,]/g, '').length < 6) { const r = armar(m[3], m[1], m[2], false); if (r) return r; }
    m = RE_FINAL_SIMPLE.exec(limpio);
    // Un número suelto al final puede ser la cantidad o parte del nombre ("coca 600").
    if (m) { const r = armar(m[1], m[2], null, true); if (r) return r; }
    return sinCantidad;
  }

  function seParecen(a, b) {
    if (a === b) return true;
    if (a.length >= 3 && b.startsWith(a)) return true;
    // Una letra de diferencia en palabras largas ("tequla" ~ "tequila").
    if (a.length < 5 || b.length < 5 || /\d/.test(a) || Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
    const larga = a.length > b.length ? a : b;
    const corta = a.length > b.length ? b : a;
    return larga.slice(i + 1) === corta.slice(i);
  }

  /** Prepara los renglones del pedido para buscarlos muchas veces. */
  function crearIndice(renglones) {
    const porClave = new Map();
    const entradas = (renglones || []).map((renglon) => {
      if (renglon.clave) porClave.set(renglon.clave, renglon);
      return { renglon, palabras: palabras(renglon.descripcion) };
    });
    return { porClave, entradas };
  }

  /**
   * Busca el artículo al que se refiere un texto.
   * @returns {Array<{renglon: object, puntaje: number, exacto: boolean}>} Mejores candidatos, del más parecido al menos.
   */
  function buscarArticulo(consulta, indice) {
    const clave = normalizarClave(consulta);
    if (clave && indice.porClave.has(clave)) return [{ renglon: indice.porClave.get(clave), puntaje: 1, exacto: true }];
    const sueltas = String(consulta).split(/\s+/).map(normalizarClave).filter((p) => p.length >= 5 && indice.porClave.has(p));
    if (sueltas.length) return [{ renglon: indice.porClave.get(sueltas[0]), puntaje: 1, exacto: true }];

    const buscadas = palabras(consulta).filter((p) => !SIN_SIGNIFICADO.has(p));
    if (!buscadas.length) return [];
    const candidatos = [];
    indice.entradas.forEach((entrada) => {
      if (!entrada.palabras.length) return;
      let halladas = 0;
      buscadas.forEach((p) => {
        if (entrada.palabras.some((q) => seParecen(p, q))) halladas++;
      });
      if (!halladas) return;
      const cubre = halladas / buscadas.length;
      if (cubre < COINCIDENCIA_MINIMA) return;
      const puntaje = 0.75 * cubre + 0.25 * Math.min(1, halladas / entrada.palabras.length);
      candidatos.push({ renglon: entrada.renglon, puntaje, exacto: cubre === 1 });
    });
    candidatos.sort((a, b) => b.puntaje - a.puntaje || (b.renglon.venta7 || 0) - (a.renglon.venta7 || 0));
    return candidatos.slice(0, CANDIDATOS_MAXIMOS);
  }

  /**
   * Compara lo que piden contra lo que dice la regla para un artículo.
   * @param {number|null} piezasPedidas  null si el renglón no traía cantidad.
   * @param {object|null} renglon        Renglón del pedido (salida de pedido.armarPedido).
   */
  function veredicto(piezasPedidas, renglon) {
    if (!renglon) return { estado: 'no_encontrado', regla: null, diferencia: null };
    if (renglon.motivo === 'sin_existencia') return { estado: 'sin_existencia', regla: null, diferencia: null };
    const segunRegla = renglon.pedir || 0;
    if (piezasPedidas === null) {
      return { estado: segunRegla > 0 ? 'sin_cantidad' : 'no_hace_falta', regla: segunRegla, diferencia: null };
    }
    const diferencia = limpiarDecimales(piezasPedidas - segunRegla);
    let estado;
    if (segunRegla <= 0) estado = piezasPedidas > 0 ? 'no_hace_falta' : 'de_acuerdo';
    else if (diferencia === 0) estado = 'de_acuerdo';
    else estado = diferencia > 0 ? 'de_mas' : 'de_menos';
    return { estado, regla: segunRegla, diferencia };
  }

  function piezasDe(cantidad, unidad, renglon) {
    if (cantidad === null) return { piezas: null, faltaCaja: false };
    if (unidad !== 'cajas') return { piezas: cantidad, faltaCaja: false };
    if (!renglon || !(renglon.piezasPorCaja > 0)) return { piezas: null, faltaCaja: true };
    return { piezas: limpiarDecimales(cantidad * renglon.piezasPorCaja), faltaCaja: false };
  }

  /** Evalúa un renglón pegado contra un artículo ya elegido (sirve también al corregir a mano). */
  function evaluar(interpretada, renglon) {
    const conv = piezasDe(interpretada.cantidad, interpretada.unidad, renglon);
    const v = conv.faltaCaja ? { estado: 'falta_caja', regla: renglon ? renglon.pedir || 0 : null, diferencia: null } : veredicto(conv.piezas, renglon);
    return { piezasPedidas: conv.piezas, estado: v.estado, regla: v.regla, diferencia: v.diferencia };
  }

  /**
   * Revisa una lista pegada completa.
   * @param {string} textoPegado
   * @param {Array} renglones  Pedido armado (todos los artículos, pidan o no).
   * @returns {{lineas: Array, faltantes: Array, resumen: object}}
   */
  function revisarLista(textoPegado, renglones) {
    const indice = crearIndice(renglones);
    const lineas = [];
    String(textoPegado || '').split(/\r?\n/).forEach((cruda) => {
      let interpretada = interpretarLinea(cruda);
      if (!interpretada) return;
      let candidatos = buscarArticulo(interpretada.texto, indice);
      if (interpretada.dudosa) {
        // Si el nombre completo, con todo y número, corresponde a un artículo, el número es
        // parte del nombre ("coca 600") y el renglón no trae cantidad.
        const completos = buscarArticulo(interpretada.textoCompleto, indice);
        if (completos.length && completos[0].exacto && (!candidatos.length || completos[0].puntaje > candidatos[0].puntaje)) {
          candidatos = completos;
          interpretada = Object.assign({}, interpretada, { texto: interpretada.textoCompleto, cantidad: null, unidad: null });
        }
      }
      const elegido = candidatos.length ? candidatos[0].renglon : null;
      const dudoso = candidatos.length > 1 && candidatos[0].puntaje - candidatos[1].puntaje < 0.05;
      lineas.push(Object.assign({}, interpretada, { candidatos, elegido, dudoso }, evaluar(interpretada, elegido)));
    });
    return { lineas, faltantes: faltantesDe(lineas, renglones), resumen: resumirRevision(lineas) };
  }

  /** Artículos que la regla pide y que no vienen en la lista. */
  function faltantesDe(lineas, renglones) {
    const pedidos = new Set(lineas.filter((l) => l.elegido).map((l) => l.elegido.id));
    return (renglones || []).filter((r) => r.motivo === 'pedir' && !pedidos.has(r.id))
      .sort((a, b) => b.pedir - a.pedir || a.descripcion.localeCompare(b.descripcion, 'es'));
  }

  function resumirRevision(lineas) {
    const resumen = { total: lineas.length, de_acuerdo: 0, de_mas: 0, de_menos: 0, no_hace_falta: 0, sin_cantidad: 0, no_encontrado: 0, sin_existencia: 0, falta_caja: 0 };
    lineas.forEach((l) => { resumen[l.estado] = (resumen[l.estado] || 0) + 1; });
    return resumen;
  }

  return { interpretarLinea, crearIndice, buscarArticulo, veredicto, evaluar, revisarLista, faltantesDe, resumirRevision };
});
