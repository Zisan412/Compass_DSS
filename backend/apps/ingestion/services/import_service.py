"""Orchestration service for batch upload, preview generation, and Neon DB persistence."""

from __future__ import annotations

from datetime import date as date_type
from decimal import Decimal, InvalidOperation
import json
import re
from typing import Any

from django.db import transaction
from django.db.models import Max
from django.utils import timezone
import pandas as pd

from apps.accounts.models import Business
from apps.ingestion.models import UploadBatch, ValidationIssue
from apps.ingestion.services.cleaning_service import make_product_key
from apps.ingestion.services.file_parser import (
    FileParseError,
    find_saved_batch_file,
    get_batch_storage_dir,
    read_raw_tabular_file,
    save_batch_file,
    validate_uploaded_file,
)
from apps.ingestion.services.purchase_processor import process_purchase_dataframe
from apps.ingestion.services.sales_processor import process_sales_dataframe
from apps.ingestion.services.stock_processor import process_stock_dataframe
from apps.ingestion.services.validation_service import ProcessedDatasetResult
from apps.inventory.models import Product, PurchaseRecord, SalesRecord, StockRecord


class BatchStateError(ValueError):
    """Raised when a batch cannot be processed due to its current status."""

    def __init__(self, message: str, status_code: int = 409):
        super().__init__(message)
        self.status_code = status_code


DATASET_TYPE_MAP = {
    'sales': UploadBatch.DatasetType.SALES,
    'purchase': UploadBatch.DatasetType.PURCHASE,
    'stock': UploadBatch.DatasetType.STOCK,
    'inventory': UploadBatch.DatasetType.STOCK,
}


def normalize_dataset_type(raw_type: str) -> str:
    cleaned = (raw_type or '').strip().lower()
    if cleaned not in DATASET_TYPE_MAP:
        raise ValueError('dataset_type must be one of: sales, purchase, stock.')
    return DATASET_TYPE_MAP[cleaned]


def _normalize_name_key(name: str) -> str:
    return re.sub(r'\s+', ' ', (name or '').strip()).upper()


def _to_decimal(val: Any, places: int = 2) -> Decimal | None:
    if val is None:
        return None
    try:
        if pd.isna(val):
            return None
        d = Decimal(str(val))
        if not d.is_finite():
            return None
        q = Decimal('1.' + '0' * places) if places > 0 else Decimal('1')
        return d.quantize(q)
    except (InvalidOperation, ValueError, TypeError):
        return None


def _to_date(val: Any, fallback: date_type | None = None) -> date_type | None:
    if val is None or (isinstance(val, float) and pd.isna(val)):
        return fallback
    if isinstance(val, pd.Timestamp):
        if pd.isna(val):
            return fallback
        return val.date()
    if hasattr(val, 'date'):
        return val.date()
    if isinstance(val, date_type):
        return val
    return fallback


def _resolve_default_stock_snapshot_date(
    business: Business,
    fallback_date: date_type | None = None,
) -> date_type:
    """Default undated Tally/flat stock snapshots to the business's latest processed sales end date."""
    latest_sales_batch = (
        UploadBatch.objects.filter(
            business=business,
            dataset_type=UploadBatch.DatasetType.SALES,
            status='PROCESSED',
        )
        .order_by('-uploaded_at', '-batch_id')
        .first()
    )
    if latest_sales_batch is not None:
        batch_max = (
            SalesRecord.objects.filter(business=business, batch=latest_sales_batch)
            .aggregate(max_date=Max('sale_date'))['max_date']
        )
        if batch_max is not None:
            return batch_max

    any_sales_max = (
        SalesRecord.objects.filter(business=business)
        .aggregate(max_date=Max('sale_date'))['max_date']
    )
    if any_sales_max is not None:
        return any_sales_max

    return fallback_date or timezone.localdate()


def _run_processor(dataset_type: str, raw_df: pd.DataFrame, snapshot_date: date_type | None = None) -> ProcessedDatasetResult:
    if dataset_type == UploadBatch.DatasetType.SALES:
        return process_sales_dataframe(raw_df)
    if dataset_type == UploadBatch.DatasetType.PURCHASE:
        return process_purchase_dataframe(raw_df)
    if dataset_type == UploadBatch.DatasetType.STOCK:
        return process_stock_dataframe(raw_df, snapshot_date=snapshot_date)
    raise ValueError(f'Unsupported dataset type: {dataset_type}')


def _preview_sidecar_path(business_id: int, batch_id: int):
    return get_batch_storage_dir(business_id, batch_id) / 'preview.json'


def build_preview_payload(result: ProcessedDatasetResult, issue_limit: int = 50) -> dict[str, Any]:
    return {
        'dataset_type': result.dataset_type,
        'detected_columns': result.detected_columns,
        'all_headers': result.all_headers,
        'raw_preview': {
            'headers': result.raw_preview_headers,
            'rows': result.raw_preview_rows,
        },
        'cleaned_preview': {
            'headers': result.cleaned_preview_headers,
            'rows': result.cleaned_preview_rows,
        },
        'stats': result.stats,
        'warnings_count': len(result.issues),
        'issues_preview': result.issues[:issue_limit],
    }


def load_or_build_batch_preview(batch: UploadBatch) -> dict[str, Any] | None:
    sidecar = _preview_sidecar_path(batch.business_id, batch.batch_id)
    if sidecar.exists():
        try:
            return json.loads(sidecar.read_text(encoding='utf-8'))
        except Exception:
            pass

    saved_file = find_saved_batch_file(batch.business_id, batch.batch_id)
    if not saved_file:
        return None
    raw_df = read_raw_tabular_file(saved_file)
    snap_dt = (
        _resolve_default_stock_snapshot_date(batch.business, fallback_date=batch.uploaded_at.date())
        if batch.dataset_type == UploadBatch.DatasetType.STOCK
        else None
    )
    result = _run_processor(batch.dataset_type, raw_df, snapshot_date=snap_dt)
    return build_preview_payload(result)


def create_upload_batch_and_preview(business: Business, uploaded_file, raw_dataset_type: str) -> tuple[UploadBatch, dict[str, Any]]:
    """
    Validate, parse, clean, and store an uploaded file as a PENDING UploadBatch
    along with ValidationIssue rows and raw/cleaned previews.
    """
    dataset_type = normalize_dataset_type(raw_dataset_type)
    validate_uploaded_file(uploaded_file)

    raw_df = read_raw_tabular_file(uploaded_file)
    snap_dt = (
        _resolve_default_stock_snapshot_date(business, fallback_date=timezone.localdate())
        if dataset_type == UploadBatch.DatasetType.STOCK
        else None
    )
    result = _run_processor(dataset_type, raw_df, snapshot_date=snap_dt)

    with transaction.atomic():
        batch = UploadBatch.objects.create(
            business=business,
            dataset_type=dataset_type,
            file_name=(getattr(uploaded_file, 'name', 'upload.csv') or 'upload.csv')[:255],
            status='PENDING',
            row_count=int(result.stats.get('valid_row_count', 0)),
        )

        if result.issues:
            issue_objs = [
                ValidationIssue(
                    batch=batch,
                    row_number=item['row_number'],
                    column_name=item['column_name'],
                    issue_type=item['issue_type'],
                    message=item['message'],
                )
                for item in result.issues
            ]
            ValidationIssue.objects.bulk_create(issue_objs, batch_size=500)

    # Save original file + preview sidecar on disk outside DB transaction
    save_batch_file(uploaded_file, business.business_id, batch.batch_id)
    preview = build_preview_payload(result)
    sidecar = _preview_sidecar_path(business.business_id, batch.batch_id)
    sidecar.parent.mkdir(parents=True, exist_ok=True)
    sidecar.write_text(json.dumps(preview, default=str), encoding='utf-8')

    return batch, preview


def _resolve_products_for_business(business: Business, valid_df: pd.DataFrame) -> tuple[dict[str, Product], int, int]:
    """
    Match existing Products for `business` by (product_code) or normalized product_key,
    creating any new Products atomically. Never crosses business boundaries.
    Returns (key_to_product_map, created_count, matched_count).
    """
    existing = list(Product.objects.filter(business=business))
    by_code: dict[str, Product] = {}
    by_name_key: dict[str, Product] = {}

    for prod in existing:
        if prod.product_code:
            by_code[prod.product_code.strip().upper()] = prod
        by_name_key[_normalize_name_key(prod.product_name)] = prod

    resolved_map: dict[str, Product] = {}
    to_create: list[Product] = []
    pending_keys: list[str] = []
    matched_keys: set[str] = set()

    # Deduplicate candidate products in valid_df by product_key
    for _, row in valid_df.iterrows():
        raw_name = str(row['product_name']).strip()[:255]
        pkey = str(row.get('product_key') or _normalize_name_key(raw_name))
        if pkey in resolved_map:
            continue

        raw_code = row.get('product_code')
        code = str(raw_code).strip()[:100] if raw_code is not None and not pd.isna(raw_code) and str(raw_code).strip() else None
        raw_cat = row.get('category')
        category = str(raw_cat).strip()[:100] if raw_cat is not None and not pd.isna(raw_cat) and str(raw_cat).strip() else None
        raw_unit = row.get('unit')
        unit = str(raw_unit).strip()[:30] if raw_unit is not None and not pd.isna(raw_unit) and str(raw_unit).strip() else None

        found: Product | None = None
        if code and code.upper() in by_code:
            found = by_code[code.upper()]
        elif pkey in by_name_key:
            found = by_name_key[pkey]

        if found is not None:
            updated_fields = []
            if category and not found.category:
                found.category = category
                updated_fields.append('category')
            if unit and not found.unit:
                found.unit = unit
                updated_fields.append('unit')
            if code and not found.product_code and code.upper() not in by_code:
                found.product_code = code
                by_code[code.upper()] = found
                updated_fields.append('product_code')
            if updated_fields:
                found.save(update_fields=updated_fields)
            resolved_map[pkey] = found
            matched_keys.add(pkey)
        else:
            # Ensure product_code is unique within business if provided
            unique_code = code
            if unique_code and unique_code.upper() in by_code:
                unique_code = None

            new_prod = Product(
                business=business,
                product_code=unique_code,
                product_name=raw_name,
                category=category,
                unit=unit,
                is_active=True,
            )
            to_create.append(new_prod)
            pending_keys.append(pkey)
            resolved_map[pkey] = new_prod
            by_name_key[pkey] = new_prod
            if unique_code:
                by_code[unique_code.upper()] = new_prod

    if to_create:
        created_objs = Product.objects.bulk_create(to_create, batch_size=500)
        for pkey, created in zip(pending_keys, created_objs):
            resolved_map[pkey] = created

    return resolved_map, len(to_create), len(matched_keys)


def process_upload_batch(business: Business, batch_id: int) -> dict[str, Any]:
    """
    Confirm and persist cleaned valid rows of a PENDING UploadBatch into Neon PostgreSQL
    (products + sales_records / purchase_records / stock_records) inside a transaction.
    Prevents duplicate processing of the same batch.
    """
    with transaction.atomic():
        batch = UploadBatch.objects.select_for_update().filter(batch_id=batch_id, business=business).first()
        if batch is None:
            raise BatchStateError('Upload batch not found for your business.', status_code=404)

        if batch.status == 'PROCESSED':
            raise BatchStateError('This batch has already been processed.', status_code=409)
        if batch.status not in ('PENDING', 'VALIDATED'):
            raise BatchStateError(f'Batch cannot be processed from status "{batch.status}".', status_code=400)

        saved_file = find_saved_batch_file(business.business_id, batch.batch_id)
        if not saved_file:
            raise FileParseError('Original uploaded file for this batch could not be located.')

        raw_df = read_raw_tabular_file(saved_file)
        snap_dt = (
            _resolve_default_stock_snapshot_date(business, fallback_date=batch.uploaded_at.date())
            if batch.dataset_type == UploadBatch.DatasetType.STOCK
            else None
        )
        result = _run_processor(batch.dataset_type, raw_df, snapshot_date=snap_dt)
        valid_df = result.valid_df

        if valid_df.empty:
            raise BatchStateError('No valid rows are available to import after validation.', status_code=400)

        product_map, products_created, products_matched = _resolve_products_for_business(business, valid_df)

        inserted_rows = 0
        if batch.dataset_type == UploadBatch.DatasetType.SALES:
            records = []
            for _, row in valid_df.iterrows():
                pkey = str(row.get('product_key') or _normalize_name_key(str(row['product_name'])))
                prod = product_map[pkey]
                vch = row.get('voucher_number')
                records.append(
                    SalesRecord(
                        business=business,
                        product=prod,
                        batch=batch,
                        voucher_number=str(vch).strip()[:100] if vch is not None and not pd.isna(vch) else None,
                        sale_date=_to_date(row['sale_date'], fallback=batch.uploaded_at.date()),
                        quantity=_to_decimal(row['quantity'], 2),
                        selling_rate=_to_decimal(row.get('selling_rate'), 2),
                        sales_value=_to_decimal(row['sales_value'], 2),
                    )
                )
            SalesRecord.objects.bulk_create(records, batch_size=2500)
            inserted_rows = len(records)

        elif batch.dataset_type == UploadBatch.DatasetType.PURCHASE:
            records = []
            for _, row in valid_df.iterrows():
                pkey = str(row.get('product_key') or _normalize_name_key(str(row['product_name'])))
                prod = product_map[pkey]
                vch = row.get('voucher_number')
                sup = row.get('supplier_name')
                records.append(
                    PurchaseRecord(
                        business=business,
                        product=prod,
                        batch=batch,
                        voucher_number=str(vch).strip()[:100] if vch is not None and not pd.isna(vch) else None,
                        supplier_name=str(sup).strip()[:255] if sup is not None and not pd.isna(sup) else None,
                        purchase_date=_to_date(row['purchase_date'], fallback=batch.uploaded_at.date()),
                        quantity=_to_decimal(row['quantity'], 2),
                        purchase_rate=_to_decimal(row.get('purchase_rate'), 2),
                        purchase_value=_to_decimal(row['purchase_value'], 2),
                    )
                )
            PurchaseRecord.objects.bulk_create(records, batch_size=2500)
            inserted_rows = len(records)

        elif batch.dataset_type == UploadBatch.DatasetType.STOCK:
            records = []
            fallback_date = snap_dt or batch.uploaded_at.date()
            for _, row in valid_df.iterrows():
                pkey = str(row.get('product_key') or _normalize_name_key(str(row['product_name'])))
                prod = product_map[pkey]
                records.append(
                    StockRecord(
                        business=business,
                        product=prod,
                        batch=batch,
                        stock_date=_to_date(row.get('stock_date'), fallback=fallback_date),
                        available_quantity=_to_decimal(row['available_quantity'], 2),
                        stock_value=_to_decimal(row.get('stock_value'), 2),
                    )
                )
            StockRecord.objects.bulk_create(records, batch_size=2500)
            inserted_rows = len(records)

        batch.status = 'PROCESSED'
        batch.row_count = inserted_rows
        batch.save(update_fields=['status', 'row_count'])

    if batch.dataset_type == UploadBatch.DatasetType.STOCK:
        # Refresh sidecar preview so stock_date reflects the resolved sales end date
        preview = build_preview_payload(result)
        sidecar = _preview_sidecar_path(business.business_id, batch.batch_id)
        sidecar.parent.mkdir(parents=True, exist_ok=True)
        sidecar.write_text(json.dumps(preview, default=str), encoding='utf-8')

    return {
        'batch_id': batch.batch_id,
        'dataset_type': batch.dataset_type,
        'file_name': batch.file_name,
        'status': batch.status,
        'inserted_rows': inserted_rows,
        'skipped_invalid_rows': int(result.stats.get('invalid_row_count', 0)),
        'products_created': products_created,
        'products_matched': products_matched,
        'stats': result.stats,
    }
