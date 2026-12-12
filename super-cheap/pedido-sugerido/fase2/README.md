# Fase 2: leer directo de la base de SICAR (preparada, sin implementar)

En la fase 1 la app trabaja con tres reportes de Excel. En la fase 2 un script local leerá
los mismos datos directo de la base MySQL de SICAR, para no exportar a mano.

**Esta carpeta no contiene código que se conecte a nada.** Solo deja escrito el contrato,
las reglas de seguridad y lo que falta averiguar.

## Reglas que no se negocian

1. **Nunca se escribe en la base de SICAR.** Solo consultas `SELECT`.
2. La conexión usa un **usuario de MySQL de solo lectura** (permiso `SELECT` y nada más).
   No se usa `root` ni el usuario con el que trabaja SICAR.
3. **No se inventan nombres de tablas ni de columnas.** Las consultas se escriben solo
   después de ver la estructura real de la base y se comprueban contra los reportes de SICAR.
4. La contraseña vive en un archivo local que no se sube a git. Nunca en el código.

## Lo que ya está preparado

En `js/fuente-datos.js`:

| Pieza | Estado |
| --- | --- |
| Contrato de una fuente (`nombre`, `soloLectura`, `leerExistencias()`, `leerVentas(dias)`) | Listo |
| `FuenteExcel` (los tres reportes) | Listo, es la que usa la app hoy |
| `FuenteMySQLSicar` | **Cascarón**: sus dos métodos lanzan "todavía no está implementada (fase 2)" |
| `leerTodo(fuente)` | Listo: la app arma el pedido igual con cualquier fuente |
| `esConsultaSoloLectura(sql)` | Listo y con pruebas: rechaza todo lo que no sea un solo `SELECT`/`WITH` |

Lo que debe entregar la fuente nueva (los mismos campos que hoy salen del Excel):

```
leerExistencias() -> [{ clave, descripcion, existencia, minimo, maximo, precioCompra, factor, proveedor, departamento }]
leerVentas(7)     -> [{ clave, descripcion, cantidad }]   piezas vendidas en los últimos 7 días
leerVentas(15)    -> [{ clave, descripcion, cantidad }]   piezas vendidas en los últimos 15 días
```

Con eso, `union.js`, `regla.js` y `pedido.js` funcionan sin tocarse: la regla no cambia.

## Lo que ya existe en este repositorio

El puente de Super Cheap con SICAR está en `super-cheap/sicar-bridge/` (a un lado de esta
carpeta). Hay dos versiones:

| Dónde | Qué trae |
| --- | --- |
| Rama `main` | Versión inicial: `sync.js`, `descubrir.js` y `config.example.json`, cuya consulta de ventas es un ejemplo orientativo. |
| Rama `codex/super-cheap-sicar-finish` (sin fusionar a `main` al 12/12/2026) | Versión terminada: además `autoconfigure.js`, `daemon.js`, `backfill.js` y la consulta real de ventas. |

Qué hace cada pieza:

- `sync.js`: abre la conexión MySQL local (`mysql2`, datos en `config.json`, que no se sube
  a git) y manda las ventas a la nube.
- `descubrir.js`: exploración de solo lectura (`SHOW DATABASES`, `information_schema`).
- `autoconfigure.js` (solo en la rama `codex/…`): obtiene las credenciales de la
  instalación de SICAR y deja lista la consulta de ventas.

Tres hechos de ese puente que importan aquí:

- **Se conecta como `root`** (es el usuario del ejemplo de configuración y el que usa
  `autoconfigure.js` por omisión). Para la fase 2 de esta app hay que crear un usuario
  aparte de solo lectura.
- **Las ventas sí están resueltas** en la rama `codex/…`: la consulta de `autoconfigure.js`
  usa las tablas `venta`, `detallev` y `articulo` (clave, descripción, cantidad, fecha y
  estado de la venta). Ese dato sale del código del puente; no se comprobó contra una base
  en vivo al escribir esta app.
- **Existencia, mínimo, máximo, precio de compra, factor y proveedor no están documentados**
  en ninguna de las dos versiones. Los ejemplos de inventario de `config.example.json`
  (rama `codex/…`) dicen ellos mismos que son orientativos. Por eso aquí no hay ninguna
  consulta escrita.

## Lo que falta averiguar antes de programar

1. Nombre de la base de datos de SICAR en la computadora de la tienda.
2. En qué tabla y columna están: existencia, mínimo, máximo, precio de compra, factor
   (piezas por caja o unidad de compra) y proveedor de cada artículo. `descubrir.js` ya
   sirve para esto y no modifica nada.
3. Si la existencia se guarda por artículo o por almacén/sucursal.
4. Cómo marca SICAR las ventas canceladas y las devoluciones, para que la suma coincida
   con el reporte Reportes > Ventas > Artículos. El puente ya filtra por estado de la venta;
   hay que reutilizar ese criterio y comprobarlo.

**Prueba de aceptación de las consultas:** el mismo día, exportar los tres reportes de Excel
y correr las consultas. Las cantidades deben coincidir artículo por artículo. Si no
coinciden, las consultas no están bien y no se usan.

## Usuario de solo lectura (lo hace una vez quien administra la computadora)

Es sintaxis estándar de MySQL/MariaDB. Los nombres entre `< >` se sustituyen por los reales:

```sql
CREATE USER 'pedido_lectura'@'localhost' IDENTIFIED BY '<contraseña larga>';
GRANT SELECT ON `<base_de_sicar>`.* TO 'pedido_lectura'@'localhost';
```

Esto crea un usuario en el servidor MySQL; no toca las tablas de SICAR. Conviene hacerlo
con SICAR cerrado y con respaldo reciente. Para comprobarlo:

```sql
SHOW GRANTS FOR 'pedido_lectura'@'localhost';   -- debe decir solo SELECT
```

## Diseño propuesto (por decidir)

La app corre sin servidor, así que el navegador no puede hablar con MySQL. Dos caminos:

| Opción | Cómo funciona | A favor | En contra |
| --- | --- | --- | --- |
| **A. Script que genera un archivo** (recomendada) | Un script de Node en la computadora de SICAR corre las tres consultas y guarda `datos-sicar.json` (o los tres Excel). La app lo carga en la pantalla Datos. | La app sigue sin servidor. Nada queda escuchando en la red. Se puede programar con el Programador de tareas de Windows. | Sigue habiendo un paso de "cargar archivo" (uno en vez de tres). |
| B. Servicio local | El script queda corriendo en `127.0.0.1` y la app le pide los datos. | Un solo botón: "Actualizar". | Hay un proceso siempre encendido y hay que cuidar que solo escuche en la misma computadora. |

En los dos casos el script:

1. Lee `config.json` (ver `config.ejemplo.json`).
2. Pasa cada consulta por `esConsultaSoloLectura()` y se niega a correr si no pasa.
3. Abre la conexión con el usuario de solo lectura y, si la versión lo permite, la pone en
   modo de solo lectura (`SET SESSION TRANSACTION READ ONLY`) como segundo candado.
4. Corre las consultas, cierra la conexión y entrega los datos con el contrato de arriba.

## Forma de las consultas

Las columnas del resultado deben llamarse exactamente así (con `AS`):

- `sqlExistencias`: `clave`, `descripcion`, `existencia`, `minimo`, `maximo`, `precioCompra`,
  `factor`, `proveedor`, `departamento`. Las que no existan se omiten; solo `existencia` y
  una de `clave` o `descripcion` son obligatorias.
- `sqlVentas`: `clave`, `descripcion`, `cantidad`, con los parámetros `:desde` y `:hasta`
  (fechas). El script la corre dos veces: 7 días y 15 días.
