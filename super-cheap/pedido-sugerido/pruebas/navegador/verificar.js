#!/usr/bin/env node
/*
  Prueba de punta a punta en un navegador de verdad (opcional).

  Crea tres archivos de Excel como los que exporta SICAR, abre index.html directo del disco
  (file://, sin servidor), los carga y revisa el pedido, los filtros, la exportación, la
  revisión de "lo que me piden", el historial y que todo se conserve al recargar.

  Necesita Playwright:   npm install --no-save playwright && npx playwright install chromium
  Uso:                   node pruebas/navegador/verificar.js [carpeta-para-capturas]
*/
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const XLSX = require('../../vendor/xlsx.full.min.js');
const ejemplo = require('../../js/ejemplo.js');

const RAIZ = path.resolve(__dirname, '..', '..');
const PAGINA = 'file://' + path.join(RAIZ, 'index.html');
const capturas = process.argv[2] ? path.resolve(process.argv[2]) : null;

function crearArchivos(carpeta) {
  const matrices = ejemplo.matrices(new Date());
  const rutas = {};
  [['existencias', 'xlsx', 'xlsx'], ['ventas7', 'xls', 'biff8'], ['ventas15', 'xlsx', 'xlsx']].forEach(([nombre, extension, formato]) => {
    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet(matrices[nombre]), 'Reporte');
    rutas[nombre] = path.join(carpeta, nombre + '-sicar.' + extension);
    fs.writeFileSync(rutas[nombre], XLSX.write(libro, { type: 'buffer', bookType: formato }));
  });
  return rutas;
}

async function main() {
  const { chromium } = require('playwright');
  const temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'pedido-sugerido-'));
  const archivos = crearArchivos(temporal);
  const navegador = await chromium.launch();
  const errores = [];
  let pasos = 0;
  const paso = (nombre) => { pasos++; console.log('  ✓ ' + nombre); };

  try {
    const contexto = await navegador.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true, locale: 'es-MX' });
    const pagina = await contexto.newPage();
    pagina.on('pageerror', (e) => errores.push('Error en la página: ' + e.message));
    pagina.on('console', (m) => { if (m.type() === 'error') errores.push('Consola: ' + m.text()); });
    pagina.on('dialog', (d) => d.accept());

    const abrir = async () => {
      await pagina.goto(PAGINA);
      await pagina.waitForSelector('html[data-lista="si"]');
    };
    const ir = (vista) => pagina.click('.pestana[data-vista="' + vista + '"]');
    const articulo = (nombre) => pagina.locator('#lista li.articulo', { hasText: nombre });
    const captura = async (nombre) => {
      if (capturas) await pagina.screenshot({ path: path.join(capturas, nombre + '.png'), fullPage: true });
    };

    // 1. Arranque sin datos
    await abrir();
    assert.equal(await pagina.isVisible('#pedido-vacio'), true);
    assert.equal(await pagina.isVisible('#pedido-contenido'), false);
    await captura('01-inicio-celular');
    paso('abre desde el disco, sin servidor, y avisa que faltan los reportes');

    // 2. Carga de los tres reportes (uno de ellos en .xls)
    await ir('datos');
    await pagina.setInputFiles('input[data-archivo="existencias"]', archivos.existencias);
    await pagina.waitForSelector('.archivo[data-ranura="existencias"].listo');
    await pagina.setInputFiles('input[data-archivo="ventas7"]', archivos.ventas7);
    await pagina.waitForSelector('.archivo[data-ranura="ventas7"].listo');
    await pagina.setInputFiles('input[data-archivo="ventas15"]', archivos.ventas15);
    await pagina.waitForSelector('.archivo[data-ranura="ventas15"].listo');
    const tarjetaExistencias = await pagina.innerText('.archivo[data-ranura="existencias"]');
    assert.match(tarjetaExistencias, /15 artículos/);
    assert.match(tarjetaExistencias, /títulos en el renglón 5/);
    assert.match(tarjetaExistencias, /1 renglón ignorado/);
    assert.match(await pagina.innerText('.archivo[data-ranura="ventas7"]'), /\(7 días\)/);
    assert.match(await pagina.innerText('.archivo[data-ranura="ventas15"]'), /\(15 días\)/);
    assert.equal(await pagina.inputValue('select[data-ranura="existencias"][data-campo="existencia"]'), '4');
    assert.equal(await pagina.inputValue('select[data-ranura="existencias"][data-campo="factor"]'), '8');
    assert.match(await pagina.innerText('#datos-avisos'), /1 artículo vendió en la semana y no viene en Existencias/);
    await captura('02-datos-celular');
    paso('lee los tres archivos, detecta el renglón de títulos, las columnas y el periodo');

    // 3. Pedido: tequila blanco = 28 piezas ≈ 2.3 cajas
    await ir('pedido');
    const tequila = articulo('TEQUILA BLANCO 750 ML');
    assert.match(await tequila.locator('.art-pedir').innerText(), /^28\s*pz\s*≈ 2\.3 cajas de 12$/);
    await tequila.locator('summary').click();
    assert.match(await tequila.locator('.cuenta').innerText(), /41 vendidas \+ 1 − 14 que hay = 28 piezas/);
    assert.match(await tequila.locator('.datos-extra').innerText(), /12 \/ 48 · no se usan/);
    const indicadores = await pagina.innerText('#indicadores');
    assert.match(indicadores, /10\s*artículos a pedir/);
    assert.equal(await pagina.locator('#lista li.articulo').count(), 10);
    assert.match(await articulo('TEQUILA REPOSADO 750 ML').innerText(), /↑ \+43%/);
    await captura('03-pedido-celular');
    paso('aplica la regla: tequila blanco 28 piezas, ≈ 2.3 cajas, con la cuenta a la vista');

    // 4. Filtros y búsqueda
    await pagina.fill('#buscar', 'tequila');
    await pagina.waitForFunction(() => document.querySelectorAll('#lista li.articulo').length === 2);
    await pagina.fill('#buscar', '');
    await pagina.waitForFunction(() => document.querySelectorAll('#lista li.articulo').length === 10);
    await pagina.selectOption('#filtro-proveedor', 'Refrescos del Bajío');
    assert.equal(await pagina.locator('#lista li.articulo').count(), 2);
    assert.match(await pagina.innerText('#conteo'), /^2 artículos · 142 piezas a pedir/);
    await pagina.selectOption('#filtro-proveedor', '');
    await pagina.click('.segmentado button[data-valor="no_pedir"]');
    assert.equal(await pagina.locator('#lista li.articulo').count(), 5);
    assert.match(await articulo('VODKA 750 ML').innerText(), /No pedir\s*sin venta en la semana/);
    assert.match(await articulo('PAN DE CAJA BLANCO 680 G').innerText(), /No pedir\s*alcanza con lo que hay/);
    await pagina.click('.segmentado button[data-valor="revisar"]');
    assert.equal(await pagina.locator('#lista li.articulo').count(), 2);
    await pagina.click('.segmentado button[data-valor="todos"]');
    assert.equal(await pagina.locator('#lista li.articulo').count(), 16);
    await pagina.click('.segmentado button[data-valor="pedir"]');
    paso('filtra por estado, proveedor y búsqueda');

    // 5. Piezas por caja guardadas en el navegador
    const caja = tequila.locator('input[data-campo="caja"]');
    await caja.fill('6');
    await caja.press('Tab');
    assert.match(await tequila.locator('.art-pedir').innerText(), /^28\s*pz\s*≈ 4\.7 cajas de 6$/);
    assert.match(await tequila.locator('[data-pista="caja"]').innerText(), /Guardado en este navegador/);
    paso('cambiar las piezas por caja cambia las cajas, no las piezas');

    // 6. Exportar a Excel
    const [descarga] = await Promise.all([pagina.waitForEvent('download'), pagina.click('[data-accion="excel"]')]);
    assert.match(descarga.suggestedFilename(), /^pedido-sugerido-\d{4}-\d{2}-\d{2}\.xlsx$/);
    const rutaDescarga = path.join(temporal, 'descarga.xlsx');
    await descarga.saveAs(rutaDescarga);
    const libro = XLSX.read(fs.readFileSync(rutaDescarga));
    assert.equal(libro.SheetNames[0], 'Pedido');
    assert.ok(libro.SheetNames.includes('Vinos y Licores del Centro'));
    const filas = XLSX.utils.sheet_to_json(libro.Sheets.Pedido, { header: 1, defval: '' });
    const filaTequila = filas.find((f) => f[2] === 'TEQUILA BLANCO 750 ML');
    assert.deepEqual(filaTequila.slice(0, 10), ['Vinos y Licores del Centro', '7501001', 'TEQUILA BLANCO 750 ML', 14, 41, 92, '', 28, 6, 4.7]);
    paso('exporta a Excel agrupado por proveedor');

    // 7. Copiar para WhatsApp
    await contexto.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    await pagina.click('[data-accion="whatsapp"]');
    await pagina.waitForFunction(() => /Copiado/.test(document.querySelector('#aviso').textContent) || document.querySelector('#dialogo').open);
    let copiado = await pagina.evaluate(() => (document.querySelector('#dialogo').open ? document.querySelector('#dialogo-texto').value : null));
    if (copiado === null) {
      assert.match(await pagina.innerText('#aviso'), /Copiado: 10 artículos/);
      copiado = await pagina.evaluate(() => navigator.clipboard.readText()).catch(() => null);
    } else {
      await pagina.click('[data-accion="cerrar-dialogo"]');
    }
    if (copiado !== null) {
      assert.match(copiado, /^\*Pedido sugerido · Super Cheap Market\*/);
      assert.match(copiado, /• 28 pz · TEQUILA BLANCO 750 ML \(≈ 4\.7 cajas de 6\)/);
    }
    paso('copia el pedido como texto para WhatsApp' + (copiado === null ? ' (sin poder leer el portapapeles)' : ''));

    // 8. Lo que me piden
    await ir('revision');
    await pagina.fill('#revision-texto', ['tequila blanco x 28', '40 tequila blanco', 'agua natural 24', '2 cajas de refresco cola 2 l', 'mayonesa 3'].join('\n'));
    await pagina.click('[data-accion="revisar"]');
    const lineas = pagina.locator('#revision-resultado li.linea');
    assert.equal(await lineas.count(), 5);
    assert.match(await lineas.nth(0).innerText(), /De acuerdo/);
    assert.match(await lineas.nth(1).innerText(), /Piden de más[\s\S]*sobran 12/);
    assert.match(await lineas.nth(2).innerText(), /No hace falta[\s\S]*Hay 40\. Se vendieron 25 en 7 días y \d+ en 15 días: alcanza/);
    assert.match(await lineas.nth(0).innerText(), /Se vendieron 41 en 7 días y 92 en 15 días/);
    assert.match(await lineas.nth(3).innerText(), /Piden de menos[\s\S]*2 cajas \(16 pz\)[\s\S]*la regla dice 33 pz[\s\S]*faltan 17/);
    assert.match(await lineas.nth(4).innerText(), /No lo encontré/);
    assert.match(await pagina.innerText('#revision-resultado'), /La regla pide y no viene en la lista \(8\)/);
    await captura('04-me-piden-celular');
    paso('revisa "lo que me piden" contra la regla');

    // 9. Historial en IndexedDB
    await ir('historial');
    assert.equal(await pagina.locator('.pedido-guardado').count(), 1, 'el mismo pedido exportado y copiado queda una sola vez');
    assert.match(await pagina.innerText('.pedido-guardado'), /10 artículos[\s\S]*Exportado a Excel · Copiado para WhatsApp/);
    await pagina.click('.pedido-guardado summary');
    assert.match(await pagina.innerText('.pedido-guardado table'), /TEQUILA BLANCO 750 ML/);
    await captura('05-historial-celular');
    paso('guarda el pedido en el historial');

    // 10. Regla visible
    await ir('regla');
    assert.match(await pagina.innerText('#regla-ejemplo'), /41 \+ 1 − 14 = 28 piezas/);
    await pagina.fill('#calculadora input[name="existencia"]', '50');
    assert.match(await pagina.innerText('#calculadora-resultado'), /no se pide/);
    await pagina.fill('#calculadora input[name="existencia"]', '0');
    await pagina.fill('#calculadora input[name="venta7"]', '10');
    assert.match(await pagina.innerText('#calculadora-resultado'), /10 \+ 1 − 0 = 11 piezas/);
    await captura('06-regla-celular');
    paso('muestra la regla y la calculadora usa la misma cuenta');

    // 11. Todo se conserva al cerrar y volver a abrir
    await abrir();
    assert.equal(await pagina.isVisible('#pedido-contenido'), true);
    assert.match(await articulo('TEQUILA BLANCO 750 ML').locator('.art-pedir').innerText(), /^28\s*pz\s*≈ 4\.7 cajas de 6$/);
    await ir('historial');
    assert.equal(await pagina.locator('.pedido-guardado').count(), 1);
    paso('conserva reportes, piezas por caja e historial al recargar');

    // 12. Corregir columnas con los menús
    await ir('datos');
    await pagina.click('.archivo[data-ranura="existencias"] .columnas summary');
    await pagina.selectOption('select[data-ranura="existencias"][data-campo="existencia"]', '5');
    await pagina.waitForFunction(() => document.querySelector('select[data-ranura="existencias"][data-campo="minimo"]').value === '');
    await ir('pedido');
    assert.match(await articulo('TEQUILA BLANCO 750 ML').locator('.art-pedir').innerText(), /^30\s*pz/, 'con la columna Mínimo (12) como existencia: 41 + 1 − 12');
    await ir('datos');
    await pagina.selectOption('select[data-ranura="existencias"][data-campo="existencia"]', '4');
    await pagina.selectOption('select[data-ranura="existencias"][data-campo="minimo"]', '5');
    await pagina.waitForSelector('.archivo[data-ranura="existencias"].listo');
    await pagina.fill('input[data-fila="existencias"]', '2');
    await pagina.press('input[data-fila="existencias"]', 'Tab');
    await pagina.waitForSelector('.archivo[data-ranura="existencias"].con-error');
    assert.equal(await pagina.isVisible('#pedido-vacio'), false);
    await pagina.fill('input[data-fila="existencias"]', '5');
    await pagina.press('input[data-fila="existencias"]', 'Tab');
    await pagina.waitForSelector('.archivo[data-ranura="existencias"].listo');
    await ir('pedido');
    assert.match(await articulo('TEQUILA BLANCO 750 ML').locator('.art-pedir').innerText(), /^28\s*pz/);
    paso('las columnas y el renglón de títulos se corrigen con los menús');

    // 13. Vista de escritorio
    await pagina.setViewportSize({ width: 1280, height: 900 });
    await captura('07-pedido-escritorio');
    await ir('datos');
    await captura('08-datos-escritorio');

    // 14. Datos de ejemplo y borrado
    await pagina.click('[data-accion="borrar-datos"]');
    await pagina.waitForSelector('#btn-borrar-datos', { state: 'hidden' });
    await ir('pedido');
    assert.equal(await pagina.isVisible('#pedido-vacio'), true);
    await pagina.click('#pedido-vacio [data-accion="ejemplo"]');
    await pagina.waitForSelector('#lista li.articulo');
    assert.match(await pagina.innerText('#pedido-avisos'), /Datos de ejemplo/);
    paso('quita los reportes y carga los datos de ejemplo');

    assert.deepEqual(errores, [], 'la página no debe tener errores');
    console.log('\n' + pasos + ' comprobaciones en el navegador: todas bien.');
  } finally {
    await navegador.close();
    fs.rmSync(temporal, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error('\nFALLÓ la prueba en el navegador:\n' + (e && e.stack ? e.stack : e));
  process.exit(1);
});
