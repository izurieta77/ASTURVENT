import fs from "node:fs/promises";
import path from "node:path";
import { FileBlob, SpreadsheetFile, Workbook } from "@oai/artifact-tool";

const ROOT = "C:/Users/Lenovo/Documents/Codex/2026-06-04/tengo-otro-proyecto-neceitonque-lo-revises";
const THREAD = "019e94c7-a5ef-74e3-a84d-030c0b222c82";
const OUTPUT_DIR = path.join(ROOT, "outputs", THREAD);
const WORK_DIR = path.join(ROOT, "work", "inventory-reconciliation");
const PREVIEW_DIR = path.join(WORK_DIR, "previews");
const OUTPUT_PATH = path.join(OUTPUT_DIR, "SUPER_CHEAP_conciliacion_inventario_23_oct_2026.xlsx");
const SICAR_PDF_DATA = path.join(WORK_DIR, "sicar_2026-10-28.json");

const FILE_A = "C:/Users/Lenovo/.codex/codex-remote-attachments/019e94c7-a5ef-74e3-a84d-030c0b222c82/9DF04B9F-A012-412C-A59D-DBFF32FDB723/1-INVENTARIO.xlsx";
const FILE_B = "C:/Users/Lenovo/.codex/codex-remote-attachments/019e94c7-a5ef-74e3-a84d-030c0b222c82/9DF04B9F-A012-412C-A59D-DBFF32FDB723/2-inventari-23-10-26.xlsx";
const UTILIDAD = "C:/Users/Lenovo/Documents/descargas1/antiguo/Utilidad.xlsx";

const API_BASE = "https://supercheapp.netlify.app/.netlify/functions";
const PIN = process.env.SC_PIN;
const FONT = "Arial";
const COLORS = {
  navy: "#17324D",
  blue: "#2F6B8A",
  orange: "#E57A2D",
  teal: "#2A7F7F",
  green: "#2F855A",
  red: "#B42318",
  amber: "#B7791F",
  lightBlue: "#EAF2F8",
  lightOrange: "#FDF0E6",
  lightGreen: "#EAF6EF",
  lightRed: "#FDECEC",
  lightAmber: "#FFF4D6",
  gray100: "#F6F7F9",
  gray200: "#E3E7EC",
  gray500: "#667085",
  gray900: "#1D2939",
  white: "#FFFFFF",
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url, options = {}, attempts = 4) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(url, options);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      }
      return await response.json();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await sleep(1000 * attempt);
    }
  }
  throw lastError;
}

function asNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(String(value).replace(/[^0-9.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeName(value) {
  let text = String(value ?? "").toUpperCase().trim();
  const mojibake = new Map([
    ["PI�A", "PINA"], ["LIM�N", "LIMON"], ["VI�A", "VINA"],
    ["PE�AFIEL", "PENAFIEL"], ["NI�A", "NINA"], ["NI�O", "NINO"],
    ["ESPA�OL", "ESPANOL"], ["MARACUY�", "MARACUYA"], ["F�SICO", "FISICO"],
    ["M�A", "MIA"], ["JUM�X", "JUMEX"], ["CL�SICO", "CLASICO"],
    ["PATR�N", "PATRON"], ["A�OS", "ANOS"], ["DISE�OS", "DISENOS"],
    ["SE�ORIAL", "SENORIAL"], ["N�CTAR", "NECTAR"], ["AZ�CAR", "AZUCAR"],
    ["YOGHURT", "YOGURT"], ["JUMEZ", "JUMEX"], ["DURANO", "DURAZNO"],
    ["EXTENCION", "EXTENSION"], ["JOHSON", "JOHNSON"], ["CACAGUATE", "CACAHUATE"],
    ["ORIGUINAL", "ORIGINAL"], ["PRNGLES", "PRINGLES"], ["ZENZAO", "SENZAO"],
    ["PEPEPERONI", "PEPERONI"], ["AVELLANAS", "AVELLANA"],
  ]);
  for (const [from, to] of mojibake) text = text.replaceAll(from, to);
  text = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  text = text.replace(/�/g, "");
  text = text
    .replace(/\bGRAMOS?\b|\bGRS?\b/g, "G")
    .replace(/\bMILILITROS?\b/g, "ML")
    .replace(/\bLITROS?\b|\bLTS?\b/g, "L")
    .replace(/\bPIEZAS?\b|\bPZAS?\b|\bPZS?\b/g, "PZ")
    .replace(/\bPOR PZ\b/g, "")
    .replace(/\bS AZUCAR\b/g, "SIN AZUCAR")
    .replace(/\bC AZUCAR\b/g, "CON AZUCAR")
    .replace(/(?<=\d)\s+(?=(?:ML|G|KG|L|PZ)\b)/g, "")
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text;
}

function significantTokens(name) {
  const stop = new Set(["DE", "DEL", "LA", "EL", "LOS", "LAS", "CON", "SIN", "Y", "PARA", "SABOR", "PZ"]);
  return new Set(normalizeName(name).split(" ").filter((token) => token.length >= 3 && !stop.has(token)));
}

function unitNumbers(name) {
  return new Set(normalizeName(name).match(/\b\d+(?:\.\d+)?(?:ML|G|KG|L)\b/g) ?? []);
}

function allNumberTokens(name) {
  return new Set(normalizeName(name).match(/\b\d+(?:\.\d+)?[A-Z]*\b/g) ?? []);
}

function numbersCompatible(a, b) {
  const left = unitNumbers(a);
  const right = unitNumbers(b);
  if (left.size === 0 || right.size === 0) return true;
  return [...left].some((value) => right.has(value));
}

function numbersSafeForAuto(inputName, candidateName) {
  const input = allNumberTokens(inputName);
  const candidate = allNumberTokens(candidateName);
  if (candidate.size === 0) return true;
  if (input.size === 0) return false;
  return [...candidate].every((value) => input.has(value));
}

function sequenceRatio(a, b) {
  const left = String(a);
  const right = String(b);
  const rows = left.length + 1;
  const cols = right.length + 1;
  const matrix = Array.from({ length: rows }, () => new Uint16Array(cols));
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      matrix[i][j] = left[i - 1] === right[j - 1]
        ? matrix[i - 1][j - 1] + 1
        : Math.max(matrix[i - 1][j], matrix[i][j - 1]);
    }
  }
  const lcs = matrix[rows - 1][cols - 1];
  return left.length + right.length === 0 ? 100 : (200 * lcs) / (left.length + right.length);
}

function tokenSortRatio(a, b) {
  const left = normalizeName(a).split(" ").sort().join(" ");
  const right = normalizeName(b).split(" ").sort().join(" ");
  return sequenceRatio(left, right);
}

function tokenSetRatio(a, b) {
  const left = new Set(normalizeName(a).split(" "));
  const right = new Set(normalizeName(b).split(" "));
  const intersection = [...left].filter((token) => right.has(token));
  if (intersection.length === 0) return 0;
  const onlyLeft = [...left].filter((token) => !right.has(token));
  const onlyRight = [...right].filter((token) => !left.has(token));
  const common = intersection.sort().join(" ");
  const commonLeft = [...intersection, ...onlyLeft].sort().join(" ");
  const commonRight = [...intersection, ...onlyRight].sort().join(" ");
  return Math.max(
    sequenceRatio(common, commonLeft),
    sequenceRatio(common, commonRight),
    sequenceRatio(commonLeft, commonRight),
  );
}

function fuzzyScore(a, b) {
  return Math.max(
    sequenceRatio(normalizeName(a), normalizeName(b)),
    tokenSortRatio(a, b),
    tokenSetRatio(a, b),
  );
}

function parseDate(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function displayKey(value) {
  const text = value === null || value === undefined ? "" : String(value).trim();
  return /^\d{10,}$/.test(text) ? `SKU ${text}` : text;
}

function exchangeClassification(name) {
  const normalized = normalizeName(name);
  const rules = [
    ["Cambio proveedor - yogurt/lácteo", /\b(YOGURT|YOPLAIT|OIKOS|DANONE|ACTIVIA|VITALINEA|GRIEGO)\b/],
    ["Cambio proveedor - papas/botanas", /\b(PAPA|PAPAS|SABRITA|SABRITAS|DORITO|DORITOS|RUFFLE|RUFFLES|CHEETO|CHEETOS|TOSTITO|TOSTITOS|FRITO|FRITOS|RANCHERITO|RANCHERITOS|TAKI|TAKIS|BARCEL|CHIP|CHIPS|PRINGLE|PRINGLES|PAKETAXO|CHURRUMAI|KURUMAY|DINAMITA|BOLZAZA|TOTIS)\b/],
    ["Cambio proveedor - refresco/bebida", /\b(COCA|PEPSI|FANTA|SPRITE|FRESCA|SIDRAL|MUNDET|MANZANITA|7UP|MIRINDA|SQUIRT|DR PEPPER|CANADA DRY|JARRITO|JARRITOS|AMEYAL|CIEL|TOPO CHICO|DEL VALLE|FUZE|JUMEX|BOING|RED COLA|SENZAO|POWERADE|YOLI|PENAFIEL|CRUSH|BARRILITOS|BIG COLA|TONICOL|MONSTER|RED BULL|VIVE 100|GATORADE|ELECTROLIT)\b/],
    ["Cambio proveedor probable - pan", /\b(BIMBO|BIMBURGER|TIA ROSA|MARINELA|WONDER|PAN BLANCO|PAN INTEGRAL)\b/],
    ["Cambio proveedor probable - helado", /\b(HOLANDA|MAGNUM|CORNETTO|MORDISKO|SOLERO|HELADO)\b/],
  ];
  for (const [label, regex] of rules) {
    if (regex.test(normalized)) return label;
  }
  return "";
}

async function importWorkbook(filePath) {
  return SpreadsheetFile.importXlsx(await FileBlob.load(filePath));
}

function rangeValues(workbook, sheetName) {
  const sheet = workbook.worksheets.getItem(sheetName);
  return sheet.getUsedRange(true).values;
}

function collectInventoryRows(valuesA1, valuesA2, valuesB) {
  const rows = [];
  for (let index = 1; index < valuesA1.length; index += 1) {
    const [product, system, shortage] = valuesA1[index];
    if (!product || asNumber(shortage) === null) continue;
    rows.push({
      cut: "Corte A (23-26 oct)", file: "1-INVENTARIO.xlsx", sourceRow: index + 1,
      type: "Faltante", product: String(product), system: asNumber(system), physical: null,
      quantity: asNumber(shortage),
    });
  }
  for (let index = 1; index < valuesA2.length; index += 1) {
    const [product, system, physical] = valuesA2[index];
    if (!product || asNumber(system) === null || asNumber(physical) === null) continue;
    rows.push({
      cut: "Corte A (23-26 oct)", file: "1-INVENTARIO.xlsx", sourceRow: index + 1,
      type: "Sobrante", product: String(product), system: asNumber(system), physical: asNumber(physical),
      quantity: asNumber(physical) - asNumber(system),
    });
  }
  for (let index = 2; index < valuesB.length; index += 1) {
    const row = valuesB[index];
    const shortageProduct = row[0];
    const shortage = asNumber(row[2]);
    if (shortageProduct && shortage !== null) {
      rows.push({
        cut: "Corte B (23 oct)", file: "2-inventari-23-10-26.xlsx", sourceRow: index + 1,
        type: "Faltante", product: String(shortageProduct), system: asNumber(row[1]), physical: null,
        quantity: shortage,
      });
    }
    const surplusProduct = row[3];
    const system = asNumber(row[4]);
    const physical = asNumber(row[5]);
    if (surplusProduct && system !== null && physical !== null) {
      rows.push({
        cut: "Corte B (23 oct)", file: "2-inventari-23-10-26.xlsx", sourceRow: index + 1,
        type: "Sobrante", product: String(surplusProduct), system, physical,
        quantity: physical - system,
      });
    }
  }
  return rows;
}

function buildCostCatalog(planProducts, utilidadValues, currentProducts) {
  const entries = [];
  for (const product of currentProducts ?? []) {
    if (!product.description) continue;
    entries.push({
      product: String(product.description),
      normalized: normalizeName(product.description),
      key: displayKey(product.key),
      cost: asNumber(product.cost),
      sale: asNumber(product.sale),
      existence: asNumber(product.existence),
      costDate: new Date(2026, 9, 28),
      source: "SICAR PDF 28-oct",
      sourceDetail: "Reporte de utilidad 28-oct-2026 20:39:55",
      sourceConfidence: "alta",
      category: "",
      page: asNumber(product.page),
    });
  }
  for (const product of planProducts ?? []) {
    if (!product.producto) continue;
    entries.push({
      product: String(product.producto),
      normalized: normalizeName(product.producto),
      key: displayKey(product.clave),
      cost: asNumber(product.costo_unitario),
      sale: asNumber(product.precio_promedio),
      existence: null,
      costDate: parseDate(product.costo_fecha),
      source: "App / SICAR",
      sourceDetail: product.costo_proveedor || product.costo_origen || "",
      sourceConfidence: product.costo_confianza || "",
      category: product.categoria || "",
      page: null,
    });
  }
  for (let index = 5; index < utilidadValues.length; index += 1) {
    const row = utilidadValues[index];
    if (!row[1]) continue;
    const cost = asNumber(row[5]);
    const sale = asNumber(row[4]);
    if (cost === null && sale === null) continue;
    if (/^\s*\/\s*\d+\s*$/.test(String(row[1])) || /^P[ÁA]GINA\b/i.test(String(row[0] ?? ""))) continue;
    entries.push({
      product: String(row[1]),
      normalized: normalizeName(row[1]),
      key: displayKey(row[0]),
      cost,
      sale,
      existence: null,
      costDate: new Date(2026, 8, 14),
      source: "Reporte Utilidad SICAR",
      sourceDetail: "Precios de compra promedio al 14-sep-2026",
      sourceConfidence: "media",
      category: "",
      page: null,
    });
  }
  return entries.filter((entry) => entry.normalized);
}

function candidateRank(entry) {
  const hasCost = entry.cost !== null && entry.cost > 0 ? 1 : 0;
  const sourcePriority = entry.source === "SICAR PDF 28-oct" ? 2 : entry.source === "App / SICAR" ? 1 : 0;
  const date = entry.costDate instanceof Date ? entry.costDate.getTime() : 0;
  return [hasCost, sourcePriority, date];
}

function compareRank(left, right) {
  const a = candidateRank(left);
  const b = candidateRank(right);
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return b[index] - a[index];
  }
  return 0;
}

function prepareMatching(catalog) {
  const byName = new Map();
  for (const entry of catalog) {
    if (!byName.has(entry.normalized)) byName.set(entry.normalized, []);
    byName.get(entry.normalized).push(entry);
  }
  for (const entries of byName.values()) entries.sort(compareRank);

  const unique = [...byName.entries()].map(([normalized, entries]) => ({
    normalized,
    entry: entries[0],
    entries,
    tokens: significantTokens(normalized),
  }));
  const tokenIndex = new Map();
  unique.forEach((candidate, index) => {
    for (const token of candidate.tokens) {
      if (!tokenIndex.has(token)) tokenIndex.set(token, new Set());
      tokenIndex.get(token).add(index);
    }
  });
  return { byName, unique, tokenIndex };
}

function findMatches(product, matching) {
  const normalized = normalizeName(product);
  const exact = matching.byName.get(normalized);
  if (exact?.length) {
    return {
      accepted: exact[0], method: "Exacto normalizado", confidence: "alta", score: 100,
      suggestions: exact.slice(0, 3).map((entry) => ({ entry, score: 100 })),
    };
  }

  const productTokens = significantTokens(normalized);
  const candidateIndexes = new Set();
  for (const token of productTokens) {
    for (const index of matching.tokenIndex.get(token) ?? []) candidateIndexes.add(index);
  }
  const pool = candidateIndexes.size ? [...candidateIndexes] : matching.unique.map((_, index) => index);
  const scored = [];
  for (const index of pool) {
    const candidate = matching.unique[index];
    if (!numbersCompatible(normalized, candidate.normalized)) continue;
    const shared = [...productTokens].filter((token) => candidate.tokens.has(token)).length;
    const score = fuzzyScore(normalized, candidate.normalized);
    scored.push({ entry: candidate.entry, score, shared });
  }
  scored.sort((left, right) => right.score - left.score || compareRank(left.entry, right.entry));
  const top = scored.slice(0, 3);
  if (!top.length) return { accepted: null, method: "Sin coincidencia", confidence: "sin costo", score: 0, suggestions: [] };

  const first = top[0];
  const secondScore = top[1]?.score ?? 0;
  const gap = first.score - secondScore;
  const hasCost = first.entry.cost !== null && first.entry.cost > 0;
  const safeNumbers = numbersSafeForAuto(normalized, first.entry.normalized);
  const strong = first.score >= 97 && gap >= 4 && first.shared >= 1 && safeNumbers;
  const controlled = first.score >= 94 && gap >= 10 && first.shared >= 2 && safeNumbers;
  if (hasCost && (strong || controlled)) {
    return {
      accepted: first.entry,
      method: "Coincidencia controlada",
      confidence: first.score >= 98 ? "alta" : "media",
      score: first.score,
      suggestions: top,
    };
  }
  return {
    accepted: null,
    method: "Revisión manual",
    confidence: "pendiente",
    score: first.score,
    suggestions: top,
  };
}

function applyMatching(rows, matching, currentMatching) {
  return rows.map((row) => {
    const family = exchangeClassification(row.product);
    const match = findMatches(row.product, matching);
    const accepted = match.accepted;
    const currentEntry = findMatches(row.product, currentMatching).accepted;
    const excludeFromLoss = row.type === "Sobrante" || Boolean(family);
    const include = excludeFromLoss ? "NO" : "SI";
    const reason = row.type === "Sobrante"
      ? "El sobrante no es pérdida"
      : family || "Sin regla de cambio con proveedor";
    const state = row.type === "Sobrante"
      ? "Sobrante para conciliación"
      : family
        ? "Excluido por cambio con proveedor"
        : accepted?.cost
          ? "Valuado"
          : "Pendiente costo";
    return {
      ...row,
      family,
      include,
      reason,
      matchedProduct: accepted?.product ?? "",
      key: accepted?.key ?? "",
      cost: accepted?.cost ?? null,
      sale: accepted?.sale ?? null,
      costDate: accepted?.costDate ?? null,
      costSource: accepted?.source ?? "",
      method: match.method,
      confidence: match.confidence,
      currentExistence: currentEntry?.existence ?? null,
      currentExistenceSource: currentEntry ? "SICAR PDF 28-oct 20:39" : "",
      score: match.score,
      state,
      suggestions: match.suggestions,
    };
  });
}

function styleTitle(sheet, title, subtitle, endColumn) {
  sheet.showGridLines = false;
  sheet.getRange(`A2:${endColumn}2`).format.borders = { bottom: { style: "medium", color: COLORS.orange } };
  sheet.getRange("A2").values = [[title]];
  sheet.getRange("A2").format.font = { name: FONT, size: 15, bold: true, color: COLORS.navy };
  sheet.getRange("A3").values = [[subtitle]];
  sheet.getRange(`A3:${endColumn}3`).format.font = { name: FONT, size: 10, italic: true, color: COLORS.gray500 };
}

function applyTableHeader(range) {
  range.format = {
    fill: COLORS.navy,
    font: { name: FONT, size: 10, bold: true, color: COLORS.white },
    verticalAlignment: "center",
    horizontalAlignment: "center",
    wrapText: true,
    borders: { bottom: { style: "thin", color: COLORS.white } },
  };
}

function setWidths(sheet, widths) {
  widths.forEach(([column, width]) => {
    sheet.getRange(`${column}:${column}`).format.columnWidth = width;
  });
}

async function main() {
  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  await fs.mkdir(PREVIEW_DIR, { recursive: true });

  const [sourceA, sourceB, utilidadBook] = await Promise.all([
    importWorkbook(FILE_A), importWorkbook(FILE_B), importWorkbook(UTILIDAD),
  ]);
  const rows = collectInventoryRows(
    rangeValues(sourceA, "FALTANTES"),
    rangeValues(sourceA, "EN FISICO"),
    rangeValues(sourceB, "Hoja1"),
  );
  const utilidadValues = rangeValues(utilidadBook, "PaqueteArts");
  const sicarPdfData = JSON.parse(await fs.readFile(SICAR_PDF_DATA, "utf8"));
  const currentProducts = sicarPdfData.price_report?.rows ?? [];
  const currentInventoryRows = sicarPdfData.inventory_report?.rows ?? [];
  const pdfValidation = sicarPdfData.validation ?? {};

  const auth = await fetchJson(`${API_BASE}/auth`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pin: PIN }),
  });
  if (!auth?.token) throw new Error("La autenticación de la app no devolvió token.");
  const plan = await fetchJson(`${API_BASE}/sc-data?action=plan_compras_semanal&limite=3000`, {
    headers: { authorization: `Bearer ${auth.token}` },
  });
  const liveSummary = await fetchJson(`${API_BASE}/sc-data?action=resumen&desde=2026-10-28&hasta=2026-10-28`, {
    headers: { authorization: `Bearer ${auth.token}` },
  });
  const inventorySummary = await fetchJson(`${API_BASE}/sc-data?action=resumen_inventario_sicar&desde=2026-10-27&hasta=2026-10-28`, {
    headers: { authorization: `Bearer ${auth.token}` },
  });

  const catalog = buildCostCatalog(plan.productos, utilidadValues, currentProducts);
  const matching = prepareMatching(catalog);
  const currentMatching = prepareMatching(catalog.filter((entry) => entry.source === "SICAR PDF 28-oct"));
  const reconciled = applyMatching(rows, matching, currentMatching);

  const workbook = Workbook.create();
  const summary = workbook.worksheets.add("Resumen");
  const detail = workbook.worksheets.add("Conciliación");
  const pending = workbook.worksheets.add("Pendientes costo");
  const costs = workbook.worksheets.add("Catálogo costos");
  const method = workbook.worksheets.add("Metodología");
  const currentInventory = workbook.worksheets.add("Inventario 28-oct");
  summary.tabColor = COLORS.navy;
  detail.tabColor = COLORS.blue;
  pending.tabColor = COLORS.orange;
  method.tabColor = COLORS.gray500;
  currentInventory.tabColor = COLORS.teal;

  // Resumen
  styleTitle(summary, "Conciliación de inventario SUPER CHEAP", "Conteo físico iniciado el 23-oct; valuado con costos y existencias SICAR del 28-oct-2026.", "H");
  summary.getRange("A5:D5").values = [["Indicador", "Resultado", "Unidad", "Lectura"]];
  applyTableHeader(summary.getRange("A5:D5"));
  const detailStart = 5;
  const detailEnd = detailStart + reconciled.length - 1;
  const formulaRange = (column) => `'Conciliación'!$${column}$${detailStart}:$${column}$${detailEnd}`;
  const metrics = [
    ["Renglones faltantes", `=COUNTIFS(${formulaRange("D")},"Faltante")`, "renglones", "Todos los faltantes recibidos"],
    ["Piezas faltantes", `=SUMIFS(${formulaRange("H")},${formulaRange("D")},"Faltante")`, "piezas", "Antes de exclusiones"],
    ["Renglones excluidos por cambio", `=COUNTIFS(${formulaRange("D")},"Faltante",${formulaRange("J")},"NO")`, "renglones", "No se cargan como pérdida"],
    ["Piezas excluidas por cambio", `=SUMIFS(${formulaRange("H")},${formulaRange("D")},"Faltante",${formulaRange("J")},"NO")`, "piezas", "Proveedor retiró o sustituyó producto"],
    ["Renglones incluidos", `=COUNTIFS(${formulaRange("D")},"Faltante",${formulaRange("J")},"SI")`, "renglones", "Sujetos a valuación"],
    ["Piezas incluidas", `=SUMIFS(${formulaRange("H")},${formulaRange("D")},"Faltante",${formulaRange("J")},"SI")`, "piezas", "Faltante preliminar"],
    ["Renglones incluidos con costo", `=COUNTIFS(${formulaRange("D")},"Faltante",${formulaRange("J")},"SI",${formulaRange("N")},">0")`, "renglones", "Costo aceptado con reglas de coincidencia"],
    ["Cobertura de costo", "=IF(B10=0,\"n.a.\",B12/B10)", "", "Proporción de renglones incluidos con costo"],
    ["Pérdida provisional a costo", `=SUM(${formulaRange("U")})`, "MXN", "No incluye artículos sin costo ni cambios de proveedor"],
    ["Valor de venta de faltantes incluidos", `=SUMIFS(${formulaRange("V")},${formulaRange("D")},"Faltante",${formulaRange("J")},"SI")`, "MXN", "Referencia comercial, no pérdida contable"],
    ["Renglones sobrantes", `=COUNTIFS(${formulaRange("D")},"Sobrante")`, "renglones", "Requieren ajuste de inventario"],
    ["Piezas sobrantes", `=SUMIFS(${formulaRange("H")},${formulaRange("D")},"Sobrante")`, "piezas", "Cantidad física sobre SICAR"],
    ["Valor de sobrantes con costo", `=SUMIFS(${formulaRange("T")},${formulaRange("D")},"Sobrante")`, "MXN", "No se compensa automáticamente contra faltantes"],
  ];
  summary.getRange(`A6:D${5 + metrics.length}`).values = metrics.map(([label, , unit, reading]) => [label, null, unit, reading]);
  summary.getRange(`B6:B${5 + metrics.length}`).formulas = metrics.map(([, formula]) => [formula]);
  summary.getRange(`A6:D${5 + metrics.length}`).format.font = { name: FONT, size: 10, color: COLORS.gray900 };
  summary.getRange(`A6:A${5 + metrics.length}`).format.font = { name: FONT, size: 10, bold: true, color: COLORS.gray900 };
  summary.getRange("B6:B12").format.numberFormat = "#,##0";
  summary.getRange("B13").format.numberFormat = "0.0%";
  summary.getRange("B14:B15").format.numberFormat = '"$"#,##0.00';
  summary.getRange("B16:B17").format.numberFormat = "#,##0";
  summary.getRange("B18").format.numberFormat = '"$"#,##0.00';
  summary.getRange(`A6:D${5 + metrics.length}`).format.borders = { bottom: { style: "thin", color: COLORS.gray200 } };

  summary.getRange("F5:H5").values = [["Control", "Estado", "Evidencia"]];
  applyTableHeader(summary.getRange("F5:H5"));
  const liveSales = asNumber(liveSummary?.kpis?.ventas) ?? 0;
  const movementCount = asNumber(inventorySummary?.resumen?.movimientos) ?? 0;
  summary.getRange("F6:H11").values = [
    ["Ventas de la app", "Al día", `API verificada el 28-oct-2026: $${liveSales.toFixed(2)}`],
    ["Movimientos positivos SICAR", "Al día", `${movementCount} movimientos entre 27 y 28-oct-2026`],
    ["Existencia principal", "Disponible", `${pdfValidation.price_rows ?? 1383} artículos / ${(pdfValidation.price_existence ?? 11305).toLocaleString("es-MX")} piezas a las 20:39:55`],
    ["Control previo", "Disponible", `${pdfValidation.inventory_rows ?? 1384} artículos / ${(pdfValidation.inventory_existence ?? 11318).toLocaleString("es-MX")} piezas a las 20:26:32`],
    ["Diferencia temporal", `${(pdfValidation.existence_delta_later_report ?? -13).toLocaleString("es-MX")} piezas`, "Inferencia: ventas o ajustes realizados durante los 13 minutos entre reportes"],
    ["Costos", "Actualizados", "Compra y venta SICAR al 28-oct-2026 20:39:55"],
  ];
  summary.getRange("F6:H11").format.font = { name: FONT, size: 10, color: COLORS.gray900 };
  summary.getRange("F6:H11").format.borders = { bottom: { style: "thin", color: COLORS.gray200 } };
  summary.getRange("G8:G9").format = { fill: COLORS.lightGreen, font: { name: FONT, size: 10, bold: true, color: COLORS.green } };
  summary.getRange("G10").format = { fill: COLORS.lightAmber, font: { name: FONT, size: 10, bold: true, color: COLORS.amber } };
  summary.getRange("G11").format = { fill: COLORS.lightBlue, font: { name: FONT, size: 10, bold: true, color: COLORS.blue } };

  summary.getRange("F12:H12").values = [["Corte", "Faltantes", "Sobrantes"]];
  applyTableHeader(summary.getRange("F12:H12"));
  summary.getRange("F13:F14").values = [["Corte A (23-26 oct)"], ["Corte B (23 oct)"]];
  summary.getRange("G13:H14").formulas = [
    [`=COUNTIFS(${formulaRange("A")},F13,${formulaRange("D")},"Faltante")`, `=COUNTIFS(${formulaRange("A")},F13,${formulaRange("D")},"Sobrante")`],
    [`=COUNTIFS(${formulaRange("A")},F14,${formulaRange("D")},"Faltante")`, `=COUNTIFS(${formulaRange("A")},F14,${formulaRange("D")},"Sobrante")`],
  ];
  summary.getRange("F13:H14").format.font = { name: FONT, size: 10, color: COLORS.gray900 };
  summary.getRange("F13:H14").format.borders = { bottom: { style: "thin", color: COLORS.gray200 } };
  summary.getRange("F17:H17").values = [["Regla", "Aplicación", "Resultado"]];
  applyTableHeader(summary.getRange("F17:H17"));
  summary.getRange("F18:H20").values = [
    ["Yogurts, papas, refrescos y equivalentes", "Excluir del faltante", "Se conservan visibles para conciliación"],
    ["Pan y helado con devolución probable", "Excluir provisionalmente", "Confirmar con proveedor"],
    ["Sin costo confiable", "No inventar costo", "Queda en Pendientes costo"],
  ];
  summary.getRange("F18:H20").format.font = { name: FONT, size: 10, color: COLORS.gray900 };
  summary.getRange("F18:H20").format.borders = { bottom: { style: "thin", color: COLORS.gray200 } };
  setWidths(summary, [["A", 34], ["B", 16], ["C", 12], ["D", 43], ["E", 3], ["F", 31], ["G", 19], ["H", 49]]);
  summary.getRange("A1:H22").format.verticalAlignment = "center";

  // Detalle de conciliación
  styleTitle(detail, "Detalle de conciliación", "Cambie la columna “Incluir como pérdida” sólo después de revisar el artículo.", "AA");
  const headers = [
    "Corte", "Archivo", "Fila", "Tipo", "Producto capturado", "Existencia SICAR", "Existencia física",
    "Diferencia piezas", "Familia de cambio", "Incluir como pérdida", "Motivo", "Producto emparejado",
    "Clave", "Costo unitario", "Precio venta", "Fecha costo", "Fuente costo", "Método", "Confianza",
    "Valor a costo", "Pérdida incluida", "Valor venta", "Estado", "Sugerencia alternativa", "Puntaje sugerencia",
    "Existencia SICAR 28-oct", "Fuente existencia",
  ];
  detail.getRange("A4:AA4").values = [headers];
  applyTableHeader(detail.getRange("A4:AA4"));
  const detailValues = reconciled.map((row) => [
    row.cut, row.file, row.sourceRow, row.type, row.product, row.system, row.physical, row.quantity,
    row.family, row.include, row.reason, row.matchedProduct, row.key, row.cost, row.sale, row.costDate,
    row.costSource, row.method, row.confidence, null, null, null, row.state,
    row.suggestions[1]?.entry?.product ?? row.suggestions[0]?.entry?.product ?? "",
    row.suggestions[1]?.score ?? row.suggestions[0]?.score ?? null,
    row.currentExistence, row.currentExistenceSource,
  ]);
  detail.getRange(`A5:AA${detailEnd}`).values = detailValues;
  detail.getRange(`T5:T${detailEnd}`).formulasR1C1 = [["=IF(ISNUMBER(RC[-6]),RC[-12]*RC[-6],\"\")"]];
  detail.getRange(`T5:T${detailEnd}`).fillDown();
  detail.getRange(`U5:U${detailEnd}`).formulasR1C1 = [["=IF(RC[-11]=\"SI\",IF(ISNUMBER(RC[-7]),RC[-13]*RC[-7],\"\"),0)"]];
  detail.getRange(`U5:U${detailEnd}`).fillDown();
  detail.getRange(`V5:V${detailEnd}`).formulasR1C1 = [["=IF(ISNUMBER(RC[-7]),RC[-14]*RC[-7],\"\")"]];
  detail.getRange(`V5:V${detailEnd}`).fillDown();
  detail.getRange(`A5:AA${detailEnd}`).format.font = { name: FONT, size: 9, color: COLORS.gray900 };
  detail.getRange(`A5:AA${detailEnd}`).format.verticalAlignment = "center";
  detail.getRange(`C5:C${detailEnd}`).format.numberFormat = "0";
  detail.getRange(`F5:H${detailEnd}`).format.numberFormat = "#,##0.00";
  detail.getRange(`N5:O${detailEnd}`).format.numberFormat = '"$"#,##0.00';
  detail.getRange(`M5:M${detailEnd}`).format.numberFormat = "@";
  detail.getRange(`P5:P${detailEnd}`).format.numberFormat = "dd-mmm-yyyy";
  detail.getRange(`T5:V${detailEnd}`).format.numberFormat = '"$"#,##0.00';
  detail.getRange(`Y5:Y${detailEnd}`).format.numberFormat = "0.0";
  detail.getRange(`Z5:Z${detailEnd}`).format.numberFormat = "#,##0.00";
  detail.getRange(`J5:J${detailEnd}`).dataValidation = { rule: { type: "list", values: ["SI", "NO", "PENDIENTE"] } };
  detail.getRange(`J5:J${detailEnd}`).conditionalFormats.add("containsText", { text: "NO", format: { fill: COLORS.lightAmber, font: { color: COLORS.amber, bold: true } } });
  detail.getRange(`J5:J${detailEnd}`).conditionalFormats.add("containsText", { text: "SI", format: { fill: COLORS.lightGreen, font: { color: COLORS.green, bold: true } } });
  detail.getRange(`W5:W${detailEnd}`).conditionalFormats.add("containsText", { text: "Pendiente costo", format: { fill: COLORS.lightRed, font: { color: COLORS.red, bold: true } } });
  detail.getRange(`W5:W${detailEnd}`).conditionalFormats.add("containsText", { text: "Excluido", format: { fill: COLORS.lightAmber, font: { color: COLORS.amber } } });
  detail.getRange(`U5:U${detailEnd}`).conditionalFormats.add("cellIs", { operator: "greaterThan", formula: 0, format: { fill: COLORS.lightRed, font: { color: COLORS.red, bold: true } } });
  detail.freezePanes.freezeRows(4);
  detail.freezePanes.freezeColumns(5);
  const detailTable = detail.tables.add(`A4:AA${detailEnd}`, true, "ConciliacionInventario");
  detailTable.style = "TableStyleMedium2";
  detailTable.showFilterButton = true;
  setWidths(detail, [
    ["A", 21], ["B", 29], ["C", 8], ["D", 11], ["E", 39], ["F", 14], ["G", 14], ["H", 14],
    ["I", 34], ["J", 18], ["K", 35], ["L", 42], ["M", 18], ["N", 14], ["O", 14], ["P", 14],
    ["Q", 22], ["R", 22], ["S", 12], ["T", 15], ["U", 16], ["V", 15], ["W", 31], ["X", 42], ["Y", 14],
    ["Z", 19], ["AA", 24],
  ]);

  // Pendientes de costo
  const pendingRows = reconciled.filter((row) => !row.cost || row.method === "Revisión manual");
  styleTitle(pending, "Pendientes de costo", "No se asigna un costo cuando la coincidencia de producto no es suficientemente segura.", "M");
  const pendingHeaders = ["Corte", "Tipo", "Producto capturado", "Piezas", "Incluir pérdida", "Motivo", "Sugerencia 1", "Puntaje 1", "Costo 1", "Sugerencia 2", "Puntaje 2", "Costo 2", "Acción"];
  pending.getRange("A4:M4").values = [pendingHeaders];
  applyTableHeader(pending.getRange("A4:M4"));
  const pendingValues = pendingRows.map((row) => {
    const first = row.suggestions[0];
    const second = row.suggestions[1];
    return [
      row.cut, row.type, row.product, row.quantity, row.include, row.reason,
      first?.entry?.product ?? "", first?.score ?? null, first?.entry?.cost ?? null,
      second?.entry?.product ?? "", second?.score ?? null, second?.entry?.cost ?? null,
      row.include === "NO" ? "Confirmar cambio con proveedor" : "Confirmar producto y costo",
    ];
  });
  const pendingEnd = 4 + pendingValues.length;
  if (pendingValues.length) pending.getRange(`A5:M${pendingEnd}`).values = pendingValues;
  pending.getRange(`A5:M${pendingEnd}`).format.font = { name: FONT, size: 9, color: COLORS.gray900 };
  pending.getRange(`D5:D${pendingEnd}`).format.numberFormat = "#,##0.00";
  pending.getRange(`H5:H${pendingEnd}`).format.numberFormat = "0.0";
  pending.getRange(`K5:K${pendingEnd}`).format.numberFormat = "0.0";
  pending.getRange(`I5:I${pendingEnd}`).format.numberFormat = '"$"#,##0.00';
  pending.getRange(`L5:L${pendingEnd}`).format.numberFormat = '"$"#,##0.00';
  pending.freezePanes.freezeRows(4);
  pending.freezePanes.freezeColumns(3);
  if (pendingValues.length) {
    const pendingTable = pending.tables.add(`A4:M${pendingEnd}`, true, "PendientesCosto");
    pendingTable.style = "TableStyleMedium9";
  }
  setWidths(pending, [["A", 21], ["B", 11], ["C", 42], ["D", 11], ["E", 15], ["F", 35], ["G", 42], ["H", 11], ["I", 13], ["J", 42], ["K", 11], ["L", 13], ["M", 33]]);

  // Catálogo de costos utilizado
  styleTitle(costs, "Catálogo de costos utilizado", "Fuentes combinadas. La conciliación prioriza el reporte SICAR del 28-oct-2026.", "J");
  const costHeaders = ["Producto", "Clave", "Costo", "Precio venta", "Existencia", "Fecha costo", "Fuente", "Detalle fuente", "Confianza fuente", "Categoría"];
  costs.getRange("A4:J4").values = [costHeaders];
  applyTableHeader(costs.getRange("A4:J4"));
  const sortedCatalog = [...catalog].sort((a, b) => a.normalized.localeCompare(b.normalized) || compareRank(a, b));
  const costValues = sortedCatalog.map((entry) => [
    entry.product, entry.key, entry.cost, entry.sale, entry.existence, entry.costDate, entry.source,
    entry.sourceDetail, entry.sourceConfidence, entry.category,
  ]);
  const costEnd = 4 + costValues.length;
  costs.getRange(`A5:J${costEnd}`).values = costValues;
  costs.getRange(`A5:J${costEnd}`).format.font = { name: FONT, size: 9, color: COLORS.gray900 };
  costs.getRange(`C5:D${costEnd}`).format.numberFormat = '"$"#,##0.00';
  costs.getRange(`E5:E${costEnd}`).format.numberFormat = "#,##0.00";
  costs.getRange(`B5:B${costEnd}`).format.numberFormat = "@";
  costs.getRange(`F5:F${costEnd}`).format.numberFormat = "dd-mmm-yyyy";
  costs.freezePanes.freezeRows(4);
  costs.freezePanes.freezeColumns(2);
  const costTable = costs.tables.add(`A4:J${costEnd}`, true, "CatalogoCostos");
  costTable.style = "TableStyleMedium2";
  setWidths(costs, [["A", 48], ["B", 19], ["C", 13], ["D", 13], ["E", 12], ["F", 14], ["G", 22], ["H", 42], ["I", 17], ["J", 23]]);

  // Metodología y límites
  styleTitle(method, "Metodología y límites", "Reglas aplicadas para separar pérdida, cambio con proveedor y costos pendientes.", "F");
  method.getRange("A5:B5").values = [["Tema", "Criterio"]];
  applyTableHeader(method.getRange("A5:B5"));
  method.getRange("A6:B17").values = [
    ["Corte de inventario", "Ambos archivos se crearon el 23-oct-2026. El archivo A se modificó el 26-oct y el archivo B el 28-oct."],
    ["Foto SICAR de control", "Reporte de existencias del 28-oct-2026 20:26:32: 1,384 artículos y 11,318 piezas."],
    ["Foto SICAR principal", "Reporte de precios del 28-oct-2026 20:39:55: 1,383 artículos y 11,305 piezas. Se usa por ser el corte más reciente."],
    ["Faltante", "Se usa la cantidad reportada en la columna FALTANTE."],
    ["Sobrante", "Se calcula existencia física menos existencia SICAR del archivo."],
    ["Cambio con proveedor", "Yogurts, papas/botanas, refrescos/bebidas y equivalentes no se consideran pérdida. Pan y helado se excluyen provisionalmente por devolución probable."],
    ["Costo primario", "Precio de compra del reporte SICAR del 28-oct-2026 20:39:55."],
    ["Costo secundario", "Último costo disponible por producto en la app, derivado de movimientos de SICAR."],
    ["Costo terciario", "Precio de compra promedio del reporte Utilidad de SICAR al 14-sep-2026."],
    ["Coincidencia exacta", "Nombre normalizado igual. Se corrigen acentos dañados, abreviaturas de unidades y errores tipográficos frecuentes."],
    ["Coincidencia controlada", "Sólo se acepta una coincidencia difusa con puntaje alto, separación suficiente frente a la segunda opción y tamaños compatibles."],
    ["Costo faltante", "Se deja vacío. No se sustituye por precio de venta ni por un costo inventado."],
  ];
  method.getRange("A6:A17").format.font = { name: FONT, size: 10, bold: true, color: COLORS.gray900 };
  method.getRange("B6:B17").format.font = { name: FONT, size: 10, color: COLORS.gray900 };
  method.getRange("A6:B17").format.verticalAlignment = "top";
  method.getRange("B6:B17").format.wrapText = true;
  method.getRange("A6:B17").format.borders = { bottom: { style: "thin", color: COLORS.gray200 } };
  method.getRange("A18:C18").values = [["Familia excluida", "Regla", "Tratamiento"]];
  applyTableHeader(method.getRange("A18:C18"));
  method.getRange("A19:C23").values = [
    ["Yogurt/lácteo", "YOGURT, YOPLAIT, OIKOS, DANONE, ACTIVIA, VITALINEA, GRIEGO", "No pérdida"],
    ["Papas/botanas", "Marcas y términos de botanas con cambio de proveedor", "No pérdida"],
    ["Refresco/bebida", "Marcas de refresco, agua, jugo y bebida con sustitución", "No pérdida"],
    ["Pan", "BIMBO, TIA ROSA, MARINELA, WONDER y equivalentes", "Excluir provisionalmente"],
    ["Helado", "HOLANDA, MAGNUM, CORNETTO, MORDISKO, SOLERO y equivalentes", "Excluir provisionalmente"],
  ];
  method.getRange("A19:C23").format.font = { name: FONT, size: 10, color: COLORS.gray900 };
  method.getRange("A19:C23").format.borders = { bottom: { style: "thin", color: COLORS.gray200 } };
  setWidths(method, [["A", 30], ["B", 95], ["C", 27], ["D", 3], ["E", 3], ["F", 3]]);
  method.getRange("A1:F25").format.verticalAlignment = "center";

  // Fotografía actual de inventario y precios.
  styleTitle(currentInventory, "Inventario SICAR al 28 de octubre", `Corte 20:39:55: ${currentProducts.length.toLocaleString("es-MX")} artículos, ${(pdfValidation.price_existence ?? 0).toLocaleString("es-MX")} piezas y $${(pdfValidation.price_total_utility ?? 0).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} de utilidad total reportada.`, "I");
  const currentHeaders = ["Clave", "Descripción", "Existencia", "Precio compra", "Precio venta", "Margen %", "Utilidad unitaria", "Utilidad total", "Página PDF"];
  currentInventory.getRange("A4:I4").values = [currentHeaders];
  applyTableHeader(currentInventory.getRange("A4:I4"));
  const currentValues = currentProducts.map((row) => [
    displayKey(row.key), row.description, asNumber(row.existence), asNumber(row.cost), asNumber(row.sale),
    asNumber(row.margin) ?? (asNumber(row.cost) > 0 ? ((asNumber(row.sale) / asNumber(row.cost)) - 1) * 100 : null),
    asNumber(row.unit_utility), asNumber(row.total_utility), asNumber(row.page),
  ]);
  const currentEnd = 4 + currentValues.length;
  currentInventory.getRange(`A5:I${currentEnd}`).values = currentValues;
  currentInventory.getRange(`A5:I${currentEnd}`).format.font = { name: FONT, size: 9, color: COLORS.gray900 };
  currentInventory.getRange(`A5:A${currentEnd}`).format.numberFormat = "@";
  currentInventory.getRange(`C5:C${currentEnd}`).format.numberFormat = "#,##0.00";
  currentInventory.getRange(`D5:E${currentEnd}`).format.numberFormat = '"$"#,##0.00';
  currentInventory.getRange(`F5:F${currentEnd}`).format.numberFormat = "#,##0.00";
  currentInventory.getRange(`G5:H${currentEnd}`).format.numberFormat = '"$"#,##0.00';
  currentInventory.getRange(`I5:I${currentEnd}`).format.numberFormat = "0";
  currentInventory.freezePanes.freezeRows(4);
  currentInventory.freezePanes.freezeColumns(2);
  const currentTable = currentInventory.tables.add(`A4:I${currentEnd}`, true, "InventarioActualSICAR");
  currentTable.style = "TableStyleMedium4";
  setWidths(currentInventory, [["A", 20], ["B", 51], ["C", 13], ["D", 15], ["E", 15], ["F", 13], ["G", 17], ["H", 16], ["I", 11]]);

  // Workbook-wide polish.
  for (const sheet of [summary, detail, pending, costs, method, currentInventory]) {
    const used = sheet.getUsedRange();
    used.format.font = { ...used.format.font, name: FONT };
  }

  workbook.recalculate();

  const summaryCheck = await workbook.inspect({
    kind: "table", sheetId: summary.sheetId, range: "A1:H20", include: "values,formulas",
    tableMaxRows: 22, tableMaxCols: 8, maxChars: 12000,
  });
  console.log("SUMMARY_CHECK");
  console.log(summaryCheck.ndjson);

  const detailCheck = await workbook.inspect({
    kind: "table", sheetId: detail.sheetId, range: "A1:AA15", include: "values,formulas",
    tableMaxRows: 15, tableMaxCols: 27, maxChars: 17000,
  });
  console.log("DETAIL_CHECK");
  console.log(detailCheck.ndjson);

  const errors = await workbook.inspect({
    kind: "match",
    searchTerm: "#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!|#SPILL!|#CALC!",
    options: { useRegex: true, maxResults: 300 },
    summary: "final formula error scan",
    maxChars: 5000,
  });
  console.log("ERROR_SCAN");
  console.log(errors.ndjson);

  const previews = [
    [summary, "A1:H22", "resumen.png"],
    [detail, "A1:AA28", "conciliacion.png"],
    [pending, `A1:M${Math.min(pendingEnd, 28)}`, "pendientes.png"],
    [costs, "A1:J24", "catalogo.png"],
    [method, "A1:C24", "metodologia.png"],
    [currentInventory, "A1:I28", "inventario-28-oct.png"],
  ];
  for (const [sheet, range, filename] of previews) {
    const preview = await workbook.render({ sheetName: sheet.name, range, scale: 1, format: "png" });
    await fs.writeFile(path.join(PREVIEW_DIR, filename), new Uint8Array(await preview.arrayBuffer()));
  }

  const output = await SpreadsheetFile.exportXlsx(workbook);
  await output.save(OUTPUT_PATH);

  const exported = await SpreadsheetFile.importXlsx(await FileBlob.load(OUTPUT_PATH));
  const reopenCheck = await exported.inspect({ kind: "sheet", include: "id,name", maxChars: 4000 });
  console.log("REOPEN_CHECK");
  console.log(reopenCheck.ndjson);

  const facts = {
    output: OUTPUT_PATH,
    sourceRows: reconciled.length,
    shortageRows: reconciled.filter((row) => row.type === "Faltante").length,
    shortagePieces: reconciled.filter((row) => row.type === "Faltante").reduce((sum, row) => sum + row.quantity, 0),
    excludedRows: reconciled.filter((row) => row.type === "Faltante" && row.include === "NO").length,
    excludedPieces: reconciled.filter((row) => row.type === "Faltante" && row.include === "NO").reduce((sum, row) => sum + row.quantity, 0),
    includedRows: reconciled.filter((row) => row.type === "Faltante" && row.include === "SI").length,
    includedCostRows: reconciled.filter((row) => row.type === "Faltante" && row.include === "SI" && row.cost).length,
    provisionalLossCost: reconciled.filter((row) => row.type === "Faltante" && row.include === "SI" && row.cost).reduce((sum, row) => sum + row.quantity * row.cost, 0),
    surplusRows: reconciled.filter((row) => row.type === "Sobrante").length,
    surplusPieces: reconciled.filter((row) => row.type === "Sobrante").reduce((sum, row) => sum + row.quantity, 0),
    pendingRows: pendingRows.length,
    catalogRows: catalog.length,
    currentInventoryRows: currentProducts.length,
    currentInventoryPieces: currentProducts.reduce((sum, row) => sum + (asNumber(row.existence) ?? 0), 0),
    currentInventoryCostZeroRows: currentProducts.filter((row) => !(asNumber(row.cost) > 0)).length,
    currentReportUtility: currentProducts.reduce((sum, row) => sum + (asNumber(row.total_utility) ?? 0), 0),
    controlInventoryRows: currentInventoryRows.length,
    controlInventoryPieces: currentInventoryRows.reduce((sum, row) => sum + (asNumber(row.existence) ?? 0), 0),
  };
  await fs.writeFile(path.join(WORK_DIR, "verification-facts.json"), JSON.stringify(facts, null, 2));
  console.log("FACTS");
  console.log(JSON.stringify(facts, null, 2));
}

await main();
