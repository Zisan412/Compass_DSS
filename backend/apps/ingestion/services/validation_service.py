"""Validation and preview-building utilities for ingestion batches."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import pandas as pd


@dataclass
class PreviewRow:
    row_number: int
    raw: dict[str, Any]
    cleaned: dict[str, Any]
    dirty_fields: list[str] = field(default_factory=list)


@dataclass
class ProcessedDatasetResult:
    dataset_type: str  # 'Sales', 'Purchase', 'Stock'
    detected_columns: dict[str, str]
    all_headers: list[str]
    cleaned_df: pd.DataFrame
    valid_df: pd.DataFrame
    issues: list[dict[str, Any]]
    raw_preview_headers: list[str]
    raw_preview_rows: list[dict[str, Any]]
    cleaned_preview_headers: list[str]
    cleaned_preview_rows: list[dict[str, Any]]
    stats: dict[str, Any]


def safe_json_scalar(val: Any) -> Any:
    """Convert cleaned pandas/numpy scalars into canonical JSON-serializable values."""
    if val is None:
        return None
    try:
        if pd.isna(val):
            return None
    except (TypeError, ValueError):
        pass
    if isinstance(val, pd.Timestamp):
        return val.strftime('%Y-%m-%d')
    if hasattr(val, 'strftime') and not isinstance(val, str):
        return val.strftime('%Y-%m-%d')
    if hasattr(val, 'item'):
        val = val.item()
    if isinstance(val, float):
        return round(val, 2)
    return val


def safe_raw_scalar(val: Any) -> Any:
    """Convert raw source cell values to JSON without formatting, rounding, or cleaning."""
    if val is None:
        return None
    try:
        if pd.isna(val):
            return None
    except (TypeError, ValueError):
        pass
    if isinstance(val, pd.Timestamp):
        return val.isoformat(sep=' ')
    if hasattr(val, 'isoformat') and not isinstance(val, str):
        return str(val)
    if hasattr(val, 'item'):
        val = val.item()
    return val


def build_issue(
    issue_type: str,
    message: str,
    row_number: int | None = None,
    column_name: str | None = None,
    severity: str = 'warning',
) -> dict[str, Any]:
    """Construct a ValidationIssue payload compatible with the `validation_issues` DB table."""
    return {
        'row_number': int(row_number) if row_number is not None else None,
        'column_name': column_name[:100] if column_name else None,
        'issue_type': issue_type,  # MISSING, DUPLICATE, INVALID
        'message': message,
        'severity': severity,  # returned in API preview/summary; not stored as extra DB column
    }


def make_raw_preview(
    raw_df: pd.DataFrame,
    raw_columns: list[str],
    limit: int = 12,
    row_numbers: list[int] | None = None,
) -> list[dict[str, Any]]:
    """Build faithful uncleaned preview rows directly from the source Excel/CSV rows."""
    raw_rows: list[dict[str, Any]] = []
    sample_raw = raw_df.head(limit)
    for seq, (_, r_row) in enumerate(sample_raw.iterrows()):
        row_label = row_numbers[seq] if row_numbers and seq < len(row_numbers) else seq + 1
        r_dict: dict[str, Any] = {'_row': row_label}
        for col in raw_columns:
            r_dict[col] = safe_raw_scalar(r_row.get(col))
        raw_rows.append(r_dict)
    return raw_rows


def make_cleaned_preview(
    cleaned_df: pd.DataFrame,
    cleaned_columns: list[str],
    limit: int = 12,
) -> list[dict[str, Any]]:
    """Build standardized preview rows from the cleaned DataFrame."""
    cleaned_rows: list[dict[str, Any]] = []
    sample_cleaned = cleaned_df.head(limit)
    for seq, (_, c_row) in enumerate(sample_cleaned.iterrows(), start=1):
        c_dict: dict[str, Any] = {'_row': seq}
        for col in cleaned_columns:
            c_dict[col] = safe_json_scalar(c_row.get(col))
        cleaned_rows.append(c_dict)
    return cleaned_rows


def make_preview_comparison(
    raw_df: pd.DataFrame,
    cleaned_df: pd.DataFrame,
    raw_columns: list[str],
    cleaned_columns: list[str],
    limit: int = 8,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Build raw vs. cleaned preview rows aligned by index when possible."""
    raw_rows: list[dict[str, Any]] = []
    cleaned_rows: list[dict[str, Any]] = []

    sample_cleaned = cleaned_df.head(limit)
    for seq, (idx, c_row) in enumerate(sample_cleaned.iterrows(), start=1):
        c_dict = {'_row': seq}
        for col in cleaned_columns:
            c_dict[col] = safe_json_scalar(c_row.get(col))
        cleaned_rows.append(c_dict)

        r_dict = {'_row': seq}
        if idx in raw_df.index:
            r_row = raw_df.loc[idx]
            for col in raw_columns:
                r_dict[col] = safe_json_scalar(r_row.get(col))
        else:
            for col in raw_columns:
                r_dict[col] = None
        raw_rows.append(r_dict)

    return raw_rows, cleaned_rows
