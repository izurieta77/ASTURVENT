import argparse
import json
import math
from pathlib import Path

from openpyxl import load_workbook


parser = argparse.ArgumentParser()
parser.add_argument("snapshot", type=Path)
parser.add_argument("workbook", type=Path)
args = parser.parse_args()
SNAPSHOT = args.snapshot
WORKBOOK = args.workbook


def close_enough(left, right, tolerance=1e-7):
    return math.isclose(float(left or 0), float(right or 0), abs_tol=tolerance)


source = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
workbook = load_workbook(WORKBOOK, data_only=False, read_only=False)

inventory_sheet = workbook["Inventario"]
catalog_sheet = workbook["Catalogo completo"]

assert inventory_sheet.max_row == 9 + len(source["inventory"])
assert catalog_sheet.max_row == 5 + len(source["catalog"])
assert inventory_sheet.freeze_panes == "E10"
assert catalog_sheet.freeze_panes == "E6"
assert list(inventory_sheet.tables) == ["InventarioSicar"]
assert list(catalog_sheet.tables) == ["CatalogoSicar"]

adjusted_total = 0.0
purchase_value = 0.0
sale_value = 0.0
negative_adjustments = 0
high_adjustments = 0
formula_errors = []

for excel_row, source_row in enumerate(source["inventory"], start=10):
    assert inventory_sheet.cell(excel_row, 1).value == source_row["art_id"]
    assert inventory_sheet.cell(excel_row, 2).value == source_row["clave"]
    assert inventory_sheet.cell(excel_row, 2).data_type == "s"
    assert inventory_sheet.cell(excel_row, 2).number_format == "@"
    assert inventory_sheet.cell(excel_row, 4).value == source_row["descripcion"]
    assert close_enough(inventory_sheet.cell(excel_row, 6).value, source_row["existencia_sicar"])
    assert close_enough(inventory_sheet.cell(excel_row, 7).value, source_row["existencia_ajustada"])
    assert inventory_sheet.cell(excel_row, 8).value == source_row["motivo_ajuste"]
    assert close_enough(
        inventory_sheet.cell(excel_row, 9).value,
        source_row["ultimo_precio_compra_pieza"],
    )
    assert close_enough(
        inventory_sheet.cell(excel_row, 10).value,
        source_row["precio_venta_actual"],
    )
    assert inventory_sheet.cell(excel_row, 11).value == f"=IF(G{excel_row}>0,G{excel_row}*I{excel_row},0)"
    assert inventory_sheet.cell(excel_row, 12).value == f"=IF(G{excel_row}>0,G{excel_row}*J{excel_row},0)"

    raw_stock = source_row["existencia_sicar"]
    adjusted_stock = source_row["existencia_ajustada"]
    if raw_stock < 0:
        assert adjusted_stock == 0
        negative_adjustments += 1
    elif raw_stock >= source["metadata"]["high_stock_threshold"]:
        assert adjusted_stock == 0
        high_adjustments += 1
    else:
        assert close_enough(adjusted_stock, raw_stock)

    adjusted_total += adjusted_stock
    purchase_value += adjusted_stock * source_row["ultimo_precio_compra_pieza"]
    sale_value += adjusted_stock * source_row["precio_venta_actual"]

for sheet in workbook.worksheets:
    for row in sheet.iter_rows():
        for cell in row:
            if isinstance(cell.value, str) and cell.value.startswith("#"):
                formula_errors.append(f"{sheet.title}!{cell.coordinate}:{cell.value}")

assert len(source["inventory"]) == source["metrics"]["productos"]
assert len(source["catalog"]) == source["controls"]["total_catalogo"]
assert close_enough(adjusted_total, source["metrics"]["piezas_ajustadas"])
assert negative_adjustments == source["metrics"]["ajustes_negativos"]
assert high_adjustments == source["metrics"]["ajustes_altos"]
assert close_enough(purchase_value, source["metrics"]["valor_compra_ajustado"], 1e-5)
assert close_enough(sale_value, source["metrics"]["valor_venta_ajustado"], 1e-5)
assert not formula_errors

workbook.close()

print(
    json.dumps(
        {
            "status": "OK",
            "inventory_rows": len(source["inventory"]),
            "catalog_rows": len(source["catalog"]),
            "adjusted_pieces": adjusted_total,
            "negative_to_zero": negative_adjustments,
            "high_stock_to_zero": high_adjustments,
            "purchase_value": round(purchase_value, 2),
            "sale_value": round(sale_value, 2),
            "formula_errors": len(formula_errors),
            "workbook_bytes": WORKBOOK.stat().st_size,
        },
        ensure_ascii=False,
    )
)
