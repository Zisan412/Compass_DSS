"""Stock dataset cleaning and preprocessing adapted from def_stock_cleaning.ipynb."""

from __future__ import annotations

from datetime import date as date_type

from django.utils import timezone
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
    STOCK_COLUMN_ALIASES,
    detect_header_row,
    map_columns,
)
from apps.ingestion.services.validation_service import (
    ProcessedDatasetResult,
    build_issue,
    make_cleaned_preview,
    make_raw_preview,
)


def _detect_tally_stock_summary(raw_df: pd.DataFrame) -> bool:
    """
    Detect Tally Stock Summary report layout (7-column block ending at a 'Grand Total' row
    with group rows such as 'Tubes'/'Tyres' where movement/closing columns are blank).
    """
    if raw_df.empty or raw_df.shape[1] < 7:
        return False
    first_col = raw_df.iloc[:, 0].astype('string').str.strip()
    has_grand_total = (first_col.str.casefold() == 'grand total').any()
    if not has_grand_total:
        return False

    # Check if top rows contain Tally Stock Summary headers ("Particulars", "Closing", "Inwards", "Outwards")
    top_text = ' '.join(
        raw_df.head(8).fillna('').astype(str).values.ravel().tolist()
    ).lower()
    return ('closing' in top_text and ('inwards' in top_text or 'outwards' in top_text)) or 'stock summary' in top_text


def _process_tally_stock_summary(raw_df: pd.DataFrame, snapshot_date: date_type) -> ProcessedDatasetResult:
    """Exact generalized equivalent of clean_stock_data() in def_stock_cleaning.ipynb."""
    first_col = raw_df.iloc[:, 0].astype('string').str.strip()
    grand_total_rows = raw_df.index[first_col.str.casefold() == 'grand total']
    if len(grand_total_rows) == 0:
        raise ColumnMappingError('Grand Total row not found in Tally stock summary report.')
    grand_total_idx = int(grand_total_rows[0])

    # Identify where stock rows begin: either first group header row (col 0 present, cols 1..6 all NaN)
    # after the header block, or row 6 fallback
    candidate = raw_df.iloc[:grand_total_idx, :7].copy()
    numeric_cols_idx = [1, 2, 3, 4, 5, 6]
    all_num_blank = candidate.iloc[:, numeric_cols_idx].isna().all(axis=1)
    non_empty_label = first_col.iloc[:grand_total_idx].notna() & (first_col.iloc[:grand_total_idx] != '')

    # Skip report title / column header rows (look for rows after row >= 3 that look like group headers or data)
    header_markers = first_col.iloc[:grand_total_idx].str.casefold().isin({'particulars', 'stock summary', 'item name'})
    start_after = int(header_markers[header_markers].index.max()) + 1 if header_markers.any() else 0

    # Find first group row or first numeric stock row after header
    data_start = start_after
    for idx in range(start_after, grand_total_idx):
        row_nums = parse_numeric_series(raw_df.iloc[idx, 1:7])
        is_group = bool(non_empty_label.iloc[idx] and all_num_blank.iloc[idx])
        is_item = bool(non_empty_label.iloc[idx] and row_nums.notna().any())
        if is_group or is_item:
            # Avoid picking non-numeric Tally sub-header text like "Quantity" / "Value"
            label_lower = str(first_col.iloc[idx]).lower()
            if label_lower in {'quantity', 'value', 'inwards', 'outwards', 'closing', 'closing balance'}:
                continue
            data_start = idx
            break

    raw_stock_headers = [
        'Particulars',
        'Inwards Quantity',
        'Inwards Value',
        'Outwards Quantity',
        'Outwards Value',
        'Closing Balance Quantity',
        'Closing Balance Value',
    ]
    raw_uncleaned = raw_df.iloc[data_start:grand_total_idx, :7].copy()
    raw_uncleaned.columns = raw_stock_headers

    stock_data = raw_df.iloc[data_start:grand_total_idx, :7].copy()
    stock_data.columns = [
        'Product_Key',
        'Inwards_Qty',
        'Inwards_Value',
        'Outwards_Qty',
        'Outwards_Value',
        'Closing_Qty',
        'Closing_Value',
    ]
    raw_snapshot = stock_data.copy()
    original_row_count = len(stock_data)

    # Identify stock group rows dynamically (non-empty col 0 and all 6 numeric columns blank)
    is_group_row = (
        stock_data['Product_Key'].notna()
        & (stock_data['Product_Key'].astype('string').str.strip() != '')
        & stock_data[['Inwards_Qty', 'Inwards_Value', 'Outwards_Qty', 'Outwards_Value', 'Closing_Qty', 'Closing_Value']]
        .isna()
        .all(axis=1)
    )
    stock_data['Stock_Group'] = stock_data['Product_Key'].where(is_group_row).ffill()
    group_rows_removed = int(is_group_row.sum())
    stock_data = stock_data.loc[~is_group_row].copy()

    # Clean product names
    raw_names = stock_data['Product_Key']
    stock_data['Product_Key'] = standardize_product_name(stock_data['Product_Key'])
    stock_data = stock_data[stock_data['Product_Key'].notna() & (stock_data['Product_Key'] != '')].copy()
    stock_data['_source_row'] = stock_data.index + 1

    # Convert numeric columns
    for col in ['Inwards_Qty', 'Inwards_Value', 'Outwards_Qty', 'Outwards_Value', 'Closing_Qty', 'Closing_Value']:
        stock_data[col] = parse_numeric_series(stock_data[col])

    # Blank movement values mean no recorded movement (preserved from def_stock_cleaning.ipynb)
    movement_cols = ['Inwards_Qty', 'Inwards_Value', 'Outwards_Qty', 'Outwards_Value']
    stock_data[movement_cols] = stock_data[movement_cols].fillna(0)

    # Quality flags (do not delete negative stock, per def_stock_cleaning.ipynb)
    stock_data['Is_Negative_Stock'] = stock_data['Closing_Qty'] < 0
    stock_data['Is_Negative_Stock_Value'] = stock_data['Closing_Value'] < 0
    stock_data['Is_Missing_Closing_Value'] = stock_data['Closing_Value'].isna()
    stock_data['Is_Potential_Duplicate'] = stock_data['Product_Key'].str.casefold().duplicated(keep=False)

    stock_data['product_name'] = stock_data['Product_Key']
    stock_data['product_key'] = make_product_key(stock_data['Product_Key'])
    stock_data['product_code'] = pd.Series(pd.NA, index=stock_data.index)
    stock_data['category'] = standardize_product_name(stock_data['Stock_Group'])
    stock_data['unit'] = pd.Series(pd.NA, index=stock_data.index)
    stock_data['stock_date'] = pd.Timestamp(snapshot_date)
    stock_data['inwards_quantity'] = stock_data['Inwards_Qty']
    stock_data['inwards_value'] = stock_data['Inwards_Value']
    stock_data['outwards_quantity'] = stock_data['Outwards_Qty']
    stock_data['outwards_value'] = stock_data['Outwards_Value']
    stock_data['available_quantity'] = stock_data['Closing_Qty']
    stock_data['stock_value'] = stock_data['Closing_Value']

    issues = _collect_stock_issues(stock_data, prod_col='Product_Key', qty_col='Closing_Qty', val_col='Closing_Value')

    valid_mask = stock_data['product_name'].notna() & (stock_data['product_name'] != '') & stock_data['available_quantity'].notna()
    valid_df = stock_data.loc[valid_mask].copy().reset_index(drop=True)

    preview_limit = 15
    raw_preview_cols = raw_stock_headers
    raw_row_nums = [int(data_start + 1 + i) for i in range(min(preview_limit, len(raw_uncleaned)))]
    raw_preview_rows = make_raw_preview(
        raw_uncleaned,
        raw_preview_cols,
        limit=preview_limit,
        row_numbers=raw_row_nums,
    )

    cleaned_preview_cols = ['stock_date', 'product_name']
    if stock_data['category'].notna().any():
        cleaned_preview_cols.append('category')
    cleaned_preview_cols.extend([
        'inwards_quantity',
        'inwards_value',
        'outwards_quantity',
        'outwards_value',
        'available_quantity',
        'stock_value',
    ])
    cleaned_preview_rows = make_cleaned_preview(stock_data, cleaned_preview_cols, limit=preview_limit)

    raw_names_aligned = raw_names.loc[stock_data.index]
    name_standardized_count = int((raw_names_aligned.notna() & (raw_names_aligned.astype('string') != stock_data['Product_Key'])).sum())
    duplicate_count = int(stock_data['Product_Key'].str.casefold().duplicated(keep='first').sum())
    missing_value_count = int(stock_data['Is_Missing_Closing_Value'].sum() + stock_data['Closing_Qty'].isna().sum())

    stats = {
        'original_row_count': original_row_count,
        'group_rows_removed': group_rows_removed,
        'cleaned_row_count': len(stock_data),
        'valid_row_count': len(valid_df),
        'invalid_row_count': int((~valid_mask).sum()),
        'negative_stock_count': int(stock_data['Is_Negative_Stock'].fillna(False).sum()),
        'negative_stock_value_count': int(stock_data['Is_Negative_Stock_Value'].fillna(False).sum()),
        'duplicate_count': duplicate_count,
        'missing_value_count': missing_value_count,
        'date_formats_corrected': 0,
        'product_names_standardized': name_standardized_count,
        'unique_products': int(valid_df['product_key'].nunique()) if not valid_df.empty else 0,
        'total_closing_quantity': float(valid_df['available_quantity'].sum()) if not valid_df.empty else 0.0,
        'total_stock_value': float(valid_df['stock_value'].dropna().sum()) if not valid_df.empty else 0.0,
        'transformation_summary': {
            'tally_stock_summary_detected': True,
            'group_rows_extracted_and_removed': group_rows_removed,
            'movement_blanks_filled_zero': True,
            'negative_stock_flagged': int(stock_data['Is_Negative_Stock'].fillna(False).sum()),
            'missing_closing_values_preserved_null': int(stock_data['Is_Missing_Closing_Value'].sum()),
            'product_names_standardized': name_standardized_count,
        },
    }

    return ProcessedDatasetResult(
        dataset_type='Stock',
        detected_columns={
            'product_name': 'Product_Key',
            'category': 'Stock_Group',
            'available_quantity': 'Closing_Qty',
            'stock_value': 'Closing_Value',
        },
        all_headers=list(raw_snapshot.columns),
        cleaned_df=stock_data,
        valid_df=valid_df,
        issues=issues,
        raw_preview_headers=raw_preview_cols,
        raw_preview_rows=raw_preview_rows,
        cleaned_preview_headers=cleaned_preview_cols,
        cleaned_preview_rows=cleaned_preview_rows,
        stats=stats,
    )


def _collect_stock_issues(
    stock_df: pd.DataFrame,
    prod_col: str,
    qty_col: str,
    val_col: str | None,
) -> list[dict]:
    issues: list[dict] = []
    for _, row in stock_df.iterrows():
        row_no = int(row['_source_row'])
        if pd.isna(row['product_name']) or row['product_name'] == '':
            issues.append(build_issue('MISSING', 'Missing product name.', row_no, prod_col, 'error'))
        if pd.isna(row['available_quantity']):
            issues.append(build_issue('MISSING', 'Missing or non-numeric available stock quantity.', row_no, qty_col, 'error'))
        elif row['available_quantity'] < 0:
            issues.append(
                build_issue(
                    'INVALID',
                    f'Negative stock quantity ({row["available_quantity"]}) for "{row["product_name"]}".',
                    row_no,
                    qty_col,
                    'warning',
                )
            )
        if pd.isna(row['stock_value']):
            issues.append(
                build_issue(
                    'MISSING',
                    f'Missing stock value for "{row["product_name"]}" (preserved as NULL).',
                    row_no,
                    val_col or 'stock_value',
                    'warning',
                )
            )
        elif row['stock_value'] < 0:
            issues.append(
                build_issue(
                    'INVALID',
                    f'Negative stock value ({row["stock_value"]}) for "{row["product_name"]}".',
                    row_no,
                    val_col or 'stock_value',
                    'warning',
                )
            )
        if bool(row.get('Is_Potential_Duplicate')):
            issues.append(
                build_issue(
                    'DUPLICATE',
                    f'Duplicate stock entry detected for "{row["product_name"]}".',
                    row_no,
                    prod_col,
                    'warning',
                )
            )
    return issues


def process_stock_dataframe(raw_df: pd.DataFrame, snapshot_date: date_type | None = None) -> ProcessedDatasetResult:
    """
    Clean and validate a Stock raw DataFrame (read with header=None), supporting both
    Tally Stock Summary reports (def_stock_cleaning.ipynb) and flat tabular CSV/Excel files.
    """
    if raw_df.empty:
        raise ColumnMappingError('The uploaded Stock file contains no rows.')

    resolved_date = snapshot_date or timezone.localdate()

    if _detect_tally_stock_summary(raw_df):
        return _process_tally_stock_summary(raw_df, resolved_date)

    header_row = detect_header_row(raw_df, STOCK_COLUMN_ALIASES, {'product_name', 'available_quantity'})
    if header_row is None:
        raise ColumnMappingError(
            'Could not detect a valid Stock header row. Expected columns for Product/Item Name and Available Quantity/Closing Stock.',
            detected_headers=[str(x) for x in raw_df.iloc[0].dropna().tolist()] if not raw_df.empty else [],
            missing_fields=['product_name', 'available_quantity'],
        )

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

    mapping = map_columns(list(data.columns), STOCK_COLUMN_ALIASES)
    missing_req = sorted(k for k in ('product_name', 'available_quantity') if k not in mapping)
    if missing_req:
        raise ColumnMappingError(
            f'Missing required Stock column(s): {", ".join(missing_req)}.',
            detected_headers=list(data.columns),
            missing_fields=missing_req,
        )

    prod_col = mapping['product_name']
    qty_col = mapping['available_quantity']
    code_col = mapping.get('product_code')
    cat_col = mapping.get('category')
    unit_col = mapping.get('unit')
    date_col = mapping.get('stock_date')
    val_col = mapping.get('stock_value')
    rate_col = mapping.get('rate')
    in_qty_col = mapping.get('inwards_qty')
    in_val_col = mapping.get('inwards_value')
    out_qty_col = mapping.get('outwards_qty')
    out_val_col = mapping.get('outwards_value')

    raw_snapshot = data.copy()
    data, grand_total_removed = drop_grand_total_rows(data, prod_col)
    data['_source_row'] = data.index + header_row + 2

    raw_names = data[prod_col]
    data['product_name'] = standardize_product_name(data[prod_col])
    data['product_key'] = make_product_key(data['product_name'])
    data['product_code'] = (
        clean_identifier_series(data[code_col]) if code_col else pd.Series(pd.NA, index=data.index)
    )
    data['category'] = (
        standardize_product_name(data[cat_col]) if cat_col else pd.Series(pd.NA, index=data.index)
    )
    data['unit'] = (
        standardize_product_name(data[unit_col]) if unit_col else pd.Series(pd.NA, index=data.index)
    )
    data['available_quantity'] = parse_numeric_series(data[qty_col])

    data['unit_rate'] = parse_numeric_series(data[rate_col]) if rate_col else pd.Series(pd.NA, index=data.index)
    if in_qty_col:
        data['inwards_quantity'] = parse_numeric_series(data[in_qty_col])
    if in_val_col:
        data['inwards_value'] = parse_numeric_series(data[in_val_col])
    if out_qty_col:
        data['outwards_quantity'] = parse_numeric_series(data[out_qty_col])
    if out_val_col:
        data['outwards_value'] = parse_numeric_series(data[out_val_col])

    if val_col:
        data['stock_value'] = parse_numeric_series(data[val_col])
    elif rate_col:
        # Compute stock_value only if rate and quantity are both explicitly present
        data['stock_value'] = data['available_quantity'] * data['unit_rate']
    else:
        data['stock_value'] = pd.Series(pd.NA, index=data.index)

    date_formats_corrected = 0
    if date_col:
        parsed_dates, date_formats_corrected = parse_date_series(data[date_col])
        data['stock_date'] = parsed_dates.fillna(pd.Timestamp(resolved_date))
    else:
        data['stock_date'] = pd.Timestamp(resolved_date)

    data['Is_Negative_Stock'] = data['available_quantity'] < 0
    data['Is_Negative_Stock_Value'] = data['stock_value'] < 0
    data['Is_Missing_Closing_Value'] = data['stock_value'].isna()
    data['Is_Potential_Duplicate'] = data['product_key'].duplicated(keep=False)

    issues = _collect_stock_issues(data, prod_col=prod_col, qty_col=qty_col, val_col=val_col)

    valid_mask = data['product_name'].notna() & (data['product_name'] != '') & data['available_quantity'].notna()
    valid_df = data.loc[valid_mask].copy().reset_index(drop=True)

    preview_limit = 15
    raw_preview_cols = raw_headers_orig
    raw_row_nums = [int(header_row + 2 + i) for i in range(min(preview_limit, len(raw_uncleaned)))]
    raw_preview_rows = make_raw_preview(
        raw_uncleaned,
        raw_preview_cols,
        limit=preview_limit,
        row_numbers=raw_row_nums,
    )

    cleaned_preview_cols = ['stock_date']
    if code_col:
        cleaned_preview_cols.append('product_code')
    cleaned_preview_cols.append('product_name')
    if cat_col:
        cleaned_preview_cols.append('category')
    if unit_col:
        cleaned_preview_cols.append('unit')
    for mv_col in ('inwards_quantity', 'inwards_value', 'outwards_quantity', 'outwards_value'):
        if mv_col in data.columns:
            cleaned_preview_cols.append(mv_col)
    cleaned_preview_cols.append('available_quantity')
    if rate_col:
        cleaned_preview_cols.append('unit_rate')
    cleaned_preview_cols.append('stock_value')

    cleaned_preview_rows = make_cleaned_preview(data, cleaned_preview_cols, limit=preview_limit)

    name_standardized_count = int((raw_names.notna() & (raw_names.astype('string') != data['product_name'])).sum())
    duplicate_count = int(data['product_key'].duplicated(keep='first').sum())
    missing_value_count = int(data['Is_Missing_Closing_Value'].sum() + data['available_quantity'].isna().sum())

    stats = {
        'original_row_count': original_row_count,
        'empty_rows_removed': empty_dropped,
        'grand_total_rows_removed': grand_total_removed,
        'cleaned_row_count': len(data),
        'valid_row_count': len(valid_df),
        'invalid_row_count': int((~valid_mask).sum()),
        'negative_stock_count': int(data['Is_Negative_Stock'].fillna(False).sum()),
        'negative_stock_value_count': int(data['Is_Negative_Stock_Value'].fillna(False).sum()),
        'duplicate_count': duplicate_count,
        'missing_value_count': missing_value_count,
        'date_formats_corrected': date_formats_corrected,
        'product_names_standardized': name_standardized_count,
        'unique_products': int(valid_df['product_key'].nunique()) if not valid_df.empty else 0,
        'total_closing_quantity': float(valid_df['available_quantity'].sum()) if not valid_df.empty else 0.0,
        'total_stock_value': float(valid_df['stock_value'].dropna().sum()) if not valid_df.empty else 0.0,
        'transformation_summary': {
            'tally_stock_summary_detected': False,
            'empty_rows_removed': empty_dropped,
            'grand_total_rows_removed': grand_total_removed,
            'date_formats_corrected': date_formats_corrected,
            'product_names_standardized': name_standardized_count,
            'negative_stock_flagged': int(data['Is_Negative_Stock'].fillna(False).sum()),
        },
    }

    return ProcessedDatasetResult(
        dataset_type='Stock',
        detected_columns=mapping,
        all_headers=list(data.columns),
        cleaned_df=data,
        valid_df=valid_df,
        issues=issues,
        raw_preview_headers=raw_preview_cols,
        raw_preview_rows=raw_preview_rows,
        cleaned_preview_headers=cleaned_preview_cols,
        cleaned_preview_rows=cleaned_preview_rows,
        stats=stats,
    )
