# SUPER CHEAP: entrega tecnica

**Corte de verificacion: 12 de diciembre de 2026 (Ciudad de Mexico).**
[Dashboard](https://supercheapp.netlify.app) ·
[Proyecto Netlify](https://app.netlify.com/projects/supercheapp) ·
[Deploy publicado verificado](https://app.netlify.com/projects/supercheapp/deploys/6a727ed17c050218e2618eab).

## 1. Que se pidio y que se entrego

- Dashboard de ventas SICAR, compras, gastos, nomina, utilidad y margen. El frontend es [index.html](index.html); incluye filtros por periodo, graficas agregadas para evitar listas de tickets en rangos largos, comparativo de compras contra ventas, alertas, asistente, exportaciones y captura de tickets con IA. Las fotos van a GCS privado. La nomina 2026 se cargo durante el proyecto; sus registros no se adjuntan.
- Compras por ajustes positivos de inventario: backfill desde el primer registro util hacia hoy, sin tratar devoluciones, ventas u otros movimientos excluidos como compras. Las compras derivadas se identifican con `sicar_inventory:` y se deduplican. No son facturas.
- Estimacion por registros de compras faltantes: se discutieron 12%/5%, despues 7%/2%, y quedaron 2% general y 1% vinos/ licores. Se pidio prorratear el mes abierto diariamente. El codigo usa aumentos positivos como base, no calcula la estimacion desde los saldos inicial y final fisicos. Las diferencias por motor se detallan abajo.
- Negativos tras vender: se solicito inferir compras y despues un cierre por cada mes historico. Al aparecer utilidades negativas se freno ese ultimo alcance. El snapshot de negativos de hoy no demuestra el faltante de un mes anterior. El identificador de compras inferidas es `sicar_negative_stock:`.
- Plan semanal por categoria: ventas por producto, piezas por semana, hasta dos piezas de colchon cuando no exceden el tope de $100 previsto, prioridades, seleccion editable y exportacion Excel con costo. No se autoriza comprar todo el plan ideal: el ultimo enfoque distingue pedido por prioridad y caja disponible despues de reservar nomina, luz y gastos. Los costos no comprobados van a `Pendientes costo`; el plan es orientativo. Se pidio analizar el reporte del 1 de enero al 7 de agosto de 2026; el archivo de ventas no forma parte del repositorio. El trabajo priorizo continuidad del arnes y visualizaciones agrupadas.
- Conciliacion de octubre con Excel y PDF: conservar faltantes, sobrantes y costos pendientes; no contar como merma los cambios de proveedor documentados, como yogures, papas o refrescos, solo por aparecer en negativo. Las existencias y costos del corte no equivalen a los actuales.
- Extraccion SICAR directa del 18 de noviembre: 4,111 productos fisicos activos y 4,936 registros de catalogo. En el Excel, no en MySQL, se pusieron en cero 56 negativos y 5 existencias de 100 o mas, conservando la fuente original. El Excel filtrado quedo con 1,364 productos y 8,843 piezas, $185,189.58 a costo y $285,790.42 a precio de venta registrado. La version de utilidad dio $100,543.60 brutos potenciales y 34.55% de margen simple por producto sobre venta; excluye dos costos en cero, no descuenta gastos de operacion, y no representa ventas realizadas. Se usaron el costo vigente por pieza y un solo precio de venta de catalogo, no promedios ni todos los niveles de SICAR.

## 2. Puente SICAR y recuperacion

El host operativo identificado es `DESKTOP-L793VRI`, con Node.js y MySQL local, carpeta `C:\super-cheap`. La base leida es `sicar`. El puente realiza consultas de lectura en MySQL; las escrituras son al almacenamiento del dashboard, no al POS.

- [install-startup.cmd](sicar-bridge/install-startup.cmd) copia `start-hidden.vbs` al Inicio del usuario de Windows como `SUPER CHEAP ventas.vbs`. El VBS ejecuta `daemon.js` oculto, sin depender de una consola abierta. El launcher recuperado usa un intervalo nominal de cinco minutos, ventana de hoy y 14 dias anteriores, reintento de 60 segundos y timeout HTTP de 120 segundos. Sin ese launcher el daemon trae defaults de 15 minutos y siete dias anteriores. Considere cola, ventanas y caches; no es streaming ni una garantia de tiempo real.
- Una captura previa confirma que Windows creo una tarea `SUPER CHEAP SICAR Watchdog`; no se recupero su definicion ni se verifico su disparador, cuenta o ejecucion tras reiniciar. Inicio de usuario no garantiza arranque antes de iniciar sesion. Verificar el watchdog en el Programador de tareas y cotejar con `logs/daemon-*.log` y `sync-state.json`. No depende del horario de apertura; sincroniza mientras la PC y los servicios estan disponibles.
- [sync.js](sicar-bridge/sync.js) manda `POST /.netlify/functions/sc-ingest` con ventas, incluidos detalles por linea cuando la consulta los devuelve y `replaceFecha` cuando aplica. Los ajustes positivos van a `POST /.netlify/functions/sc-inventory-ingest`; los negativos consultados se envian al mismo endpoint con modo `replace_negative_stock`. Ambos endpoints requieren `SICAR_INGEST_TOKEN`. En el camino Sheets ese modo termina en insercion deduplicada, no reemplazo del snapshot como en BigQuery.
- [sales-history-repair.js](sicar-bridge/sales-history-repair.js) es la reparacion reanudable independiente: obtiene la primera venta elegible de SICAR, prioriza el tramo del 1 al 19 de julio de 2026 cuando aplica, luego cubre desde la primera fecha hasta hoy menos 15 dias. Antes del 1 de enero de 2026 compacta al nivel de ticket y desde esa fecha conserva lineas. Envia por dia a `sc-ingest` con `replaceFecha`, controla instancia unica y guarda cursor en `sales-history-state.json`. Los dias recientes corresponden al daemon. No toca compras ni negativos. `node sales-history-repair.js` **escribe en el dashboard**; no ejecutarlo para verificar instalacion. El otro backfill admite `node backfill.js DESDE HASTA --sales-only --wait`; tiene su propio `backfill-state.json`.
- Verificacion de esta entrega: el endpoint autenticado `sc-data?action=resumen_inventario_sicar` devolvio `storage: sheets` y 59 movimientos del 11 al 12 de diciembre. Esto confirma backend activo y datos recibidos, no que cada fecha historica coincida con el corte diario de SICAR ni el arranque tras reinicio.

## 3. Esquema SICAR observado

Los nombres de ventas y ajustes de esta tabla provienen de las consultas operativas recuperadas, no de un volcado completo del diccionario. Para `articulo` y `categoria` tambien se hizo `SHOW COLUMNS` en noviembre.

| Tabla | Columnas vistas o leidas |
| --- | --- |
| `articulo` | `art_id` (int), `clave`, `claveAlterna`, `descripcion`, `cat_id`, `status`, `servicio`, `oculto`, `existencia`, `aislado`, `disponible`, `existenciaActivo`, `invMin`, `invMax`, `factor`, `unidadCompra`, `unidadVenta`, `precioCompra`, `preCompraProm`, `precio1`, `precio2`, `precio3`, `precio4`, `margen1`. |
| `categoria` | `cat_id`, `nombre`, `system`, `status`, `dep_id`, `imagen`, `comision`. |
| `venta` | `ven_id`, `fecha`, `caj_id`, `status`. |
| `detallev` | `ven_id`, `art_id`, `descripcion`, `clave`, `cantidad`, `precioCon`, `importeCon`, `orden`. |
| `caja` | `caj_id`, `nombre`. |
| `ventatipopago` / `tipopago` | `ven_id`, `tpa_id`, `total` / `tpa_id`, `nombre`. |
| `ajusteinventario` | `ain_id`, `fecha`. |
| `ajusteinventarioarticulo` | `ain_id`, `art_id`, `diferencia`, `exisAnterior`, `exisActual`, `precioCompra`, `importeCom`. |

La consulta configurada de ventas une `venta.ven_id = detallev.ven_id`, filtra `status = 1` (nulo tratado como 1), cantidad distinta de cero e importe positivo. Los aumentos unen `ain_id` y filtran `diferencia > 0`. El snapshot de negativos lee `articulo.existencia < 0` en articulos activos y puede usar `preCompraProm` si falta `precioCompra`. Eso es distinto del Excel, que no usa costo promedio.

Ejemplo observado de articulo (subset, no inventado): `descripcion = ALGODON`, `existencia = 47`, `factor = 50`, `precioCompra = 870.690`, `precio1 = 25.862000`. El costo de compra del Excel es `precioCompra / factor`; el precio de venta del Excel es `precio1` sin ajuste fiscal adicional. No hay una fila de ticket real incluida. En `articulo` se observaron `status = 1` y `-1`; para el inventario principal quedaron `status = 1 AND servicio = 0`.

## 4. BigQuery y Google Sheets

BigQuery fue el almacenamiento original: proyecto `supercheap-app`, dataset `super_cheap` (ubicacion `US`). La tabla siguiente enumera el esquema versionado; ver tipos y particiones en [bigquery-setup.sql](bigquery-setup.sql) y las ampliaciones de [bigquery-migracion-v2.sql](bigquery-migracion-v2.sql). No se verifico ahora el contenido historico remanente ni se ejecuto DML.

| Tabla BigQuery | Columnas |
| --- | --- |
| `ventas` | id, fecha, ticket_id, total, forma_pago, items, fuente, activo, ts |
| `ventas_articulos` | id, fecha, ticket_id, linea_key, caja, hora, producto, clave, cantidad, precio, importe, forma_pago, departamento, categoria, fuente, activo, ts |
| `compras` | id, fecha, hora, proveedor, subtotal, iva, ieps, total, impuestos_estimados, categoria, clasificacion, conceptos, foto_url, fotos, raw_ocr, activo, ts |
| `gastos` | id, fecha, hora, concepto, categoria, clasificacion, subtotal, iva, ieps, total, impuestos_estimados, foto_url, fotos, activo, ts |
| `nomina` | id, periodo, fecha, empleado, monto, tipo, activo, ts |

Google Sheets es el camino activo confirmado en diciembre. [_sheets_store.js](netlify/functions/_sheets_store.js) define las mismas cinco pestanas de datos, mas `meta` (`key`, `value`). [_ventas_ingest.js](netlify/functions/_ventas_ingest.js) enruta ventas y detalle, [sc-data-sheets.js](netlify/functions/sc-data-sheets.js) sirve el dashboard, [_cost_controls.js](netlify/functions/_cost_controls.js) centraliza caches y rango del plan, y [sc-sheets-setup.js](netlify/functions/sc-sheets-setup.js) configura el documento y diagnostica APIs. No se ejecuto el setup. El almacen anterior sigue en el codigo como alternativa, no como dependencia de escritura para la operacion confirmada.

## 5. Despliegue

Netlify reporta deploy `6a727ed17c050218e2618eab`, publicado el 4 de agosto de 2026 hora de Mexico, titulo **Add standalone restartable SICAR sales history repair**, origen API, referencia de rama `claude/super-cheap-dashboard-jhZyZ` y sin SHA Git. Esa rama no tenia todo lo publicado. Este handoff parte de `codex/super-cheap-sicar-finish` y recupera los fuentes disponibles del permalink. El `index.html` coincide con la version publicada modulo finales de linea.

La app vive en `super-cheap/`, con build `npm install`, frontend estatico y funciones en `netlify/functions/`; ver [netlify.toml](netlify.toml). Comando historico desde esa carpeta, tras comprobar que la CLI esta vinculada al sitio correcto:

```powershell
cd super-cheap
npm install
npx netlify status
npx netlify deploy --prod --dir .
```

No se ejecuta un deploy en este handoff. Antes de un deploy nuevo comprobar que la carpeta efectiva de publicacion no expone fuentes del puente, configuraciones ni reportes; el deploy historico servia varios fuentes como archivos estaticos. La carpeta publicada no debe contener archivos locales privados, aunque Git los ignore. Validar primero en preview sin conectar los datos operativos para pruebas de escritura.

## 6. Fallas, decisiones y pendientes

- BigQuery sin facturacion rechazo DML (HTTP 502). SICAR sirvio ventas, pero el panel quedo incompleto (por ejemplo julio). En vez de activar facturacion, se implemento Sheets y la reparacion historica. El script anterior tambien fallo con `UV_HANDLE_CLOSING` en Windows; la reparacion evita relanzar un proceso hijo por fecha. **Pendiente:** cuadrar cada mes y fechas inicial/final contra totales y tickets de SICAR; no declarar historia completa por un HTTP exitoso.
- Sheets no tiene paridad completa: el ajuste estimado mensual deduplica por mes y segmento, sin actualizar el registro existente ni aplicar el prorrateo diario del camino BigQuery. Negativos deduplicados en Sheets no limpian los previamente importados. Pendiente resolver esas diferencias, sin reconstruir negativos historicos a partir de los de hoy ni volver a inflar compras.
- No se volvio a tocar PC, MySQL, Netlify ni Sheets para modificar operacion. Pendientes: definir evidencia de reinicio sin sesion, monitorear freshness y confirmar la programacion del correo (hay cron en codigo, pero el deploy consultado no registra schedules). No asegurar que el cierre semanal cubre nomina y luz sin contrastarlo con caja real.
- Para la extraccion de noviembre se uso AnyDesk y un tunel temporal configurado en su interfaz, porque MySQL solo escuchaba localmente. Al cerrar o cambiar de sesion se perdia el tunel; la extraccion se reintento y verifico sin modificar SICAR. No se instala ni se deja acceso remoto nuevo aqui.
- Un PIN literal estaba en el historial previo de Git y otros secretos quedaron en la conversacion original. La rama integra los cambios como un commit sobre `ab66c6c` (antes de introducir ese PIN) y no modifica las ramas existentes. Rotar PIN, secreto de sesion, token de ingesta y secreto de resumen en sus almacenes coordinando el cambio del puente. No subir el historial de conversacion tal cual.
- Las utilidades de extraccion, hojas y conciliacion quedaron en [ops/inventory-export](ops/inventory-export/README.md). No se incluyen XLSX, PDFs, logs, capturas ni caches. El watchdog visto en captura no tiene codigo recuperado en esta entrega.

## 7. Variables y credenciales (solo nombres)

En **Netlify > Project configuration > Environment variables**, con los secretos limitados al contexto correspondiente:

| Pieza | Nombres |
| --- | --- |
| `auth` | `SC_PIN`, `AUTH_SECRET` |
| `sc-data`, `sc-data-sheets` | `AUTH_SECRET`, `SC_STORAGE`, `META_MARGEN`, `SC_READ_CACHE_MS`, `SC_ALERTAS_CACHE_MS`, `SC_VENTAS_PANEL_CACHE_MS` (BigQuery), `SC_PLAN_COMPRAS_CACHE_MS`, `SC_PLAN_COMPRAS_LOOKBACK_DAYS` |
| `_bq` | `GCP_PROJECT_ID`, `GCP_SA_KEY`, `BQ_DATASET` |
| `_sheets_store` | `GCP_SA_KEY`, `SC_STORAGE`, `SC_SHEETS_ID` o `SHEETS_SPREADSHEET_ID`, `SC_SHEETS_CACHE_MS` |
| `sc-sheets-setup` | `AUTH_SECRET`, `GCP_SA_KEY`, `GCP_PROJECT_ID`, `MAIL_TO` |
| `sc-ingest`, `sc-inventory-ingest`, `_ventas_ingest` | `SICAR_INGEST_TOKEN` (endpoints), `SC_STORAGE` y variables del almacen correspondiente |
| `sc-ticket`, `sc-chat` | `AUTH_SECRET`, `OPENAI_API_KEY`, `OPENAI_TICKET_MODEL` (solo tickets) |
| `_gcs` | `GCS_BUCKET`, `GCP_PROJECT_ID`, `GCP_SA_KEY` |
| `sc-resumen-diario` | `RESUMEN_SECRET`, `OPENAI_API_KEY`, `RESEND_API_KEY`, `MAIL_TO`, `MAIL_FROM`; hereda almacen de `sc-data` |

En la PC SICAR, el archivo privado **`C:\super-cheap\config.json`** contiene `mysql.host`, `mysql.port`, `mysql.user`, `mysql.password`, `mysql.database`, `siteUrl`, `ingestToken`, `sqlVentas`, `sqlInventarioMovimientos` y `sqlExistenciasNegativas`. El repositorio solo lleva `config.example.json`. El autoconfigurador historico lee `OSSEV`; no es un requisito para el daemon una vez configurado.

- Daemon/launcher/`sync.js`: `SC_SYNC_INTERVAL_MINUTES`, `SC_SYNC_DAYS_BACK`, `SC_SYNC_RETRY_SECONDS`, `SC_SYNC_START_DELAY_SECONDS`, `SC_SYNC_CHILD_TIMEOUT_MINUTES`, `SC_SYNC_IDLE_SECONDS`, `SC_SYNC_HTTP_TIMEOUT_SECONDS`.
- Backfill: `SC_BACKFILL_RETRY_SECONDS`, `SC_BACKFILL_PAUSE_SECONDS`, `SC_BACKFILL_CHILD_TIMEOUT_MINUTES`. La reparacion independiente lee el mismo `config.json` y no requiere otras variables.
- Arnes de verificacion y conciliacion historica desde la estacion: `SC_PIN`. El arnes `-Action snapshot` lee y guarda estado local; `generate-adjustment` escribe compras, no usarlo como prueba de disponibilidad.
