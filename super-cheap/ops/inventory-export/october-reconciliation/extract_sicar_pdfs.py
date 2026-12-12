import json
import re
from datetime import datetime
from pathlib import Path

import pdfplumber


ROOT = Path(r"C:\Users\Lenovo\Documents\Codex\2026-06-04\tengo-otro-proyecto-neceitonque-lo-revises")
ATTACHMENTS = Path(
    r"C:\Users\Lenovo\.codex\codex-remote-attachments"
    r"\019e94c7-a5ef-74e3-a84d-030c0b222c82"
    r"\78909EC6-DFF8-41E8-9667-CF65B3F8CDB8"
)
INVENTORY_PDF = ATTACHMENTS / "1-inventario-28-10-26.pdf"
PRICES_PDF = ATTACHMENTS / "2-preciosncompra-venta.pdf"
OUTPUT = ROOT / "work" / "inventory-reconciliation" / "sicar_2026-10-28.json"


def number(value):
    if value is None:
        return None
    cleaned = re.sub(r"[^0-9.\-]", "", str(value))
    if cleaned in {"", "-", ".", "-."}:
        return None
    try:
        return float(cleaned)
    except ValueError:
        return None


def first_number(words):
    """Return the first numeric token in a fixed report column.

    SICAR prints currency signs separately and very large margins can visually
    approach the preceding column. Taking the first numeric token is stable for
    the actual table layout and avoids concatenating adjacent values.
    """
    for word in sorted(words, key=lambda item: item["x0"]):
        value = number(word["text"])
        if value is not None:
            return value
    return None


def words_near(words, baseline, x0, x1, tolerance=2.5):
    return [
        word
        for word in words
        if x0 <= word["x0"] < x1 and abs(word["top"] - baseline) <= tolerance
    ]


def joined(words):
    return " ".join(word["text"] for word in sorted(words, key=lambda item: (item["top"], item["x0"]))).strip()


def nearest_description(words, baselines, index, x0, x1):
    baseline = baselines[index]
    previous = baselines[index - 1] if index else baseline - 12
    following = baselines[index + 1] if index + 1 < len(baselines) else baseline + 12
    lower = (previous + baseline) / 2
    upper = (baseline + following) / 2
    selected = [
        word
        for word in words
        if x0 <= word["x0"] < x1 and lower <= word["top"] < upper
    ]
    return joined(selected)


def page_words(page):
    return page.extract_words(
        x_tolerance=1,
        y_tolerance=2,
        keep_blank_chars=False,
        use_text_flow=False,
    )


def numeric_baselines(words, x0, x1, min_top, max_top):
    candidates = []
    for word in words:
        if x0 <= word["x0"] < x1 and min_top <= word["top"] < max_top and number(word["text"]) is not None:
            candidates.append(word["top"])
    candidates.sort()
    baselines = []
    for top in candidates:
        if not baselines or abs(top - baselines[-1]) > 2.0:
            baselines.append(top)
        else:
            baselines[-1] = (baselines[-1] + top) / 2
    return baselines


def parse_prices(pdf_path):
    rows = []
    skipped = []
    with pdfplumber.open(pdf_path) as pdf:
        for page_number, page in enumerate(pdf.pages, start=1):
            words = page_words(page)
            baselines = numeric_baselines(words, 655, 705, 104, 570)
            for index, baseline in enumerate(baselines):
                key = joined(words_near(words, baseline, 0, 105))
                description = nearest_description(words, baselines, index, 105, 350)
                if not description:
                    skipped.append({"page": page_number, "baseline": baseline, "key": key, "description": description})
                    continue
                sale = first_number(words_near(words, baseline, 350, 438, 3.0))
                cost = first_number(words_near(words, baseline, 438, 500, 3.0))
                margin = first_number(words_near(words, baseline, 500, 580, 3.0))
                unit_utility = first_number(words_near(words, baseline, 580, 655, 3.0))
                existence = first_number(words_near(words, baseline, 655, 705, 3.0))
                total_utility = first_number(words_near(words, baseline, 705, 792, 3.0))
                if existence is None:
                    continue
                rows.append(
                    {
                        "key": key,
                        "description": description,
                        "sale": sale,
                        "cost": cost,
                        "margin": margin,
                        "unit_utility": unit_utility,
                        "existence": existence,
                        "total_utility": total_utility,
                        "page": page_number,
                    }
                )
    if skipped:
        print("PRICE_SKIPPED", json.dumps(skipped, ensure_ascii=False))
    return rows


def parse_inventory(pdf_path):
    rows = []
    skipped = []
    with pdfplumber.open(pdf_path) as pdf:
        for page_number, page in enumerate(pdf.pages, start=1):
            words = page_words(page)
            baselines = numeric_baselines(words, 555, 608, 104, 745)
            for index, baseline in enumerate(baselines):
                key = joined(words_near(words, baseline, 0, 105))
                description = nearest_description(words, baselines, index, 105, 380)
                if not description:
                    skipped.append({"page": page_number, "baseline": baseline, "key": key, "description": description})
                    continue
                location = joined(words_near(words, baseline, 380, 450))
                minimum = first_number(words_near(words, baseline, 450, 500, 3.0))
                maximum = first_number(words_near(words, baseline, 500, 555, 3.0))
                existence = first_number(words_near(words, baseline, 555, 608, 3.0))
                if existence is None:
                    continue
                rows.append(
                    {
                        "key": key,
                        "description": description,
                        "location": location,
                        "minimum": minimum,
                        "maximum": maximum,
                        "existence": existence,
                        "page": page_number,
                    }
                )
    if skipped:
        print("INVENTORY_SKIPPED", json.dumps(skipped, ensure_ascii=False))
    return rows


def rounded_sum(rows, field):
    return round(sum((row.get(field) or 0) for row in rows), 2)


def validate(inventory, prices):
    checks = {
        "inventory_rows": len(inventory),
        "inventory_existence": rounded_sum(inventory, "existence"),
        "price_rows": len(prices),
        "price_existence": rounded_sum(prices, "existence"),
        "price_total_utility": rounded_sum(prices, "total_utility"),
    }
    expected = {
        "inventory_rows": 1384,
        "inventory_existence": 11318.0,
        "price_rows": 1383,
        "price_existence": 11305.0,
        "price_total_utility": 124543.94,
    }
    failures = {
        key: {"actual": checks[key], "expected": value}
        for key, value in expected.items()
        if abs(checks[key] - value) > 0.005
    }
    if failures:
        raise RuntimeError(f"PDF validation failed: {json.dumps(failures, ensure_ascii=False)}")
    checks["inventory_unique_keys"] = len({row["key"] for row in inventory})
    checks["price_unique_keys"] = len({row["key"] for row in prices})
    checks["existence_delta_later_report"] = checks["price_existence"] - checks["inventory_existence"]
    return checks


def main():
    inventory = parse_inventory(INVENTORY_PDF)
    prices = parse_prices(PRICES_PDF)
    checks = validate(inventory, prices)
    payload = {
        "generated_at": datetime.now().astimezone().isoformat(),
        "inventory_report": {
            "path": str(INVENTORY_PDF),
            "report_time": "2026-10-28T20:26:32-06:00",
            "rows": inventory,
        },
        "price_report": {
            "path": str(PRICES_PDF),
            "report_time": "2026-10-28T20:39:55-06:00",
            "rows": prices,
        },
        "validation": checks,
    }
    OUTPUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(checks, ensure_ascii=False, indent=2))
    print(f"Wrote {OUTPUT}")


if __name__ == "__main__":
    main()
