# Utilidades de inventario

Herramientas de los cortes de octubre y noviembre de 2026, no parte del deploy ni del daemon. Trabaja con rutas privadas fuera del repo y de la carpeta publicada. No subas archivos de entrada, salidas ni credenciales.

## Extraccion y verificacion

- `python extract_sicar_inventory.py --config RUTA_PRIVADA --port PUERTO_LOCAL --output RUTA_JSON`: consulta de solo lectura en MySQL con PyMySQL y el puerto local ya autorizado. `--high-stock-threshold` controla el ajuste del Excel, nunca escribe en SICAR.
- `node build_inventory_workbook.mjs RUTA_JSON DIRECTORIO_PRIVADO`: crea el libro completo con `@oai/artifact-tool`.
- `python verify_inventory_workbook.py RUTA_JSON RUTA_XLSX`: cruza las filas y los totales con openpyxl.
- `node filter_positive_inventory.mjs XLSX_FUENTE DIRECTORIO_PRIVADO` y `node add_inventory_profit.mjs XLSX_FUENTE DIRECTORIO_PRIVADO`: continuaciones del corte de noviembre. Su entrada es la copia de una hoja con ocho columnas (existencia en F, compra en G, venta en H), no el export de doce columnas. `inspect_downloaded_inventory.mjs` inspecciona ese formato. Las etiquetas de fecha de estas dos salidas corresponden a ese corte.
- `october-reconciliation/` conserva los scripts del corte de octubre como referencia. Requieren dirigir las constantes de rutas a los archivos privados originales. La extraccion requiere pdfplumber; la conciliacion usa Artifact Tool y el verificador openpyxl. El constructor consultaba el dashboard con `SC_PIN` desde el entorno; los saldos de origen no se incluyen.
