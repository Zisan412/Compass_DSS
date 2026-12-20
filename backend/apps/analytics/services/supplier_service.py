"""Historical supplier & purchase rate extraction service (never fabricates suppliers or costs)."""

from __future__ import annotations

from typing import Any

import pandas as pd


def _round2(val: float) -> float:
    return round(float(val), 2)


def extract_supplier_profiles(purchase_df: pd.DataFrame) -> dict[int, dict[str, Any]]:
    """
    Inspect PostgreSQL PurchaseRecord rows to determine per-product:
    - latest known supplier (most recent purchase_date, tie-break highest purchase_id)
    - most frequent / primary supplier by transaction count & spend
    - latest reliable unit purchase rate (strictly purchase_rate, or purchase_value / quantity if missing)
    - supplier options list when multiple suppliers exist
    - explicit note that purchase_records lacks order-vs-receipt dates for historical lead time calculation.
    """
    if purchase_df is None or purchase_df.empty:
        return {}

    work = purchase_df.copy()
    work['supplier_clean'] = work['supplier_name'].fillna('').astype(str).str.strip()
    work['purchase_date_dt'] = pd.to_datetime(work['purchase_date'], errors='coerce')
    work['qty_num'] = pd.to_numeric(work['quantity'], errors='coerce')
    work['rate_num'] = pd.to_numeric(work['purchase_rate'], errors='coerce')
    work['val_num'] = pd.to_numeric(work['purchase_value'], errors='coerce')

    # Sort chronologically descending so first row per group is latest purchase
    work = work.sort_values(['product_id', 'purchase_date_dt', 'purchase_id'], ascending=[True, False, False])

    profiles: dict[int, dict[str, Any]] = {}
    for pid_raw, grp in work.groupby('product_id', sort=False):
        pid = int(pid_raw)

        # Latest reliable purchase rate across all rows for this product
        unit_rate: float | None = None
        rate_source = 'UNAVAILABLE'
        rate_date: str | None = None

        for _, row in grp.iterrows():
            r_val = row['rate_num']
            if pd.notna(r_val) and float(r_val) > 0:
                unit_rate = _round2(float(r_val))
                rate_source = 'LATEST_PURCHASE_RATE'
                if pd.notna(row['purchase_date_dt']):
                    rate_date = row['purchase_date_dt'].date().isoformat()
                break
            q_val = row['qty_num']
            v_val = row['val_num']
            if pd.notna(q_val) and pd.notna(v_val) and float(q_val) > 0 and float(v_val) > 0:
                unit_rate = _round2(float(v_val) / float(q_val))
                rate_source = 'DERIVED_FROM_PURCHASE_VALUE'
                if pd.notna(row['purchase_date_dt']):
                    rate_date = row['purchase_date_dt'].date().isoformat()
                break

        # Named suppliers
        named = grp[work.loc[grp.index, 'supplier_clean'] != '']
        if named.empty:
            profiles[pid] = {
                'suggested_supplier': None,
                'supplier_source': 'UNAVAILABLE',
                'latest_supplier': None,
                'primary_supplier': None,
                'supplier_count': 0,
                'supplier_options': [],
                'estimated_unit_rate': unit_rate,
                'rate_source': rate_source,
                'rate_date': rate_date,
                'total_purchase_orders': int(len(grp)),
                'last_purchase_date': (
                    grp['purchase_date_dt'].max().date().isoformat()
                    if grp['purchase_date_dt'].notna().any()
                    else None
                ),
            }
            continue

        latest_row = named.iloc[0]
        latest_supplier = str(latest_row['supplier_clean'])

        options: list[dict[str, Any]] = []
        for s_name, s_grp in named.groupby('supplier_clean', sort=False):
            s_latest = s_grp.iloc[0]
            s_rate: float | None = None
            for _, sr in s_grp.iterrows():
                if pd.notna(sr['rate_num']) and float(sr['rate_num']) > 0:
                    s_rate = _round2(float(sr['rate_num']))
                    break
                if pd.notna(sr['qty_num']) and pd.notna(sr['val_num']) and float(sr['qty_num']) > 0 and float(sr['val_num']) > 0:
                    s_rate = _round2(float(sr['val_num']) / float(sr['qty_num']))
                    break
            options.append({
                'supplier_name': str(s_name),
                'transactions_count': int(len(s_grp)),
                'total_quantity': _round2(float(s_grp['qty_num'].fillna(0).sum())),
                'total_value': _round2(float(s_grp['val_num'].fillna(0).sum())),
                'last_purchase_date': (
                    s_latest['purchase_date_dt'].date().isoformat()
                    if pd.notna(s_latest['purchase_date_dt'])
                    else None
                ),
                'latest_rate': s_rate,
            })

        options.sort(key=lambda o: (-o['transactions_count'], -o['total_value'], o['supplier_name']))
        primary_supplier = options[0]['supplier_name']

        source_desc = (
            f'Latest supplier from {latest_row["purchase_date_dt"].date().isoformat()} purchase'
            if pd.notna(latest_row['purchase_date_dt'])
            else 'Latest historical purchase record'
        )
        if primary_supplier != latest_supplier:
            source_desc += f' (most frequent: {primary_supplier})'

        profiles[pid] = {
            'suggested_supplier': latest_supplier,
            'supplier_source': source_desc,
            'latest_supplier': latest_supplier,
            'primary_supplier': primary_supplier,
            'supplier_count': len(options),
            'supplier_options': options,
            'estimated_unit_rate': unit_rate,
            'rate_source': rate_source,
            'rate_date': rate_date,
            'total_purchase_orders': int(len(grp)),
            'last_purchase_date': (
                named['purchase_date_dt'].max().date().isoformat()
                if named['purchase_date_dt'].notna().any()
                else None
            ),
        }

    return profiles
