#!/usr/bin/env node
/*
  Prueba en navegador del modo "SICAR en vivo".

  Levanta un servidor local que sirve la app y simula las funciones del panel
  (/.netlify/functions/auth y sc-data?action=pedido_sicar, armada con el código real
  del servidor) y revisa: entrar con PIN, pedido sin subir archivos, aviso de
  existencias viejas, cambiar a Excel y regresar, y que un sitio sin SICAR siga
  funcionando con Excel.

  Uso: node pruebas/navegador/verificar-sicar.js [carpeta-para-capturas]
*/
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const assert = require('node:assert/strict');
const { armarDatosPedido } = require('../../../netlify/functions/_pedido_sicar.js');

const RAIZ = path.resolve(__dirname, '..', '..');
const capturas = process.argv[2] ? path.resolve(process.argv[2]) : null;
const PIN = '4321';
const TOKEN = 'token-de-prueba';
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

const servidor = { modo: 'normal', minutosFoto: 3, pedidos: 0 };

function hoyLocal() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function haceDias(n) {
  const d = new Date(); d.setDate(d.getDate() - n);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function datosPedido() {
  const ventas = [];
  let i = 0;
  const vender = (dias, clave, producto, cantidad) => ventas.push({ fecha: haceDias(dias), hora: '12:00:00', clave, producto, cantidad, linea_key: 'L' + (++i), activa: true });
  vender(0, '7501001', 'TEQUILA BLANCO 750 ML', 20); vender(3, '7501001', 'TEQUILA BLANCO 750 ML', 21); vender(10, '7501001', 'TEQUILA BLANCO 750 ML', 51);
  vender(1, '7502002', 'REFRESCO COLA 600 ML', 30); vender(9, '7502002', 'REFRESCO COLA 600 ML', 30);
  vender(2, 'SERV01', 'RECARGA TELCEL', 5);
  vender(4, '7503003', 'PAPAS SAL 45 G', 2); vender(12, '7503003', 'PAPAS SAL 45 G', 2);
  const articulos = servidor.modo === 'vacio' ? [] : [
    { clave: '7501001', descripcion: 'TEQUILA BLANCO 750 ML', existencia: 14, minimo: 12, maximo: 48, precio_compra: 120, factor: 12, departamento: 'VINOS' },
    { clave: '7502002', descripcion: 'REFRESCO COLA 600 ML', existencia: 0, minimo: 0, maximo: 0, precio_compra: 13, factor: 24, departamento: 'REFRESCOS' },
    { clave: '7503003', descripcion: 'PAPAS SAL 45 G', existencia: 40, minimo: 0, maximo: 0, precio_compra: 9.5, factor: 1, departamento: 'BOTANAS' },
  ];
  return armarDatosPedido({
    hoy: hoyLocal(),
    ventasArticulos: ventas,
    foto: { sync_ts: articulos.length ? new Date(Date.now() - servidor.minutosFoto * 60000).toISOString() : '', articulos },
    // La cola estuvo en 0 hoy y hace 9 días; el registro empezó hace 9 días.
    agotados: new Map([[haceDias(0), new Set(['C:7502002'])], [haceDias(9), new Set(['C:7502002'])], [haceDias(3), new Set()]]),
  });
}

function responder(res, status, cuerpo) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(cuerpo));
}

function crearServidor() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://local');
    if (url.pathname === '/.netlify/functions/auth') {
      let cuerpo = '';
      req.on('data', (c) => { cuerpo += c; });
      req.on('end', () => {
        const pin = (JSON.parse(cuerpo || '{}').pin || '').trim();
        if (pin !== PIN) return responder(res, 401, { ok: false, error: 'PIN incorrecto' });
        responder(res, 200, { ok: true, token: TOKEN });
      });
      return;
    }
    if (url.pathname === '/.netlify/functions/sc-data') {
      servidor.pedidos++;
      if (servidor.modo === 'sin-sicar') return responder(res, 501, { ok: false, error: 'pedido_sicar requiere SC_STORAGE=sheets' });
      if (req.headers.authorization !== 'Bearer ' + TOKEN) return responder(res, 401, { ok: false, error: 'Sesión inválida' });
      if (url.searchParams.get('action') !== 'pedido_sicar') return responder(res, 400, { ok: false });
      return responder(res, 200, datosPedido());
    }
    const archivo = path.join(RAIZ, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!archivo.startsWith(RAIZ) || !fs.existsSync(archivo) || fs.statSync(archivo).isDirectory()) { res.writeHead(404); return res.end('no'); }
    res.writeHead(200, { 'Content-Type': TIPOS[path.extname(archivo)] || 'application/octet-stream' });
    fs.createReadStream(archivo).pipe(res);
  });
}

async function main() {
  const { chromium } = require('playwright');
  const srv = crearServidor();
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const BASE = 'http://127.0.0.1:' + srv.address().port + '/';
  const navegador = await chromium.launch();
  const errores = [];
  let pasos = 0;
  const paso = (nombre) => { pasos++; console.log('  ✓ ' + nombre); };

  try {
    const contexto = await navegador.newContext({ viewport: { width: 390, height: 844 }, locale: 'es-MX' });
    const pagina = await contexto.newPage();
    pagina.on('pageerror', (e) => errores.push('Error en la página: ' + e.message));
    pagina.on('console', (m) => { if (m.type() === 'error' && !/401|501/.test(m.text())) errores.push('Consola: ' + m.text()); });
    pagina.on('dialog', (d) => d.accept());
    const abrir = async () => { await pagina.goto(BASE); await pagina.waitForSelector('html[data-lista="si"]'); };
    const ir = (vista) => pagina.click('.pestana[data-vista="' + vista + '"]');
    const articulo = (nombre) => pagina.locator('#lista li.articulo', { hasText: nombre });
    const captura = async (nombre) => { if (capturas) await pagina.screenshot({ path: path.join(capturas, nombre + '.png'), fullPage: true }); };
    const sinScrollLateral = async () => assert.equal(await pagina.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'hay scroll horizontal');

    // 1. Sin sesión: pide el PIN del panel, no los Excel
    await abrir();
    assert.equal(await pagina.isVisible('#sicar-login'), true);
    assert.equal(await pagina.isVisible('#vacio-excel'), false);
    await sinScrollLateral();
    await captura('sicar-1-pin');
    paso('sin sesión pide el PIN del panel en lugar de los reportes de Excel');

    // 2. PIN incorrecto y luego correcto
    await pagina.fill('#sicar-pin', '0000');
    await pagina.click('#sicar-login button[type="submit"]');
    await pagina.waitForFunction(() => /PIN incorrecto/.test(document.querySelector('#aviso').textContent));
    assert.equal(await pagina.isVisible('#pedido-contenido'), false);
    await pagina.fill('#sicar-pin', PIN);
    await pagina.click('#sicar-login button[type="submit"]');
    await pagina.waitForSelector('#pedido-contenido:not([hidden])');
    assert.equal(await pagina.evaluate(() => localStorage.getItem('sc_token')), TOKEN);
    paso('con el PIN correcto guarda la sesión (la misma del panel) y arma el pedido');

    // 3. El pedido sale de SICAR, con la misma regla
    const origen = await pagina.innerText('#pedido-origen');
    assert.match(origen, /SICAR en vivo\./);
    assert.match(origen, /hace 3 min/);
    assert.match(origen, /Última venta: hoy 12:00/);
    assert.match(await articulo('TEQUILA BLANCO 750 ML').locator('.art-pedir').innerText(), /^28\s*pz\s*≈ 2\.3 cajas de 12$/);
    assert.ok(await articulo('REFRESCO COLA 600 ML').count() === 1);
    const cola = await articulo('REFRESCO COLA 600 ML').innerText();
    assert.match(cola, /Vendió 7 d\s*30\*/);
    assert.match(cola, /15 d\s*60\*/);
    assert.match(cola, /\*Sin existencia 1 día de 7 · 2 de 15/);
    assert.doesNotMatch(await articulo('TEQUILA BLANCO 750 ML').innerText(), /\*/);
    assert.doesNotMatch(await pagina.innerText('#pedido-avisos'), /ejemplo|Falta/i);
    await sinScrollLateral();
    await captura('sicar-2-pedido');
    paso('el pedido sale de SICAR: tequila blanco 28 piezas, con hora de las existencias y la última venta');

    // 4. Vista Datos: tarjeta de SICAR, sin casillas de Excel
    await ir('datos');
    assert.equal(await pagina.isVisible('#origen-sicar'), true);
    assert.equal(await pagina.isVisible('#datos-excel'), false);
    assert.equal(await pagina.isVisible('#casilla-faltantes'), false);
    assert.equal(await pagina.isVisible('#btn-borrar-datos'), false);
    const tarjeta = await pagina.innerText('#origen-sicar');
    assert.match(tarjeta, /3 artículos/);
    assert.match(tarjeta, /Días sin existencia\s*registrados desde \d\d\/\d\d\/\d{4} \(3 de 15 días\)/);
    assert.match(await pagina.innerText('#datos-avisos'), /servicios o artículos dados de baja en SICAR/);
    await sinScrollLateral();
    await captura('sicar-3-datos');
    paso('Datos muestra de dónde viene todo; ventas sin existencia (servicios) se explican');

    // Me piden: existencia, ventas de 7 y 15 días y días sin existencia
    await ir('revision');
    await pagina.fill('#revision-texto', 'refresco cola 5');
    await pagina.click('[data-accion="revisar"]');
    assert.match(await pagina.innerText('#revision-resultado li.linea'), /Hay 0\. Se vendieron 30\* en 7 días y 60\* en 15 días \(\*Sin existencia 1 día de 7 · 2 de 15\)/);
    await captura('sicar-4-me-piden');
    paso('Me piden muestra ventas de 7 y 15 días con asterisco de días sin existencia');

    // 5. Actualizar vuelve a pedir
    await ir('datos');
    const antes = servidor.pedidos;
    await pagina.click('#origen-sicar [data-accion="sicar-actualizar"]');
    await pagina.waitForFunction(() => /Datos de SICAR actualizados/.test(document.querySelector('#aviso').textContent));
    assert.ok(servidor.pedidos > antes);
    paso('"Actualizar ahora" vuelve a leer SICAR');

    // 6. Existencias viejas: aviso claro
    servidor.minutosFoto = 95;
    await pagina.click('#origen-sicar [data-accion="sicar-actualizar"]');
    await ir('pedido');
    await pagina.waitForFunction(() => /hace 2 horas/.test(document.querySelector('#pedido-origen').innerText));
    assert.match(await pagina.innerText('#pedido-avisos'), /revisa que la PC de SICAR esté prendida/);
    servidor.minutosFoto = 3;
    paso('si las existencias tienen más de 30 min avisa que revise la PC de SICAR');

    // 7. Cambiar a Excel y regresar; la preferencia se recuerda
    await ir('datos');
    await pagina.click('#origen-sicar [data-accion="sicar-usar-excel"]');
    assert.equal(await pagina.isVisible('#datos-excel'), true);
    assert.match(await pagina.innerText('#origen-sicar'), /Usando reportes de Excel/);
    await ir('pedido');
    assert.equal(await pagina.isVisible('#vacio-excel'), true);
    await abrir();
    assert.equal(await pagina.isVisible('#vacio-excel'), true);
    await ir('datos');
    await pagina.click('#origen-sicar [data-accion="sicar-usar-vivo"]');
    await pagina.waitForSelector('#pedido-contenido:not([hidden])');
    assert.match(await pagina.innerText('#pedido-origen'), /SICAR en vivo/);
    paso('se puede cambiar a Excel y regresar a SICAR; la elección se recuerda al recargar');

    // 8. Al recargar no vuelve a pedir PIN
    await abrir();
    await pagina.waitForSelector('#pedido-contenido:not([hidden])');
    paso('al recargar entra directo, sin volver a pedir el PIN');

    // 9. Puente aún sin existencias
    servidor.modo = 'vacio';
    await abrir();
    assert.match(await pagina.innerText('#vacio-sicar'), /Todavía no llegan las existencias de SICAR/);
    paso('si el puente aún no manda existencias lo dice y ofrece Excel mientras');

    // 10. Sesión vencida
    servidor.modo = 'normal';
    await pagina.evaluate(() => localStorage.setItem('sc_token', 'vencido'));
    await abrir();
    assert.equal(await pagina.isVisible('#sicar-login'), true);
    paso('con la sesión vencida vuelve a pedir el PIN');

    // 11. Sitio sin SICAR en vivo: igual que antes, con Excel
    servidor.modo = 'sin-sicar';
    await pagina.evaluate(() => localStorage.removeItem('sc_token'));
    await abrir();
    assert.equal(await pagina.isVisible('#vacio-excel'), true);
    assert.equal(await pagina.isVisible('#vacio-sicar'), false);
    assert.equal(await pagina.isVisible('#sicar-login'), false);
    await ir('datos');
    assert.equal(await pagina.isVisible('#origen-sicar'), false);
    assert.equal(await pagina.isVisible('#datos-excel'), true);
    await pagina.click('#vista-datos [data-accion="ejemplo"]');
    await pagina.waitForSelector('#pedido-contenido:not([hidden])');
    assert.match(await pagina.innerText('#pedido-avisos'), /Datos de ejemplo/);
    paso('en un sitio sin SICAR en vivo todo sigue igual que antes, con Excel');

    if (errores.length) throw new Error(errores.join('\n'));
    console.log('\n' + pasos + ' comprobaciones de SICAR en vivo: todas bien.');
  } finally {
    await navegador.close();
    srv.close();
  }
}

main().catch((e) => { console.error('\n✗ ' + (e.stack || e.message)); process.exit(1); });
