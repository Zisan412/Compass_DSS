"""File parsing and secure local storage helpers for CSV, XLSX, and XLS uploads."""

from __future__ import annotations

import os
from pathlib import Path
import re
from typing import IO, Union

from django.conf import settings
import pandas as pd

ALLOWED_EXTENSIONS = {'.csv', '.xlsx', '.xls'}
MAX_UPLOAD_BYTES = getattr(settings, 'INGESTION_MAX_UPLOAD_BYTES', 10 * 1024 * 1024)


class FileParseError(ValueError):
    """Raised when an uploaded file has an invalid extension, size, or unreadable format."""


def validate_uploaded_file(uploaded_file) -> str:
    """Validate extension, non-empty content, and max file size; return lowercase extension."""
    file_name = getattr(uploaded_file, 'name', '') or ''
    ext = os.path.splitext(file_name)[1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise FileParseError(
            f'Unsupported file format "{ext or "unknown"}". Please upload CSV (.csv) or Excel (.xlsx, .xls) files.'
        )

    size = getattr(uploaded_file, 'size', None)
    if size is not None:
        if size <= 0:
            raise FileParseError('The uploaded file is empty.')
        if size > MAX_UPLOAD_BYTES:
            max_mb = MAX_UPLOAD_BYTES // (1024 * 1024)
            raise FileParseError(f'File exceeds the maximum allowed size of {max_mb} MB.')

    return ext


def _sanitize_filename(file_name: str) -> str:
    base = os.path.basename(file_name or 'upload.csv')
    cleaned = re.sub(r'[^A-Za-z0-9._-]+', '_', base).strip('._')
    return cleaned or 'upload.csv'


def get_batch_storage_dir(business_id: int, batch_id: int) -> Path:
    """Return the storage directory for a specific business and upload batch."""
    media_root = Path(getattr(settings, 'MEDIA_ROOT', Path(settings.BASE_DIR) / 'media'))
    return media_root / 'ingestion' / f'business_{business_id}' / f'batch_{batch_id}'


def save_batch_file(uploaded_file, business_id: int, batch_id: int) -> Path:
    """Persist the original uploaded file safely under MEDIA_ROOT and return its Path."""
    storage_dir = get_batch_storage_dir(business_id, batch_id)
    storage_dir.mkdir(parents=True, exist_ok=True)
    safe_name = _sanitize_filename(getattr(uploaded_file, 'name', 'upload.csv'))
    target_path = storage_dir / safe_name

    if hasattr(uploaded_file, 'seek'):
        uploaded_file.seek(0)

    with open(target_path, 'wb') as destination:
        if hasattr(uploaded_file, 'chunks'):
            for chunk in uploaded_file.chunks():
                destination.write(chunk)
        else:
            destination.write(uploaded_file.read())

    if hasattr(uploaded_file, 'seek'):
        uploaded_file.seek(0)

    return target_path


def find_saved_batch_file(business_id: int, batch_id: int) -> Path | None:
    """Locate the saved original uploaded file for a batch if present."""
    storage_dir = get_batch_storage_dir(business_id, batch_id)
    if not storage_dir.exists():
        return None
    for item in storage_dir.iterdir():
        if item.is_file() and item.suffix.lower() in ALLOWED_EXTENSIONS:
            return item
    return None


def read_raw_tabular_file(source: Union[str, Path, IO[bytes]], file_name: str | None = None) -> pd.DataFrame:
    """
    Read a CSV, XLSX, or XLS file with header=None so multi-row report headers
    (e.g. Tally exports) can be detected reliably before column assignment.
    """
    resolved_name = file_name or (str(source) if isinstance(source, (str, Path)) else getattr(source, 'name', ''))
    ext = os.path.splitext(resolved_name)[1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise FileParseError(f'Unsupported file format "{ext}".')

    try:
        if isinstance(source, (str, Path)):
            if ext == '.csv':
                return _read_csv_with_fallback(source)
            engine = 'openpyxl' if ext == '.xlsx' else 'xlrd'
            return pd.read_excel(source, header=None, sheet_name=0, engine=engine)

        if hasattr(source, 'seek'):
            source.seek(0)

        if ext == '.csv':
            df = _read_csv_with_fallback(source)
        else:
            engine = 'openpyxl' if ext == '.xlsx' else 'xlrd'
            df = pd.read_excel(source, header=None, sheet_name=0, engine=engine)

        if hasattr(source, 'seek'):
            source.seek(0)
        return df
    except FileParseError:
        raise
    except Exception as exc:
        raise FileParseError(f'Unable to parse "{os.path.basename(resolved_name)}": {exc}') from exc


def _read_csv_with_fallback(source) -> pd.DataFrame:
    last_error: Exception | None = None
    for encoding in ('utf-8-sig', 'utf-8', 'cp1252', 'latin1'):
        try:
            if hasattr(source, 'seek'):
                source.seek(0)
            df = pd.read_csv(source, header=None, encoding=encoding, low_memory=False)
            if df.empty and len(df.columns) == 0:
                raise FileParseError('The CSV file contains no data.')
            return df
        except pd.errors.EmptyDataError as exc:
            raise FileParseError('The uploaded CSV file is empty.') from exc
        except UnicodeDecodeError as exc:
            last_error = exc
            continue
        except FileParseError:
            raise
        except Exception as exc:
            raise FileParseError(f'Malformed CSV file: {exc}') from exc

    raise FileParseError(f'Unable to decode CSV file text: {last_error}')
