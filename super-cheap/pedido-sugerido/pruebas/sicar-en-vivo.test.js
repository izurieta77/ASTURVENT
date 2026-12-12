'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fuenteDatos = require('../js/fuente-datos.js');
const { unirDatos } = require('../js/union.js');
const pedido = require('../js/pedido.js');

const { FuenteSicarEnVivo, pedirDatosSicar, iniciarSesionSicar, esFuenteDeDatos, leerTodo } = fuenteDatos;

// Misma forma que devuelve sc-data?action=pedido_sicar (netlify/functions/_pedido_sicar.js).
function respuesta() {
  return {
    ok: true,
    fuente: 'sicar',
    hoy: '2026-12-12',
    existencias: {
      sync_ts: '2026-12-12T17:55:00.000Z',
      total: 2,
      articulos: [
        { clave: '7501001', descripcion: 'TEQUILA BLANCO 750 ML', existencia: 14, minimo: 0, maximo: 0, precioCompra: 120, factor: 12, proveedor: '', departamento: 'VINOS' },
        { clave: '7502002', descripcion: 'COLA 600 ML', existencia: 0, minimo: 0, maximo: 0, precioCompra: 13, factor: 24, proveedor: '', departamento: 'REFRESCOS' },
      ],
    },
    ventas: {
      7: { desde: '2026-12-06', hasta: '2026-12-12', articulos: [{ clave: '7501001', descripcion: 'TEQUILA BLANCO 750 ML', cantidad: 41 }, { clave: '7502002', descripcion: 'COLA 600 ML', cantidad: 30 }] },
      15: { desde: '2026-11-28', hasta: '2026-12-12', articulos: [{ clave: '7501001', descripcion: 'TEQUILA BLANCO 750 ML', cantidad: 92 }, { clave: '7502002', descripcion: 'COLA 600 ML', cantidad: 60 }] },
    },
    ultima_venta: { fecha: '2026-12-12', hora: '11:52:10' },
  };
}

function falsoFetch(status, cuerpo, registro) {
  return async (url, init) => {
    if (registro) registro.push({ url, init });
    return { status, ok: status >= 200 && status < 300, json: async () => { if (cuerpo === undefined) throw new Error('sin json'); return cuerpo; } };
  };
}

test('la fuente SICAR en vivo cumple el contrato y arma el pedido igual que con Excel', async () => {
  const fuente = new FuenteSicarEnVivo(respuesta());
  assert.equal(esFuenteDeDatos(fuente), true);
  assert.equal(fuente.soloLectura, true);
  const datos = await leerTodo(fuente);
  const renglones = pedido.armarPedido(unirDatos(datos).articulos);
  const tequila = renglones.find((r) => r.clave === '7501001');
  assert.equal(tequila.pedir, 28); // mismo resultado que la prueba con Excel
  assert.ok(renglones.find((r) => r.clave === '7502002').pedir > 0);
});

test('acepta las llaves de ventas como texto (JSON) además de número', async () => {
  const r = JSON.parse(JSON.stringify(respuesta()));
  const fuente = new FuenteSicarEnVivo(r);
  assert.equal((await fuente.leerVentas(7)).length, 2);
  assert.equal((await fuente.leerVentas(15)).length, 2);
});

test('rechaza una respuesta sin existencias', () => {
  assert.throws(() => new FuenteSicarEnVivo({ ok: true }));
  assert.throws(() => new FuenteSicarEnVivo(null));
});

test('pedirDatosSicar manda el token y devuelve los datos', async () => {
  const registro = [];
  const datos = await pedirDatosSicar({ token: 'abc', fetch: falsoFetch(200, respuesta(), registro) });
  assert.equal(datos.existencias.articulos.length, 2);
  assert.equal(registro[0].url, '/.netlify/functions/sc-data?action=pedido_sicar');
  assert.equal(registro[0].init.headers.Authorization, 'Bearer abc');
  const sinToken = [];
  await pedirDatosSicar({ token: '', fetch: falsoFetch(401, { ok: false }, sinToken) }).catch(() => {});
  assert.equal(sinToken[0].init.headers.Authorization, undefined);
});

test('pedirDatosSicar: códigos de error que la app usa para decidir qué mostrar', async () => {
  const codigo = (p) => p.then(() => 'sin error', (e) => e.codigo);
  assert.equal(await codigo(pedirDatosSicar({ token: '', fetch: falsoFetch(401, { ok: false }) })), 'SIN_SESION');
  // Sin sesión en un sitio que no tiene SICAR en vivo: no se pide PIN, se usa Excel.
  assert.equal(await codigo(pedirDatosSicar({ token: '', fetch: falsoFetch(404, undefined) })), 'NO_DISPONIBLE');
  assert.equal(await codigo(pedirDatosSicar({ token: 't', fetch: falsoFetch(401, { ok: false }) })), 'SIN_SESION');
  assert.equal(await codigo(pedirDatosSicar({ token: 't', fetch: falsoFetch(404, undefined) })), 'NO_DISPONIBLE');
  assert.equal(await codigo(pedirDatosSicar({ token: 't', fetch: falsoFetch(501, { ok: false }) })), 'NO_DISPONIBLE');
  assert.equal(await codigo(pedirDatosSicar({ token: 't', fetch: falsoFetch(500, { ok: false, error: 'Sheets caído' }) })), 'ERROR');
  assert.equal(await codigo(pedirDatosSicar({ token: 't', fetch: async () => { throw new Error('red'); } })), 'SIN_CONEXION');
  assert.equal(await codigo(pedirDatosSicar({ token: 't', fetch: falsoFetch(200, { ok: true }) })) !== 'sin error', true);
});

test('iniciarSesionSicar devuelve el token o avisa PIN incorrecto', async () => {
  const registro = [];
  assert.equal(await iniciarSesionSicar({ pin: ' 1234 ', fetch: falsoFetch(200, { ok: true, token: 'tok' }, registro) }), 'tok');
  assert.equal(registro[0].url, '/.netlify/functions/auth');
  assert.deepEqual(JSON.parse(registro[0].init.body), { pin: '1234' });
  await assert.rejects(iniciarSesionSicar({ pin: '0', fetch: falsoFetch(401, { ok: false, error: 'PIN incorrecto' }) }), (e) => e.codigo === 'PIN_INCORRECTO');
  await assert.rejects(iniciarSesionSicar({ pin: '0', fetch: falsoFetch(500, { ok: false, error: 'SC_PIN no configurada' }) }), (e) => e.codigo === 'ERROR');
});

test('el contrato del backend y la fuente del navegador coinciden', async () => {
  // Arma la respuesta con el código real del servidor y la pasa por la fuente del navegador.
  const { armarDatosPedido } = require('../../netlify/functions/_pedido_sicar.js');
  const venta = (fecha, clave, producto, cantidad, i) => ({ fecha, hora: '10:00:00', clave, producto, cantidad, linea_key: fecha + '-' + i, activa: true });
  const datos = armarDatosPedido({
    hoy: '2026-12-12',
    ventasArticulos: [venta('2026-12-12', '7501001', 'TEQUILA', 3, 1), venta('2026-12-01', '7501001', 'TEQUILA', 5, 2)],
    foto: { sync_ts: '2026-12-12T17:55:00.000Z', articulos: [{ clave: '7501001', descripcion: 'TEQUILA', existencia: 2, minimo: 0, maximo: 0, precio_compra: 120, factor: 12, departamento: 'VINOS' }] },
  });
  const fuente = new FuenteSicarEnVivo(JSON.parse(JSON.stringify(datos)));
  const todo = await leerTodo(fuente);
  assert.equal(todo.existencias.length, 1);
  assert.equal(todo.ventas7[0].cantidad, 3);
  assert.equal(todo.ventas15[0].cantidad, 8);
});
