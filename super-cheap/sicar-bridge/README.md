# Puente SICAR → SUPER CHEAP (para SICAR 4 en Windows)

Este pequeño programa corre en la **computadora donde está instalado SICAR** y manda
las **ventas** del día a tu panel `https://supercheapp.netlify.app` de forma automática.
Si se configura `sqlInventarioMovimientos`, también manda los **aumentos de inventario**
como compras automáticas para que esos costos entren a la utilidad.

> Solo **lee** las ventas de SICAR. No modifica ni borra nada de tu SICAR.

Se hace en **2 etapas** y tiene **Plan B por Excel**:
- **Etapa A (una vez):** "descubrir" cómo se llaman las tablas de tu SICAR y armar la consulta.
- **Etapa B (diario):** sincronizar las ventas (se puede dejar automático).
- **Plan B:** exportar ventas desde SICAR a Excel/CSV e importarlas con `node sync.js --excel archivo.xlsx`.

---

## Requisitos previos

1. **Node.js** instalado en esa PC. Descárgalo de https://nodejs.org (botón verde **LTS**,
   siguiente-siguiente-instalar). Para comprobar: abre `cmd` y escribe `node --version`
   (debe salir v18 o mayor).
2. La carpeta **`sicar-bridge`** copiada en la PC (por ejemplo en `C:\super-cheap\sicar-bridge`).
3. **SICAR abierto** (así su base de datos MariaDB está encendida).

---

## ETAPA A — Descubrir tu base (una sola vez)

### 1. Abrir la terminal en la carpeta
- Abre la carpeta `sicar-bridge` en el Explorador de Windows.
- En la barra de dirección de arriba escribe **`cmd`** y presiona Enter. Se abre una
  ventana negra (la terminal) ya ubicada en esa carpeta.

### 2. Instalar el programa (una vez)
```
npm install
```

### 3. Crear tu archivo de configuración
- Copia `config.example.json` y pégalo en la misma carpeta.
- Renombra la copia a **`config.json`**.
- Ábrelo con el Bloc de notas. Para **SICAR 4** normalmente queda así:
  - `host`: `127.0.0.1`  ·  `port`: `3306`  ·  `user`: `root`  ·  `database`: `auto`
  - `password`: la que puso el instalador de SICAR. **Si no la sabes, déjala vacía `""`** y prueba.
  - `siteUrl`: ya viene puesto (`https://supercheapp.netlify.app`).
  - `ingestToken`: **pega aquí el token** que te dio el asistente en el chat
    (es el mismo `SICAR_INGEST_TOKEN` de Netlify).

### 4. Correr el descubridor
```
node descubrir.js
```
Imprime un reporte con las bases, tablas y columnas de ventas de tu SICAR.
**Copia TODO ese texto y envíaselo al asistente.** Con eso te arma la consulta exacta
y te da el valor final de `sqlVentas` para pegar en `config.json`.

> ¿Salió **"Access denied"**? La contraseña no es la correcta. Prueba vacía `""`; si no,
> consíguela con el soporte de SICAR.
> ¿Salió **"connect ECONNREFUSED"**? Abre SICAR y reintenta (la base solo está encendida
> con SICAR abierto).

---

## ETAPA B — Sincronizar las ventas (diario)

Cuando el asistente te dé la consulta `sqlVentas` y la pegues en `config.json`:

```
node sync.js                 (sincroniza las ventas de HOY desde MySQL)
node sync.js 2026-05-28      (sincroniza un día específico desde MySQL)
```
Si todo va bien verás `[OK] Sincronización terminada correctamente.` y las ventas
aparecerán en el panel. Es **idempotente**: correrlo dos veces no duplica ventas.

### Inventario como compras automáticas

Si en SICAR el personal aumenta unidades desde inventario en vez de registrar la
compra en SUPER CHEAP, agrega en `config.json` una consulta `sqlInventarioMovimientos`.
Debe devolver candidatos del día con estos aliases:

- `fecha`
- `hora` opcional
- `movimiento_id` o `movimiento_key` opcional pero recomendado
- `producto` o `descripcion`
- `clave` o `codigo`
- `cantidad_delta`, `entrada`, `cantidad` o `existencia_anterior` + `existencia_nueva`
- `costo_unitario`, `costo`, `precio_compra`, `precio`, `total` o `importe`
- `proveedor`, `departamento`, `categoria` opcionales

El bridge solo envía aumentos positivos. La nube los guarda en `compras` con una
huella `sicar_inventory:*`, así que reenviar el mismo movimiento no lo duplica.
Para probar solo inventario:

```
node sync.js --inventario-only --dry-run
node sync.js --inventario-only
```

### Existencias negativas como compras automÃ¡ticas

Si un artÃ­culo aparece con existencia negativa en SICAR, significa que hubo
entrada fÃ­sica no registrada como compra. Para convertir ese faltante en compra
automÃ¡tica agrega en `config.json` la consulta `sqlExistenciasNegativas`.

Debe devolver el snapshot actual con estos aliases:

- `fecha` opcional
- `hora` opcional
- `snapshot_key` o `articulo_id` recomendado
- `producto` o `descripcion`
- `clave` o `codigo`
- `existencia_negativa`, `stock_negativo`, `inventario_negativo`, `cantidad` o `existencia_actual`
- `costo_unitario`, `costo`, `precio_compra`, `precio`, `total` o `importe`
- `proveedor`, `departamento`, `categoria` opcionales

La nube guarda estas compras con huella `sicar_negative_stock:*` y cada corrida
reemplaza el snapshot anterior completo para no arrastrar negativos viejos.

Para probar solo existencias negativas:

```
node sync.js --existencias-negativas-only --dry-run
node sync.js --existencias-negativas-only
```

### Existencias completas (para Pedido sugerido)

Además de las ventas, `sync.js` manda la **foto completa de existencias** de SICAR
(`existencias.js`): existencia, mínimo, máximo, factor, precio de compra y departamento
de cada artículo activo de inventario. Solo hace `SELECT`; si la consulta no es de solo
lectura, no corre. La manda cuando algo cambió y, aunque no cambie, una vez por hora. La
recibe `sc-existencias-ingest` y la usa la app `/pedido-sugerido/`.

Corre sola en el ciclo de cada 5 minutos del `daemon.js` (solo en la pasada de hoy). Para
probarla a mano:

```
node sync.js --existencias-only --dry-run
node sync.js --existencias-only
```

- `--sin-existencias` la apaga en una corrida; `"existenciasCompletas": false` en
  `config.json` la apaga siempre.
- `--forzar-existencias` manda la foto aunque no haya cambiado, y aunque traiga muchos
  menos artículos que la anterior (el servidor rechaza esa caída si no se fuerza).
- `sqlExistencias` en `config.json` reemplaza la consulta si tu SICAR usa otras columnas.
  Debe devolver `clave`, `descripcion`, `existencia` y, si se puede, `inv_min`, `inv_max`,
  `factor`, `precio_compra`, `pre_compra_prom`, `categoria`, `clave_alterna`, `art_id`.
- La huella de la última foto enviada queda en `existencias-state.json` (bórralo para
  forzar el envío).

## PLAN B — Importar Excel de SICAR

Si todavía no podemos crear un usuario MySQL de solo lectura, o si la tienda está
vendiendo y no queremos tocar nada, exporta ventas desde SICAR a Excel/CSV y corre:

```
node sync.js --excel ventas-sicar.xlsx
node sync.js --excel ventas-sicar.xlsx --dry-run
```

Para probar el formato sin usar datos reales:

```
node sync.js --excel sample-ventas-sicar.csv --dry-run
```

El archivo debe traer, como mínimo, columnas equivalentes a:
- `fecha`
- `ticket` o `folio`
- `total` o `importe`

También reconoce columnas como `producto`, `cantidad`, `forma_pago`/`metodo_pago` y
`caja`/`terminal`. Si el Excel trae una línea por producto, el bridge agrupa por ticket
antes de enviar a BigQuery.

El script escribe logs locales en `sicar-bridge/logs/` y nunca imprime el token ni la
contraseña de MySQL.

### Dejarlo automático (Programador de tareas de Windows)
1. Menú Inicio → busca **"Programador de tareas"** → ábrelo.
2. **Crear tarea básica** → nombre "Sincronizar ventas SUPER CHEAP" → Siguiente.
3. Desencadenador: **Diariamente**, a la hora de cierre (ej. 11:00 PM) → Siguiente.
4. Acción: **Iniciar un programa**:
   - Programa o script: `node`  (si no lo encuentra, usa `C:\Program Files\nodejs\node.exe`)
   - Agregar argumentos: `sync.js`
   - Iniciar en: la ruta de tu carpeta (ej. `C:\super-cheap\sicar-bridge`)
5. Siguiente → Finalizar. Cada noche subirá las ventas del día solo.

---

## Archivos de esta carpeta
- `descubrir.js` — explora tu base de SICAR y te da el reporte (Etapa A). Solo lee.
- `sync.js` — sincroniza ventas al panel desde MySQL o Excel/CSV.
- `config.example.json` — plantilla de configuración (cópiala a `config.json`).
- `config.json` — **tu** configuración real (no se sube a internet; está protegida por `.gitignore`).
- `logs/` — bitácora local de ejecuciones (no se sube a git).

## Problemas comunes
- **"No encontré config.json"** → copia `config.example.json` a `config.json` y llénalo.
- **"Access denied"** → contraseña de MySQL incorrecta (prueba `""` o pídela a SICAR).
- **"connect ECONNREFUSED"** → abre SICAR para que encienda su base de datos.
- **"La consulta SQL falló"** → los nombres de tablas/columnas no coinciden; corre
  `node descubrir.js` otra vez y mándame el reporte.
- **HTTP 401/403** → el `ingestToken` no coincide con `SICAR_INGEST_TOKEN` en Netlify.
