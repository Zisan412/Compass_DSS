"""Shared Pandas cleaning primitives adapted from the COMPASS notebooks."""

from __future__ import annotations

import re
import pandas as pd


def normalize_header_text(value: object) -> str:
    """Clean column header strings: replace NBSP, collapse whitespace, strip."""
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return ''
    text = str(value).replace('\xa0', ' ')
    text = re.sub(r'\s+', ' ', text).strip()
    return text


def clean_columns(df: pd.DataFrame) -> pd.DataFrame:
    """Normalize DataFrame column names in the exact style of the COMPASS notebooks."""
    out = df.copy()
    out.columns = [normalize_header_text(col) for col in out.columns]
    return out


def drop_empty_rows(df: pd.DataFrame) -> tuple[pd.DataFrame, int]:
    """Remove completely blank rows (all NaN or empty strings) and return (cleaned_df, dropped_count)."""
    if df.empty:
        return df.copy(), 0
    is_blank = df.apply(
        lambda col: col.isna() | col.astype('string').str.strip().eq('')
    ).all(axis=1)
    dropped = int(is_blank.sum())
    return df.loc[~is_blank].copy(), dropped


def drop_grand_total_rows(df: pd.DataFrame, label_col: str) -> tuple[pd.DataFrame, int]:
    """Remove report-level Grand Total / Total summary rows based on the label column."""
    if df.empty or label_col not in df.columns:
        return df.copy(), 0
    normalized = df[label_col].astype('string').str.strip().str.casefold()
    is_total = normalized.isin({'grand total', 'total'})
    removed = int(is_total.sum())
    return df.loc[~is_total].copy(), removed


def standardize_product_name(series: pd.Series) -> pd.Series:
    """Trim and collapse internal whitespace in product names without destroying readable text."""
    return (
        series.astype('string')
        .str.replace('\xa0', ' ', regex=False)
        .str.replace(r'\s+', ' ', regex=True)
        .str.strip()
    )


def make_product_key(series: pd.Series) -> pd.Series:
    """Create canonical uppercase Product_Key matching def_sales_cleaning and def_purchase_cleaning."""
    return (
        series.astype('string')
        .str.replace('\xa0', ' ', regex=False)
        .str.replace(r'\s+', ' ', regex=True)
        .str.strip()
        .str.upper()
    )


def parse_numeric_series(series: pd.Series) -> pd.Series:
    """Clean currency symbols/commas/Tally units and coerce to numeric values."""
    cleaned = (
        series.astype('string')
        .str.replace('\xa0', ' ', regex=False)
        .str.replace('₹', '', regex=False)
        .str.replace(',', '', regex=False)
        .str.strip()
        .str.replace(
            r'(?i)\s*(?:/\s*(?:pc|pcs|set|sets|nos|no|unit|units)|(?:pc|pcs|set|sets|nos|dr|cr))\.?$',
            '',
            regex=True,
        )
        .str.strip()
    )
    cleaned = cleaned.replace({'': pd.NA, 'nan': pd.NA, 'None': pd.NA, 'NA': pd.NA, '<NA>': pd.NA})
    return pd.to_numeric(cleaned, errors='coerce')


def parse_date_series(series: pd.Series) -> tuple[pd.Series, int]:
    """
    Parse dates consistently (supporting ISO YYYY-MM-DD, DD-MM-YYYY, DD/MM/YYYY,
    DD MMM YYYY, Excel serial/datetime values). Returns (parsed_datetime_series, normalized_count).
    """
    if series.empty:
        return pd.to_datetime(series, errors='coerce'), 0

    raw_non_null = series.notna()
    # Native Excel/pandas datetime64 columns normalize timestamp objects (e.g. 2026-04-01 00:00:00) to YYYY-MM-DD
    if pd.api.types.is_datetime64_any_dtype(series):
        parsed = pd.to_datetime(series, errors='coerce')
        return parsed, int(parsed.notna().sum())

    # Try standard / day-first parsing for mixed Tally & CSV date formats
    text = series.astype('string').str.strip()
    iso_mask = text.str.match(r'^\d{4}[-/]\d{1,2}[-/]\d{1,2}', na=False)

    parsed = pd.Series(pd.NaT, index=series.index, dtype='datetime64[ns]')
    if iso_mask.any():
        parsed.loc[iso_mask] = pd.to_datetime(series.loc[iso_mask], errors='coerce', format='mixed')
    non_iso = ~iso_mask & raw_non_null
    if non_iso.any():
        parsed.loc[non_iso] = pd.to_datetime(series.loc[non_iso], errors='coerce', dayfirst=True, format='mixed')

    # Fallback if format='mixed' left any valid native Timestamp objects unparsed
    still_na = raw_non_null & parsed.isna()
    if still_na.any():
        parsed.loc[still_na] = pd.to_datetime(series.loc[still_na], errors='coerce')

    # Count rows whose raw representation changed when normalized to canonical YYYY-MM-DD
    valid = parsed.notna() & raw_non_null
    normalized_count = 0
    if valid.any():
        formatted = parsed.loc[valid].dt.strftime('%Y-%m-%d')
        raw_str = series.loc[valid].astype('string').str.strip()
        normalized_count = int((formatted != raw_str).sum())

    return parsed, normalized_count


def clean_identifier_series(series: pd.Series) -> pd.Series:
    """Clean voucher/invoice/SKU codes (strip trailing '.0' from Excel floats and trim)."""
    cleaned = (
        series.astype('string')
        .str.replace('\xa0', ' ', regex=False)
        .str.replace(r'\.0$', '', regex=True)
        .str.strip()
    )
    return cleaned.replace({'': pd.NA, 'nan': pd.NA, 'None': pd.NA, '<NA>': pd.NA})
