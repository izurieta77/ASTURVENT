/*
  Lo que la app guarda en este navegador. Nada sale de la computadora o del celular.
    · IndexedDB: historial de pedidos y los últimos reportes cargados.
    · localStorage: piezas por caja, proveedor asignado a mano y ajustes.
*/
(function (raiz) {
  'use strict';

  const NOMBRE_BD = 'pedido-sugerido';
  const VERSION_BD = 1;
  const HISTORIAL = 'historial';
  const SESION = 'sesion';
  const PREFIJO = 'pedido-sugerido.';

  let conexion = null;

  function abrir() {
    if (conexion) return conexion;
    conexion = new Promise((resolver, rechazar) => {
      if (!raiz.indexedDB) { rechazar(new Error('Este navegador no permite guardar datos (IndexedDB).')); return; }
      const peticion = raiz.indexedDB.open(NOMBRE_BD, VERSION_BD);
      peticion.onupgradeneeded = () => {
        const bd = peticion.result;
        if (!bd.objectStoreNames.contains(HISTORIAL)) bd.createObjectStore(HISTORIAL, { keyPath: 'id', autoIncrement: true });
        if (!bd.objectStoreNames.contains(SESION)) bd.createObjectStore(SESION);
      };
      peticion.onsuccess = () => resolver(peticion.result);
      peticion.onerror = () => rechazar(peticion.error || new Error('No se pudo abrir el almacén del navegador.'));
    });
    conexion.catch(() => { conexion = null; });
    return conexion;
  }

  function operar(almacen, modo, accion) {
    return abrir().then((bd) => new Promise((resolver, rechazar) => {
      const transaccion = bd.transaction(almacen, modo);
      const peticion = accion(transaccion.objectStore(almacen));
      transaccion.oncomplete = () => resolver(peticion ? peticion.result : undefined);
      transaccion.onerror = () => rechazar(transaccion.error);
      transaccion.onabort = () => rechazar(transaccion.error || new Error('No se pudo guardar.'));
    }));
  }

  // ---- Historial de pedidos ----

  /** Guarda un pedido y devuelve su id. Si trae id, lo reemplaza. */
  function guardarPedido(pedido) {
    return operar(HISTORIAL, 'readwrite', (almacen) => almacen.put(pedido));
  }

  /** Pedidos guardados, del más reciente al más antiguo. */
  function listarPedidos() {
    return operar(HISTORIAL, 'readonly', (almacen) => almacen.getAll())
      .then((lista) => (lista || []).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))));
  }

  function borrarPedido(id) {
    return operar(HISTORIAL, 'readwrite', (almacen) => almacen.delete(id));
  }

  function borrarHistorial() {
    return operar(HISTORIAL, 'readwrite', (almacen) => almacen.clear());
  }

  // ---- Últimos reportes cargados (para no volver a cargarlos al reabrir la app) ----

  function guardarSesion(sesion) {
    return operar(SESION, 'readwrite', (almacen) => almacen.put(sesion, 'ultima'));
  }

  function leerSesion() {
    return operar(SESION, 'readonly', (almacen) => almacen.get('ultima'));
  }

  function borrarSesion() {
    return operar(SESION, 'readwrite', (almacen) => almacen.delete('ultima'));
  }

  // ---- Datos chicos en localStorage ----

  function leerMapa(nombre) {
    try {
      const valor = JSON.parse(raiz.localStorage.getItem(PREFIJO + nombre) || '{}');
      return valor && typeof valor === 'object' && !Array.isArray(valor) ? valor : {};
    } catch (e) {
      return {};
    }
  }

  /** @returns {boolean} false si el navegador no dejó guardar. */
  function guardarMapa(nombre, mapa) {
    try {
      raiz.localStorage.setItem(PREFIJO + nombre, JSON.stringify(mapa));
      return true;
    } catch (e) {
      return false;
    }
  }

  raiz.PS = raiz.PS || {};
  raiz.PS.almacen = {
    guardarPedido, listarPedidos, borrarPedido, borrarHistorial,
    guardarSesion, leerSesion, borrarSesion,
    leerMapa, guardarMapa,
  };
})(typeof self !== 'undefined' ? self : this);
