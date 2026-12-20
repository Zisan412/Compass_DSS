"""Business-isolated PostgreSQL loader for verified PROCESSED sales, purchase, and stock batches."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date as date_type
from typing import Any

import pandas as pd

from apps.accounts.models import Business
from apps.ingestion.models import UploadBatch
from apps.inventory.models import Product, PurchaseRecord, SalesRecord, StockRecord


class AnalyticsInputError(ValueError):
    """Raised when requested analysis batches are missing, unowned, or unprocessed."""

    def __init__(self, message: str, status_code: int = 400):
        super().__init__(message)
        self.status_code = status_code


@dataclass
class LoadedBusinessData:
    business: Business
    sales_batch: UploadBatch | None
    purchase_batch: UploadBatch | None
    stock_batch: UploadBatch | None
    products_df: pd.DataFrame
    sales_df: pd.DataFrame
    purchase_df: pd.DataFrame
    stock_df: pd.DataFrame
    warnings: list[str]


def _resolve_batch(
    business: Business,
    dataset_type: str,
    requested_batch_id: int | None,
) -> UploadBatch | None:
    qs = UploadBatch.objects.filter(business=business, dataset_type=dataset_type)
    if requested_batch_id is not None:
        batch = qs.filter(batch_id=requested_batch_id).first()
        if batch is None:
            raise AnalyticsInputError(
                f'{dataset_type} batch #{requested_batch_id} was not found for your business.',
                status_code=404,
            )
        if batch.status != 'PROCESSED':
            raise AnalyticsInputError(
                f'{dataset_type} batch #{requested_batch_id} has status "{batch.status}". Only PROCESSED batches can be analyzed.',
                status_code=400,
            )
        return batch

    # Automatically pick the latest PROCESSED batch for this dataset type (never PENDING batches)
    return qs.filter(status='PROCESSED').order_by('-uploaded_at', '-batch_id').first()


def _queryset_to_sales_df(qs) -> pd.DataFrame:
    rows = list(
        qs.values(
            'sales_id',
            'product_id',
            'batch_id',
            'voucher_number',
            'sale_date',
            'quantity',
            'selling_rate',
            'sales_value',
        )
    )
    if not rows:
        return pd.DataFrame(
            columns=[
                'sales_id',
                'product_id',
                'batch_id',
                'voucher_number',
                'sale_date',
                'quantity',
                'selling_rate',
                'sales_value',
            ]
        )
    df = pd.DataFrame(rows)
    df['sale_date'] = pd.to_datetime(df['sale_date'])
    for col in ('quantity', 'selling_rate', 'sales_value'):
        df[col] = pd.to_numeric(df[col], errors='coerce')
    return df


def _queryset_to_purchase_df(qs) -> pd.DataFrame:
    rows = list(
        qs.values(
            'purchase_id',
            'product_id',
            'batch_id',
            'voucher_number',
            'supplier_name',
            'purchase_date',
            'quantity',
            'purchase_rate',
            'purchase_value',
        )
    )
    if not rows:
        return pd.DataFrame(
            columns=[
                'purchase_id',
                'product_id',
                'batch_id',
                'voucher_number',
                'supplier_name',
                'purchase_date',
                'quantity',
                'purchase_rate',
                'purchase_value',
            ]
        )
    df = pd.DataFrame(rows)
    df['purchase_date'] = pd.to_datetime(df['purchase_date'])
    for col in ('quantity', 'purchase_rate', 'purchase_value'):
        df[col] = pd.to_numeric(df[col], errors='coerce')
    return df


def _queryset_to_stock_df(qs) -> pd.DataFrame:
    rows = list(
        qs.values(
            'stock_id',
            'product_id',
            'batch_id',
            'stock_date',
            'available_quantity',
            'stock_value',
        )
    )
    if not rows:
        return pd.DataFrame(
            columns=[
                'stock_id',
                'product_id',
                'batch_id',
                'stock_date',
                'available_quantity',
                'stock_value',
            ]
        )
    df = pd.DataFrame(rows)
    df['stock_date'] = pd.to_datetime(df['stock_date'])
    for col in ('available_quantity', 'stock_value'):
        df[col] = pd.to_numeric(df[col], errors='coerce')
    return df


def load_business_datasets(
    business: Business,
    sales_batch_id: int | None = None,
    purchase_batch_id: int | None = None,
    stock_batch_id: int | None = None,
) -> LoadedBusinessData:
    """
    Load strictly business-isolated Sales, Purchase, and Stock records from PostgreSQL.
    Never mixes records across businesses or unconfirmed PENDING batches.
    """
    sales_batch = _resolve_batch(business, UploadBatch.DatasetType.SALES, sales_batch_id)
    purchase_batch = _resolve_batch(business, UploadBatch.DatasetType.PURCHASE, purchase_batch_id)
    stock_batch = _resolve_batch(business, UploadBatch.DatasetType.STOCK, stock_batch_id)

    if sales_batch is None and purchase_batch is None and stock_batch is None:
        raise AnalyticsInputError(
            'No processed datasets found for your business. Please upload and confirm at least one dataset before running analytics.',
            status_code=400,
        )

    warnings: list[str] = []

    sales_qs = SalesRecord.objects.filter(business=business)
    if sales_batch is not None:
        sales_qs = sales_qs.filter(batch=sales_batch).order_by('sale_date', 'sales_id')
    else:
        sales_qs = sales_qs.none()

    purchase_qs = PurchaseRecord.objects.filter(business=business)
    if purchase_batch is not None:
        purchase_qs = purchase_qs.filter(batch=purchase_batch).order_by('purchase_date', 'purchase_id')
    else:
        purchase_qs = purchase_qs.none()

    stock_qs = StockRecord.objects.filter(business=business)
    if stock_batch is not None:
        stock_qs = stock_qs.filter(batch=stock_batch).order_by('stock_date', 'stock_id')
    else:
        stock_qs = stock_qs.none()

    sales_df = _queryset_to_sales_df(sales_qs)
    purchase_df = _queryset_to_purchase_df(purchase_qs)
    stock_df = _queryset_to_stock_df(stock_qs)

    # Restrict product catalog strictly to products belonging to this business that appear in
    # the selected processed batches (prevents cross-dataset bleed if prior unrelated products exist)
    referenced_ids: set[int] = set()
    for df in (sales_df, purchase_df, stock_df):
        if not df.empty and 'product_id' in df.columns:
            referenced_ids.update(int(x) for x in df['product_id'].dropna().unique().tolist())

    prod_qs = Product.objects.filter(business=business)
    if referenced_ids:
        prod_qs = prod_qs.filter(product_id__in=referenced_ids)
    prod_qs = prod_qs.order_by('product_id')

    prod_rows = list(prod_qs.values('product_id', 'product_code', 'product_name', 'category', 'unit', 'is_active'))
    products_df = (
        pd.DataFrame(prod_rows)
        if prod_rows
        else pd.DataFrame(columns=['product_id', 'product_code', 'product_name', 'category', 'unit', 'is_active'])
    )

    if sales_df.empty:
        warnings.append('No processed sales records found in the selected batch; demand forecasting cannot run without sales history.')
    if purchase_df.empty:
        warnings.append('No processed purchase records found in the selected batch; supplier cost metrics are limited.')
    if stock_df.empty:
        warnings.append('No processed stock snapshot found in the selected batch; current stock valuation is unavailable.')

    # Temporal alignment guardrail (e.g. avoid confusing Dec 2025 stock with Sep 2026 sales)
    if not sales_df.empty and not stock_df.empty:
        sales_max_dt: date_type = sales_df['sale_date'].max().date()
        stock_dt: date_type = stock_df['stock_date'].max().date()
        gap_days = abs((stock_dt - sales_max_dt).days)
        if gap_days > 90:
            warnings.append(
                f'Date gap detected between sales end date ({sales_max_dt.isoformat()}) and stock snapshot ({stock_dt.isoformat()}) '
                f'({gap_days} days apart). Verify that the selected stock snapshot corresponds to the selected sales period.'
            )

    return LoadedBusinessData(
        business=business,
        sales_batch=sales_batch,
        purchase_batch=purchase_batch,
        stock_batch=stock_batch,
        products_df=products_df,
        sales_df=sales_df,
        purchase_df=purchase_df,
        stock_df=stock_df,
        warnings=warnings,
    )
