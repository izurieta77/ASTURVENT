import fs from "node:fs/promises";
import path from "node:path";
import { FileBlob, SpreadsheetFile, Workbook } from "@oai/artifact-tool";

const [inputPath, outputDir] = process.argv.slice(2);
if (!inputPath || !outputDir) throw new Error("Indica el XLSX fuente y el directorio privado de salida.");
const outputPath = `${outputDir}/INVENTARIO_SICAR_EXISTENCIAS_Y_UTILIDAD_2026-11-18.xlsx`;
const previewPath = path.join(outputDir, "preview_inventory_profit.png");
const checkPath = path.join(outputDir, "inventory_profit_check.json");
await fs.mkdir(outputDir, { recursive: true });

const input = await FileBlob.load(inputPath);
const inputWorkbook = await SpreadsheetFile.importXlsx(input);
const sourceSheet = inputWorkbook.worksheets.getItem("Inventario");
const [headersFromSource] = sourceSheet.getRange("F9:H9").values;
if (!String(headersFromSource[0]).startsWith("Existencia") ||
    !String(headersFromSource[1]).includes("precio compra") ||
    !String(headersFromSource[2]).includes("precio venta")) {
  throw new Error("Se requiere existencia, compra y venta en F:H.");
}
const lastSourceRow = sourceSheet.getUsedRange(true).address.split(":").at(-1).match(/\d+$/)[0];
const sourceRows = sourceSheet.getRange(`A10:H${lastSourceRow}`).values;
const positiveRows = sourceRows.filter((row) => Number(row[0]) > 0 && Number(row[5]) > 0);
if (!positiveRows.length) throw new Error("No hay productos con existencia positiva.");

const validProfitRows = positiveRows.filter(
  (row) => Number(row[6] || 0) > 0 && Number(row[7] || 0) > 0
);
const expectedProfitPesos = validProfitRows.reduce(
  (sum, row) =>
    sum + (Number(row[7]) - Number(row[6])) * Number(row[5]),
  0
);
const expectedAverageProfitPct =
  validProfitRows.reduce(
    (sum, row) => sum + (Number(row[7]) - Number(row[6])) / Number(row[7]),
    0
  ) / validProfitRows.length;

const workbook = Workbook.create();
const sheet = workbook.worksheets.add("Inventario");
sheet.showGridLines = false;

const colors = {
  navy: "#17324D",
  orange: "#E77817",
  white: "#FFFFFF",
  text: "#17212B",
  paleRed: "#FDE8E7",
  paleOrange: "#FCE8D5",
};
const fontName = "Arial";

sheet.getRange("A2").values = [["SUPER CHEAP - Inventario SICAR con utilidad"]];
sheet.getRange("A2").format.font = {
  name: fontName,
  size: 15,
  bold: true,
  color: colors.navy,
};
sheet.getRange("A3").values = [[
  "Corte: 18/11/2026 21:36. Utilidad % = (precio de venta - costo de compra) / precio de venta. Productos sin costo quedan fuera del calculo.",
]];
sheet.getRange("A3").format.font = {
  name: fontName,
  size: 10,
  italic: true,
  color: "#52606D",
};
sheet.getRange("A4:J4").format.borders = {
  bottom: { style: "thin", color: colors.orange },
};

const headers = [
  "ID SICAR",
  "Codigo",
  "Codigo alterno",
  "Producto",
  "Categoria",
  "Existencia SICAR",
  "Ultimo precio compra por pieza",
  "Ultimo precio venta",
  "Utilidad % sobre venta",
  "Utilidad pesos por existencia",
];

const startRow = 10;
const dataRows = positiveRows.map((row) => [...row, null, null]);
const lastDataRow = startRow + dataRows.length - 1;
const totalRow = lastDataRow + 1;

sheet.getRange("A9:J9").values = [headers];
for (let offset = 0; offset < dataRows.length; offset += 500) {
  const chunk = dataRows.slice(offset, offset + 500);
  sheet.getRangeByIndexes(startRow - 1 + offset, 0, chunk.length, 10).values = chunk;
}

sheet.getRange(`I${startRow}`).formulas = [[
  `=IF(OR(G${startRow}<=0,H${startRow}<=0),\"\",(H${startRow}-G${startRow})/H${startRow})`,
]];
sheet.getRange(`I${startRow}:I${lastDataRow}`).fillDown();
sheet.getRange(`J${startRow}`).formulas = [[
  `=IF(OR(G${startRow}<=0,H${startRow}<=0),\"\",(H${startRow}-G${startRow})*F${startRow})`,
]];
sheet.getRange(`J${startRow}:J${lastDataRow}`).fillDown();

const table = sheet.tables.add(`A9:J${lastDataRow}`, true, "InventarioUtilidad");
table.style = "TableStyleMedium2";
table.showBandedRows = true;
table.showFilterButton = true;

sheet.getRange("A9:J9").format = {
  fill: colors.navy,
  font: { name: fontName, size: 10, bold: true, color: colors.white },
  horizontalAlignment: "center",
  verticalAlignment: "center",
  wrapText: true,
  borders: { preset: "inside", style: "thin", color: colors.white },
};
sheet.getRange(`A${startRow}:J${lastDataRow}`).format.font = {
  name: fontName,
  size: 10,
  color: colors.text,
};
sheet.getRange(`A${startRow}:J${lastDataRow}`).format.verticalAlignment = "center";
sheet.getRange(`A${startRow}:J${lastDataRow}`).format.rowHeight = 30;
sheet.getRange(`D${startRow}:D${lastDataRow}`).format.wrapText = true;
sheet.getRange(`B${startRow}:C${lastDataRow}`).format.numberFormat = "@";
sheet.getRange(`F${startRow}:F${lastDataRow}`).format.numberFormat = "#,##0.####";
sheet.getRange(`G${startRow}:H${lastDataRow}`).format.numberFormat = '"$"#,##0.00';
sheet.getRange(`I${startRow}:I${lastDataRow}`).format.numberFormat = "0.00%";
sheet.getRange(`J${startRow}:J${lastDataRow}`).format.numberFormat = '"$"#,##0.00';

sheet.getRange(`G${startRow}:G${lastDataRow}`).conditionalFormats.add(
  "cellIs",
  {
    operator: "equal",
    formula: 0,
    format: { fill: colors.paleOrange, font: { bold: true, color: "#8A4B08" } },
  }
);
sheet.getRange(`I${startRow}:J${lastDataRow}`).conditionalFormats.add(
  "cellIs",
  {
    operator: "lessThan",
    formula: 0,
    format: { fill: colors.paleRed, font: { bold: true, color: "#B42318" } },
  }
);

sheet.getRange(`H${totalRow}`).values = [["PROMEDIO % / TOTAL $"]];
sheet.getRange(`I${totalRow}`).formulas = [[`=AVERAGE(I${startRow}:I${lastDataRow})`]];
sheet.getRange(`J${totalRow}`).formulas = [[`=SUM(J${startRow}:J${lastDataRow})`]];
sheet.getRange(`H${totalRow}:J${totalRow}`).format = {
  fill: colors.orange,
  font: { name: fontName, size: 11, bold: true, color: colors.white },
  borders: { preset: "outside", style: "medium", color: colors.orange },
  verticalAlignment: "center",
};
sheet.getRange(`H${totalRow}`).format.horizontalAlignment = "right";
sheet.getRange(`I${totalRow}`).format.numberFormat = "0.00%";
sheet.getRange(`J${totalRow}`).format.numberFormat = '"$"#,##0.00';
sheet.getRange(`${totalRow}:${totalRow}`).format.rowHeight = 30;

const widths = [16, 18, 18, 52, 24, 16, 21, 22, 18, 22];
widths.forEach((width, index) => {
  sheet.getRangeByIndexes(0, index, totalRow, 1).format.columnWidth = width;
});
sheet.getRange("1:1").format.rowHeight = 8;
sheet.getRange("2:2").format.rowHeight = 24;
sheet.getRange("9:9").format.rowHeight = 34;
sheet.freezePanes.freezeRows(9);
sheet.freezePanes.freezeColumns(4);
sheet.tabColor = colors.navy;

workbook.recalculate();

const topCheck = await workbook.inspect({
  kind: "table",
  range: "Inventario!A1:J16",
  include: "values,formulas",
  tableMaxRows: 16,
  tableMaxCols: 10,
  maxChars: 12000,
});
const totalCheck = await workbook.inspect({
  kind: "table",
  range: `Inventario!H${totalRow}:J${totalRow}`,
  include: "values,formulas",
  tableMaxRows: 2,
  tableMaxCols: 3,
  maxChars: 4000,
});
const formulaErrors = await workbook.inspect({
  kind: "match",
  searchTerm: "#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!|#SPILL!|#CALC!",
  options: { useRegex: true, maxResults: 300 },
  summary: "final formula error scan",
});

const preview = await workbook.render({
  sheetName: "Inventario",
  range: "A1:J28",
  scale: 1.2,
  format: "png",
});
await fs.writeFile(previewPath, new Uint8Array(await preview.arrayBuffer()));

await fs.mkdir(outputDir, { recursive: true });
const output = await SpreadsheetFile.exportXlsx(workbook);
await output.save(outputPath);

await fs.writeFile(
  checkPath,
  JSON.stringify(
    {
      outputPath,
      positiveRows: positiveRows.length,
      validProfitRows: validProfitRows.length,
      missingCostRows: positiveRows.length - validProfitRows.length,
      expectedProfitPesos,
      expectedAverageProfitPct,
      totalRow,
      topCheck: topCheck.ndjson,
      totalCheck: totalCheck.ndjson,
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
    previewPath,
    positiveRows: positiveRows.length,
    validProfitRows: validProfitRows.length,
    missingCostRows: positiveRows.length - validProfitRows.length,
    expectedProfitPesos,
    expectedAverageProfitPct,
    totalRow,
    formulaErrors: formulaErrors.ndjson,
  })
);
