import json
from collections import Counter
from pathlib import Path

from openpyxl import load_workbook


ROOT = Path(r"C:\Users\Lenovo\Documents\Codex\2026-06-04\tengo-otro-proyecto-neceitonque-lo-revises")
THREAD = "019e94c7-a5ef-74e3-a84d-030c0b222c82"
OUTPUT = ROOT / "outputs" / THREAD / "SUPER_CHEAP_conciliacion_inventario_23_oct_2026.xlsx"
FILE_A = Path(r"C:\Users\Lenovo\.codex\codex-remote-attachments\019e94c7-a5ef-74e3-a84d-030c0b222c82\9DF04B9F-A012-412C-A59D-DBFF32FDB723\1-INVENTARIO.xlsx")
FILE_B = Path(r"C:\Users\Lenovo\.codex\codex-remote-attachments\019e94c7-a5ef-74e3-a84d-030c0b222c82\9DF04B9F-A012-412C-A59D-DBFF32FDB723\2-inventari-23-10-26.xlsx")
PDF_JSON = ROOT / "work" / "inventory-reconciliation" / "sicar_2026-10-28.json"


def as_number(value):
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def normalized_value(value):
    number = as_number(value)
    if number is not None:
        return round(number, 6)
    return None if value is None else str(value)


def source_rows():
    rows = []
    book_a = load_workbook(FILE_A, data_only=True, read_only=True)
    sheet = book_a["FALTANTES"]
    for index, row in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        product, system, shortage = row[:3]
        if product and as_number(shortage) is not None:
            rows.append(("Corte A (23-26 oct)", "1-INVENTARIO.xlsx", index, "Faltante", str(product), as_number(system), None, as_number(shortage)))
    sheet = book_a["EN FISICO"]
    for index, row in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        product, system, physical = row[:3]
        if product and as_number(system) is not None and as_number(physical) is not None:
            rows.append(("Corte A (23-26 oct)", "1-INVENTARIO.xlsx", index, "Sobrante", str(product), as_number(system), as_number(physical), as_number(physical) - as_number(system)))
    book_a.close()

    book_b = load_workbook(FILE_B, data_only=True, read_only=True)
    sheet = book_b["Hoja1"]
    for index, row in enumerate(sheet.iter_rows(min_row=3, values_only=True), start=3):
        shortage_product, system, shortage = row[:3]
        if shortage_product and as_number(shortage) is not None:
            rows.append(("Corte B (23 oct)", "2-inventari-23-10-26.xlsx", index, "Faltante", str(shortage_product), as_number(system), None, as_number(shortage)))
        surplus_product, surplus_system, physical = row[3:6]
        if surplus_product and as_number(surplus_system) is not None and as_number(physical) is not None:
            rows.append(("Corte B (23 oct)", "2-inventari-23-10-26.xlsx", index, "Sobrante", str(surplus_product), as_number(surplus_system), as_number(physical), as_number(physical) - as_number(surplus_system)))
    book_b.close()
    return rows


def detail_rows(sheet):
    rows = []
    for row in sheet.iter_rows(min_row=5, max_col=8, values_only=True):
        if not row[0]:
            continue
        rows.append(tuple(normalized_value(value) for value in row))
    return rows


def main():
    formulas = load_workbook(OUTPUT, data_only=False, read_only=False)
    values = load_workbook(OUTPUT, data_only=True, read_only=False)
    expected_sheets = ["Resumen", "Conciliación", "Pendientes costo", "Catálogo costos", "Metodología", "Inventario 28-oct"]
    assert formulas.sheetnames == expected_sheets, formulas.sheetnames

    source = [tuple(normalized_value(value) for value in row) for row in source_rows()]
    detail = detail_rows(values["Conciliación"])
    assert len(source) == 420
    assert Counter(source) == Counter(detail), "El detalle no reproduce exactamente las 420 filas fuente"

    detail_sheet = values["Conciliación"]
    detail_values = list(detail_sheet.iter_rows(min_row=5, max_row=424, values_only=True))
    shortages = [row for row in detail_values if row[3] == "Faltante"]
    surpluses = [row for row in detail_values if row[3] == "Sobrante"]
    included = [row for row in shortages if row[9] == "SI"]
    excluded = [row for row in shortages if row[9] == "NO"]
    included_with_cost = [row for row in included if (as_number(row[13]) or 0) > 0]
    loss = round(sum((as_number(row[7]) or 0) * (as_number(row[13]) or 0) for row in included_with_cost), 2)
    surplus_value = round(sum((as_number(row[7]) or 0) * (as_number(row[13]) or 0) for row in surpluses if (as_number(row[13]) or 0) > 0), 2)

    current = values["Inventario 28-oct"]
    current_rows = [row for row in current.iter_rows(min_row=5, max_col=9, values_only=True) if row[1]]
    current_pieces = round(sum(as_number(row[2]) or 0 for row in current_rows), 2)
    current_utility = round(sum(as_number(row[7]) or 0 for row in current_rows), 2)
    assert len(current_rows) == 1383
    assert current_pieces == 11305.0
    assert current_utility == 124543.94

    catalog = values["Catálogo costos"]
    current_catalog_rows = [row for row in catalog.iter_rows(min_row=5, max_col=10, values_only=True) if row[6] == "SICAR PDF 28-oct"]
    assert len(current_catalog_rows) == 1383
    assert round(sum(as_number(row[4]) or 0 for row in current_catalog_rows), 2) == 11305.0

    summary = values["Resumen"]
    assert summary["B6"].value == len(shortages)
    assert round(summary["B7"].value, 2) == round(sum(as_number(row[7]) or 0 for row in shortages), 2)
    assert summary["B8"].value == len(excluded)
    assert summary["B10"].value == len(included)
    assert summary["B12"].value == len(included_with_cost)
    assert round(summary["B14"].value, 2) == loss
    assert round(summary["B18"].value, 2) == surplus_value

    errors = []
    for sheet in values.worksheets:
        for row in sheet.iter_rows():
            for cell in row:
                if isinstance(cell.value, str) and cell.value.startswith("#"):
                    errors.append(f"{sheet.title}!{cell.coordinate}={cell.value}")
    assert not errors, errors[:20]

    pdf_data = json.loads(PDF_JSON.read_text(encoding="utf-8"))
    assert pdf_data["validation"]["inventory_rows"] == 1384
    assert pdf_data["validation"]["inventory_existence"] == 11318.0

    result = {
        "source_rows_exact": len(detail),
        "shortage_rows": len(shortages),
        "shortage_pieces": sum(as_number(row[7]) or 0 for row in shortages),
        "excluded_rows": len(excluded),
        "excluded_pieces": sum(as_number(row[7]) or 0 for row in excluded),
        "included_rows": len(included),
        "included_with_cost_rows": len(included_with_cost),
        "cost_coverage_pct": round(len(included_with_cost) / len(included) * 100, 1),
        "provisional_loss_cost": loss,
        "surplus_rows": len(surpluses),
        "surplus_pieces": sum(as_number(row[7]) or 0 for row in surpluses),
        "surplus_value_cost": surplus_value,
        "current_rows": len(current_rows),
        "current_pieces": current_pieces,
        "current_utility": current_utility,
        "formula_errors": len(errors),
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
