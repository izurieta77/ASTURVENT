/*
  Pantallas de la app. Aquí no se hace ninguna cuenta de pedido: todo sale de regla.js
  a través de pedido.js. Este archivo solo carga archivos, pinta y responde a los botones.
*/
(function () {
  'use strict';

  const PS = window.PS;
  const XLSX = window.XLSX;
  const { texto, regla, reportes, union, pedido, revision, exportar, fuenteDatos, almacen, ejemplo } = PS;
  const { formatoCantidad, formatoCajas, formatoMoneda, formatoPorcentaje, formatoFecha, aNumero, limpiarDecimales } = texto;

  const $ = (selector, raiz) => (raiz || document).querySelector(selector);
  const $$ = (selector, raiz) => Array.from((raiz || document).querySelectorAll(selector));
  const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (v) => String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, (c) => ESCAPES[c]);
  const plural = (n, uno, varios) => (n === 1 ? uno : varios);

  const RANURAS = [
    {
      id: 'existencias', tipo: 'existencias', paso: 1, dias: null, titulo: 'Existencias',
      ruta: 'En SICAR: Reportes › Artículos › Existencias. Usa Inventario si quieres traer el precio de compra.',
    },
    {
      id: 'ventas7', tipo: 'ventas', paso: 2, dias: 7, titulo: 'Ventas de los últimos 7 días',
      ruta: 'En SICAR: Reportes › Ventas › Artículos, con las fechas de los últimos 7 días.',
    },
    {
      id: 'ventas15', tipo: 'ventas', paso: 3, dias: 15, titulo: 'Ventas de los últimos 15 días',
      ruta: 'En SICAR: Reportes › Ventas › Artículos, con las fechas de los últimos 15 días. Solo sirve para las flechas.',
    },
  ];
  const DEFINICION = {};
  RANURAS.forEach((d) => { DEFINICION[d.id] = d; });

  const VISTAS = ['pedido', 'revision', 'datos', 'regla', 'historial'];

  // SICAR en vivo: sesión compartida con el panel de Super Cheap (misma llave).
  const LLAVE_SESION = 'sc_token';
  const LLAVE_ORIGEN = 'ps-origen';
  const REFRESCO_MS = 5 * 60 * 1000;
  const MINUTOS_VIEJO = 30;
  const PAGINA = 100;
  const NOMBRE_ORIGEN = { excel: 'Exportado a Excel', whatsapp: 'Copiado para WhatsApp', guardado: 'Guardado a mano' };

  const estado = {
    vista: 'pedido',
    ranuras: { existencias: null, ventas7: null, ventas15: null },
    ajustes: { faltantesComoCero: false },
    piezasPorCaja: {},
    proveedores: {},
    listo: false,
    articulos: [],
    avisos: null,
    renglones: [],
    resumen: null,
    filtros: { estado: 'pedir', tendencia: '', proveedor: '', departamento: '', texto: '', orden: 'pedir' },
    mostrados: PAGINA,
    abiertos: new Set(),
    columnasAbiertas: new Set(),
    revision: null,
    historial: [],
    // disponible: null = aún no se sabe, true = este sitio tiene SICAR en vivo, false = no.
    sicar: { disponible: null, datos: null, codigo: null, error: '', leido: null, cargando: false, usarExcel: false },
  };

  // ------------------------------------------------------------------ utilidades

  let temporizadorAviso = null;
  function avisar(mensaje, tipo) {
    const el = $('#aviso');
    el.textContent = mensaje;
    el.className = 'aviso' + (tipo === 'error' ? ' error' : '');
    el.hidden = false;
    clearTimeout(temporizadorAviso);
    temporizadorAviso = setTimeout(() => { el.hidden = true; }, tipo === 'error' ? 7000 : 3500);
  }

  function fechaHora(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const dos = (x) => String(x).padStart(2, '0');
    return formatoFecha(d) + ' a las ' + dos(d.getHours()) + ':' + dos(d.getMinutes());
  }

  function esDeHoy(iso) {
    return formatoFecha(new Date(iso)) === formatoFecha(new Date());
  }

  /** Fechas de un periodo detectado en el reporte (se guardan como medianoche UTC). */
  function fechaDePeriodo(ms) {
    const d = new Date(ms);
    const dos = (x) => String(x).padStart(2, '0');
    return dos(d.getUTCDate()) + '/' + dos(d.getUTCMonth() + 1) + '/' + d.getUTCFullYear();
  }

  function leerLocal(llave) { try { return window.localStorage.getItem(llave) || ''; } catch (e) { return ''; } }
  function guardarLocal(llave, valor) { try { if (valor) window.localStorage.setItem(llave, valor); else window.localStorage.removeItem(llave); } catch (e) { /* sin almacén */ } }

  function usandoSicar() {
    return Boolean(estado.sicar.datos) && !estado.sicar.usarExcel;
  }

  function hay15() {
    if (usandoSicar()) return true;
    return Boolean(estado.ranuras.ventas15 && estado.ranuras.ventas15.analisis.valido);
  }

  function minutosDesde(iso) {
    const t = Date.parse(iso || '');
    return Number.isFinite(t) ? Math.max(0, Math.round((Date.now() - t) / 60000)) : null;
  }

  function textoHace(iso) {
    const m = minutosDesde(iso);
    if (m === null) return '';
    if (m < 1) return 'hace un momento';
    if (m < 60) return 'hace ' + m + ' min';
    const h = Math.round(m / 60);
    if (h < 48) return 'hace ' + h + ' ' + plural(h, 'hora', 'horas');
    return 'hace ' + Math.round(h / 24) + ' días';
  }

  function horaCorta(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  // ------------------------------------------------------------------ días sin existencia
  // Dato aparte: no cambia la cuenta del pedido. Lo registra el servidor desde que el
  // puente manda existencias, así que al principio cubre menos de 7 y de 15 días.
  function asterisco(dias) { return dias ? '*' : ''; }

  function diasRegistrados(ventana) {
    const d = estado.sicar.datos;
    const n = d && d.sin_existencia && d.sin_existencia.registrados ? d.sin_existencia.registrados[ventana] : null;
    return typeof n === 'number' ? n : null;
  }

  /** "*Sin existencia 2 días de 7 · 4 de 15" (vacío si no faltó producto). */
  function notaSinExistencia(r) {
    const d7 = r.sinExistencia7 || 0;
    const d15 = r.sinExistencia15 || 0;
    if (!d7 && !d15) return '';
    return '*Sin existencia ' + d7 + ' ' + plural(d7, 'día', 'días') + ' de 7 · ' + d15 + ' de 15';
  }

  /** "registro desde 12/12/2026 (1 de 15 días)" para saber cuánto cubre el dato. */
  function textoRegistroSinExistencia() {
    const d = estado.sicar.datos;
    const s = d && d.sin_existencia;
    if (!s || !s.registro_desde) return 'se empieza a registrar con la siguiente foto de SICAR';
    const n = diasRegistrados(15);
    return 'registrados desde ' + s.registro_desde.split('-').reverse().join('/') + (n !== null && n < 15 ? ' (' + n + ' de 15 días)' : '');
  }

  function ranurasCargadas() {
    return RANURAS.filter((d) => estado.ranuras[d.id]);
  }

  // ------------------------------------------------------------------ datos

  function analizar(id) {
    const r = estado.ranuras[id];
    r.analisis = reportes.analizarMatriz(r.matriz, DEFINICION[id].tipo, r.opciones);
  }

  /** Junta los reportes cargados y vuelve a armar el pedido. */
  async function recalcular() {
    if (usandoSicar()) {
      const fuente = new fuenteDatos.FuenteSicarEnVivo(estado.sicar.datos);
      const unido = union.unirDatos(await fuenteDatos.leerTodo(fuente));
      estado.listo = unido.articulos.length > 0 && estado.sicar.datos.existencias.articulos.length > 0;
      estado.articulos = estado.listo ? unido.articulos : [];
      estado.avisos = estado.listo ? unido.avisos : null;
      if (estado.listo) armar();
      else { estado.renglones = []; estado.resumen = null; }
      return;
    }
    const e = estado.ranuras.existencias;
    const v7 = estado.ranuras.ventas7;
    const v15 = estado.ranuras.ventas15;
    estado.listo = Boolean(e && e.analisis.valido && v7 && v7.analisis.valido);
    if (!estado.listo) {
      estado.articulos = [];
      estado.avisos = null;
      estado.renglones = [];
      estado.resumen = null;
      return;
    }
    // La app lee de una "fuente de datos". Hoy son los reportes de Excel; en la fase 2
    // será la base de SICAR, sin tocar nada de lo que sigue.
    const fuente = new fuenteDatos.FuenteExcel({
      existencias: e.analisis.renglones,
      ventas7: v7.analisis.renglones,
      ventas15: v15 && v15.analisis.valido ? v15.analisis.renglones : null,
    });
    const unido = union.unirDatos(await fuenteDatos.leerTodo(fuente));
    estado.articulos = unido.articulos;
    estado.avisos = unido.avisos;
    armar();
  }

  function armar() {
    estado.renglones = pedido.armarPedido(estado.articulos, {
      piezasPorCaja: estado.piezasPorCaja,
      proveedores: estado.proveedores,
      faltantesComoCero: estado.ajustes.faltantesComoCero,
    });
    estado.resumen = pedido.resumir(estado.renglones);
  }

  function guardarSesion() {
    const ranuras = {};
    ranurasCargadas().forEach((d) => {
      const r = estado.ranuras[d.id];
      ranuras[d.id] = { nombre: r.nombre, hoja: r.hoja, matriz: r.matriz, recortado: r.recortado, opciones: r.opciones, cargado: r.cargado, ejemplo: r.ejemplo };
    });
    const tarea = Object.keys(ranuras).length ? almacen.guardarSesion({ ranuras }) : almacen.borrarSesion();
    return tarea.catch(() => { /* sin almacén: la app sigue, solo no recuerda los reportes */ });
  }

  async function restaurarSesion() {
    try {
      const sesion = await almacen.leerSesion();
      if (!sesion || !sesion.ranuras) return;
      RANURAS.forEach((d) => {
        const guardada = sesion.ranuras[d.id];
        if (!guardada || !Array.isArray(guardada.matriz)) return;
        estado.ranuras[d.id] = Object.assign({ opciones: {} }, guardada, { analisis: null });
        analizar(d.id);
      });
    } catch (e) { /* sin almacén */ }
  }

  async function despuesDeCambiarDatos() {
    await recalcular();
    estado.mostrados = PAGINA;
    estado.revision = null;
    guardarSesion();
    pintarDatos();
    pintarPedido();
    pintarRevision();
  }

  /** Pide los datos en vivo. silencioso: sin avisos (arranque y refresco automático). */
  async function cargarSicar(silencioso) {
    const s = estado.sicar;
    if (!/^https?:$/.test(window.location.protocol)) { s.disponible = false; return; }
    if (s.cargando) return;
    s.cargando = true;
    if (!silencioso) pintarTodoSicar();
    try {
      s.datos = await fuenteDatos.pedirDatosSicar({ token: leerLocal(LLAVE_SESION) });
      s.disponible = true;
      s.codigo = null;
      s.error = '';
      s.leido = new Date().toISOString();
      if (!silencioso) avisar('Datos de SICAR actualizados.');
    } catch (e) {
      s.codigo = e.codigo || 'ERROR';
      s.error = e.message || String(e);
      if (s.codigo === 'NO_DISPONIBLE') s.disponible = false;
      else if (s.codigo === 'SIN_SESION') { s.disponible = true; s.datos = null; }
      else if (s.disponible === null) s.disponible = true;
      if (!silencioso && s.codigo !== 'NO_DISPONIBLE') avisar(s.error, 'error');
    } finally {
      s.cargando = false;
    }
    if (usandoSicar() || s.codigo === 'SIN_SESION' || !silencioso) await despuesDeCambiarDatos();
    else pintarTodoSicar();
  }

  function pintarTodoSicar() {
    pintarDatos();
    pintarPedido();
  }

  async function entrarSicar(pin) {
    if (!String(pin || '').trim()) { avisar('Escribe el PIN.', 'error'); return; }
    try {
      guardarLocal(LLAVE_SESION, await fuenteDatos.iniciarSesionSicar({ pin }));
    } catch (e) {
      avisar(e.message || 'No se pudo iniciar sesión.', 'error');
      return;
    }
    estado.sicar.usarExcel = false;
    guardarLocal(LLAVE_ORIGEN, '');
    await cargarSicar(false);
  }

  async function cargarArchivo(id, archivo) {
    if (!archivo) return;
    const def = DEFINICION[id];
    try {
      const datos = new Uint8Array(await archivo.arrayBuffer());
      const libro = reportes.leerLibro(XLSX, datos, def.tipo);
      estado.ranuras[id] = {
        nombre: archivo.name, hoja: libro.hoja, matriz: libro.matriz, recortado: libro.recortado,
        opciones: {}, cargado: new Date().toISOString(), ejemplo: false, analisis: null,
      };
      analizar(id);
      await despuesDeCambiarDatos();
      const a = estado.ranuras[id].analisis;
      if (a.valido) avisar(def.titulo + ': ' + formatoCantidad(a.renglones.length) + ' artículos leídos.');
      else avisar(def.titulo + ': revisa las columnas del archivo.', 'error');
    } catch (e) {
      avisar('No se pudo leer el archivo. Revisa que sea el Excel exportado de SICAR.', 'error');
    }
  }

  async function cargarEjemplo() {
    const hayReales = ranurasCargadas().some((d) => !estado.ranuras[d.id].ejemplo);
    if (hayReales && !window.confirm('Se van a reemplazar los reportes cargados por datos de ejemplo. ¿Continuar?')) return;
    if (usandoSicar()) { estado.sicar.usarExcel = true; guardarLocal(LLAVE_ORIGEN, 'excel'); }
    const matrices = ejemplo.matrices(new Date());
    const ahora = new Date().toISOString();
    RANURAS.forEach((d) => {
      estado.ranuras[d.id] = { nombre: 'Datos de ejemplo', hoja: '', matriz: matrices[d.id], recortado: false, opciones: {}, cargado: ahora, ejemplo: true, analisis: null };
      analizar(d.id);
    });
    await despuesDeCambiarDatos();
    irA('pedido');
    avisar('Datos de ejemplo cargados. No son de tu tienda.');
  }

  // ------------------------------------------------------------------ navegación

  function irA(vista) {
    if (!VISTAS.includes(vista)) return;
    estado.vista = vista;
    VISTAS.forEach((v) => { $('#vista-' + v).hidden = v !== vista; });
    $$('.pestana').forEach((b) => {
      if (b.dataset.vista === vista) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    if (vista === 'revision' && estado.revision) revisar(true);
    window.scrollTo(0, 0);
  }

  // ------------------------------------------------------------------ pantalla: pedido

  function htmlPedir(r) {
    if (r.motivo === 'pedir') {
      const cajas = r.piezasPorCaja > 1
        ? '<span class="pedir-cajas">≈ ' + formatoCajas(r.cajas) + ' cajas de ' + formatoCantidad(r.piezasPorCaja) + '</span>'
        : '';
      return '<span><span class="pedir-num">' + formatoCantidad(r.pedir) + '</span><span class="pedir-uni">pz</span></span>' + cajas;
    }
    if (r.motivo === 'sin_venta') return '<span class="pedir-no">No pedir</span><span class="pedir-cajas">sin venta en la semana</span>';
    if (r.motivo === 'suficiente') return '<span class="pedir-no">No pedir</span><span class="pedir-cajas">alcanza con lo que hay</span>';
    return '<span class="pedir-no alerta">Revisar</span><span class="pedir-cajas">no viene en Existencias</span>';
  }

  function htmlHay(r) {
    if (r.existenciaUsada === null) return '<span class="dato alerta"><small>Hay</small><b>?</b></span>';
    const nota = r.existenciaSupuesta ? ' <small>(supuesto)</small>' : r.existenciaNegativa ? ' <small>(negativa)</small>' : '';
    return '<span class="dato' + (nota ? ' alerta' : '') + '"><small>Hay</small><b>' + formatoCantidad(r.existenciaUsada) + '</b>' + nota + '</span>';
  }

  function htmlFlecha(r) {
    if (r.tendencia === 'arriba') return '<span class="flecha sube" title="La semana vino arriba de lo normal">↑ ' + formatoPorcentaje(r.variacion) + '</span>';
    if (r.tendencia === 'abajo') return '<span class="flecha baja" title="La semana vino abajo de lo normal">↓ ' + formatoPorcentaje(r.variacion) + '</span>';
    return '';
  }

  function htmlCuenta(r) {
    const vendidas = formatoCantidad(r.venta7);
    if (r.motivo === 'sin_venta') return 'No hubo venta en la semana: <b>no se pide</b>.';
    if (r.motivo === 'sin_existencia') return 'Vendió ' + vendidas + ' en 7 días, pero no viene en el reporte de Existencias. No se puede hacer la cuenta.';
    const hay = r.existenciaUsada < 0 ? '(' + formatoCantidad(r.existenciaUsada) + ')' : formatoCantidad(r.existenciaUsada);
    const cuenta = vendidas + ' vendidas + ' + regla.EXTRA_PIEZAS + ' − ' + hay + ' que hay';
    if (r.motivo === 'pedir') return cuenta + ' = <b>' + formatoCantidad(r.pedir) + ' ' + plural(r.pedir, 'pieza', 'piezas') + '</b>';
    const resultado = limpiarDecimales(r.venta7 + regla.EXTRA_PIEZAS - r.existenciaUsada);
    return cuenta + ' = ' + formatoCantidad(resultado) + '. Da 0 o menos: <b>no se pide</b>.';
  }

  function textoSemana(r) {
    if (r.tendencia === 'sin_dato') return r.venta15 === null ? 'Sin reporte de 15 días' : 'Sin dato para comparar';
    const normal = formatoCantidad(Math.round(r.ventaNormal * 10) / 10);
    if (r.tendencia === 'arriba') return '↑ ' + formatoPorcentaje(r.variacion) + ' contra lo normal (' + normal + ')';
    if (r.tendencia === 'abajo') return '↓ ' + formatoPorcentaje(r.variacion) + ' contra lo normal (' + normal + ')';
    return 'Cerca de lo normal (' + normal + ')';
  }

  function pistaCaja(r) {
    if (r.cajaGuardada) return 'Guardado en este navegador';
    if (r.piezasPorCaja > 1) return 'Tomado del Factor de SICAR';
    return 'Escribe cuántas piezas trae la caja';
  }

  function textoMeta(r) {
    return [r.clave, r.proveedor, r.departamento].filter(Boolean).join(' · ');
  }

  function htmlArticulo(r) {
    const clase = r.motivo === 'pedir' ? 'pide' : r.motivo === 'sin_existencia' ? 'revisa' : 'no-pide';
    const extras = [];
    extras.push(['Venta de 15 días', r.venta15 === null ? 'Sin reporte' : formatoCantidad(r.venta15)]);
    extras.push(['Semana', textoSemana(r)]);
    if (r.minimo !== null || r.maximo !== null) {
      extras.push(['Mínimo y máximo de SICAR', formatoCantidad(r.minimo) + ' / ' + formatoCantidad(r.maximo) + ' · no se usan']);
    }
    if (r.precioCompra !== null) extras.push(['Precio de compra', formatoMoneda(r.precioCompra)]);
    if (r.importe !== null) extras.push(['Importe del pedido', formatoMoneda(r.importe)]);

    return '<li class="articulo ' + clase + '" data-id="' + esc(r.id) + '">'
      + '<div class="art-nombre"><strong>' + esc(r.descripcion) + '</strong><span class="art-meta">' + esc(textoMeta(r)) + '</span></div>'
      + '<div class="art-datos">' + htmlHay(r)
      + '<span class="dato"><small>Vendió 7 d</small><b>' + formatoCantidad(r.venta7) + asterisco(r.sinExistencia7) + '</b>' + htmlFlecha(r) + '</span>'
      + (r.venta15 === null || r.venta15 === undefined ? '' : '<span class="dato"><small>15 d</small><b>' + formatoCantidad(r.venta15) + asterisco(r.sinExistencia15) + '</b></span>')
      + (notaSinExistencia(r) ? '<span class="dato nota-agotado">' + esc(notaSinExistencia(r)) + '</span>' : '') + '</div>'
      + '<div class="art-pedir">' + htmlPedir(r) + '</div>'
      + '<details class="art-detalle"' + (estado.abiertos.has(r.id) ? ' open' : '') + '><summary>Cuenta y datos</summary>'
      + '<div class="detalle-cuerpo"><p class="cuenta">' + htmlCuenta(r) + '</p>'
      + '<dl class="datos-extra">' + extras.map((x) => '<div><dt>' + esc(x[0]) + '</dt><dd>' + esc(x[1]) + '</dd></div>').join('') + '</dl>'
      + '<div class="detalle-campos">'
      + '<label class="campo"><span class="campo-etiqueta">Piezas por caja</span>'
      + '<input type="number" inputmode="decimal" min="0" step="any" data-campo="caja" value="' + (r.piezasPorCaja === null ? '' : r.piezasPorCaja) + '" placeholder="Sin dato">'
      + '<small data-pista="caja">' + pistaCaja(r) + '</small></label>'
      + '<label class="campo"><span class="campo-etiqueta">Proveedor</span>'
      + '<input type="text" list="lista-proveedores" data-campo="proveedor" value="' + esc(r.proveedor) + '" placeholder="Sin proveedor" autocomplete="off">'
      + '<small>Se guarda en este navegador</small></label>'
      + '</div></div></details></li>';
  }

  function pintarIndicadores() {
    const r = estado.resumen;
    const f = estado.filtros;
    const con15 = hay15();
    const conCosto = r.aPedir - r.sinCosto;
    const importe = conCosto > 0 ? formatoMoneda(r.importe) : '—';
    const notaImporte = r.aPedir === 0 ? '' : conCosto === 0 ? '<small>El reporte no trae precio de compra</small>'
      : r.sinCosto > 0 ? '<small>' + r.sinCosto + ' sin precio de compra</small>' : '';
    const tendencia = (valor, flecha, clase, cantidad, etiqueta) => (
      '<button type="button" class="indicador" data-accion="ver-tendencia" data-valor="' + valor + '" aria-pressed="' + (f.tendencia === valor) + '"'
      + (con15 ? '' : ' disabled') + '><b class="' + clase + '">' + flecha + ' ' + (con15 ? cantidad : '—') + '</b><span>' + etiqueta + '</span></button>'
    );
    $('#indicadores').innerHTML = ''
      + '<button type="button" class="indicador indicador-principal" data-accion="ver-estado" data-valor="pedir" aria-pressed="' + (f.estado === 'pedir') + '">'
      + '<b>' + formatoCantidad(r.aPedir) + '</b><span>' + plural(r.aPedir, 'artículo a pedir', 'artículos a pedir') + '</span></button>'
      + '<div class="indicador"><b>' + formatoCantidad(r.piezas) + '</b><span>' + plural(r.piezas, 'pieza', 'piezas') + '</span></div>'
      + '<div class="indicador indicador-ancho"><b>' + importe + '</b><span>importe estimado</span>' + notaImporte + '</div>'
      + tendencia('arriba', '↑', 'sube', r.arriba, 'semana arriba')
      + tendencia('abajo', '↓', 'baja', r.abajo, 'semana abajo');
  }

  function pintarAvisosPedido() {
    const r = estado.resumen;
    const chips = [];
    const boton = (accion, valor, t) => '<button type="button" class="chip" data-accion="' + accion + '" data-valor="' + valor + '">' + esc(t) + '</button>';
    const cargados = usandoSicar() ? [] : ranurasCargadas().map((d) => estado.ranuras[d.id]);
    if (usandoSicar()) {
      const m = minutosDesde(estado.sicar.datos.existencias.sync_ts);
      if (m !== null && m >= MINUTOS_VIEJO) {
        chips.push(boton('ir', 'datos', 'Existencias de ' + textoHace(estado.sicar.datos.existencias.sync_ts) + ': revisa que la PC de SICAR esté prendida'));
      }
    } else if (cargados.some((x) => x.ejemplo)) chips.push('<span class="chip">Datos de ejemplo: no son de tu tienda</span>');
    else {
      const viejo = cargados.find((x) => !esDeHoy(x.cargado));
      if (viejo) chips.push(boton('ir', 'datos', 'Reportes cargados el ' + formatoFecha(new Date(viejo.cargado)) + ': carga los de hoy'));
    }
    if (r.sinExistencia) chips.push(boton('ver-estado', 'revisar', r.sinExistencia + plural(r.sinExistencia, ' vendió y no viene', ' vendieron y no vienen') + ' en Existencias'));
    if (r.negativas) chips.push(boton('ver-estado', 'revisar', r.negativas + ' con existencia negativa en SICAR'));
    if (estado.avisos.venta7MayorQue15) chips.push(boton('ir', 'datos', estado.avisos.venta7MayorQue15 + ' con más venta en 7 días que en 15: revisa las fechas'));
    if (!hay15()) chips.push(boton('ir', 'datos', 'Sin ventas de 15 días: no hay flechas'));
    $('#pedido-avisos').innerHTML = chips.join('');
  }

  function llenarSelect(select, opciones, valor, todos) {
    select.innerHTML = '<option value="">' + esc(todos) + '</option>'
      + opciones.map((o) => '<option value="' + esc(o) + '">' + esc(o) + '</option>').join('');
    select.value = opciones.includes(valor) ? valor : '';
    return select.value;
  }

  function pintarFiltros() {
    const f = estado.filtros;
    const proveedores = pedido.opcionesDe(estado.renglones, 'proveedor');
    const departamentos = pedido.opcionesDe(estado.renglones, 'departamento');
    f.proveedor = llenarSelect($('#filtro-proveedor'), proveedores, f.proveedor, 'Todos');
    f.departamento = llenarSelect($('#filtro-departamento'), departamentos, f.departamento, 'Todos');
    $('#campo-proveedor').hidden = proveedores.length === 0;
    $('#campo-departamento').hidden = departamentos.length === 0;
    $('#filtro-tendencia').value = f.tendencia;
    $('#orden').value = f.orden;
    if ($('#buscar').value !== f.texto) $('#buscar').value = f.texto;
    $$('.segmentado button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.valor === f.estado)));
    $('#lista-proveedores').innerHTML = proveedores.filter((p) => p !== pedido.SIN_PROVEEDOR)
      .map((p) => '<option value="' + esc(p) + '"></option>').join('');
  }

  function filtrados() {
    return pedido.ordenar(pedido.filtrar(estado.renglones, estado.filtros), estado.filtros.orden);
  }

  function pintarLista() {
    const lista = filtrados();
    const visibles = lista.slice(0, estado.mostrados);
    const aPedir = lista.filter((r) => r.pedir > 0);
    const piezas = limpiarDecimales(aPedir.reduce((n, r) => n + r.pedir, 0));
    const importe = limpiarDecimales(aPedir.reduce((n, r) => n + (r.importe || 0), 0));
    let conteo = formatoCantidad(lista.length) + ' ' + plural(lista.length, 'artículo', 'artículos');
    if (aPedir.length) {
      conteo += ' · ' + formatoCantidad(piezas) + ' ' + plural(piezas, 'pieza', 'piezas') + ' a pedir';
      if (importe > 0) conteo += ' · ' + formatoMoneda(importe);
    }
    $('#conteo').textContent = conteo;
    $('#lista').innerHTML = visibles.length
      ? visibles.map(htmlArticulo).join('')
      : '<li class="vacio"><p class="vacio-titulo">' + (estado.filtros.estado === 'pedir' && estado.resumen.aPedir === 0
        ? 'Con estos reportes no hay nada que pedir' : 'Ningún artículo con esos filtros') + '</p></li>';
    const faltan = lista.length - visibles.length;
    $('#btn-mas').hidden = faltan <= 0;
    $('#btn-mas').textContent = 'Ver más artículos (' + formatoCantidad(faltan) + ' más)';
  }

  /** Qué se ve cuando aún no hay pedido y la app corre dentro del panel (SICAR en vivo). */
  function htmlVacioSicar() {
    const s = estado.sicar;
    if (s.cargando && !s.datos) return '<p class="vacio-titulo">Leyendo SICAR…</p><p>Un momento.</p>';
    if (s.codigo === 'SIN_SESION') {
      return '<p class="vacio-titulo">Entra con el PIN del panel</p>'
        + '<p>Es el mismo PIN del panel de Super Cheap. Con eso el pedido sale directo de SICAR, sin subir Excel.</p>'
        + '<form id="sicar-login" class="sicar-login" autocomplete="off">'
        + '<label class="campo"><span class="campo-etiqueta">PIN</span><input type="password" id="sicar-pin" inputmode="numeric" autocomplete="current-password" required></label>'
        + '<button type="submit" class="boton boton-ambar">Entrar</button></form>'
        + '<p class="nota"><button type="button" class="enlace" data-accion="sicar-usar-excel">Prefiero cargar los reportes de Excel</button></p>';
    }
    if (s.datos && !s.datos.existencias.articulos.length) {
      return '<p class="vacio-titulo">Todavía no llegan las existencias de SICAR</p>'
        + '<p>El puente de la PC de SICAR aún no manda la foto del inventario. Cuando lo actualices, aquí aparece el pedido solo.</p>'
        + '<div class="acciones"><button type="button" class="boton boton-ambar" data-accion="sicar-actualizar">Volver a revisar</button>'
        + '<button type="button" class="boton" data-accion="sicar-usar-excel">Usar reportes de Excel mientras</button></div>';
    }
    if (s.codigo && s.codigo !== 'NO_DISPONIBLE') {
      return '<p class="vacio-titulo">No se pudo leer SICAR</p><p>' + esc(s.error) + '</p>'
        + '<div class="acciones"><button type="button" class="boton boton-ambar" data-accion="sicar-actualizar">Reintentar</button>'
        + '<button type="button" class="boton" data-accion="sicar-usar-excel">Usar reportes de Excel</button></div>';
    }
    return '';
  }

  function textoOrigenSicar() {
    const d = estado.sicar.datos;
    const partes = ['<b>SICAR en vivo.</b>'];
    if (d.existencias.sync_ts) partes.push('Existencias de las ' + horaCorta(d.existencias.sync_ts) + ' (' + textoHace(d.existencias.sync_ts) + ').');
    if (d.ultima_venta && d.ultima_venta.fecha) {
      partes.push('Última venta: ' + (d.ultima_venta.fecha === d.hoy ? 'hoy' : d.ultima_venta.fecha.split('-').reverse().join('/'))
        + (d.ultima_venta.hora ? ' ' + d.ultima_venta.hora.slice(0, 5) : '') + '.');
    }
    partes.push('<button type="button" class="enlace" data-accion="sicar-actualizar">' + (estado.sicar.cargando ? 'Actualizando…' : 'Actualizar') + '</button>');
    return partes.join(' ');
  }

  function pintarPedido() {
    const vivo = estado.sicar.disponible === true && !estado.sicar.usarExcel;
    const vacioSicar = vivo ? htmlVacioSicar() : '';
    $('#vacio-sicar').innerHTML = vacioSicar;
    $('#vacio-sicar').hidden = !vacioSicar;
    $('#vacio-excel').hidden = Boolean(vacioSicar);
    $('#pedido-vacio').hidden = estado.listo;
    $('#pedido-contenido').hidden = !estado.listo;
    if (!estado.listo) return;
    if (usandoSicar()) $('#pedido-origen').innerHTML = textoOrigenSicar();
    else {
      const e = estado.ranuras.existencias;
      $('#pedido-origen').textContent = e.ejemplo ? 'Datos de ejemplo.' : 'Reportes cargados el ' + fechaHora(e.cargado) + '.';
    }
    pintarIndicadores();
    pintarAvisosPedido();
    pintarFiltros();
    pintarLista();
  }

  function renglonPorId(id) {
    return estado.renglones.find((r) => r.id === id) || null;
  }

  function cambiarCaja(li, valor) {
    const id = li.dataset.id;
    const n = aNumero(String(valor));
    if (n !== null && n > 0) estado.piezasPorCaja[id] = n;
    else delete estado.piezasPorCaja[id];
    if (!almacen.guardarMapa('piezasPorCaja', estado.piezasPorCaja)) avisar('No se pudo guardar en este navegador.', 'error');
    armar();
    const r = renglonPorId(id);
    if (!r) return;
    // Se actualiza solo este renglón para no perder el lugar al capturar varios seguidos.
    $('.art-pedir', li).innerHTML = htmlPedir(r);
    $('[data-pista="caja"]', li).textContent = pistaCaja(r);
    const campo = $('input[data-campo="caja"]', li);
    if (r.piezasPorCaja !== null && document.activeElement !== campo) campo.value = r.piezasPorCaja;
  }

  function cambiarProveedor(li, valor) {
    const id = li.dataset.id;
    const nombre = String(valor).replace(/\s+/g, ' ').trim();
    if (nombre) estado.proveedores[id] = nombre;
    else delete estado.proveedores[id];
    if (!almacen.guardarMapa('proveedores', estado.proveedores)) avisar('No se pudo guardar en este navegador.', 'error');
    armar();
    const r = renglonPorId(id);
    if (!r) return;
    $('.art-meta', li).textContent = textoMeta(r);
    pintarFiltros();
  }

  // ------------------------------------------------------------------ exportar e historial

  /** Lo que se exporta: lo que hay que pedir con los filtros puestos (menos el de estado). */
  function paraExportar() {
    const filtros = Object.assign({}, estado.filtros, { estado: 'pedir' });
    return pedido.ordenar(pedido.filtrar(estado.renglones, filtros), 'descripcion');
  }

  function descripcionDeFiltros() {
    const f = estado.filtros;
    const partes = [];
    if (f.proveedor) partes.push('Proveedor: ' + f.proveedor);
    if (f.departamento) partes.push('Departamento: ' + f.departamento);
    if (f.tendencia) partes.push(f.tendencia === 'arriba' ? 'Semana arriba' : 'Semana abajo');
    if (f.texto.trim()) partes.push('Búsqueda: ' + f.texto.trim());
    return partes.join(' · ');
  }

  async function registrarEnHistorial(lista, origen) {
    const resumen = pedido.resumir(lista);
    const archivos = {};
    if (usandoSicar()) archivos.sicar = 'SICAR en vivo, existencias de ' + fechaHora(estado.sicar.datos.existencias.sync_ts || estado.sicar.leido);
    else ranurasCargadas().forEach((d) => { archivos[d.id] = estado.ranuras[d.id].nombre; });
    const nueva = {
      fecha: new Date().toISOString(),
      origenes: [origen],
      archivos,
      filtro: descripcionDeFiltros(),
      resumen: { articulos: lista.length, piezas: resumen.piezas, importe: resumen.importe, sinCosto: resumen.sinCosto },
      firma: JSON.stringify(lista.map((r) => [r.id, r.pedir, r.piezasPorCaja, r.proveedor])),
      renglones: lista.map((r) => ({
        id: r.id, clave: r.clave, descripcion: r.descripcion, proveedor: r.proveedor, departamento: r.departamento,
        existenciaUsada: r.existenciaUsada, venta7: r.venta7, venta15: r.venta15, tendencia: r.tendencia,
        pedir: r.pedir, piezasPorCaja: r.piezasPorCaja, cajas: r.cajas, precioCompra: r.precioCompra, importe: r.importe,
      })),
    };
    try {
      const ultima = estado.historial[0];
      if (ultima && ultima.firma === nueva.firma) {
        // El mismo pedido exportado dos veces queda una sola vez en el historial.
        ultima.fecha = nueva.fecha;
        if (!ultima.origenes.includes(origen)) ultima.origenes.push(origen);
        await almacen.guardarPedido(ultima);
      } else {
        nueva.id = await almacen.guardarPedido(nueva);
        estado.historial.unshift(nueva);
      }
      pintarHistorial();
      return true;
    } catch (e) {
      avisar('No se pudo guardar en el historial de este navegador.', 'error');
      return false;
    }
  }

  function descargarExcel(renglones, fecha) {
    const libro = exportar.libroExcel(XLSX, renglones, { fecha });
    XLSX.writeFile(libro, exportar.nombreArchivo(fecha), { compression: true });
  }

  async function copiar(textoACopiar) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(textoACopiar);
        return true;
      }
    } catch (e) { /* se intenta el método anterior */ }
    try {
      const area = document.createElement('textarea');
      area.value = textoACopiar;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const copiado = document.execCommand('copy');
      area.remove();
      return copiado;
    } catch (e) {
      return false;
    }
  }

  async function copiarParaWhatsApp(renglones, fecha) {
    const mensaje = exportar.textoWhatsApp(renglones, { fecha });
    if (await copiar(mensaje)) {
      avisar('Copiado: ' + renglones.length + ' ' + plural(renglones.length, 'artículo', 'artículos') + '. Pégalo en WhatsApp.');
      return;
    }
    $('#dialogo-texto').value = mensaje;
    $('#dialogo').showModal();
  }

  function htmlPedidoGuardado(p) {
    const origenes = (p.origenes || []).map((o) => NOMBRE_ORIGEN[o] || o).join(' · ');
    return '<article class="pedido-guardado" data-id="' + p.id + '">'
      + '<h2>' + esc(fechaHora(p.fecha)) + '</h2>'
      + '<p>' + formatoCantidad(p.resumen.articulos) + ' ' + plural(p.resumen.articulos, 'artículo', 'artículos')
      + ' · ' + formatoCantidad(p.resumen.piezas) + ' ' + plural(p.resumen.piezas, 'pieza', 'piezas')
      + (p.resumen.importe > 0 ? ' · ' + formatoMoneda(p.resumen.importe) : '') + '</p>'
      + '<p class="nota">' + esc([origenes, p.filtro].filter(Boolean).join(' · ')) + '</p>'
      + '<details class="plegable" data-detalle="historial"><summary>Ver artículos</summary><div class="tabla-caja"></div></details>'
      + '<div class="acciones">'
      + '<button type="button" class="boton boton-chico" data-accion="historial-excel">Excel</button>'
      + '<button type="button" class="boton boton-chico" data-accion="historial-whatsapp">WhatsApp</button>'
      + '<button type="button" class="boton boton-chico boton-peligro" data-accion="historial-borrar">Borrar</button>'
      + '</div></article>';
  }

  function htmlTablaDePedido(p) {
    const grupos = exportar.agruparPorProveedor(p.renglones);
    const filas = [];
    grupos.forEach((g) => g.renglones.forEach((r) => {
      filas.push('<tr><td>' + esc(r.descripcion) + '</td><td class="num">' + formatoCantidad(r.pedir) + '</td><td class="num">'
        + (r.piezasPorCaja > 1 ? '≈ ' + formatoCajas(r.cajas) : '') + '</td><td>' + esc(g.proveedor) + '</td></tr>');
    }));
    return '<table><thead><tr><th>Artículo</th><th class="num">Piezas</th><th class="num">Cajas</th><th>Proveedor</th></tr></thead><tbody>'
      + filas.join('') + '</tbody></table>';
  }

  function pintarHistorial() {
    const hay = estado.historial.length > 0;
    $('#btn-borrar-historial').hidden = !hay;
    $('#historial-lista').innerHTML = hay
      ? '<div class="historial">' + estado.historial.map(htmlPedidoGuardado).join('') + '</div>'
      : '<div class="vacio"><p class="vacio-titulo">Aún no hay pedidos guardados</p><p>Se guardan solos al exportar a Excel o copiar para WhatsApp.</p></div>';
  }

  function pedidoGuardadoDe(elemento) {
    const tarjeta = elemento.closest('.pedido-guardado');
    return tarjeta ? estado.historial.find((p) => String(p.id) === tarjeta.dataset.id) || null : null;
  }

  // ------------------------------------------------------------------ pantalla: lo que me piden

  const VEREDICTOS = {
    de_acuerdo: { clase: 'bien', etiqueta: 'De acuerdo' },
    de_mas: { clase: 'ojo', etiqueta: 'Piden de más' },
    de_menos: { clase: 'ojo', etiqueta: 'Piden de menos' },
    no_hace_falta: { clase: 'ojo', etiqueta: 'No hace falta' },
    sin_cantidad: { clase: 'ojo', etiqueta: 'Sí hace falta' },
    falta_caja: { clase: 'ojo', etiqueta: 'Faltan piezas por caja' },
    sin_existencia: { clase: 'mal', etiqueta: 'No viene en Existencias' },
    no_encontrado: { clase: 'mal', etiqueta: 'No lo encontré' },
  };

  /** "1 en 7 días y 3* en 15 días" (sin el dato de 15 días si no hay reporte). */
  function textoVentas(r) {
    return formatoCantidad(r.venta7) + asterisco(r.sinExistencia7) + ' en 7 días'
      + (r.venta15 === null || r.venta15 === undefined ? '' : ' y ' + formatoCantidad(r.venta15) + asterisco(r.sinExistencia15) + ' en 15 días')
      + (notaSinExistencia(r) ? ' (' + notaSinExistencia(r) + ')' : '');
  }

  function hayTexto(r) {
    return r.existenciaUsada === null || r.existenciaUsada === undefined ? '' : 'Hay ' + formatoCantidad(r.existenciaUsada) + '. ';
  }

  function explicar(l) {
    const r = l.elegido;
    const pz = (n) => formatoCantidad(n) + ' pz';
    const pedidas = l.unidad === 'cajas' && l.piezasPedidas !== null
      ? formatoCantidad(l.cantidad) + ' ' + plural(l.cantidad, 'caja', 'cajas') + ' (' + pz(l.piezasPedidas) + ')'
      : pz(l.piezasPedidas);
    switch (l.estado) {
      case 'de_acuerdo': return 'Piden ' + pedidas + ', lo mismo que dice la regla. ' + hayTexto(r) + 'Se vendieron ' + textoVentas(r) + '.';
      case 'de_mas': return 'Piden ' + pedidas + ' · la regla dice ' + pz(l.regla) + ' · <b>sobran ' + formatoCantidad(l.diferencia) + '</b><br>' + hayTexto(r) + 'Se vendieron ' + textoVentas(r) + '.';
      case 'de_menos': return 'Piden ' + pedidas + ' · la regla dice ' + pz(l.regla) + ' · <b>faltan ' + formatoCantidad(-l.diferencia) + '</b><br>' + hayTexto(r) + 'Se vendieron ' + textoVentas(r) + '.';
      case 'no_hace_falta':
        return (l.piezasPedidas !== null ? 'Piden ' + pedidas + '. ' : '') + (r.motivo === 'sin_venta'
          ? hayTexto(r) + 'Se vendieron ' + textoVentas(r) + '. Sin venta en la semana: la regla no pide.'
          : hayTexto(r) + 'Se vendieron ' + textoVentas(r) + ': alcanza.');
      case 'sin_cantidad': return 'No trae cantidad. La regla dice <b>' + pz(l.regla) + '</b>. ' + hayTexto(r) + 'Se vendieron ' + textoVentas(r) + '.';
      case 'falta_caja':
        return 'Piden ' + formatoCantidad(l.cantidad) + ' ' + plural(l.cantidad, 'caja', 'cajas') + ', pero no están guardadas las piezas por caja de este artículo. La regla dice <b>'
          + pz(l.regla) + '</b>.';
      case 'sin_existencia': return 'Vendió ' + textoVentas(r) + ', pero no viene en el reporte de Existencias.';
      default: return 'No hay un artículo parecido en los reportes. Prueba con la clave o con otro nombre.';
    }
  }

  function htmlLinea(l, indice) {
    const v = VEREDICTOS[l.estado];
    let articulo = '';
    if (l.candidatos.length > 1) {
      articulo = '<select data-linea="' + indice + '" aria-label="Artículo">' + l.candidatos.map((c, i) => (
        '<option value="' + i + '"' + (c.renglon === l.elegido ? ' selected' : '') + '>' + esc(c.renglon.descripcion) + '</option>'
      )).join('') + '</select>' + (l.dudoso ? '<small>Hay varios parecidos: elige el correcto.</small>' : '');
    } else if (l.elegido) {
      articulo = esc(l.elegido.descripcion);
    }
    return '<li class="linea ' + v.clase + '">'
      + '<p class="linea-original">“' + esc(l.original) + '”</p>'
      + (articulo ? '<div class="linea-articulo">' + articulo + '</div>' : '')
      + '<p class="linea-veredicto"><span class="etiqueta ' + v.clase + '">' + v.etiqueta + '</span> ' + explicar(l) + '</p>'
      + '</li>';
  }

  function pintarRevision() {
    const destino = $('#revision-resultado');
    if (!estado.listo) {
      destino.innerHTML = '<div class="vacio"><p class="vacio-titulo">Primero carga los reportes</p>'
        + '<p>Para comparar la lista hacen falta Existencias y Ventas de 7 días.</p>'
        + '<div class="acciones"><button type="button" class="boton boton-ambar" data-accion="ir" data-valor="datos">Cargar reportes de SICAR</button></div></div>';
      return;
    }
    const rev = estado.revision;
    if (!rev) { destino.innerHTML = ''; return; }
    if (!rev.lineas.length) { destino.innerHTML = '<p class="nota">La lista está vacía.</p>'; return; }

    const s = rev.resumen;
    const chip = (n, clase, t) => (n ? '<span class="etiqueta ' + clase + '">' + n + ' ' + t + '</span>' : '');
    const resumen = '<div class="resumen-revision">'
      + chip(s.de_acuerdo, 'bien', 'de acuerdo')
      + chip(s.de_mas, 'ojo', 'de más')
      + chip(s.de_menos, 'ojo', 'de menos')
      + chip(s.no_hace_falta, 'ojo', plural(s.no_hace_falta, 'no hace falta', 'no hacen falta'))
      + chip(s.sin_cantidad, 'ojo', 'sin cantidad')
      + chip(s.falta_caja, 'ojo', 'sin piezas por caja')
      + chip(s.sin_existencia, 'mal', 'sin existencia')
      + chip(s.no_encontrado, 'mal', plural(s.no_encontrado, 'no encontrado', 'no encontrados'))
      + '</div>';
    const faltantes = rev.faltantes.length
      ? '<details class="plegable"><summary>La regla pide y no viene en la lista (' + rev.faltantes.length + ')</summary><div class="tabla-caja"><table>'
        + '<thead><tr><th>Artículo</th><th class="num">Piezas</th><th class="num">Hay</th><th class="num">Vendió 7 d</th><th class="num">15 d</th></tr></thead><tbody>'
        + rev.faltantes.map((r) => '<tr><td>' + esc(r.descripcion) + '</td><td class="num">' + formatoCantidad(r.pedir) + '</td><td class="num">'
          + formatoCantidad(r.existenciaUsada) + '</td><td class="num">' + formatoCantidad(r.venta7) + asterisco(r.sinExistencia7) + '</td><td class="num">'
          + (r.venta15 === null || r.venta15 === undefined ? '—' : formatoCantidad(r.venta15) + asterisco(r.sinExistencia15)) + '</td></tr>').join('')
        + '</tbody></table></div></details>'
      : '<p class="nota">La lista trae todo lo que pide la regla.</p>';
    destino.innerHTML = '<h2 class="subtitulo">Resultado</h2>' + resumen
      + '<ol class="lista">' + rev.lineas.map(htmlLinea).join('') + '</ol>' + faltantes;
  }

  function revisar(silencioso) {
    if (!estado.listo) { pintarRevision(); return; }
    const pegado = $('#revision-texto').value;
    if (!pegado.trim()) {
      estado.revision = null;
      pintarRevision();
      if (!silencioso) avisar('Pega primero la lista que te mandaron.', 'error');
      return;
    }
    estado.revision = revision.revisarLista(pegado, estado.renglones);
    pintarRevision();
  }

  // ------------------------------------------------------------------ pantalla: datos

  function htmlColumnas(def, r) {
    const a = r.analisis;
    const tipo = reportes.TIPOS[def.tipo];
    const obligatorios = [tipo.principal];
    const total = r.matriz.length;
    let cuerpo = '<label class="campo"><span class="campo-etiqueta">Renglón donde están los títulos</span>'
      + '<input type="number" inputmode="numeric" min="1" max="' + total + '" step="1" data-fila="' + def.id + '" value="'
      + (a.filaEncabezado === null ? '' : a.filaEncabezado + 1) + '"></label>';

    if (a.filaEncabezado === null) {
      // No se encontraron títulos: se enseñan los primeros renglones para ubicarlos.
      const muestra = r.matriz.slice(0, 12);
      cuerpo += '<div class="tabla-caja"><table><tbody>' + muestra.map((fila, i) => (
        '<tr><th class="num">' + (i + 1) + '</th>' + (fila || []).slice(0, 8).map((c) => '<td>' + esc(c instanceof Date ? formatoFecha(c) : c) + '</td>').join('') + '</tr>'
      )).join('') + '</tbody></table></div>';
      return cuerpo;
    }

    cuerpo += '<div class="columnas-rejilla">' + tipo.campos.map((campo) => {
      const elegido = a.columnas[campo];
      return '<label class="campo' + (obligatorios.includes(campo) ? ' campo-requerido' : '') + '"><span class="campo-etiqueta">'
        + esc(reportes.CAMPOS[campo].etiqueta) + '</span><select data-ranura="' + def.id + '" data-campo="' + campo + '">'
        + '<option value="">— No viene —</option>'
        + a.encabezados.map((h) => '<option value="' + h.indice + '"' + (h.indice === elegido ? ' selected' : '') + '>' + h.letra + ' · ' + esc(h.texto) + '</option>').join('')
        + '</select></label>';
    }).join('') + '</div>';

    if (a.renglones.length) {
      const campos = tipo.campos.filter((c) => a.columnas[c] !== null);
      cuerpo += '<div class="tabla-caja"><table><thead><tr>' + campos.map((c) => (
        '<th' + (reportes.CAMPOS[c].numerico ? ' class="num"' : '') + '>' + esc(reportes.CAMPOS[c].etiqueta) + '</th>'
      )).join('') + '</tr></thead><tbody>' + a.renglones.slice(0, 5).map((x) => '<tr>' + campos.map((c) => (
        reportes.CAMPOS[c].numerico ? '<td class="num">' + formatoCantidad(x[c]) + '</td>' : '<td>' + esc(x[c]) + '</td>'
      )).join('') + '</tr>').join('') + '</tbody></table></div><p class="nota">Así se leyeron los primeros artículos.</p>';
    }
    return cuerpo;
  }

  function htmlArchivo(def) {
    const r = estado.ranuras[def.id];
    const a = r ? r.analisis : null;
    let cuerpo = '';
    if (r) {
      const partes = [];
      if (a.valido) {
        partes.push('<p class="estado-ok">✓ ' + esc(r.nombre) + ' · ' + formatoCantidad(a.renglones.length) + ' ' + plural(a.renglones.length, 'artículo', 'artículos') + '</p>');
      } else {
        partes.push('<p><strong>' + esc(r.nombre) + '</strong></p>');
        a.problemas.forEach((p) => partes.push('<p class="estado-error">' + esc(p) + '</p>'));
      }
      if (a.filaEncabezado !== null) {
        const detalle = [];
        if (r.hoja) detalle.push('Hoja “' + r.hoja + '”');
        detalle.push('títulos en el renglón ' + (a.filaEncabezado + 1));
        if (a.ignorados) detalle.push(a.ignorados + ' ' + plural(a.ignorados, 'renglón ignorado', 'renglones ignorados') + ' (títulos, totales o vacíos)');
        partes.push('<p class="nota">' + esc(detalle.join(' · ')) + '</p>');
      }
      if (a.vaciosComoCero) {
        partes.push('<p class="estado-ojo">' + a.vaciosComoCero + ' ' + plural(a.vaciosComoCero, 'artículo venía', 'artículos venían') + ' con la celda vacía y se '
          + plural(a.vaciosComoCero, 'contó', 'contaron') + ' como 0.</p>');
      }
      if (r.recortado) partes.push('<p class="estado-ojo">El archivo es muy grande: solo se leyeron los primeros ' + formatoCantidad(reportes.RENGLONES_MAXIMOS) + ' renglones.</p>');
      if (def.dias && a.periodo) {
        const coincide = a.periodo.dias === def.dias;
        partes.push('<p class="' + (coincide ? 'nota' : 'estado-ojo') + '">El reporte dice: del ' + fechaDePeriodo(a.periodo.desde) + ' al ' + fechaDePeriodo(a.periodo.hasta)
          + ' (' + a.periodo.dias + ' ' + plural(a.periodo.dias, 'día', 'días') + ').' + (coincide ? '' : ' Aquí va el de ' + def.dias + ' días.') + '</p>');
      }
      if (!r.ejemplo) partes.push('<p class="nota">Cargado el ' + fechaHora(r.cargado) + '.</p>');
      partes.push('<details class="columnas"' + (!a.valido || estado.columnasAbiertas.has(def.id) ? ' open' : '') + '><summary>Columnas reconocidas</summary><div class="columnas-cuerpo">'
        + htmlColumnas(def, r) + '</div></details>');
      cuerpo = partes.join('');
    }
    return '<article class="archivo' + (!r ? '' : a.valido ? ' listo' : ' con-error') + '" data-ranura="' + def.id + '">'
      + '<div class="archivo-cabeza"><span class="paso">' + def.paso + '</span><div><h2>' + esc(def.titulo) + '</h2><p class="nota">' + esc(def.ruta) + '</p></div></div>'
      + '<div class="archivo-elegir"><label><input type="file" accept=".xlsx,.xls,.csv" data-archivo="' + def.id + '">'
      + '<span class="boton' + (r ? '' : ' boton-azul') + '">' + (r ? 'Cambiar archivo' : 'Elegir archivo de Excel') + '</span></label>'
      + (r ? '<button type="button" class="boton boton-chico boton-peligro" data-accion="quitar-archivo" data-valor="' + def.id + '">Quitar</button>'
        : '<span class="nota">o arrástralo aquí</span>')
      + '</div>' + cuerpo + '</article>';
  }

  function avisosDeDatos() {
    const lista = [];
    const a = estado.avisos;
    if (!estado.listo || !a) return lista;
    const suma = (id) => estado.ranuras[id].analisis.renglones.reduce((n, x) => n + x.cantidad, 0);
    const v15 = usandoSicar() ? null : estado.ranuras.ventas15;
    if (v15 && v15.analisis.valido && suma('ventas7') > suma('ventas15')) {
      lista.push('Las ventas de 7 días suman más que las de 15. Revisa que los archivos no estén cambiados de lugar.');
    } else if (a.venta7MayorQue15) {
      lista.push(a.venta7MayorQue15 + ' ' + plural(a.venta7MayorQue15, 'artículo trae', 'artículos traen') + ' más venta en 7 días que en 15. Revisa las fechas de los dos reportes de ventas.');
    }
    if (a.soloEnVentas) {
      lista.push(a.soloEnVentas + ' ' + plural(a.soloEnVentas, 'artículo vendió', 'artículos vendieron') + ' en la semana y no '
        + plural(a.soloEnVentas, 'viene', 'vienen') + ' en Existencias'
        + (usandoSicar() ? ' (servicios o artículos dados de baja en SICAR)' : '') + '. Aparecen en “Revisar” y no entran al pedido.');
    }
    if (a.ambiguos) {
      lista.push(a.ambiguos + ' ' + plural(a.ambiguos, 'artículo de ventas no trae', 'artículos de ventas no traen') + ' clave y hay varios con el mismo nombre. Quedaron aparte.');
    }
    if (a.duplicadosExistencias) {
      lista.push(a.duplicadosExistencias + ' ' + plural(a.duplicadosExistencias, 'renglón repetido', 'renglones repetidos') + ' en Existencias: se sumó la existencia del mismo artículo.');
    }
    return lista;
  }

  function htmlOrigenSicar() {
    const s = estado.sicar;
    if (s.disponible !== true) return '';
    if (s.usarExcel) {
      return '<div class="tarjeta origen"><p><b>Usando reportes de Excel.</b> Esta app también puede leer SICAR en vivo, sin subir archivos.</p>'
        + '<div class="acciones"><button type="button" class="boton boton-ambar" data-accion="sicar-usar-vivo">Usar SICAR en vivo</button></div></div>';
    }
    if (!s.datos) return '<div class="tarjeta origen"><p><b>SICAR en vivo.</b> ' + esc(s.error || 'Leyendo…') + '</p></div>';
    const d = s.datos;
    const filas = [
      ['Existencias', d.existencias.articulos.length ? formatoCantidad(d.existencias.articulos.length) + ' artículos, leídos ' + (d.existencias.sync_ts ? fechaHora(d.existencias.sync_ts) + ' (' + textoHace(d.existencias.sync_ts) + ')' : '') : 'todavía no llegan del puente'],
      ['Ventas 7 días', d.ventas[7] ? (d.ventas[7].desde.split('-').reverse().join('/') + ' al ' + d.ventas[7].hasta.split('-').reverse().join('/') + ' · ' + formatoCantidad(d.ventas[7].articulos.length) + ' artículos') : '—'],
      ['Ventas 15 días', d.ventas[15] ? (d.ventas[15].desde.split('-').reverse().join('/') + ' al ' + d.ventas[15].hasta.split('-').reverse().join('/') + ' · ' + formatoCantidad(d.ventas[15].articulos.length) + ' artículos') : '—'],
      ['Días sin existencia', textoRegistroSinExistencia()],
      ['Última venta', d.ultima_venta ? d.ultima_venta.fecha.split('-').reverse().join('/') + (d.ultima_venta.hora ? ' ' + d.ultima_venta.hora.slice(0, 5) : '') : '—'],
    ];
    return '<div class="tarjeta origen"><p><b>SICAR en vivo.</b> No hay que subir nada: la PC de SICAR manda existencias y ventas solas cada 5 minutos.</p>'
      + '<dl class="origen-datos">' + filas.map((f) => '<dt>' + esc(f[0]) + '</dt><dd>' + esc(f[1]) + '</dd>').join('') + '</dl>'
      + '<div class="acciones"><button type="button" class="boton boton-ambar" data-accion="sicar-actualizar">' + (s.cargando ? 'Actualizando…' : 'Actualizar ahora') + '</button>'
      + '<button type="button" class="boton" data-accion="sicar-usar-excel">Usar reportes de Excel en su lugar</button></div></div>';
  }

  function pintarDatos() {
    // El panel de columnas se queda como estaba (abierto o cerrado) aunque la tarjeta se vuelva a pintar.
    document.querySelectorAll('#archivos .archivo').forEach((tarjeta) => {
      const panel = tarjeta.querySelector('.columnas');
      if (panel && panel.open) estado.columnasAbiertas.add(tarjeta.dataset.ranura);
      else estado.columnasAbiertas.delete(tarjeta.dataset.ranura);
    });
    $('#origen-sicar').innerHTML = htmlOrigenSicar();
    $('#origen-sicar').hidden = estado.sicar.disponible !== true;
    $('#datos-excel').hidden = usandoSicar() || (estado.sicar.disponible === true && !estado.sicar.usarExcel);
    $('#casilla-faltantes').hidden = $('#datos-excel').hidden;
    $('#vista-datos [data-accion="ejemplo"]').hidden = $('#datos-excel').hidden;
    $('#archivos').innerHTML = RANURAS.map(htmlArchivo).join('');
    const avisos = avisosDeDatos();
    $('#datos-avisos').innerHTML = avisos.length ? '<ul class="avisos-lista">' + avisos.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>' : '';
    $('#faltantes-cero').checked = Boolean(estado.ajustes.faltantesComoCero);
    $('#btn-ver-pedido').hidden = !estado.listo;
    $('#btn-borrar-datos').hidden = usandoSicar() || ranurasCargadas().length === 0;
  }

  async function cambiarFila(id, valor) {
    const r = estado.ranuras[id];
    if (!r) return;
    const n = Number(valor);
    r.opciones = String(valor).trim() !== '' && Number.isInteger(n) && n >= 1 ? { filaEncabezado: n - 1, columnas: {} } : {};
    analizar(id);
    await despuesDeCambiarDatos();
  }

  async function cambiarColumna(id, campo, valor) {
    const r = estado.ranuras[id];
    if (!r) return;
    const indice = valor === '' ? null : Number(valor);
    const columnas = Object.assign({}, r.opciones.columnas);
    // La última elección manda: se quita y se vuelve a poner al final.
    delete columnas[campo];
    if (indice !== null) Object.keys(columnas).forEach((c) => { if (columnas[c] === indice) columnas[c] = null; });
    columnas[campo] = indice;
    r.opciones = Object.assign({}, r.opciones, { columnas });
    // Se fija el renglón de títulos actual para que no cambie al corregir columnas.
    if (!Number.isInteger(r.opciones.filaEncabezado) && r.analisis.filaEncabezado !== null) r.opciones.filaEncabezado = r.analisis.filaEncabezado;
    analizar(id);
    await despuesDeCambiarDatos();
  }

  // ------------------------------------------------------------------ pantalla: regla

  function pintarEjemploDeRegla() {
    const r = regla.calcularPedido({ existencia: 14, venta7: 41, venta15: 92, piezasPorCaja: 12 });
    $('#regla-ejemplo').innerHTML = ''
      + '<p>Hay <strong>14</strong>. Se vendieron <strong>41</strong> en 7 días y <strong>92</strong> en 15 días. La caja trae <strong>12</strong>.</p>'
      + '<p class="ejemplo-cuenta">41 + ' + regla.EXTRA_PIEZAS + ' − 14 = <b>' + formatoCantidad(r.pedir) + ' piezas</b></p>'
      + '<p>En cajas son ≈ ' + formatoCajas(r.cajas) + ' cajas. Es solo un dato: se piden ' + formatoCantidad(r.pedir) + ' piezas.</p>'
      + '<p class="nota">Lo normal en 7 días es 92 × 7 ÷ 15 = ' + formatoCajas(r.ventaNormal) + '. La semana vino '
      + formatoPorcentaje(r.variacion) + ' contra lo normal: no llega a 30%, así que no lleva flecha.</p>';
  }

  function pintarCalculadora() {
    const formulario = $('#calculadora');
    const leer = (nombre) => aNumero(formulario.elements[nombre].value);
    const existencia = leer('existencia');
    const venta7 = leer('venta7');
    const salida = $('#calculadora-resultado');
    if (existencia === null || venta7 === null) {
      salida.innerHTML = 'Escribe la existencia y la venta de 7 días.';
      return;
    }
    const r = regla.calcularPedido({ existencia, venta7, venta15: leer('venta15'), piezasPorCaja: leer('caja') });
    const hay = existencia < 0 ? '(' + formatoCantidad(existencia) + ')' : formatoCantidad(existencia);
    const cuenta = formatoCantidad(venta7) + ' + ' + regla.EXTRA_PIEZAS + ' − ' + hay;
    let html;
    if (r.motivo === 'sin_venta') html = 'No hubo venta en la semana: <b>no se pide</b>.';
    else if (r.motivo === 'suficiente') html = cuenta + ' = ' + formatoCantidad(limpiarDecimales(venta7 + regla.EXTRA_PIEZAS - existencia)) + '. Da 0 o menos: <b>no se pide</b>.';
    else {
      html = cuenta + ' = <b>' + formatoCantidad(r.pedir) + ' ' + plural(r.pedir, 'pieza', 'piezas') + '</b>';
      if (r.cajas !== null) html += ' <span class="nota">(≈ ' + formatoCajas(r.cajas) + ' cajas, solo como dato)</span>';
    }
    if (r.tendencia === 'arriba') html += '<br><span class="sube">↑ La semana vino ' + formatoPorcentaje(r.variacion) + ' contra lo normal.</span>';
    else if (r.tendencia === 'abajo') html += '<br><span class="baja">↓ La semana vino ' + formatoPorcentaje(r.variacion) + ' contra lo normal.</span>';
    else if (r.tendencia === 'normal') html += '<br><span class="nota">La semana vino cerca de lo normal (' + formatoPorcentaje(r.variacion) + '): sin flecha.</span>';
    salida.innerHTML = html;
  }

  // ------------------------------------------------------------------ botones

  const ACCIONES = {
    ir: (el) => irA(el.dataset.valor),
    ejemplo: () => cargarEjemplo(),

    'ver-estado': (el) => {
      estado.filtros.estado = el.dataset.valor;
      estado.mostrados = PAGINA;
      pintarPedido();
    },
    'ver-tendencia': (el) => {
      estado.filtros.tendencia = estado.filtros.tendencia === el.dataset.valor ? '' : el.dataset.valor;
      if (estado.filtros.tendencia && estado.filtros.estado !== 'todos') estado.filtros.estado = 'todos';
      estado.mostrados = PAGINA;
      pintarPedido();
    },
    'ver-mas': () => {
      estado.mostrados += PAGINA;
      pintarLista();
    },

    excel: async () => {
      const lista = paraExportar();
      if (!lista.length) { avisar('Con estos filtros no hay nada que pedir.', 'error'); return; }
      const fecha = new Date();
      try {
        descargarExcel(lista, fecha);
      } catch (e) {
        avisar('No se pudo crear el archivo de Excel.', 'error');
        return;
      }
      await registrarEnHistorial(lista, 'excel');
      avisar('Excel descargado: ' + lista.length + ' ' + plural(lista.length, 'artículo', 'artículos') + '.');
    },
    whatsapp: async () => {
      const lista = paraExportar();
      if (!lista.length) { avisar('Con estos filtros no hay nada que pedir.', 'error'); return; }
      await copiarParaWhatsApp(lista, new Date());
      await registrarEnHistorial(lista, 'whatsapp');
    },
    'guardar-historial': async () => {
      const lista = paraExportar();
      if (!lista.length) { avisar('Con estos filtros no hay nada que pedir.', 'error'); return; }
      if (await registrarEnHistorial(lista, 'guardado')) avisar('Pedido guardado en el historial.');
    },

    revisar: () => revisar(false),
    'limpiar-revision': () => {
      $('#revision-texto').value = '';
      estado.revision = null;
      pintarRevision();
    },

    'quitar-archivo': async (el) => {
      estado.ranuras[el.dataset.valor] = null;
      await despuesDeCambiarDatos();
    },
    'borrar-datos': async () => {
      if (!window.confirm('¿Quitar los reportes cargados? El historial y las piezas por caja no se borran.')) return;
      RANURAS.forEach((d) => { estado.ranuras[d.id] = null; });
      await despuesDeCambiarDatos();
    },

    'historial-excel': (el) => {
      const p = pedidoGuardadoDe(el);
      if (!p) return;
      try {
        descargarExcel(p.renglones, new Date(p.fecha));
        avisar('Excel descargado.');
      } catch (e) {
        avisar('No se pudo crear el archivo de Excel.', 'error');
      }
    },
    'historial-whatsapp': (el) => {
      const p = pedidoGuardadoDe(el);
      if (p) copiarParaWhatsApp(p.renglones, new Date(p.fecha));
    },
    'historial-borrar': async (el) => {
      const p = pedidoGuardadoDe(el);
      if (!p || !window.confirm('¿Borrar este pedido del historial?')) return;
      try {
        await almacen.borrarPedido(p.id);
        estado.historial = estado.historial.filter((x) => x !== p);
        pintarHistorial();
      } catch (e) {
        avisar('No se pudo borrar.', 'error');
      }
    },
    'borrar-historial': async () => {
      if (!window.confirm('¿Borrar TODOS los pedidos guardados? No se puede deshacer.')) return;
      try {
        await almacen.borrarHistorial();
        estado.historial = [];
        pintarHistorial();
      } catch (e) {
        avisar('No se pudo borrar.', 'error');
      }
    },

    'cerrar-dialogo': () => $('#dialogo').close(),

    'sicar-actualizar': () => cargarSicar(false),
    'sicar-usar-excel': async () => {
      estado.sicar.usarExcel = true;
      guardarLocal(LLAVE_ORIGEN, 'excel');
      await despuesDeCambiarDatos();
      irA('datos');
    },
    'sicar-usar-vivo': async () => {
      estado.sicar.usarExcel = false;
      guardarLocal(LLAVE_ORIGEN, '');
      await cargarSicar(false);
      irA('pedido');
    },
  };

  function conectarEventos() {
    document.addEventListener('click', (ev) => {
      const pestana = ev.target.closest('.pestana');
      if (pestana) { irA(pestana.dataset.vista); return; }
      const el = ev.target.closest('[data-accion]');
      if (el && ACCIONES[el.dataset.accion]) ACCIONES[el.dataset.accion](el);
    });

    // Filtros del pedido
    let espera = null;
    $('#buscar').addEventListener('input', (ev) => {
      clearTimeout(espera);
      espera = setTimeout(() => {
        estado.filtros.texto = ev.target.value;
        estado.mostrados = PAGINA;
        pintarLista();
      }, 180);
    });
    const alCambiarFiltro = (selector, campo) => $(selector).addEventListener('change', (ev) => {
      estado.filtros[campo] = ev.target.value;
      estado.mostrados = PAGINA;
      pintarPedido();
    });
    alCambiarFiltro('#filtro-proveedor', 'proveedor');
    alCambiarFiltro('#filtro-departamento', 'departamento');
    alCambiarFiltro('#filtro-tendencia', 'tendencia');
    alCambiarFiltro('#orden', 'orden');

    // Renglones del pedido: piezas por caja y proveedor
    $('#lista').addEventListener('change', (ev) => {
      const li = ev.target.closest('li[data-id]');
      if (!li) return;
      if (ev.target.dataset.campo === 'caja') cambiarCaja(li, ev.target.value);
      else if (ev.target.dataset.campo === 'proveedor') cambiarProveedor(li, ev.target.value);
    });
    $('#lista').addEventListener('toggle', (ev) => {
      const li = ev.target.closest('li[data-id]');
      if (!li) return;
      if (ev.target.open) estado.abiertos.add(li.dataset.id);
      else estado.abiertos.delete(li.dataset.id);
    }, true);

    // Datos: archivos, renglón de títulos y columnas
    const archivos = $('#archivos');
    archivos.addEventListener('change', (ev) => {
      const t = ev.target;
      if (t.dataset.archivo) cargarArchivo(t.dataset.archivo, t.files[0]);
      else if (t.dataset.fila) cambiarFila(t.dataset.fila, t.value);
      else if (t.dataset.campo) cambiarColumna(t.dataset.ranura, t.dataset.campo, t.value);
    });
    archivos.addEventListener('dragover', (ev) => {
      const tarjeta = ev.target.closest('.archivo');
      if (!tarjeta) return;
      ev.preventDefault();
      tarjeta.classList.add('sobre');
    });
    archivos.addEventListener('dragleave', (ev) => {
      const tarjeta = ev.target.closest('.archivo');
      if (tarjeta && !tarjeta.contains(ev.relatedTarget)) tarjeta.classList.remove('sobre');
    });
    archivos.addEventListener('drop', (ev) => {
      const tarjeta = ev.target.closest('.archivo');
      if (!tarjeta) return;
      ev.preventDefault();
      tarjeta.classList.remove('sobre');
      if (ev.dataTransfer.files.length) cargarArchivo(tarjeta.dataset.ranura, ev.dataTransfer.files[0]);
    });
    $('#faltantes-cero').addEventListener('change', (ev) => {
      estado.ajustes.faltantesComoCero = ev.target.checked;
      almacen.guardarMapa('ajustes', estado.ajustes);
      if (!estado.listo) return;
      armar();
      estado.revision = null;
      pintarPedido();
      pintarRevision();
    });

    // Lo que me piden: corregir el artículo de un renglón
    $('#revision-resultado').addEventListener('change', (ev) => {
      const indice = ev.target.dataset.linea;
      const rev = estado.revision;
      if (indice === undefined || !rev) return;
      const l = rev.lineas[Number(indice)];
      l.elegido = l.candidatos[Number(ev.target.value)].renglon;
      l.dudoso = false;
      Object.assign(l, revision.evaluar(l, l.elegido));
      rev.faltantes = revision.faltantesDe(rev.lineas, estado.renglones);
      rev.resumen = revision.resumirRevision(rev.lineas);
      pintarRevision();
    });

    // Historial: la tabla de un pedido se arma al abrirlo
    $('#historial-lista').addEventListener('toggle', (ev) => {
      if (ev.target.dataset.detalle !== 'historial' || !ev.target.open) return;
      const caja = $('.tabla-caja', ev.target);
      const p = pedidoGuardadoDe(ev.target);
      if (p && !caja.innerHTML) caja.innerHTML = htmlTablaDePedido(p);
    }, true);

    // SICAR en vivo: entrar con el PIN del panel
    document.addEventListener('submit', (ev) => {
      if (ev.target.id !== 'sicar-login') return;
      ev.preventDefault();
      entrarSicar($('#sicar-pin').value);
    });

    $('#calculadora').addEventListener('input', pintarCalculadora);
    $('#calculadora').addEventListener('submit', (ev) => ev.preventDefault());
  }

  async function iniciar() {
    estado.piezasPorCaja = almacen.leerMapa('piezasPorCaja');
    estado.proveedores = almacen.leerMapa('proveedores');
    estado.ajustes = Object.assign({ faltantesComoCero: false }, almacen.leerMapa('ajustes'));

    conectarEventos();
    pintarEjemploDeRegla();
    pintarCalculadora();

    await restaurarSesion();
    estado.sicar.usarExcel = leerLocal(LLAVE_ORIGEN) === 'excel';
    await cargarSicar(true);
    await recalcular();
    try {
      estado.historial = await almacen.listarPedidos();
    } catch (e) {
      estado.historial = [];
    }
    pintarDatos();
    pintarPedido();
    pintarRevision();
    pintarHistorial();
    document.documentElement.dataset.lista = 'si';

    // Mientras la app está abierta, SICAR se vuelve a leer cada 5 minutos y al regresar a ella.
    const refrescar = () => {
      if (document.visibilityState !== 'visible' || estado.sicar.disponible !== true || estado.sicar.usarExcel) return;
      cargarSicar(true);
    };
    setInterval(refrescar, REFRESCO_MS);
    document.addEventListener('visibilitychange', () => {
      const m = minutosDesde(estado.sicar.leido);
      if (m === null || m >= 2) refrescar();
    });
  }

  PS.app = { estado, iniciar };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
