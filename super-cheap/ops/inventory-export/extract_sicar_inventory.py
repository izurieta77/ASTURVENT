import argparse
import json
from datetime import datetime
from decimal import Decimal
from pathlib import Path

import pymysql


def as_number(value):
    if value is None:
        return 0.0
    if isinstance(value, Decimal):
        return float(value)
    return value


def clean_row(row, high_stock_threshold):
    raw_stock = as_number(row["existencia"])
    factor = as_number(row["factor"])
    if factor <= 0:
        factor = 1.0

    current_cost = as_number(row["precioCompra"])
    unit_cost = current_cost / factor if current_cost else 0.0

    if raw_stock < 0:
        adjusted_stock = 0.0
        adjustment_reason = "Existencia negativa en SICAR"
    elif raw_stock >= high_stock_threshold:
        adjusted_stock = 0.0
        adjustment_reason = f"Existencia SICAR >= {high_stock_threshold:g}"
    else:
        adjusted_stock = raw_stock
        adjustment_reason = "Sin ajuste"

    return {
        "art_id": int(row["art_id"]),
        "clave": row["clave"] or "",
        "clave_alterna": row["claveAlterna"] or "",
        "descripcion": row["descripcion"] or "",
        "categoria": row["categoria"] or "Sin categoria",
        "existencia_sicar": raw_stock,
        "existencia_ajustada": adjusted_stock,
        "motivo_ajuste": adjustment_reason,
        "factor": factor,
        "ultimo_precio_compra_pieza": unit_cost,
        "precio_venta_actual": as_number(row["precio1"]),
        "inventario_minimo": as_number(row["invMin"]),
        "inventario_maximo": as_number(row["invMax"]),
        "estatus": "Activo" if int(row["status"] or 0) == 1 else "Inactivo",
        "tipo": "Servicio" if int(row["servicio"] or 0) == 1 else "Producto",
        "oculto": "Si" if int(row["oculto"] or 0) == 1 else "No",
    }


def metrics(rows):
    positive_rows = [row for row in rows if row["existencia_ajustada"] > 0]
    return {
        "productos": len(rows),
        "productos_con_existencia": len(positive_rows),
        "piezas_sicar_netas": sum(row["existencia_sicar"] for row in rows),
        "piezas_ajustadas": sum(row["existencia_ajustada"] for row in rows),
        "ajustes_negativos": sum(row["existencia_sicar"] < 0 for row in rows),
        "ajustes_altos": sum(
            row["existencia_sicar"] >= 100 for row in rows
        ),
        "sin_costo": sum(row["ultimo_precio_compra_pieza"] == 0 for row in rows),
        "sin_precio_venta": sum(row["precio_venta_actual"] == 0 for row in rows),
        "valor_compra_ajustado": sum(
            row["existencia_ajustada"] * row["ultimo_precio_compra_pieza"]
            for row in rows
        ),
        "valor_venta_ajustado": sum(
            row["existencia_ajustada"] * row["precio_venta_actual"] for row in rows
        ),
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--port", type=int, default=13306)
    parser.add_argument("--output", required=True)
    parser.add_argument("--high-stock-threshold", type=float, default=100.0)
    args = parser.parse_args()

    config = json.loads(args.config.read_text(encoding="utf-8"))["mysql"]
    connection = pymysql.connect(
        host="127.0.0.1",
        port=args.port,
        user=config["user"],
        password=config["password"],
        database=config["database"],
        charset="utf8mb4",
        connect_timeout=8,
        read_timeout=30,
        write_timeout=30,
        cursorclass=pymysql.cursors.DictCursor,
        autocommit=False,
    )

    try:
        with connection.cursor() as cursor:
            cursor.execute("SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ")
            cursor.execute("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY")
            cursor.execute("SELECT NOW() AS corte, VERSION() AS version_mysql")
            server = cursor.fetchone()
            cursor.execute(
                """
                SELECT
                    a.art_id,
                    a.clave,
                    a.claveAlterna,
                    a.descripcion,
                    COALESCE(c.nombre, 'Sin categoria') AS categoria,
                    a.existencia,
                    a.factor,
                    a.precioCompra,
                    a.precio1,
                    a.invMin,
                    a.invMax,
                    a.status,
                    a.servicio,
                    a.oculto
                FROM articulo a
                LEFT JOIN categoria c ON c.cat_id = a.cat_id
                ORDER BY a.art_id
                """
            )
            source_rows = cursor.fetchall()
            cursor.execute(
                """
                SELECT
                    COUNT(*) AS total_catalogo,
                    SUM(CASE WHEN status = 1 AND servicio = 0 THEN 1 ELSE 0 END)
                        AS productos_fisicos_activos,
                    SUM(CASE WHEN status = 1 AND servicio = 1 THEN 1 ELSE 0 END)
                        AS servicios_activos,
                    SUM(CASE WHEN status <> 1 THEN 1 ELSE 0 END) AS inactivos,
                    SUM(CASE WHEN status = 1 AND servicio = 0 THEN existencia ELSE 0 END)
                        AS piezas_sicar_netas
                FROM articulo
                """
            )
            sql_control = cursor.fetchone()

        cleaned = [clean_row(row, args.high_stock_threshold) for row in source_rows]
        inventory = [
            row for row in cleaned if row["estatus"] == "Activo" and row["tipo"] == "Producto"
        ]
        inventory.sort(key=lambda row: (row["categoria"], row["descripcion"], row["clave"]))

        if len({row["art_id"] for row in cleaned}) != len(cleaned):
            raise RuntimeError("Se encontraron art_id duplicados.")
        if len(cleaned) != int(sql_control["total_catalogo"]):
            raise RuntimeError("El total del catalogo no coincide con el control SQL.")
        if len(inventory) != int(sql_control["productos_fisicos_activos"]):
            raise RuntimeError("Los productos fisicos activos no coinciden con el control SQL.")
        python_raw_total = sum(row["existencia_sicar"] for row in inventory)
        if abs(python_raw_total - float(sql_control["piezas_sicar_netas"] or 0)) > 0.0001:
            raise RuntimeError("Las piezas SICAR no coinciden con el control SQL.")

        inventory_metrics = metrics(inventory)
        inventory_metrics["ajustes_altos"] = sum(
            row["existencia_sicar"] >= args.high_stock_threshold for row in inventory
        )

        payload = {
            "metadata": {
                "corte_sicar": server["corte"].isoformat(sep=" "),
                "extraido_local": datetime.now().isoformat(sep=" ", timespec="seconds"),
                "database": config["database"],
                "mysql_version": server["version_mysql"],
                "high_stock_threshold": args.high_stock_threshold,
                "source": "MySQL SICAR: articulo + categoria (solo lectura)",
            },
            "metrics": inventory_metrics,
            "controls": {key: as_number(value) for key, value in sql_control.items()},
            "inventory": inventory,
            "catalog": cleaned,
        }

        output_path = Path(args.output)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        print(json.dumps({"output": str(output_path), **inventory_metrics}, ensure_ascii=False))
    finally:
        connection.rollback()
        connection.close()


if __name__ == "__main__":
    main()
