"""Flexible header-row detection and column mapping for Sales, Purchase, and Stock files."""

from __future__ import annotations

import re
import pandas as pd

from apps.ingestion.services.cleaning_service import normalize_header_text


class ColumnMappingError(ValueError):
    """Raised when required columns cannot be unambiguously mapped from the uploaded file."""

    def __init__(self, message: str, detected_headers: list[str] | None = None, missing_fields: list[str] | None = None):
        super().__init__(message)
        self.detected_headers = detected_headers or []
        self.missing_fields = missing_fields or []


def _canon(name: str) -> str:
    text = normalize_header_text(name).lower()
    text = re.sub(r'[^a-z0-9]+', '_', text).strip('_')
    return text


# Canonical field -> ordered list of accepted header aliases (canonicalized via _canon)
SALES_COLUMN_ALIASES: dict[str, list[str]] = {
    'date': ['date', 'sale_date', 'sales_date', 'invoice_date', 'voucher_date', 'bill_date', 'tx_date'],
    'product_name': [
        'particulars', 'product_name', 'product', 'item_name', 'item', 'sku_name', 'description', 'name',
    ],
    'product_code': ['product_code', 'sku_code', 'sku', 'item_code', 'code'],
    'category': ['category', 'group', 'stock_group', 'product_category'],
    'unit': ['unit', 'uom', 'alt_units', 'units'],
    'voucher_type': ['voucher_type', 'vch_type', 'type'],
    'voucher_number': ['voucher_no', 'voucher_number', 'vch_no', 'invoice_no', 'invoice_number', 'bill_no'],
    'quantity': ['quantity', 'qty', 'sold_qty', 'sales_qty', 'units_sold'],
    'rate': ['rate', 'selling_rate', 'unit_price', 'price', 'selling_price'],
    'value': ['value', 'sales_value', 'amount', 'total_amount', 'net_amount', 'line_total'],
    'customer': ['customer', 'party_name', 'buyer', 'customer_name'],
}

PURCHASE_COLUMN_ALIASES: dict[str, list[str]] = {
    'date': ['date', 'purchase_date', 'po_date', 'invoice_date', 'bill_date', 'voucher_date'],
    'product_name': [
        'particulars', 'product_name', 'product', 'item_name', 'item', 'sku_name', 'description', 'name',
    ],
    'product_code': ['product_code', 'sku_code', 'sku', 'item_code', 'code'],
    'category': ['category', 'group', 'stock_group', 'product_category'],
    'unit': ['unit', 'uom', 'alt_units', 'units'],
    'voucher_type': ['voucher_type', 'vch_type', 'type'],
    'voucher_number': ['voucher_no', 'voucher_number', 'vch_no', 'po_number', 'po_no'],
    'supplier_invoice_no': [
        'supplier_invoice_no', 'supplier_invoice_number', 'invoice_no', 'invoice_number', 'bill_no',
    ],
    'supplier_invoice_date': ['supplier_invoice_date', 'invoice_date'],
    'supplier': ['supplier', 'supplier_name', 'vendor', 'vendor_name', 'party_name'],
    'quantity': ['quantity', 'qty', 'purchased_qty', 'purchase_qty'],
    'rate': ['rate', 'purchase_rate', 'unit_cost', 'cost', 'unit_price'],
    'value': ['value', 'purchase_value', 'amount', 'total_cost', 'total_amount', 'net_amount'],
}

STOCK_COLUMN_ALIASES: dict[str, list[str]] = {
    'product_name': [
        'particulars', 'product_name', 'product', 'item_name', 'item', 'sku_name', 'name', 'product_key',
    ],
    'product_code': ['product_code', 'sku_code', 'sku', 'item_code', 'code'],
    'category': ['category', 'stock_group', 'group', 'product_category'],
    'unit': ['unit', 'uom', 'units'],
    'stock_date': ['stock_date', 'date', 'as_of_date', 'snapshot_date'],
    'available_quantity': [
        'available_quantity', 'closing_stock', 'closing_qty', 'current_stock', 'stock', 'qty', 'quantity', 'on_hand',
    ],
    'rate': ['rate', 'unit_cost', 'cost', 'valuation_rate'],
    'stock_value': ['stock_value', 'closing_value', 'valuation', 'value', 'total_value'],
    'inwards_qty': ['inwards_qty', 'inward_qty', 'inwards_quantity'],
    'inwards_value': ['inwards_value', 'inward_value'],
    'outwards_qty': ['outwards_qty', 'outward_qty', 'outwards_quantity'],
    'outwards_value': ['outwards_value', 'outward_value'],
}


def detect_header_row(raw_df: pd.DataFrame, aliases: dict[str, list[str]], required_keys: set[str], max_scan: int = 15) -> int | None:
    """
    Scan the top `max_scan` rows of a raw DataFrame (read with header=None) to locate the header row.
    Returns the row index if all `required_keys` are matched by aliases, else None.
    """
    if raw_df.empty:
        return None

    best_row: int | None = None
    best_score = -1

    for idx, row in raw_df.head(max_scan).iterrows():
        cells = [normalize_header_text(v) for v in row.tolist()]
        canon_cells = {_canon(c) for c in cells if c}
        if not canon_cells:
            continue

        matched_keys = set()
        for key, alias_list in aliases.items():
            if any(alias in canon_cells for alias in alias_list):
                matched_keys.add(key)

        if required_keys.issubset(matched_keys) and len(matched_keys) > best_score:
            best_row = int(idx)
            best_score = len(matched_keys)

    return best_row


def map_columns(columns: list[str], aliases: dict[str, list[str]]) -> dict[str, str]:
    """
    Map canonical logical field names to the actual DataFrame column names.
    Raises ColumnMappingError if two aliases would ambiguously collide? No — matches in alias priority order
    so exact/preferred aliases win without silently mapping unrelated columns.
    """
    canon_to_actual: dict[str, str] = {}
    for col in columns:
        c = _canon(col)
        if c and c not in canon_to_actual:
            canon_to_actual[c] = col

    mapping: dict[str, str] = {}
    used_actuals: set[str] = set()
    for logical_name, alias_list in aliases.items():
        for alias in alias_list:
            actual = canon_to_actual.get(alias)
            if actual and actual not in used_actuals:
                mapping[logical_name] = actual
                used_actuals.add(actual)
                break

    return mapping
