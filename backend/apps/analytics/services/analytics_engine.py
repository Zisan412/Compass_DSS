"""Pandas/NumPy analytics computation service for COMPASS Phase 5."""

from __future__ import annotations

from datetime import date as date_type
import math
from typing import Any

import numpy as np
import pandas as pd

from apps.analytics.services.data_loader import LoadedBusinessData


def _round_float(val: Any, digits: int = 2) -> float:
    if val is None or pd.isna(val):
        return 0.0
    return round(float(val), digits)


def _classify_movement(sales_qty: float, active_months: int, total_months: int) -> str:
    if sales_qty <= 0 or active_months <= 0:
        return 'NON_MOVING'
    freq_ratio = active_months / max(total_months, 1)
    if freq_ratio >= 0.60:
        return 'FAST_MOVING'
    if freq_ratio >= 0.25:
        return 'MEDIUM_MOVING'
    return 'SLOW_MOVING'


def compute_business_analytics(loaded: LoadedBusinessData) -> dict[str, Any]:
    """
    Compute business-level KPIs, monthly sales/purchase trends, category breakdown,
    stock snapshot summary, and product-level performance metrics purely from PostgreSQL records.
    """
    products_df = loaded.products_df.copy()
    sales_df = loaded.sales_df.copy()
    purchase_df = loaded.purchase_df.copy()
    stock_df = loaded.stock_df.copy()

    # Determine timeline span across sales & purchase records
    month_candidates: list[pd.Timestamp] = []
    if not sales_df.empty:
        month_candidates.extend([sales_df['sale_date'].min(), sales_df['sale_date'].max()])
    if not purchase_df.empty:
        month_candidates.extend([purchase_df['purchase_date'].min(), purchase_df['purchase_date'].max()])

    if month_candidates:
        min_month = min(month_candidates).to_period('M')
        max_month = max(month_candidates).to_period('M')
        full_periods = pd.period_range(min_month, max_month, freq='M')
    else:
        full_periods = pd.PeriodIndex([], freq='M')

    # Sales monthly window specifically (used for active sales period span & forecasts)
    if not sales_df.empty:
        sales_min_m = sales_df['sale_date'].min().to_period('M')
        sales_max_m = sales_df['sale_date'].max().to_period('M')
        sales_total_months = len(pd.period_range(sales_min_m, sales_max_m, freq='M'))
    else:
        sales_total_months = 0

    # --- Monthly Sales & Purchase Trends ---
    sales_monthly = pd.DataFrame({'month': full_periods.astype(str)}) if len(full_periods) > 0 else pd.DataFrame(columns=['month'])
    if not sales_df.empty and not sales_monthly.empty:
        sales_df['month'] = sales_df['sale_date'].dt.to_period('M').astype(str)
        sm = (
            sales_df.groupby('month', as_index=False)
            .agg(
                sales_value=('sales_value', 'sum'),
                sales_quantity=('quantity', 'sum'),
                sales_transactions=('sales_id', 'count'),
                active_products=('product_id', 'nunique'),
            )
        )
        sales_monthly = sales_monthly.merge(sm, on='month', how='left')
    else:
        for col in ('sales_value', 'sales_quantity', 'sales_transactions', 'active_products'):
            sales_monthly[col] = 0

    if not purchase_df.empty and not sales_monthly.empty:
        purchase_df['month'] = purchase_df['purchase_date'].dt.to_period('M').astype(str)
        pm = (
            purchase_df.groupby('month', as_index=False)
            .agg(
                purchase_value=('purchase_value', 'sum'),
                purchase_quantity=('quantity', 'sum'),
                purchase_transactions=('purchase_id', 'count'),
            )
        )
        sales_monthly = sales_monthly.merge(pm, on='month', how='left')
    else:
        for col in ('purchase_value', 'purchase_quantity', 'purchase_transactions'):
            sales_monthly[col] = 0

    num_cols = [
        'sales_value',
        'sales_quantity',
        'sales_transactions',
        'active_products',
        'purchase_value',
        'purchase_quantity',
        'purchase_transactions',
    ]
    for c in num_cols:
        if c not in sales_monthly.columns:
            sales_monthly[c] = 0
        sales_monthly[c] = sales_monthly[c].fillna(0)

    monthly_trends: list[dict[str, Any]] = []
    for _, row in sales_monthly.iterrows():
        s_val = float(row['sales_value'])
        p_val = float(row['purchase_value'])
        m_str = str(row['month'])
        m_ts = pd.Period(m_str, freq='M').to_timestamp()
        monthly_trends.append({
            'month': m_str,
            'label': m_ts.strftime('%b %Y'),
            'short_label': m_ts.strftime('%b'),
            'sales_value': _round_float(s_val),
            'sales_quantity': _round_float(row['sales_quantity']),
            'sales_transactions': int(row['sales_transactions']),
            'active_products': int(row['active_products']),
            'purchase_value': _round_float(p_val),
            'purchase_quantity': _round_float(row['purchase_quantity']),
            'purchase_transactions': int(row['purchase_transactions']),
            'net_spread': _round_float(s_val - p_val),
        })

    # --- Product-Level Sales Aggregations ---
    if not sales_df.empty:
        sales_df['month'] = sales_df['sale_date'].dt.to_period('M').astype(str)
        prod_sales = (
            sales_df.groupby('product_id', as_index=False)
            .agg(
                sales_quantity=('quantity', 'sum'),
                sales_value=('sales_value', 'sum'),
                sales_transactions=('sales_id', 'count'),
                sales_months_active=('month', 'nunique'),
                sales_days_active=('sale_date', 'nunique'),
                first_sale_date=('sale_date', 'min'),
                last_sale_date=('sale_date', 'max'),
                avg_selling_rate=('selling_rate', 'mean'),
            )
        )
    else:
        prod_sales = pd.DataFrame(
            columns=[
                'product_id',
                'sales_quantity',
                'sales_value',
                'sales_transactions',
                'sales_months_active',
                'sales_days_active',
                'first_sale_date',
                'last_sale_date',
                'avg_selling_rate',
            ]
        )

    # --- Product-Level Purchase Aggregations ---
    if not purchase_df.empty:
        prod_purch = (
            purchase_df.groupby('product_id', as_index=False)
            .agg(
                purchase_quantity=('quantity', 'sum'),
                purchase_value=('purchase_value', 'sum'),
                purchase_transactions=('purchase_id', 'count'),
                avg_purchase_rate=('purchase_rate', 'mean'),
                last_purchase_date=('purchase_date', 'max'),
                supplier_count=('supplier_name', 'nunique'),
            )
        )
        top_supplier = (
            purchase_df.dropna(subset=['supplier_name'])
            .groupby(['product_id', 'supplier_name'], as_index=False)['purchase_value']
            .sum()
            .sort_values(['product_id', 'purchase_value'], ascending=[True, False])
            .drop_duplicates(subset=['product_id'])
            .rename(columns={'supplier_name': 'primary_supplier'})[['product_id', 'primary_supplier']]
        )
        prod_purch = prod_purch.merge(top_supplier, on='product_id', how='left')
    else:
        prod_purch = pd.DataFrame(
            columns=[
                'product_id',
                'purchase_quantity',
                'purchase_value',
                'purchase_transactions',
                'avg_purchase_rate',
                'last_purchase_date',
                'supplier_count',
                'primary_supplier',
            ]
        )

    # --- Stock Snapshot Aggregation (preserve negative stock & missing values) ---
    if not stock_df.empty:
        latest_stock_date = stock_df['stock_date'].max()
        # In case a batch somehow had multiple rows per product, sum available_quantity & non-null stock_value carefully
        snap_df = stock_df[stock_df['stock_date'] == latest_stock_date].copy()
        prod_stock = (
            snap_df.groupby('product_id', as_index=False)
            .agg(
                stock_date=('stock_date', 'max'),
                current_stock=('available_quantity', 'sum'),
                stock_value=('stock_value', lambda s: float(s.dropna().sum()) if s.notna().any() else np.nan),
                stock_records_count=('stock_id', 'count'),
            )
        )
    else:
        latest_stock_date = None
        prod_stock = pd.DataFrame(columns=['product_id', 'stock_date', 'current_stock', 'stock_value', 'stock_records_count'])

    # --- Merge Master Product Analytics Frame ---
    merged = products_df.merge(prod_sales, on='product_id', how='left')
    merged = merged.merge(prod_purch, on='product_id', how='left')
    merged = merged.merge(prod_stock, on='product_id', how='left')

    for col in ('sales_quantity', 'sales_value', 'sales_transactions', 'sales_months_active', 'sales_days_active'):
        merged[col] = pd.to_numeric(merged[col], errors='coerce').fillna(0.0)
    for col in ('purchase_quantity', 'purchase_value', 'purchase_transactions', 'supplier_count'):
        merged[col] = pd.to_numeric(merged[col], errors='coerce').fillna(0.0)

    merged['category_clean'] = merged['category'].fillna('Uncategorized').astype(str).str.strip()
    merged.loc[merged['category_clean'] == '', 'category_clean'] = 'Uncategorized'

    # Sparkline points (last 6 months normalized qty per product for frontend mini-trend)
    last_6_months = list(full_periods[-6:].astype(str)) if len(full_periods) > 0 else []
    spark_map: dict[int, list[float]] = {}
    if not sales_df.empty and last_6_months:
        sub = sales_df[sales_df['month'].isin(last_6_months)]
        piv = sub.groupby(['product_id', 'month'])['quantity'].sum().unstack(fill_value=0.0)
        piv = piv.reindex(columns=last_6_months, fill_value=0.0)
        for pid, srow in piv.iterrows():
            spark_map[int(pid)] = [float(x) for x in srow.tolist()]

    product_items: list[dict[str, Any]] = []
    movement_counts = {'FAST_MOVING': 0, 'MEDIUM_MOVING': 0, 'SLOW_MOVING': 0, 'NON_MOVING': 0}

    for _, row in merged.iterrows():
        pid = int(row['product_id'])
        s_qty = float(row['sales_quantity'])
        s_val = float(row['sales_value'])
        active_m = int(row['sales_months_active'])
        mov = _classify_movement(s_qty, active_m, sales_total_months)
        movement_counts[mov] += 1

        has_stock_info = pd.notna(row.get('current_stock'))
        curr_stock = _round_float(row['current_stock']) if has_stock_info else None
        has_stock_val = pd.notna(row.get('stock_value'))
        stk_val = _round_float(row['stock_value']) if has_stock_val else None

        stock_flags: list[str] = []
        if not has_stock_info:
            stock_flags.append('MISSING_STOCK_INFO')
        else:
            if curr_stock < 0:
                stock_flags.append('NEGATIVE_STOCK')
            elif curr_stock == 0:
                stock_flags.append('ZERO_STOCK')
            if not has_stock_val:
                stock_flags.append('MISSING_STOCK_VALUE')
            elif stk_val is not None and stk_val < 0:
                stock_flags.append('NEGATIVE_STOCK_VALUE')

        avg_monthly = _round_float(s_qty / sales_total_months) if sales_total_months > 0 else 0.0
        avg_active_monthly = _round_float(s_qty / active_m) if active_m > 0 else 0.0

        product_items.append({
            'product_id': pid,
            'product_code': row['product_code'] if pd.notna(row['product_code']) else None,
            'product_name': str(row['product_name']),
            'category': str(row['category_clean']),
            'unit': row['unit'] if pd.notna(row['unit']) else None,
            'sales_quantity': _round_float(s_qty),
            'sales_value': _round_float(s_val),
            'sales_transactions': int(row['sales_transactions']),
            'sales_months_active': active_m,
            'sales_frequency_pct': _round_float((active_m / max(sales_total_months, 1)) * 100, 1) if sales_total_months > 0 else 0.0,
            'avg_monthly_demand': avg_monthly,
            'avg_active_monthly_demand': avg_active_monthly,
            'avg_selling_rate': _round_float(row['avg_selling_rate']) if pd.notna(row.get('avg_selling_rate')) else None,
            'first_sale_date': row['first_sale_date'].strftime('%Y-%m-%d') if pd.notna(row.get('first_sale_date')) else None,
            'last_sale_date': row['last_sale_date'].strftime('%Y-%m-%d') if pd.notna(row.get('last_sale_date')) else None,
            'purchase_quantity': _round_float(row['purchase_quantity']),
            'purchase_value': _round_float(row['purchase_value']),
            'purchase_transactions': int(row['purchase_transactions']),
            'avg_purchase_rate': _round_float(row['avg_purchase_rate']) if pd.notna(row.get('avg_purchase_rate')) else None,
            'primary_supplier': str(row['primary_supplier']) if pd.notna(row.get('primary_supplier')) else None,
            'current_stock': curr_stock,
            'stock_value': stk_val,
            'stock_date': row['stock_date'].strftime('%Y-%m-%d') if pd.notna(row.get('stock_date')) else None,
            'stock_flags': stock_flags,
            'movement_class': mov,
            'recent_6m_series': spark_map.get(pid, [0.0] * len(last_6_months)),
        })

    # Sort product_items descending by sales_value then stock_value
    product_items.sort(key=lambda x: (x['sales_value'], x['sales_quantity'], x['purchase_value']), reverse=True)

    # --- Business Summary & Inventory Snapshot Summary ---
    total_sales_val = float(sales_df['sales_value'].sum()) if not sales_df.empty else 0.0
    total_sales_qty = float(sales_df['quantity'].sum()) if not sales_df.empty else 0.0
    total_purch_val = float(purchase_df['purchase_value'].sum()) if not purchase_df.empty else 0.0
    total_purch_qty = float(purchase_df['quantity'].sum()) if not purchase_df.empty else 0.0

    unique_products_count = len(product_items)
    active_products_count = sum(1 for p in product_items if p['sales_quantity'] > 0)
    zero_sales_count = unique_products_count - active_products_count

    with_stock = [p for p in product_items if p['current_stock'] is not None]
    missing_stock_info_count = unique_products_count - len(with_stock)
    negative_stock_count = sum(1 for p in with_stock if p['current_stock'] is not None and p['current_stock'] < 0)
    zero_stock_count = sum(1 for p in with_stock if p['current_stock'] == 0)
    positive_stock_count = sum(1 for p in with_stock if p['current_stock'] is not None and p['current_stock'] > 0)
    missing_stock_value_count = sum(1 for p in with_stock if p['stock_value'] is None)

    total_stock_units = sum(float(p['current_stock']) for p in with_stock if p['current_stock'] is not None)
    reliable_stock_vals = [float(p['stock_value']) for p in with_stock if p['stock_value'] is not None]
    total_stock_value = sum(reliable_stock_vals)
    positive_stock_value = sum(v for v in reliable_stock_vals if v > 0)

    # Category breakdown
    cat_agg = (
        merged.groupby('category_clean', as_index=False)
        .agg(
            sales_value=('sales_value', 'sum'),
            units_sold=('sales_quantity', 'sum'),
            purchase_value=('purchase_value', 'sum'),
            stock_value=('stock_value', lambda s: float(s.dropna().sum()) if s.notna().any() else 0.0),
            stock_units=('current_stock', lambda s: float(s.dropna().sum()) if s.notna().any() else 0.0),
            product_count=('product_id', 'count'),
        )
        .sort_values('sales_value', ascending=False)
    )
    cat_total_sales = float(cat_agg['sales_value'].sum()) or 1.0
    categories_breakdown = []
    for _, crow in cat_agg.iterrows():
        s_v = float(crow['sales_value'])
        categories_breakdown.append({
            'category': str(crow['category_clean']),
            'sales_value': _round_float(s_v),
            'units_sold': _round_float(crow['units_sold']),
            'purchase_value': _round_float(crow['purchase_value']),
            'stock_value': _round_float(crow['stock_value']),
            'stock_units': _round_float(crow['stock_units']),
            'product_count': int(crow['product_count']),
            'share_pct': _round_float((s_v / cat_total_sales) * 100, 1) if total_sales_val > 0 else 0.0,
        })

    active_items = [p for p in product_items if p['sales_quantity'] > 0]
    top_selling_by_value = sorted(active_items, key=lambda x: x['sales_value'], reverse=True)[:15]
    top_selling_by_qty = sorted(active_items, key=lambda x: x['sales_quantity'], reverse=True)[:15]
    low_selling_products = sorted(active_items, key=lambda x: (x['sales_quantity'], x['sales_value']))[:15]
    zero_sales_products = [p for p in product_items if p['sales_quantity'] == 0]

    # Month-over-month or half-over-half growth if >= 2 months
    sales_growth_pct: float | None = None
    if len(monthly_trends) >= 2:
        half = max(1, len(monthly_trends) // 2)
        prev_half_sum = sum(m['sales_value'] for m in monthly_trends[:half])
        curr_half_sum = sum(m['sales_value'] for m in monthly_trends[-half:])
        if prev_half_sum > 0:
            sales_growth_pct = _round_float(((curr_half_sum - prev_half_sum) / prev_half_sum) * 100, 1)

    movement_values = {'FAST_MOVING': 0.0, 'MEDIUM_MOVING': 0.0, 'SLOW_MOVING': 0.0, 'NON_MOVING': 0.0}
    for p_item in product_items:
        mv = p_item.get('movement_class')
        sv = p_item.get('stock_value')
        if mv in movement_values and sv is not None and math.isfinite(float(sv)):
            movement_values[mv] += float(sv)
    movement_values = {k: round(v, 2) for k, v in movement_values.items()}

    summary = {
        'total_sales_value': _round_float(total_sales_val),
        'total_sales_quantity': _round_float(total_sales_qty),
        'sales_transactions_count': int(len(sales_df)),
        'sales_start_date': sales_df['sale_date'].min().strftime('%Y-%m-%d') if not sales_df.empty else None,
        'sales_end_date': sales_df['sale_date'].max().strftime('%Y-%m-%d') if not sales_df.empty else None,
        'sales_months_covered': sales_total_months,
        'sales_growth_pct': sales_growth_pct,
        'total_purchase_value': _round_float(total_purch_val),
        'total_purchase_quantity': _round_float(total_purch_qty),
        'purchase_transactions_count': int(len(purchase_df)),
        'purchase_start_date': purchase_df['purchase_date'].min().strftime('%Y-%m-%d') if not purchase_df.empty else None,
        'purchase_end_date': purchase_df['purchase_date'].max().strftime('%Y-%m-%d') if not purchase_df.empty else None,
        'unique_products': unique_products_count,
        'active_products': active_products_count,
        'inactive_products': zero_sales_count,
        'movement_breakdown': movement_counts,
        'movement_values': movement_values,
        'stock_snapshot_date': latest_stock_date.strftime('%Y-%m-%d') if latest_stock_date is not None else None,
        'stock_products_count': len(with_stock),
        'total_stock_units': _round_float(total_stock_units),
        'total_stock_value': _round_float(total_stock_value),
        'positive_stock_value': _round_float(positive_stock_value),
        'positive_stock_count': positive_stock_count,
        'zero_stock_count': zero_stock_count,
        'negative_stock_count': negative_stock_count,
        'missing_stock_info_count': missing_stock_info_count,
        'missing_stock_value_count': missing_stock_value_count,
    }

    return {
        'summary': summary,
        'monthly_trends': monthly_trends,
        'categories': categories_breakdown,
        'products': product_items,
        'highlights': {
            'top_selling_by_value': top_selling_by_value,
            'top_selling_by_qty': top_selling_by_qty,
            'low_selling_products': low_selling_products,
            'zero_sales_products_count': len(zero_sales_products),
            'zero_sales_products_sample': zero_sales_products[:25],
        },
        'inventory_summary': {
            'snapshot_date': summary['stock_snapshot_date'],
            'total_products_in_catalog': unique_products_count,
            'products_with_stock_record': len(with_stock),
            'products_missing_stock_info': missing_stock_info_count,
            'positive_stock_count': positive_stock_count,
            'zero_stock_count': zero_stock_count,
            'negative_stock_count': negative_stock_count,
            'missing_stock_value_count': missing_stock_value_count,
            'total_stock_units': summary['total_stock_units'],
            'total_stock_value': summary['total_stock_value'],
            'positive_stock_value': summary['positive_stock_value'],
            'negative_stock_sample': [
                p for p in product_items if 'NEGATIVE_STOCK' in p['stock_flags']
            ][:25],
            'zero_stock_sample': [
                p for p in product_items if 'ZERO_STOCK' in p['stock_flags']
            ][:25],
            'missing_stock_sample': [
                p for p in product_items if 'MISSING_STOCK_INFO' in p['stock_flags']
            ][:25],
        },
    }


def _ageing_bucket_for_product(prod: dict[str, Any], ref_date: date_type) -> tuple[int, int | None, bool] | None:
    """
    Classify one product into its stock ageing bucket relative to `ref_date`.
    Returns `(bucket_index, days_since_last_sale_or_None, is_never_sold)`, or None if stock <= 0 / missing.
    """
    raw_qty = prod.get('current_stock')
    if raw_qty is None:
        return None
    try:
        qty = float(raw_qty)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(qty) or qty <= 0:
        return None

    last_sale_str = prod.get('last_sale_date')
    if last_sale_str:
        last_sale_dt = date_type.fromisoformat(str(last_sale_str)[:10])
        days = max(0, (ref_date - last_sale_dt).days)
        if days <= 30:
            return 0, days, False
        if days <= 60:
            return 1, days, False
        if days <= 90:
            return 2, days, False
        return 3, days, False
    return 3, None, True


def _finite_stock_value(prod: dict[str, Any]) -> float | None:
    raw_val = prod.get('stock_value')
    if raw_val is None:
        return None
    try:
        val = float(raw_val)
    except (TypeError, ValueError):
        return None
    return val if math.isfinite(val) else None


def compute_stock_ageing(report: dict[str, Any]) -> dict[str, Any]:
    """
    Bucket all positive-stock products by days since last sale relative to the
    stock snapshot date (0-30, 31-60, 61-90, 90+). Never-sold positive-stock
    products go into 90+. Evaluates the full product catalog without any 1,000 cap.
    """
    bucket_defs: list[tuple[str, str, int, int | None]] = [
        ('d0_30', '0-30 days', 0, 30),
        ('d31_60', '31-60 days', 31, 60),
        ('d61_90', '61-90 days', 61, 90),
        ('d90_plus', '90+ days', 91, None),
    ]
    buckets: list[dict[str, Any]] = [
        {
            'key': key,
            'label': label,
            'min_days': min_days,
            'max_days': max_days,
            'product_count': 0,
            'stock_value': 0.0,
            'missing_value_count': 0,
            'never_sold_count': 0,
        }
        for key, label, min_days, max_days in bucket_defs
    ]

    summary = report.get('summary') or {}
    snap_str = summary.get('stock_snapshot_date') or (report.get('inventory_summary') or {}).get('snapshot_date')
    if not snap_str:
        return {
            'has_stock_snapshot': False,
            'snapshot_date': None,
            'total_products': 0,
            'total_stock_value': 0.0,
            'total_missing_value': 0,
            'has_any_value': False,
            'buckets': buckets,
        }

    ref_date = date_type.fromisoformat(str(snap_str)[:10])
    total_products = 0
    total_missing_value = 0
    total_stock_value = 0.0

    for prod in report.get('products') or []:
        classified = _ageing_bucket_for_product(prod, ref_date)
        if classified is None:
            continue
        idx, _days, is_never_sold = classified

        bucket = buckets[idx]
        bucket['product_count'] += 1
        total_products += 1
        if is_never_sold:
            bucket['never_sold_count'] += 1

        val = _finite_stock_value(prod)
        if val is not None:
            pos_val = max(0.0, val)
            bucket['stock_value'] += pos_val
            total_stock_value += pos_val
        else:
            bucket['missing_value_count'] += 1
            total_missing_value += 1

    for b in buckets:
        b['stock_value'] = round(b['stock_value'], 2)

    return {
        'has_stock_snapshot': True,
        'snapshot_date': ref_date.isoformat(),
        'total_products': total_products,
        'total_stock_value': round(total_stock_value, 2),
        'total_missing_value': total_missing_value,
        'has_any_value': any(b['stock_value'] > 0 for b in buckets),
        'buckets': buckets,
    }


def _paginate_product_drilldown(
    matched_rows: list[dict[str, Any]],
    search: str,
    page: int,
    page_size: int,
    value_clip_zero: bool = False,
) -> dict[str, Any]:
    """Compute exact full-group totals, filter by search, and paginate server-side (no 1,000 cap)."""
    group_total_count = len(matched_rows)
    group_total_value = 0.0
    missing_value_count = 0
    for row in matched_rows:
        val = row.get('stock_value')
        if val is None or not math.isfinite(float(val)):
            missing_value_count += 1
        else:
            group_total_value += max(0.0, float(val)) if value_clip_zero else float(val)

    q = (search or '').strip().lower()
    if q:
        filtered = [
            r for r in matched_rows
            if q in str(r.get('product_name', '')).lower()
            or (r.get('product_code') and q in str(r['product_code']).lower())
        ]
    else:
        filtered = matched_rows

    filtered.sort(
        key=lambda r: (
            r.get('stock_value') is None,
            -(float(r['stock_value']) if r.get('stock_value') is not None else 0.0),
            str(r.get('product_name') or ''),
        )
    )

    filtered_total = len(filtered)
    filtered_value = 0.0
    for row in filtered:
        val = row.get('stock_value')
        if val is not None and math.isfinite(float(val)):
            filtered_value += max(0.0, float(val)) if value_clip_zero else float(val)

    total_pages = max(1, math.ceil(filtered_total / max(page_size, 1)))
    safe_page = max(1, min(page, total_pages))
    start_idx = (safe_page - 1) * page_size
    page_rows = filtered[start_idx : start_idx + page_size]

    return {
        'group_total_count': group_total_count,
        'group_total_value': round(group_total_value, 2),
        'missing_value_count': missing_value_count,
        'total': filtered_total,
        'filtered_value': round(filtered_value, 2),
        'page': safe_page,
        'page_size': page_size,
        'total_pages': total_pages,
        'products': page_rows,
    }


def query_stock_ageing_products(
    report: dict[str, Any],
    bucket_key: str,
    search: str = '',
    page: int = 1,
    page_size: int = 20,
) -> dict[str, Any]:
    """Return server-side paginated positive-stock products for a Stuck stock ageing bar."""
    bucket_index_map = {
        'd0_30': (0, '0-30 days'),
        'd31_60': (1, '31-60 days'),
        'd61_90': (2, '61-90 days'),
        'd90_plus': (3, '90+ days'),
    }
    target_idx, label = bucket_index_map[bucket_key]

    summary = report.get('summary') or {}
    snap_str = summary.get('stock_snapshot_date') or (report.get('inventory_summary') or {}).get('snapshot_date')
    if not snap_str:
        return {
            'has_stock_snapshot': False,
            'snapshot_date': None,
            'bucket': bucket_key,
            'label': label,
            **_paginate_product_drilldown([], search, page, page_size, value_clip_zero=True),
        }

    ref_date = date_type.fromisoformat(str(snap_str)[:10])
    matched: list[dict[str, Any]] = []
    for prod in report.get('products') or []:
        classified = _ageing_bucket_for_product(prod, ref_date)
        if classified is None:
            continue
        idx, days, is_never_sold = classified
        if idx != target_idx:
            continue
        val = _finite_stock_value(prod)
        matched.append({
            'product_id': prod.get('product_id'),
            'product_code': prod.get('product_code'),
            'product_name': prod.get('product_name'),
            'category': prod.get('category'),
            'unit': prod.get('unit'),
            'current_stock': prod.get('current_stock'),
            'stock_value': round(max(0.0, val), 2) if val is not None else None,
            'last_sale_date': prod.get('last_sale_date'),
            'days_since_last_sale': days,
            'is_never_sold': is_never_sold,
            'movement_class': prod.get('movement_class'),
        })

    return {
        'has_stock_snapshot': True,
        'snapshot_date': ref_date.isoformat(),
        'bucket': bucket_key,
        'label': label,
        **_paginate_product_drilldown(matched, search, page, page_size, value_clip_zero=True),
    }


def query_movement_products(
    report: dict[str, Any],
    movement_key: str,
    search: str = '',
    page: int = 1,
    page_size: int = 20,
) -> dict[str, Any]:
    """Return server-side paginated products for a Product Movement donut segment/legend."""
    label_map = {
        'FAST_MOVING': 'Fast',
        'MEDIUM_MOVING': 'Medium',
        'SLOW_MOVING': 'Low sales',
        'NON_MOVING': 'No sales',
    }
    label = label_map[movement_key]
    summary = report.get('summary') or {}
    snap_str = summary.get('stock_snapshot_date') or (report.get('inventory_summary') or {}).get('snapshot_date')

    matched: list[dict[str, Any]] = []
    for prod in report.get('products') or []:
        if prod.get('movement_class') != movement_key:
            continue
        val = _finite_stock_value(prod)
        matched.append({
            'product_id': prod.get('product_id'),
            'product_code': prod.get('product_code'),
            'product_name': prod.get('product_name'),
            'category': prod.get('category'),
            'unit': prod.get('unit'),
            'current_stock': prod.get('current_stock'),
            'stock_value': round(val, 2) if val is not None else None,
            'last_sale_date': prod.get('last_sale_date'),
            'movement_class': prod.get('movement_class'),
        })

    return {
        'snapshot_date': str(snap_str)[:10] if snap_str else None,
        'movement': movement_key,
        'label': label,
        **_paginate_product_drilldown(matched, search, page, page_size, value_clip_zero=False),
    }
