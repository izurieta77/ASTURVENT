# Guardia anti-duplicados · Instalación (10 minutos)

**Qué resuelve:** cuando la señal del celular falla, la app reintenta y el despacho
quedaba escrito dos veces en `Despachos_SGM_APP`. Con esta guardia, antes de escribir se
revisa si ese `ID_REGISTRO` ya existe en la hoja del cliente; si existe, no se escribe otra vez.

**Qué NO cambia:** la URL del script, la app, las fotos (`uploadPhoto`), los saldos
(`saveSaldos` / `getSaldos`). Si la guardia tiene cualquier problema, el despacho se
escribe igual que hoy: nunca se pierde un registro por su culpa.

---

## Paso 1 · Abrir tu script

1. Entra a <https://script.google.com> con la cuenta dueña de la app SGM.
2. Abre el proyecto cuya URL termina en
   `…/AKfycbzLUmxVdbfVWP9wCFR_mSN0wVEZMcjdF8bSjLWInPVMLU4hrAaIdYC3XqP4fGPQJDxG/exec`
   (en **Implementar → Administrar implementaciones** ves la URL de cada proyecto).

## Paso 2 · Respaldo (por si acaso)

Menú **⋮ / Archivo → Hacer una copia**, o copia el contenido de tus archivos a un documento.

## Paso 3 · Renombrar tu `doPost`

En tus archivos busca (Ctrl+F) la línea:

```js
function doPost(e) {
```

y cámbiala **solo el nombre** a:

```js
function doPostOriginal_(e) {
```

No toques nada más de tu código. Debe existir **una sola** función `doPost` al final, la nueva.

## Paso 4 · Pegar la guardia

1. Junto a "Archivos" pulsa **＋ → Secuencia de comandos** y nómbralo `AntiDuplicados`.
2. Borra lo que trae y pega **todo** el contenido de `apps-script/AntiDuplicados.gs`.
3. **Guardar** (💾).

## Paso 5 · Publicar la nueva versión (importante)

Guardar no basta: la URL `/exec` sigue sirviendo la versión anterior hasta que publiques.

1. **Implementar → Administrar implementaciones**.
2. En la implementación actual pulsa ✏️ (editar).
3. **Versión → Nueva versión** → **Implementar**.
4. Si pide permisos, acéptalos (son los mismos que ya usa: hojas de cálculo).

La URL no cambia, así que la app no se toca.

## Paso 6 · Comprobar

- Haz un despacho de prueba en la app → debe aparecer **una** fila.
- En el script, **Ejecuciones** muestra `[SGM-DUP] Duplicado bloqueado: …` cada vez que
  frena un reintento.
- En la app: **Admin → 🔁 Duplicados → Re-escanear** debe quedar sin pendientes nuevos.

---

## Limpiar los duplicados que ya existen (opcional)

1. En el editor elige la función **`revisarDuplicados`** y pulsa **Ejecutar**.
   Solo reporta (no borra). Mira el resultado en **Registro de ejecución**:
   `PORTUR: 4 fila(s) repetida(s) → filas …`
2. Si estás de acuerdo, ejecuta **`limpiarDuplicados`**.
   - Deja la **primera** fila de cada `ID_REGISTRO` y quita las repetidas.
   - Antes de borrar, copia cada fila quitada a la pestaña **`Duplicados_eliminados`**
     del mismo archivo, con la fecha y el número de fila original (puedes recuperarla).
3. Vuelve a ejecutar `revisarDuplicados`: debe decir **Sin duplicados. ✅**

## Si das de alta un cliente nuevo

Agrégalo en la lista `SGM_CLIENTE_SHEETS` del archivo `AntiDuplicados` (misma clave y
`sheetId` que en `CLIENTE_SHEETS` de `index.html`) y publica nueva versión (Paso 5).
Si se te olvida, ese cliente funciona como hoy, solo que sin la guardia.

## Cómo se probó

`apps-script/pruebas/prueba-antiduplicados.js` ejecuta este mismo `.gs` con una
simulación de Google (hojas, candado, respuestas) y un `doPostOriginal_` que escribe como
el script actual. 16 casos, entre ellos: reintentos que no duplican aunque cambien las URL
de las fotos, envíos simultáneos, IDs parecidos, clientes distintos, fotos y saldos sin
cambios, fallas que no pierden datos, limpieza con respaldo y que la lista de clientes
sea idéntica a la de la app.

```bash
# compara contra la lista de clientes de producción (rama main)
git show origin/main:index.html > /tmp/index-main.html
node apps-script/pruebas/prueba-antiduplicados.js apps-script/AntiDuplicados.gs /tmp/index-main.html
```
