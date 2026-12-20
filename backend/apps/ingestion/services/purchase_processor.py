"""Purchase dataset cleaning and preprocessing adapted from def_purchase_cleaning_(1).ipynb."""

from __future__ import annotations

import pandas as pd

from apps.ingestion.services.cleaning_service import (
    clean_columns,
    clean_identifier_series,
    drop_empty_rows,
    drop_grand_total_rows,
    make_product_key,
    parse_date_series,
    parse_numeric_series,
    standardize_product_name,
)
from apps.ingestion.services.column_mapper import (
    ColumnMappingError,
    PURCHASE_COLUMN_ALIASES,
    detect_header_row,
    map_columns,
)
from apps.ingestion.services.validation_service import (
    ProcessedDatasetResult,
    build_issue,
    make_cleaned_preview,
    make_raw_preview,
)

TALLY_PURCHASE_ACCOUNTING_COLS = [
    'Addl. Cost',
    'Gross Total',
    'GST PURCHASE',
    'S GST',
    'C GST',
    'Round Off A/c',
    'Discount Ex A/c',
    'Freight & Transport Charges',
]


def detect_purchase_header(raw_df: pd.DataFrame) -> int:
    """
    Locate the purchase header row (reuses def_purchase_cleaning detect_purchase_header
    logic with flexible column alias support).
    """
    tally_row = detect_header_row(
        raw_df,
        PURCHASE_COLUMN_ALIASES,
        {'date', 'product_name', 'voucher_type', 'supplier_invoice_no', 'quantity', 'rate', 'value'},
    )
    if tally_row is not None:
        return tally_row

    flex_row = detect_header_row(
        raw_df,
        PURCHASE_COLUMN_ALIASES,
        {'date', 'product_name', 'quantity', 'value'},
    )
    if flex_row is not None:
        return flex_row

    flex_row_rate = detect_header_row(
        raw_df,
        PURCHASE_COLUMN_ALIASES,
        {'date', 'product_name', 'quantity'},
    )
    if flex_row_rate is not None:
        return flex_row_rate

    raise ColumnMappingError(
        'Could not detect a valid Purchase header row. Expected columns for Date, Product/Particulars, and Quantity/Value.',
        detected_headers=[str(x) for x in raw_df.iloc[0].dropna().tolist()] if not raw_df.empty else [],
        missing_fields=['date', 'product_name', 'quantity'],
    )


def process_purchase_dataframe(raw_df: pd.DataFrame) -> ProcessedDatasetResult:
    """
    Clean and validate a Purchase raw DataFrame (read with header=None) following
    def_purchase_cleaning_(1).ipynb invoice/product extraction and standardization.
    """
    if raw_df.empty:
        raise ColumnMappingError('The uploaded Purchase file contains no rows.')

    header_row = detect_purchase_header(raw_df)
    raw_headers_orig = [
        str(val) if pd.notna(val) and str(val).strip() != '' else f'Column_{i + 1}'
        for i, val in enumerate(raw_df.iloc[header_row].tolist())
    ]
    raw_uncleaned = raw_df.iloc[header_row + 1 :].copy()
    raw_uncleaned.columns = raw_headers_orig

    data = raw_df.iloc[header_row + 1 :].copy()
    data.columns = raw_df.iloc[header_row].astype(str)
    data = clean_columns(data).reset_index(drop=True)

    original_row_count = len(data)
    data, empty_dropped = drop_empty_rows(data)

    mapping = map_columns(list(data.columns), PURCHASE_COLUMN_ALIASES)
    required = {'date', 'product_name', 'quantity', 'value'}
    missing_req = sorted(k for k in required if k not in mapping)
    if missing_req:
        raise ColumnMappingError(
            f'Missing required Purchase column(s): {", ".join(missing_req)}.',
            detected_headers=list(data.columns),
            missing_fields=missing_req,
        )

    date_col = mapping['date']
    prod_col = mapping['product_name']
    qty_col = mapping['quantity']
    val_col = mapping['value']
    rate_col = mapping.get('rate')
    vch_type_col = mapping.get('voucher_type')
    vch_no_col = mapping.get('voucher_number')
    sup_inv_no_col = mapping.get('supplier_invoice_no')
    sup_inv_date_col = mapping.get('supplier_invoice_date')
    supplier_col = mapping.get('supplier')
    code_col = mapping.get('product_code')
    cat_col = mapping.get('category')
    unit_col = mapping.get('unit')

    raw_snapshot = data.copy()

    # Remove Grand Total / Total rows
    data, grand_total_removed = drop_grand_total_rows(data, prod_col)

    # Identify Tally invoice-header rows (invoice rows carry Supplier Invoice No./Date with blank Rate,
    # even when total invoice Quantity is populated, followed by child product rows)
    has_child_rows = bool(
        data[date_col].isna().any() or (sup_inv_no_col is not None and data[sup_inv_no_col].isna().any())
    )
    rate_blank = parse_numeric_series(data[rate_col]).isna() if rate_col else pd.Series(True, index=data.index)
    qty_blank = parse_numeric_series(data[qty_col]).isna()
    val_blank = parse_numeric_series(data[val_col]).isna()
    header_blank = rate_blank if rate_col else qty_blank

    has_tally_invoices = bool(
        has_child_rows
        and sup_inv_no_col is not None
        and (data[sup_inv_no_col].notna() & header_blank).any()
    )

    if has_tally_invoices:
        inv_marker = data[sup_inv_no_col].notna() | data[date_col].notna()
        data['Is_Invoice'] = inv_marker & header_blank
        if not supplier_col:
            data['Supplier'] = data[prod_col].where(data['Is_Invoice']).ffill()
            supplier_col = 'Supplier'

        ffill_cols = [
            c
            for c in [date_col, vch_type_col, vch_no_col, sup_inv_no_col, sup_inv_date_col, 'GSTIN/UIN', 'Narration']
            if c is not None and c in data.columns
        ]
        data[ffill_cols] = data[ffill_cols].ffill()

        data['_invoice_key'] = (
            data[date_col].astype(str)
            + '|'
            + data[supplier_col].astype(str)
            + '|'
            + data[sup_inv_no_col].astype(str)
        )
        present_acct = [c for c in TALLY_PURCHASE_ACCOUNTING_COLS if c in data.columns]
        if present_acct:
            inv_acct = data.groupby('_invoice_key', sort=False)[present_acct].first()

        is_narration_row = qty_blank & val_blank & rate_blank
        invoice_header_rows = (data['Is_Invoice'] | is_narration_row) & data[prod_col].notna()
        non_product_count = int(invoice_header_rows.sum())
        products = data.loc[~invoice_header_rows].copy()

        if present_acct:
            first_prod = ~products['_invoice_key'].duplicated()
            for c in present_acct:
                products[c] = pd.NA
                products.loc[first_prod, c] = products.loc[first_prod, '_invoice_key'].map(inv_acct[c])

        products = products.drop(columns=['_invoice_key'])
    else:
        non_product_count = 0
        products = data.copy()

    products['_source_row'] = products.index + header_row + 2

    # Clean numeric columns
    products['_clean_qty'] = parse_numeric_series(products[qty_col])
    products['_clean_val'] = parse_numeric_series(products[val_col])
    products['_clean_rate'] = (
        parse_numeric_series(products[rate_col]) if rate_col else pd.Series(pd.NA, index=products.index)
    )

    # Clean dates
    parsed_dates, date_formats_corrected = parse_date_series(products[date_col])
    products['_clean_date'] = parsed_dates

    # Clean product names & keys
    raw_names = products[prod_col]
    clean_names = standardize_product_name(raw_names)
    product_keys = make_product_key(clean_names)
    name_standardized_count = int(
        (raw_names.notna() & (raw_names.astype('string') != clean_names)).sum()
    )

    products['product_name'] = clean_names
    products['product_key'] = product_keys
    products['product_code'] = (
        clean_identifier_series(products[code_col]) if code_col else pd.Series(pd.NA, index=products.index)
    )
    products['category'] = (
        standardize_product_name(products[cat_col]) if cat_col else pd.Series(pd.NA, index=products.index)
    )
    products['unit'] = (
        standardize_product_name(products[unit_col]) if unit_col else pd.Series(pd.NA, index=products.index)
    )
    products['supplier_name'] = (
        standardize_product_name(products[supplier_col]) if supplier_col else pd.Series(pd.NA, index=products.index)
    )

    products['voucher_type'] = (
        clean_identifier_series(products[vch_type_col])
        if vch_type_col and vch_type_col in products.columns
        else pd.Series(pd.NA, index=products.index)
    )

    # Prefer Supplier Invoice No. when present, otherwise Voucher No.
    clean_sup_inv = clean_identifier_series(products[sup_inv_no_col]) if sup_inv_no_col else pd.Series(pd.NA, index=products.index)
    clean_vch_no = clean_identifier_series(products[vch_no_col]) if vch_no_col else pd.Series(pd.NA, index=products.index)
    products['voucher_number'] = clean_sup_inv.fillna(clean_vch_no)

    if sup_inv_date_col and sup_inv_date_col in products.columns:
        sup_inv_dates, _ = parse_date_series(products[sup_inv_date_col])
        products['supplier_invoice_date'] = sup_inv_dates
    if 'GSTIN/UIN' in products.columns:
        products['gstin_uin'] = clean_identifier_series(products['GSTIN/UIN'])
    if 'Gross Total' in products.columns:
        products['gross_total'] = parse_numeric_series(products['Gross Total'])
    if 'S GST' in products.columns:
        products['sgst'] = parse_numeric_series(products['S GST'])
    if 'C GST' in products.columns:
        products['cgst'] = parse_numeric_series(products['C GST'])

    products['purchase_date'] = products['_clean_date']
    products['quantity'] = products['_clean_qty']
    products['purchase_rate'] = products['_clean_rate']
    products['purchase_value'] = products['_clean_val']

    # Validation checks
    issues: list[dict] = []
    missing_name_mask = products['product_name'].isna() | (products['product_name'] == '')
    invalid_date_mask = products['purchase_date'].isna()
    missing_qty_mask = products['quantity'].isna()
    invalid_qty_mask = products['quantity'].notna() & (products['quantity'] <= 0)
    missing_val_mask = products['purchase_value'].isna()
    invalid_rate_mask = products['purchase_rate'].notna() & (products['purchase_rate'] < 0)

    for idx, row in products.iterrows():
        row_no = int(row['_source_row'])
        if missing_name_mask.loc[idx]:
            issues.append(build_issue('MISSING', 'Missing product name.', row_no, prod_col, 'error'))
        if invalid_date_mask.loc[idx]:
            issues.append(build_issue('INVALID', f'Invalid or missing purchase date: "{row.get(date_col)}".', row_no, date_col, 'error'))
        if missing_qty_mask.loc[idx]:
            issues.append(build_issue('MISSING', 'Missing or non-numeric purchase quantity.', row_no, qty_col, 'error'))
        elif invalid_qty_mask.loc[idx]:
            issues.append(build_issue('INVALID', f'Non-positive purchase quantity ({row["quantity"]}).', row_no, qty_col, 'error'))
        if missing_val_mask.loc[idx]:
            issues.append(build_issue('MISSING', 'Missing or non-numeric purchase value.', row_no, val_col, 'error'))
        if invalid_rate_mask.loc[idx]:
            issues.append(build_issue('INVALID', f'Negative purchase rate ({row["purchase_rate"]}).', row_no, rate_col, 'warning'))

    valid_mask = ~(missing_name_mask | invalid_date_mask | missing_qty_mask | invalid_qty_mask | missing_val_mask)

    # Flag potential duplicates matching def_purchase_cleaning subset (do not silently drop)
    dup_subset = ['purchase_date', 'supplier_name', 'voucher_number', 'product_key', 'quantity', 'purchase_rate', 'purchase_value']
    dup_mask = valid_mask & products.duplicated(subset=dup_subset, keep=False)
    for idx in products.index[dup_mask]:
        row = products.loc[idx]
        issues.append(
            build_issue(
                'DUPLICATE',
                f'Potential duplicate purchase line for "{row["product_name"]}" (qty {row["quantity"]}, value {row["purchase_value"]}).',
                int(row['_source_row']),
                prod_col,
                'warning',
            )
        )

    valid_df = products.loc[valid_mask].copy().reset_index(drop=True)
    duplicate_count = int((valid_mask & products.duplicated(subset=dup_subset, keep='first')).sum())
    missing_value_count = int(missing_name_mask.sum() + missing_qty_mask.sum() + missing_val_mask.sum())
    invalid_row_count = int((~valid_mask).sum())

    preview_limit = 15
    raw_preview_cols = raw_headers_orig
    raw_row_nums = [int(header_row + 2 + i) for i in range(min(preview_limit, len(raw_uncleaned)))]
    raw_preview_rows = make_raw_preview(
        raw_uncleaned,
        raw_preview_cols,
        limit=preview_limit,
        row_numbers=raw_row_nums,
    )

    cleaned_preview_cols = ['purchase_date']
    if supplier_col:
        cleaned_preview_cols.append('supplier_name')
    cleaned_preview_cols.append('product_name')
    if code_col:
        cleaned_preview_cols.append('product_code')
    if cat_col:
        cleaned_preview_cols.append('category')
    if vch_type_col:
        cleaned_preview_cols.append('voucher_type')
    if sup_inv_no_col or vch_no_col:
        cleaned_preview_cols.append('voucher_number')
    for extra_col in ('supplier_invoice_date', 'gstin_uin'):
        if extra_col in products.columns and products[extra_col].notna().any():
            cleaned_preview_cols.append(extra_col)
    if unit_col:
        cleaned_preview_cols.append('unit')
    cleaned_preview_cols.append('quantity')
    if rate_col:
        cleaned_preview_cols.append('purchase_rate')
    cleaned_preview_cols.append('purchase_value')
    for acct_col in ('gross_total', 'sgst', 'cgst'):
        if acct_col in products.columns and products[acct_col].notna().any():
            cleaned_preview_cols.append(acct_col)

    cleaned_preview_rows = make_cleaned_preview(products, cleaned_preview_cols, limit=preview_limit)

    stats = {
        'original_row_count': original_row_count,
        'empty_rows_removed': empty_dropped,
        'grand_total_rows_removed': grand_total_removed,
        'non_product_rows_separated': non_product_count,
        'cleaned_row_count': len(products),
        'valid_row_count': len(valid_df),
        'invalid_row_count': invalid_row_count,
        'duplicate_count': duplicate_count,
        'missing_value_count': missing_value_count,
        'date_formats_corrected': date_formats_corrected,
        'product_names_standardized': name_standardized_count,
        'unique_products': int(valid_df['product_key'].nunique()) if not valid_df.empty else 0,
        'unique_suppliers': int(valid_df['supplier_name'].dropna().nunique()) if not valid_df.empty else 0,
        'total_quantity': float(valid_df['quantity'].sum()) if not valid_df.empty else 0.0,
        'total_value': float(valid_df['purchase_value'].sum()) if not valid_df.empty else 0.0,
        'transformation_summary': {
            'invoice_headers_forward_filled': has_tally_invoices,
            'empty_rows_removed': empty_dropped,
            'grand_total_rows_removed': grand_total_removed,
            'non_product_rows_separated': non_product_count,
            'date_formats_corrected': date_formats_corrected,
            'product_names_standardized': name_standardized_count,
            'potential_duplicates_flagged': duplicate_count,
        },
    }

    return ProcessedDatasetResult(
        dataset_type='Purchase',
        detected_columns=mapping,
        all_headers=list(data.columns),
        cleaned_df=products,
        valid_df=valid_df,
        issues=issues,
        raw_preview_headers=raw_preview_cols,
        raw_preview_rows=raw_preview_rows,
        cleaned_preview_headers=cleaned_preview_cols,
        cleaned_preview_rows=cleaned_preview_rows,
        stats=stats,
    )
