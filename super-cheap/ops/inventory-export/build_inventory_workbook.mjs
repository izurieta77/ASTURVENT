import fs from "node:fs/promises";
import path from "node:path";
import { SpreadsheetFile, Workbook } from "@oai/artifact-tool";


const [inputPath, outputDir] = process.argv.slice(2);
if (!inputPath || !outputDir) throw new Error("Indica el JSON fuente y el directorio privado de salida.");
const previewInventoryPath = path.join(outputDir, "preview_inventario.png");
const previewCatalogPath = path.join(outputDir, "preview_catalogo.png");
const checkPath = path.join(outputDir, "workbook_check.json");

const source = JSON.parse(await fs.readFile(inputPath, "utf8"));
const outputPath = path.join(outputDir, `INVENTARIO_SICAR_COMPLETO_${source.metadata.corte_sicar.slice(0, 10)}.xlsx`);
await fs.mkdir(outputDir, { recursive: true });
const workbook = Workbook.create();
const inventorySheet = workbook.worksheets.add("Inventario");
const catalogSheet = workbook.worksheets.add("Catalogo completo");

const fontName = "Arial";
const colors = {
  navy: "#17324D",
  blue: "#1F5A94",
  orange: "#E77817",
  paleBlue: "#EAF2F8",
  paleOrange: "#FCE8D5",
  paleRed: "#FDE8E7",
  paleGray: "#F2F4F5",
  border: "#D9E0E6",
  text: "#17212B",
  white: "#FFFFFF",
};

function isoToMexicoDisplay(value) {
  const date = new Date(value.replace(" ", "T"));
  const parts = new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${byType.day}/${byType.month}/${byType.year} ${byType.hour}:${byType.minute}`;
}

function formatBase(sheet, rangeAddress) {
  sheet.showGridLines = false;
  const range = sheet.getRange(rangeAddress);
  range.format.font = { name: fontName, size: 10, color: colors.text };
  range.format.verticalAlignment = "center";
}

function styleTitle(sheet, title, subtitle) {
  sheet.getRange("A2").values = [[title]];
  sheet.getRange("A2").format.font = {
    name: fontName,
    size: 15,
    bold: true,
    color: colors.navy,
  };
  sheet.getRange("A3").values = [[subtitle]];
  sheet.getRange("A3").format.font = {
    name: fontName,
    size: 10,
    italic: true,
    color: "#52606D",
  };
  sheet.getRange("A4:L4").format.borders = {
    bottom: { style: "thin", color: colors.orange },
  };
}

function writeRowsInChunks(sheet, startRow, startCol, rows, chunkSize = 600) {
  if (!rows.length) return;
  for (let offset = 0; offset < rows.length; offset += chunkSize) {
    const chunk = rows.slice(offset, offset + chunkSize);
    sheet
      .getRangeByIndexes(startRow + offset, startCol, chunk.length, chunk[0].length)
      .values = chunk;
  }
}

const inventoryHeaders = [
  "ID SICAR",
  "Codigo",
  "Codigo alterno",
  "Producto",
  "Categoria",
  "Existencia SICAR",
  "Existencia ajustada",
  "Motivo de ajuste",
  "Ultimo precio compra por pieza",
  "Ultimo precio venta",
  "Valor compra ajustado",
  "Valor venta ajustado",
];

const inventoryRows = source.inventory.map((row) => [
  row.art_id,
  row.clave,
  row.clave_alterna,
  row.descripcion,
  row.categoria,
  row.existencia_sicar,
  row.existencia_ajustada,
  row.motivo_ajuste,
  row.ultimo_precio_compra_pieza,
  row.precio_venta_actual,
  null,
  null,
]);

const inventoryStartRow = 10;
const inventoryLastRow = inventoryStartRow + inventoryRows.length - 1;

formatBase(inventorySheet, `A1:L${inventoryLastRow}`);
styleTitle(
  inventorySheet,
  "SUPER CHEAP - Inventario SICAR",
  `Fuente: MySQL SICAR (solo lectura). Corte: ${isoToMexicoDisplay(source.metadata.corte_sicar)}. Negativos y existencias SICAR >= ${source.metadata.high_stock_threshold} se ajustan a 0.`
);

inventorySheet.getRange("A5:L6").format.fill = colors.paleBlue;
inventorySheet.getRange("A5:L6").format.wrapText = true;
inventorySheet.getRange("A5:L6").format.borders = {
  preset: "outside",
  style: "thin",
  color: colors.border,
};
inventorySheet.getRange("A5:L6").format.font = { name: fontName, size: 10 };

inventorySheet.getRange("A5").values = [["Productos fisicos activos"]];
inventorySheet.getRange("B5").formulas = [[`=COUNTA(A${inventoryStartRow}:A${inventoryLastRow})`]];
inventorySheet.getRange("C5").values = [["Con existencia ajustada"]];
inventorySheet.getRange("D5").formulas = [[`=COUNTIF(G${inventoryStartRow}:G${inventoryLastRow},\">0\")`]];
inventorySheet.getRange("E5").values = [["Piezas ajustadas"]];
inventorySheet.getRange("F5").formulas = [[`=SUM(G${inventoryStartRow}:G${inventoryLastRow})`]];
inventorySheet.getRange("G5").values = [["Negativos puestos en 0"]];
inventorySheet.getRange("H5").formulas = [[`=COUNTIF(H${inventoryStartRow}:H${inventoryLastRow},\"Existencia negativa en SICAR\")`]];
inventorySheet.getRange("I5").values = [[`Existencias >= ${source.metadata.high_stock_threshold} puestas en 0`]];
inventorySheet.getRange("J5").formulas = [[`=COUNTIF(H${inventoryStartRow}:H${inventoryLastRow},\"Existencia SICAR >= ${source.metadata.high_stock_threshold}\")`]];
inventorySheet.getRange("K5").values = [["Valor compra ajustado"]];
inventorySheet.getRange("L5").formulas = [[`=SUM(K${inventoryStartRow}:K${inventoryLastRow})`]];

inventorySheet.getRange("A6").values = [["Valor venta ajustado"]];
inventorySheet.getRange("B6").formulas = [[`=SUM(L${inventoryStartRow}:L${inventoryLastRow})`]];
inventorySheet.getRange("C6").values = [["Sin ultimo precio compra"]];
inventorySheet.getRange("D6").formulas = [[`=COUNTIF(I${inventoryStartRow}:I${inventoryLastRow},0)`]];
inventorySheet.getRange("E6").values = [["Sin precio venta"]];
inventorySheet.getRange("F6").formulas = [[`=COUNTIF(J${inventoryStartRow}:J${inventoryLastRow},0)`]];
inventorySheet.getRange("G6").values = [["Corte SICAR"]];
inventorySheet.getRange("H6").values = [[isoToMexicoDisplay(source.metadata.corte_sicar)]];
inventorySheet.getRange("I6").values = [["Regla"]];
inventorySheet.getRange("J6:L6").values = [["Se conserva la existencia original para auditoria", "", ""]];

inventorySheet.getRange("A8").values = [[
  "El ultimo precio de compra se expresa por pieza: precioCompra de SICAR dividido entre su factor de compra. No se utiliza costo promedio.",
]];
inventorySheet.getRange("A8").format.font = {
  name: fontName,
  size: 9,
  italic: true,
  color: "#52606D",
};

inventorySheet.getRange(`A9:L9`).values = [inventoryHeaders];
writeRowsInChunks(inventorySheet, inventoryStartRow - 1, 0, inventoryRows);
inventorySheet.getRange(`K${inventoryStartRow}`).formulas = [[`=IF(G${inventoryStartRow}>0,G${inventoryStartRow}*I${inventoryStartRow},0)`]];
inventorySheet.getRange(`K${inventoryStartRow}:K${inventoryLastRow}`).fillDown();
inventorySheet.getRange(`L${inventoryStartRow}`).formulas = [[`=IF(G${inventoryStartRow}>0,G${inventoryStartRow}*J${inventoryStartRow},0)`]];
inventorySheet.getRange(`L${inventoryStartRow}:L${inventoryLastRow}`).fillDown();

const inventoryTable = inventorySheet.tables.add(
  `A9:L${inventoryLastRow}`,
  true,
  "InventarioSicar"
);
inventoryTable.style = "TableStyleMedium2";
inventoryTable.showBandedRows = true;
inventoryTable.showFilterButton = true;

inventorySheet.getRange("A9:L9").format = {
  fill: colors.navy,
  font: { name: fontName, size: 10, bold: true, color: colors.white },
  horizontalAlignment: "center",
  verticalAlignment: "center",
  wrapText: true,
  borders: { preset: "inside", style: "thin", color: colors.white },
};
inventorySheet.getRange(`F${inventoryStartRow}:G${inventoryLastRow}`).format.numberFormat = "#,##0.####";
inventorySheet.getRange(`B${inventoryStartRow}:C${inventoryLastRow}`).format.numberFormat = "@";
inventorySheet.getRange(`I${inventoryStartRow}:L${inventoryLastRow}`).format.numberFormat = '"$"#,##0.00';
inventorySheet.getRange("B5:F6").format.numberFormat = "#,##0";
inventorySheet.getRange("H5:J5").format.numberFormat = "#,##0";
inventorySheet.getRange("L5").format.numberFormat = '"$"#,##0.00';
inventorySheet.getRange("B6").format.numberFormat = '"$"#,##0.00';

inventorySheet.getRange(`F${inventoryStartRow}:F${inventoryLastRow}`).conditionalFormats.add(
  "cellIs",
  { operator: "lessThan", formula: 0, format: { fill: colors.paleRed, font: { bold: true, color: "#B42318" } } }
);
inventorySheet.getRange(`H${inventoryStartRow}:H${inventoryLastRow}`).conditionalFormats.add(
  "notContainsText",
  { text: "Sin ajuste", format: { fill: colors.paleOrange, font: { bold: true, color: "#8A4B08" } } }
);
inventorySheet.getRange(`I${inventoryStartRow}:J${inventoryLastRow}`).conditionalFormats.add(
  "cellIs",
  { operator: "equal", formula: 0, format: { fill: colors.paleRed, font: { bold: true, color: "#B42318" } } }
);

inventorySheet.getRange(`D${inventoryStartRow}:H${inventoryLastRow}`).format.wrapText = true;
inventorySheet.getRange(`A${inventoryStartRow}:L${inventoryLastRow}`).format.rowHeight = 24;

const widths = [16, 18, 18, 52, 24, 14, 15, 27, 20, 18, 18, 18];
widths.forEach((width, index) => {
  inventorySheet.getRangeByIndexes(0, index, inventoryLastRow, 1).format.columnWidth = width;
});
inventorySheet.getRange("1:1").format.rowHeight = 8;
inventorySheet.getRange("2:2").format.rowHeight = 24;
inventorySheet.getRange("5:6").format.rowHeight = 38;
inventorySheet.getRange("9:9").format.rowHeight = 32;
inventorySheet.freezePanes.freezeRows(9);
inventorySheet.freezePanes.freezeColumns(4);
inventorySheet.tabColor = colors.navy;

const catalogHeaders = [
  "ID SICAR",
  "Codigo",
  "Codigo alterno",
  "Producto",
  "Categoria",
  "Estatus",
  "Tipo",
  "Existencia SICAR",
  "Existencia ajustada",
  "Motivo de ajuste",
  "Ultimo precio compra por pieza",
  "Ultimo precio venta",
];

const catalogRows = source.catalog.map((row) => [
  row.art_id,
  row.clave,
  row.clave_alterna,
  row.descripcion,
  row.categoria,
  row.estatus,
  row.tipo,
  row.existencia_sicar,
  row.existencia_ajustada,
  row.motivo_ajuste,
  row.ultimo_precio_compra_pieza,
  row.precio_venta_actual,
]);
const catalogStartRow = 6;
const catalogLastRow = catalogStartRow + catalogRows.length - 1;

formatBase(catalogSheet, `A1:L${catalogLastRow}`);
styleTitle(
  catalogSheet,
  "Catalogo completo SICAR",
  `Fuente: MySQL SICAR (solo lectura). Incluye productos, servicios e inactivos. Corte: ${isoToMexicoDisplay(source.metadata.corte_sicar)}.`
);
catalogSheet.getRange("A5:L5").values = [catalogHeaders];
writeRowsInChunks(catalogSheet, catalogStartRow - 1, 0, catalogRows);
const catalogTable = catalogSheet.tables.add(
  `A5:L${catalogLastRow}`,
  true,
  "CatalogoSicar"
);
catalogTable.style = "TableStyleMedium2";
catalogTable.showBandedRows = true;
catalogTable.showFilterButton = true;
catalogSheet.getRange("A5:L5").format = {
  fill: colors.blue,
  font: { name: fontName, size: 10, bold: true, color: colors.white },
  horizontalAlignment: "center",
  verticalAlignment: "center",
  wrapText: true,
  borders: { preset: "inside", style: "thin", color: colors.white },
};
catalogSheet.getRange(`H${catalogStartRow}:I${catalogLastRow}`).format.numberFormat = "#,##0.####";
catalogSheet.getRange(`B${catalogStartRow}:C${catalogLastRow}`).format.numberFormat = "@";
catalogSheet.getRange(`K${catalogStartRow}:L${catalogLastRow}`).format.numberFormat = '"$"#,##0.00';
catalogSheet.getRange(`H${catalogStartRow}:H${catalogLastRow}`).conditionalFormats.add(
  "cellIs",
  { operator: "lessThan", formula: 0, format: { fill: colors.paleRed, font: { bold: true, color: "#B42318" } } }
);
catalogSheet.getRange(`J${catalogStartRow}:J${catalogLastRow}`).conditionalFormats.add(
  "notContainsText",
  { text: "Sin ajuste", format: { fill: colors.paleOrange, font: { bold: true, color: "#8A4B08" } } }
);
catalogSheet.getRange(`D${catalogStartRow}:J${catalogLastRow}`).format.wrapText = true;
catalogSheet.getRange(`A${catalogStartRow}:L${catalogLastRow}`).format.rowHeight = 24;
widths.forEach((width, index) => {
  catalogSheet.getRangeByIndexes(0, index, catalogLastRow, 1).format.columnWidth = width;
});
catalogSheet.getRange("1:1").format.rowHeight = 8;
catalogSheet.getRange("2:2").format.rowHeight = 24;
catalogSheet.getRange("5:5").format.rowHeight = 32;
catalogSheet.freezePanes.freezeRows(5);
catalogSheet.freezePanes.freezeColumns(4);
catalogSheet.tabColor = "#5B8DB8";

workbook.recalculate();

const inventoryCheck = await workbook.inspect({
  kind: "table",
  range: "Inventario!A1:L15",
  include: "values,formulas",
  tableMaxRows: 15,
  tableMaxCols: 12,
  maxChars: 12000,
});
const catalogCheck = await workbook.inspect({
  kind: "table",
  range: "Catalogo completo!A1:L12",
  include: "values,formulas",
  tableMaxRows: 12,
  tableMaxCols: 12,
  maxChars: 10000,
});
const formulaErrors = await workbook.inspect({
  kind: "match",
  searchTerm: "#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!|#SPILL!|#CALC!",
  options: { useRegex: true, maxResults: 300 },
  summary: "final formula error scan",
});

const inventoryPreview = await workbook.render({
  sheetName: "Inventario",
  range: "A1:L28",
  scale: 1.2,
  format: "png",
});
await fs.writeFile(previewInventoryPath, new Uint8Array(await inventoryPreview.arrayBuffer()));

const catalogPreview = await workbook.render({
  sheetName: "Catalogo completo",
  range: "A1:L24",
  scale: 1.2,
  format: "png",
});
await fs.writeFile(previewCatalogPath, new Uint8Array(await catalogPreview.arrayBuffer()));

await fs.mkdir(outputDir, { recursive: true });
const output = await SpreadsheetFile.exportXlsx(workbook);
await output.save(outputPath);

await fs.writeFile(
  checkPath,
  JSON.stringify(
    {
      outputPath,
      inventoryRows: inventoryRows.length,
      catalogRows: catalogRows.length,
      inventoryCheck: inventoryCheck.ndjson,
      catalogCheck: catalogCheck.ndjson,
      formulaErrors: formulaErrors.ndjson,
    },
    null,
    2
  ),
  "utf8"
);

console.log(
  JSON.stringify({
    outputPath,
    previewInventoryPath,
    previewCatalogPath,
    inventoryRows: inventoryRows.length,
    catalogRows: catalogRows.length,
    expectedMetrics: source.metrics,
    formulaErrors: formulaErrors.ndjson,
  })
);
