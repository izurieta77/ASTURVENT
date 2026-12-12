import fs from "node:fs/promises";
import path from "node:path";
import { FileBlob, SpreadsheetFile } from "@oai/artifact-tool";

const [inputPath, outputDir] = process.argv.slice(2);
if (!inputPath || !outputDir) throw new Error("Indica el XLSX fuente y el directorio privado de salida.");
const previewPath = path.join(outputDir, "preview_source_inventory.png");
await fs.mkdir(outputDir, { recursive: true });

const input = await FileBlob.load(inputPath);
const workbook = await SpreadsheetFile.importXlsx(input);
const overview = await workbook.inspect({
  kind: "workbook,sheet,table",
  maxChars: 8000,
  tableMaxRows: 8,
  tableMaxCols: 12,
});
const inventory = await workbook.inspect({
  kind: "table",
  range: "Inventario!A1:L20",
  include: "values,formulas",
  tableMaxRows: 20,
  tableMaxCols: 12,
  maxChars: 16000,
});
const preview = await workbook.render({
  sheetName: "Inventario",
  range: "A1:L28",
  scale: 1.2,
  format: "png",
});
await fs.writeFile(previewPath, new Uint8Array(await preview.arrayBuffer()));
console.log(JSON.stringify({ previewPath, overview: overview.ndjson, inventory: inventory.ndjson }));
