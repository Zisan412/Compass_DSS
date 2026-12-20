"""Sales dataset cleaning and preprocessing adapted from def_sales_cleaning_(1).ipynb."""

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
    SALES_COLUMN_ALIASES,
    detect_header_row,
    map_columns,
)
from apps.ingestion.services.validation_service import (
    ProcessedDatasetResult,
    build_issue,
    make_cleaned_preview,
    make_raw_preview,
)

TALLY_ACCOUNTING_COLS = [
    'Gross Total',
    'GST SALES',
    'S GST',
    'C GST',
    'Round Off A/c',
    'Discount Ex A/c',
    'Freight & Transport Charges',
    'I GST',
]

TALLY_METADATA_COLS = ['Voucher Ref. No.', 'GSTIN/UIN', 'Narration']


def detect_sales_header(raw_df: pd.DataFrame) -> int:
    """
    Locate the sales header row (reuses def_sales_cleaning detect_sales_header logic
    with flexible column alias support).
    """
    # Try strict Tally header first, then flexible tabular sales header
    tally_row = detect_header_row(
        raw_df,
        SALES_COLUMN_ALIASES,
        {'date', 'product_name', 'voucher_type', 'voucher_number'},
    )
    if tally_row is not None:
        return tally_row

    flex_row = detect_header_row(
        raw_df,
        SALES_COLUMN_ALIASES,
        {'date', 'product_name', 'quantity', 'value'},
    )
    if flex_row is not None:
        return flex_row

    flex_row_rate = detect_header_row(
        raw_df,
        SALES_COLUMN_ALIASES,
        {'date', 'product_name', 'quantity'},
    )
    if flex_row_rate is not None:
        return flex_row_rate

    raise ColumnMappingError(
        'Could not detect a valid Sales header row. Expected columns for Date, Product/Particulars, and Quantity/Value.',
        detected_headers=[str(x) for x in raw_df.iloc[0].dropna().tolist()] if not raw_df.empty else [],
        missing_fields=['date', 'product_name', 'quantity'],
    )


def process_sales_dataframe(raw_df: pd.DataFrame) -> ProcessedDatasetResult:
    """
    Clean and validate a Sales raw DataFrame (read with header=None) following
    def_sales_cleaning_(1).ipynb voucher-header/product-row separation and standardization.
    """
    if raw_df.empty:
        raise ColumnMappingError('The uploaded Sales file contains no rows.')

    header_row = detect_sales_header(raw_df)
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

    mapping = map_columns(list(data.columns), SALES_COLUMN_ALIASES)
    required = {'date', 'product_name', 'quantity', 'value'}
    missing_req = sorted(k for k in required if k not in mapping)
    if missing_req:
        raise ColumnMappingError(
            f'Missing required Sales column(s): {", ".join(missing_req)}.',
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
    code_col = mapping.get('product_code')
    cat_col = mapping.get('category')
    unit_col = mapping.get('unit')
    cust_col = mapping.get('customer')

    # Snapshot raw before cleaning
    raw_snapshot = data.copy()

    # Remove Grand Total / Total rows
    data, grand_total_removed = drop_grand_total_rows(data, prod_col)

    # Tally voucher header forward-fill: detect hierarchical vouchers where header rows
    # carry Date/Voucher metadata (Rate blank, even if total Quantity is populated) and child product rows follow.
    has_child_rows = bool(data[date_col].isna().any())
    rate_blank = parse_numeric_series(data[rate_col]).isna() if rate_col else pd.Series(True, index=data.index)
    qty_blank = parse_numeric_series(data[qty_col]).isna()
    val_blank = parse_numeric_series(data[val_col]).isna()
    header_blank = rate_blank if rate_col else qty_blank

    has_tally_headers = bool(
        has_child_rows
        and (vch_no_col is not None or vch_type_col is not None)
        and (data[date_col].notna() & header_blank).any()
    )

    if has_tally_headers:
        is_voucher_header = data[date_col].notna() & header_blank
        if not cust_col:
            data['Customer'] = data[prod_col].where(is_voucher_header).ffill()
            cust_col = 'Customer'

        ffill_cols = [c for c in [date_col, vch_type_col, vch_no_col] if c is not None]
        data[ffill_cols] = data[ffill_cols].ffill()

        # Preserve voucher metadata & accounting columns if present (matching def_sales_cleaning)
        if vch_no_col:
            data['_voucher_key'] = data[date_col].astype(str) + '|' + data[vch_no_col].astype(str)
            present_meta = [c for c in TALLY_METADATA_COLS if c in data.columns]
            present_acct = [c for c in TALLY_ACCOUNTING_COLS if c in data.columns]

            if present_meta:
                vch_meta = data.groupby('_voucher_key', sort=False)[present_meta].first()
            if present_acct:
                vch_acct = data.groupby('_voucher_key', sort=False)[present_acct].first()

        # Separate voucher headers and serial/narration continuation rows from actual product rows
        is_narration_row = qty_blank & val_blank & rate_blank
        voucher_header_rows = (is_voucher_header | is_narration_row) & data[prod_col].notna()
        non_product_count = int(voucher_header_rows.sum())
        sales_products = data.loc[~voucher_header_rows].copy()

        if vch_no_col and '_voucher_key' in sales_products.columns:
            if present_meta:
                for c in present_meta:
                    sales_products[c] = sales_products['_voucher_key'].map(vch_meta[c])
            if present_acct:
                first_product = ~sales_products['_voucher_key'].duplicated()
                for c in present_acct:
                    sales_products[c] = pd.NA
                    sales_products.loc[first_product, c] = sales_products.loc[first_product, '_voucher_key'].map(vch_acct[c])
            sales_products = sales_products.drop(columns=['_voucher_key'])
    else:
        non_product_count = 0
        sales_products = data.copy()

    # Keep original row number (1-based relative to data rows below header) for traceability
    sales_products['_source_row'] = sales_products.index + header_row + 2

    # Clean numeric fields
    sales_products['_clean_qty'] = parse_numeric_series(sales_products[qty_col])
    sales_products['_clean_val'] = parse_numeric_series(sales_products[val_col])
    sales_products['_clean_rate'] = (
        parse_numeric_series(sales_products[rate_col]) if rate_col else pd.Series(pd.NA, index=sales_products.index)
    )

    # Clean dates
    parsed_dates, date_formats_corrected = parse_date_series(sales_products[date_col])
    sales_products['_clean_date'] = parsed_dates

    # Standardize product names & product key
    raw_names = sales_products[prod_col]
    clean_names = standardize_product_name(raw_names)
    product_keys = make_product_key(clean_names)
    name_standardized_count = int(
        (raw_names.notna() & (raw_names.astype('string') != clean_names)).sum()
    )

    sales_products['product_name'] = clean_names
    sales_products['product_key'] = product_keys
    sales_products['customer_name'] = (
        standardize_product_name(sales_products[cust_col])
        if cust_col and cust_col in sales_products.columns
        else pd.Series(pd.NA, index=sales_products.index)
    )
    sales_products['product_code'] = (
        clean_identifier_series(sales_products[code_col]) if code_col else pd.Series(pd.NA, index=sales_products.index)
    )
    sales_products['category'] = (
        standardize_product_name(sales_products[cat_col]) if cat_col else pd.Series(pd.NA, index=sales_products.index)
    )
    sales_products['unit'] = (
        standardize_product_name(sales_products[unit_col]) if unit_col else pd.Series(pd.NA, index=sales_products.index)
    )
    sales_products['voucher_type'] = (
        clean_identifier_series(sales_products[vch_type_col])
        if vch_type_col and vch_type_col in sales_products.columns
        else pd.Series(pd.NA, index=sales_products.index)
    )
    sales_products['voucher_number'] = (
        clean_identifier_series(sales_products[vch_no_col]) if vch_no_col else pd.Series(pd.NA, index=sales_products.index)
    )
    if 'Voucher Ref. No.' in sales_products.columns:
        sales_products['voucher_ref_no'] = clean_identifier_series(sales_products['Voucher Ref. No.'])
    if 'GSTIN/UIN' in sales_products.columns:
        sales_products['gstin_uin'] = clean_identifier_series(sales_products['GSTIN/UIN'])
    if 'Gross Total' in sales_products.columns:
        sales_products['gross_total'] = parse_numeric_series(sales_products['Gross Total'])
    if 'S GST' in sales_products.columns:
        sales_products['sgst'] = parse_numeric_series(sales_products['S GST'])
    if 'C GST' in sales_products.columns:
        sales_products['cgst'] = parse_numeric_series(sales_products['C GST'])
    if 'I GST' in sales_products.columns:
        sales_products['igst'] = parse_numeric_series(sales_products['I GST'])

    sales_products['sale_date'] = sales_products['_clean_date']
    sales_products['quantity'] = sales_products['_clean_qty']
    sales_products['selling_rate'] = sales_products['_clean_rate']
    sales_products['sales_value'] = sales_products['_clean_val']

    # Validation checks (never invent missing business values)
    issues: list[dict] = []

    missing_name_mask = sales_products['product_name'].isna() | (sales_products['product_name'] == '')
    invalid_date_mask = sales_products['sale_date'].isna()
    missing_qty_mask = sales_products['quantity'].isna()
    invalid_qty_mask = sales_products['quantity'].notna() & (sales_products['quantity'] <= 0)
    missing_val_mask = sales_products['sales_value'].isna()
    invalid_rate_mask = sales_products['selling_rate'].notna() & (sales_products['selling_rate'] < 0)

    for idx, row in sales_products.iterrows():
        row_no = int(row['_source_row'])
        if missing_name_mask.loc[idx]:
            issues.append(build_issue('MISSING', 'Missing product name.', row_no, prod_col, 'error'))
        if invalid_date_mask.loc[idx]:
            issues.append(build_issue('INVALID', f'Invalid or missing sale date: "{row.get(date_col)}".', row_no, date_col, 'error'))
        if missing_qty_mask.loc[idx]:
            issues.append(build_issue('MISSING', 'Missing or non-numeric sales quantity.', row_no, qty_col, 'error'))
        elif invalid_qty_mask.loc[idx]:
            issues.append(build_issue('INVALID', f'Non-positive sales quantity ({row["quantity"]}).', row_no, qty_col, 'error'))
        if missing_val_mask.loc[idx]:
            issues.append(build_issue('MISSING', 'Missing or non-numeric sales value.', row_no, val_col, 'error'))
        if invalid_rate_mask.loc[idx]:
            issues.append(build_issue('INVALID', f'Negative selling rate ({row["selling_rate"]}).', row_no, rate_col, 'warning'))

    valid_mask = ~(missing_name_mask | invalid_date_mask | missing_qty_mask | invalid_qty_mask | missing_val_mask)

    # Duplicate detection without dropping legitimate repeated transactions unless exact match flagged
    dup_subset = ['sale_date', 'voucher_number', 'product_key', 'quantity', 'selling_rate', 'sales_value']
    dup_mask = valid_mask & sales_products.duplicated(subset=dup_subset, keep=False)
    for idx in sales_products.index[dup_mask]:
        row = sales_products.loc[idx]
        issues.append(
            build_issue(
                'DUPLICATE',
                f'Potential duplicate sales line for "{row["product_name"]}" (qty {row["quantity"]}, value {row["sales_value"]}).',
                int(row['_source_row']),
                prod_col,
                'warning',
            )
        )

    valid_df = sales_products.loc[valid_mask].copy().reset_index(drop=True)
    duplicate_count = int((valid_mask & sales_products.duplicated(subset=dup_subset, keep='first')).sum())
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

    cleaned_preview_cols = ['sale_date']
    if cust_col:
        cleaned_preview_cols.append('customer_name')
    cleaned_preview_cols.append('product_name')
    if code_col:
        cleaned_preview_cols.append('product_code')
    if cat_col:
        cleaned_preview_cols.append('category')
    if vch_type_col:
        cleaned_preview_cols.append('voucher_type')
    if vch_no_col:
        cleaned_preview_cols.append('voucher_number')
    for extra_col in ('voucher_ref_no', 'gstin_uin'):
        if extra_col in sales_products.columns and sales_products[extra_col].notna().any():
            cleaned_preview_cols.append(extra_col)
    if unit_col:
        cleaned_preview_cols.append('unit')
    cleaned_preview_cols.append('quantity')
    if rate_col:
        cleaned_preview_cols.append('selling_rate')
    cleaned_preview_cols.append('sales_value')
    for acct_col in ('gross_total', 'sgst', 'cgst', 'igst'):
        if acct_col in sales_products.columns and sales_products[acct_col].notna().any():
            cleaned_preview_cols.append(acct_col)

    cleaned_preview_rows = make_cleaned_preview(sales_products, cleaned_preview_cols, limit=preview_limit)

    stats = {
        'original_row_count': original_row_count,
        'empty_rows_removed': empty_dropped,
        'grand_total_rows_removed': grand_total_removed,
        'non_product_rows_separated': non_product_count,
        'cleaned_row_count': len(sales_products),
        'valid_row_count': len(valid_df),
        'invalid_row_count': invalid_row_count,
        'duplicate_count': duplicate_count,
        'missing_value_count': missing_value_count,
        'date_formats_corrected': date_formats_corrected,
        'product_names_standardized': name_standardized_count,
        'unique_products': int(valid_df['product_key'].nunique()) if not valid_df.empty else 0,
        'total_quantity': float(valid_df['quantity'].sum()) if not valid_df.empty else 0.0,
        'total_value': float(valid_df['sales_value'].sum()) if not valid_df.empty else 0.0,
        'transformation_summary': {
            'voucher_headers_forward_filled': has_tally_headers,
            'empty_rows_removed': empty_dropped,
            'grand_total_rows_removed': grand_total_removed,
            'non_product_rows_separated': non_product_count,
            'date_formats_corrected': date_formats_corrected,
            'product_names_standardized': name_standardized_count,
            'potential_duplicates_flagged': duplicate_count,
        },
    }

    return ProcessedDatasetResult(
        dataset_type='Sales',
        detected_columns=mapping,
        all_headers=list(data.columns),
        cleaned_df=sales_products,
        valid_df=valid_df,
        issues=issues,
        raw_preview_headers=raw_preview_cols,
        raw_preview_rows=raw_preview_rows,
        cleaned_preview_headers=cleaned_preview_cols,
        cleaned_preview_rows=cleaned_preview_rows,
        stats=stats,
    )
