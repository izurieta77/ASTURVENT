# Pedido sugerido · Super Cheap Market

App web que arma el pedido de la semana con las existencias y las ventas de SICAR.

- **SICAR en vivo (lo normal):** abierta desde el sitio del panel de Super Cheap
  (`/pedido-sugerido/`), lee existencias completas y ventas directo de SICAR. No hay que
  subir nada: la PC de SICAR las manda solas cada 5 minutos. Se entra con el mismo PIN
  del panel.
- **Reportes de Excel (respaldo):** si se abre en otro lado o se elige así, trabaja con
  los tres reportes que SICAR exporta a Excel. Esos archivos se leen en tu equipo y no
  se suben a ningún lado.

- [La regla](#la-regla)
- [Cómo abrir la app](#cómo-abrir-la-app)
- [SICAR en vivo](#sicar-en-vivo)
- [Cómo exportar los reportes de SICAR](#cómo-exportar-los-reportes-de-sicar)
- [Cómo se usa](#cómo-se-usa)
- [Qué se guarda y dónde](#qué-se-guarda-y-dónde)
- [Pruebas](#pruebas)
- [Decisiones y supuestos](#decisiones-y-supuestos)
- [Estado y pendientes](#estado-y-pendientes)
- [Archivos](#archivos)
- [Fase 2](#fase-2)

## La regla

```
pedir = venta de los últimos 7 días + 1 pieza − existencia
```

- Si no hubo venta en la semana, **no se pide**.
- Si la cuenta da 0 o menos, **no se pide**.
- El pedido va en **piezas exactas**. Las cajas se muestran solo como dato (≈) y no se redondean.
- No hay días de entrega ni colchón, y no se usa el mínimo ni el máximo de SICAR.
  La única pieza extra es esa 1.
- La venta de 15 días **no cambia el pedido**. Solo marca con flecha si la semana vino 30 %
  o más arriba (↑) o abajo (↓) de lo normal.

Ejemplo, tequila blanco: hay 14, se vendieron 41 en 7 días y 92 en 15 días, la caja trae 12.

```
41 + 1 − 14 = 28 piezas     (≈ 2.3 cajas; se piden 28 piezas, no 3 cajas)
```

La regla está en un solo archivo, `js/regla.js`, y la misma pantalla "Regla" de la app la
explica y trae una calculadora que usa ese mismo código.

## Cómo abrir la app

**Con SICAR en vivo (celular o computadora):** entra a la dirección del panel de Super
Cheap seguida de `/pedido-sugerido/` y pon el PIN del panel. Si ya entraste al panel en
ese navegador, no lo vuelve a pedir: comparten la sesión.

**Sin internet, con Excel, en la computadora:** abre la carpeta `pedido-sugerido` y haz doble clic en `index.html`.
Se abre en el navegador (Chrome o Edge). No necesita internet: la librería que lee Excel
viene incluida en `vendor/`.

**En el celular:** un celular no abre bien una carpeta de archivos, así que la app se usa
publicada como sitio estático. Esta carpeta vive dentro de `super-cheap/`, que es la base
del sitio de Netlify del tablero de Super Cheap (`super-cheap/netlify.toml`, que publica
todo lo que hay en esa carpeta). Por eso, cuando esta carpeta llegue a la rama que ese
sitio despliega, la app queda en la dirección del tablero seguida de `/pedido-sugerido/`.
Aun publicada, la app no manda datos: el Excel se lee dentro del navegador del celular.
Lo que se publica es solo el programa, y cualquiera que tenga la dirección puede abrirlo.

Para probarla sin reportes: pantalla **Datos** → **Cargar datos de ejemplo**.

## SICAR en vivo

```
SICAR (MySQL, solo lectura) ─► PC de la tienda: sicar-bridge/sync.js cada 5 min
   ├─ ventas ─────────────► sc-ingest ───────────────┐
   └─ existencias completas ► sc-existencias-ingest ─┤  Google Sheets
                                                     │  (pestañas ventas y existencias)
app ◄── sc-data?action=pedido_sicar ◄────────────────┘
```

- **Existencias:** foto completa del catálogo de inventario de SICAR (`articulo` con
  `status = 1` y `servicio = 0`): existencia, mínimo, máximo, factor (piezas por caja),
  precio de compra por pieza (`precioCompra / factor`; si no hay, el costo promedio) y
  departamento. El puente solo la manda cuando algo cambió, y de todos modos una vez por hora.
  Si una foto trae menos de la mitad de los artículos que la anterior, el servidor la
  rechaza para no borrar el catálogo por una consulta mala.
- **Ventas 7 y 15 días:** se suman en el servidor con las ventas que ya sincroniza el panel.
  Las ventanas incluyen hoy (7 días = hoy y los 6 anteriores).
- **Hora de los datos:** arriba del pedido dice de qué hora son las existencias y cuál
  fue la última venta. Si las existencias tienen más de 30 minutos, avisa que revises la
  PC de SICAR. Con la app abierta se vuelve a leer cada 5 minutos y al regresar a ella.
- **Proveedor:** SICAR no lo trae en el artículo, así que en este modo el pedido se agrupa
  sin proveedor.
- En la pantalla **Datos** se puede cambiar a reportes de Excel y regresar. La elección
  se recuerda en ese navegador.

## Cómo exportar los reportes de SICAR

Son tres archivos. Las rutas de menú son las de SICAR; el nombre exacto del botón para
exportar a Excel puede cambiar según la versión.

### 1. Existencias

1. En SICAR entra a **Reportes > Artículos > Existencias**.
   Si quieres que el pedido traiga importe estimado, usa **Inventario** en lugar de
   Existencias, porque ese trae el precio de compra.
2. Genera el reporte con **todos los artículos**, sin filtrar por departamento ni proveedor,
   e incluyendo los que están en cero.
3. Expórtalo a **Excel** y guárdalo, por ejemplo como `existencias.xlsx`.

### 2. Ventas de los últimos 7 días

1. Entra a **Reportes > Ventas > Artículos**.
2. Pon el rango de fechas de **7 días completos**.
3. Genera el reporte, expórtalo a **Excel** y guárdalo como `ventas-7.xlsx`.

### 3. Ventas de los últimos 15 días

1. Otra vez **Reportes > Ventas > Artículos**.
2. Pon el rango de fechas de **15 días completos** que termine el mismo día que el de 7.
3. Expórtalo a **Excel** y guárdalo como `ventas-15.xlsx`.

Este tercero es opcional: sin él hay pedido, pero no hay flechas.

### Qué fechas poner

Recomendación: días completos que terminen **ayer**, y exportar las existencias en ese mismo
momento. Ejemplo, si el pedido se hace el viernes 12 de diciembre:

| Reporte | Desde | Hasta |
| --- | --- | --- |
| Ventas 7 días | 5 de diciembre | 11 de diciembre |
| Ventas 15 días | 27 de noviembre | 11 de diciembre |

Si el reporte trae el rango de fechas en su encabezado, la app lo lee y avisa cuando no
son 7 o 15 días.

## Cómo se usa

### Datos

1. Carga los tres archivos (botón o arrastrándolos). Acepta `.xlsx`, `.xls` y `.csv`.
2. La app busca sola el renglón de títulos, aunque arriba haya títulos del reporte y
   abajo totales, y reconoce las columnas.
3. Si algo quedó mal, abre **Columnas reconocidas** en ese archivo: ahí se cambia el
   **renglón donde están los títulos** y, con un menú por dato, qué columna es cada cosa.
   Debajo se ven los primeros artículos tal como se leyeron.

Columnas que reconoce (sin importar mayúsculas ni acentos):

| Dato | Títulos que reconoce, entre otros | Dónde |
| --- | --- | --- |
| Clave | Clave, Código, Código de barras, SKU | Los tres |
| Descripción | Descripción, Artículo, Producto, Nombre | Los tres |
| Existencia | Existencia, Existencias, Stock, Inventario | Existencias (obligatoria) |
| Mínimo / Máximo | Mínimo, Mín, Inv. mínimo / Máximo, Máx, Inv. máximo | Existencias (solo se muestran) |
| Precio de compra | Precio de compra, P. compra, Costo, Último costo | Existencias (para el importe) |
| Factor | Factor, Piezas por caja | Existencias (para las cajas) |
| Proveedor / Departamento | Proveedor / Departamento, Depto, Categoría, Línea | Existencias (si vienen) |
| Cantidad | Cantidad, Cantidad vendida, Unidades vendidas, Piezas | Ventas (obligatoria) |

Los tres archivos se unen **por clave**. Si un archivo no trae clave, se unen por
descripción (sin mayúsculas, acentos ni espacios de más).

### Pedido

- Indicadores: artículos a pedir, piezas, importe estimado y cuántos vienen con flecha.
- Filtros: **A pedir / No pedir / Revisar / Todos**, proveedor, departamento, semana (↑ ↓),
  búsqueda por nombre o clave, y orden.
- Cada artículo muestra las piezas a pedir y, en **Cuenta y datos**, la cuenta completa
  ("41 vendidas + 1 − 14 que hay = 28 piezas").
- **Piezas por caja:** se toma del Factor de SICAR. Si no viene o está mal, escríbelo en
  el artículo: se guarda en este navegador y se usa de ahí en adelante. Cambia las cajas
  que se muestran, nunca las piezas del pedido.
- **Proveedor:** si el reporte no lo trae, se puede escribir por artículo y también se guarda.
- **Revisar** junta lo que necesita ojo humano: artículos que vendieron y no vienen en
  Existencias, y existencias negativas.

### Exportar

- **Exportar a Excel:** una hoja "Pedido" agrupada por proveedor con subtotales, más una
  hoja por proveedor.
- **Copiar para WhatsApp:** texto listo para pegar, agrupado por proveedor.

Se exporta lo que hay que pedir con los filtros puestos: si filtras un proveedor, sale
solo el pedido de ese proveedor.

### Lo que me piden

Pega la lista que te mandó el encargado o el proveedor, un artículo por renglón, con la
cantidad antes o después ("24 tequila blanco", "tequila blanco x 24", "2 cajas de refresco",
o la clave y la cantidad). La app dice renglón por renglón: de acuerdo, piden de más,
piden de menos, no hace falta, o no lo encontré. Al final lista lo que la regla pide y no
venía en la lista.

### Historial

Cada pedido exportado o copiado se guarda solo, con fecha. También hay botón para
guardarlo a mano. Desde el historial se puede volver a exportar o copiar.

## Qué se guarda y dónde

Todo queda en el navegador del equipo donde se usa. Nada se envía.

| Qué | Dónde |
| --- | --- |
| Piezas por caja y proveedores escritos a mano | `localStorage` |
| Historial de pedidos y los últimos reportes cargados | `IndexedDB` |

Consecuencias: cada equipo y cada navegador tiene lo suyo; borrar los datos de navegación
borra el historial; en modo incógnito no se conserva nada.

## Pruebas

Requiere Node 20 o más reciente. No hay dependencias que instalar.

```
npm test
```

Son 68 pruebas. Las de la regla (`pruebas/regla.test.js`) incluyen:

- Tequila blanco: existencia 14, venta 7 d 41, venta 15 d 92, caja de 12 → **28 piezas, ≈ 2.3 cajas**.
- El extra **nunca pasa de 1 pieza**, comprobado con una rejilla de casos y con cantidades al azar.
- Sin venta en la semana no se pide, aunque no haya existencia.
- Si la cuenta da 0 o menos no se pide.
- Las cajas no redondean el pedido.
- El mínimo, el máximo y la venta de 15 días no cambian las piezas.
- La flecha aparece justo en ±30 %.

El resto prueba la lectura de reportes (títulos arriba, totales abajo, columnas en otro
orden), la unión por clave y por descripción, la revisión de listas, la exportación y el
candado de solo lectura y el modo SICAR en vivo (`pruebas/sicar-en-vivo.test.js`, que
también pasa la respuesta del servidor real por la fuente del navegador).

Prueba opcional en un navegador real, de punta a punta (necesita Playwright):

```
npm install --no-save playwright
npx playwright install chromium
npm run prueba:navegador
node pruebas/navegador/verificar-sicar.js   # modo SICAR en vivo con un servidor simulado
```

## Decisiones y supuestos

No se tuvo a la vista el archivo `SPEC.md` ni el prototipo: la app se construyó con la
regla y el alcance descritos en el encargo. Donde el encargo no decía, se decidió así:

| Tema | Decisión |
| --- | --- |
| "Lo normal" para la flecha | Venta de 15 días × 7 ÷ 15. La flecha sale con 30 % o más de diferencia. |
| Existencia negativa | Entra a la cuenta tal cual (−4 con venta 33 da 38) y el artículo se marca en "Revisar". |
| Vendió y no viene en Existencias | No se pide y aparece en "Revisar". Hay una casilla en Datos para contarlo con existencia 0. |
| Decimales (granel, kilos) | Se respetan, sin redondear. |
| Sin reporte de 15 días | El pedido sale igual, sin flechas. |
| Clave repetida en un reporte | Se suman sus renglones. En Existencias además se avisa. |
| Sin columna Proveedor | Todo queda en "Sin proveedor" hasta que se escriba por artículo. |
| Fechas de los reportes | Días completos que terminan ayer. Es recomendación, no parte de la regla. |

Límites conocidos: se probó en Chromium (Chrome y Edge); se leen hasta 60,000 renglones
por archivo; los nombres de los botones de SICAR no se verificaron en una instalación.

## Estado y pendientes

Al 12 de diciembre de 2026:

- Fase 1 terminada y SICAR en vivo hecho: 68 pruebas unitarias, 13 comprobaciones en
  navegador con Excel y 11 con SICAR en vivo pasan.
- **Falta probar con tres reportes reales de SICAR.** Hasta ahora se usaron archivos
  generados con la misma forma (títulos arriba, totales abajo). Es el paso que confirma
  los títulos de columna de la versión de SICAR de la tienda.
- SICAR en vivo necesita que la PC de SICAR tenga el `sync.js` nuevo y `existencias.js`
  (ver `sicar-bridge/README.md`, "Existencias completas").
- `SPEC.md` y el prototipo del encargo no estaban en ningún repositorio. Si aparecen, hay
  que contrastar la app contra sus secciones 4, 5 y 6.

## Archivos

```
index.html            La app (cinco pantallas)
css/estilos.css       Estilo oscuro, letra grande, pensado para celular
js/regla.js           La regla de pedido. Único lugar donde se hace la cuenta
js/reportes.js        Lee los Excel: renglón de títulos, columnas, totales
js/union.js           Une existencias y ventas por clave o descripción
js/pedido.js          Arma renglones, indicadores, filtros y orden
js/revision.js        Compara "lo que me piden" contra la regla
js/exportar.js        Excel por proveedor y texto para WhatsApp
js/fuente-datos.js    Fuentes de datos: Excel y SICAR en vivo (y la sesión del panel)
js/almacen.js         Guardado en el navegador
js/ejemplo.js         Datos de ejemplo
js/texto.js           Números, fechas y texto
js/app.js             Pantallas y eventos
vendor/               SheetJS 0.20.3 (lectura y escritura de Excel)
pruebas/              Pruebas unitarias y la prueba de navegador
fase2/                Preparación para leer directo de SICAR
```

## Fase 2

Hecha como [SICAR en vivo](#sicar-en-vivo): la base de SICAR la lee el puente de la PC de
la tienda con un usuario de solo lectura, no el navegador. Nunca se escribe en la base de
SICAR. [`fase2/README.md`](fase2/README.md) queda como referencia del plan original.

## Licencias

SheetJS Community Edition 0.20.3, licencia Apache 2.0 (`vendor/LICENSE-SheetJS.txt`).
