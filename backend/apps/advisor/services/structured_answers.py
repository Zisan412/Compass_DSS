"""Indian currency formatting, deterministic 4-question advisor tables, and output sanitization."""

from __future__ import annotations

import math
import re
from typing import Any


def format_indian_integer(value: float | int) -> str:
    """Format an integer with Indian digit grouping (e.g. 224742 -> 2,24,742)."""
    n = int(round(abs(float(value))))
    sign = '-' if float(value) < 0 and n > 0 else ''
    s = str(n)
    if len(s) <= 3:
        return f'{sign}{s}'
    last3 = s[-3:]
    rest = s[:-3]
    groups = []
    while len(rest) > 2:
        groups.append(rest[-2:])
        rest = rest[:-2]
    if rest:
        groups.append(rest)
    groups.reverse()
    return f'{sign}{",".join(groups)},{last3}'


def format_compact_inr(value: Any, fallback: str = 'N/A') -> str:
    """
    Format rupee amounts in Indian units matching frontend `formatCompactINR`:
    - < ₹1,00,000 -> exact Indian-grouped rupees (e.g. ₹25,000, ₹15,369)
    - ₹1,00,000 to < ₹1,00,00,000 -> Lakhs (e.g. ₹1.32 L, ₹26.54 L)
    - >= ₹1,00,00,000 -> Crores (e.g. ₹1.63 Cr, ₹4.34 Cr)
    """
    if value is None:
        return fallback
    try:
        num = float(value)
    except (TypeError, ValueError):
        return fallback
    if not math.isfinite(num):
        return fallback

    abs_val = abs(num)
    sign = '-' if num < 0 and abs_val >= 0.5 else ''

    if abs_val < 100_000:
        return f'{sign}₹{format_indian_integer(abs_val)}'
    if abs_val < 10_000_000:
        return f'{sign}₹{abs_val / 100_000:.2f} L'
    return f'{sign}₹{abs_val / 10_000_000:.2f} Cr'


def format_exact_inr(value: Any, fallback: str = 'N/A') -> str:
    """Format exact INR (used for unit rates or small SKU amounts) with Indian grouping."""
    if value is None:
        return fallback
    try:
        num = float(value)
    except (TypeError, ValueError):
        return fallback
    if not math.isfinite(num):
        return fallback

    abs_val = abs(num)
    sign = '-' if num < 0 and abs_val > 0 else ''
    has_cents = abs(abs_val - round(abs_val)) >= 0.005
    if not has_cents:
        return f'{sign}₹{format_indian_integer(round(abs_val))}'

    whole = int(math.floor(abs_val))
    frac = f'{abs_val - whole:.2f}'[1:]  # '.xx'
    return f'{sign}₹{format_indian_integer(whole)}{frac}'


def format_quantity_text(value: Any, unit: str | None = None, fallback: str = '0') -> str:
    if value is None:
        return fallback
    try:
        num = float(value)
    except (TypeError, ValueError):
        return fallback
    if not math.isfinite(num):
        return fallback

    if abs(num - round(num)) < 0.005:
        qty_str = format_indian_integer(round(num))
    else:
        qty_str = f'{num:,.2f}'.rstrip('0').rstrip('.')
    clean_unit = (unit or '').strip()
    return f'{qty_str} {clean_unit}' if clean_unit else qty_str


def _clean_cell(val: Any, max_len: int = 72) -> str:
    s = re.sub(r'[\r\n\t*|]+', ' ', str(val or '')).strip()
    s = re.sub(r'\s+', ' ', s)
    if len(s) > max_len:
        return s[: max_len - 3] + '...'
    return s or '—'


_SUGGESTED_QUESTION_ALIASES: dict[str, tuple[str, ...]] = {
    'reorder': (
        'what should i order today',
        'reorder list',
        'show reorder list',
        'what needs to be ordered today',
        'which products should i reorder',
    ),
    'recount': (
        'which items need a recount',
        'recount items',
        'items needing recount',
        'which items have negative stock',
        'check stock items',
    ),
    'not_selling': (
        'what is not selling',
        'not selling',
        'which items are not selling',
        'slow and dead stock',
        'dead stock summary',
    ),
    'top_earners': (
        'which products earn the most',
        'top earners',
        'top selling products',
        'highest revenue products',
        'best selling products',
    ),
}


def detect_suggested_question_key(question: str) -> str | None:
    norm = re.sub(r'[?!.,:;]+', ' ', (question or '').lower())
    norm = re.sub(r'\s+', ' ', norm).strip()
    for key, phrases in _SUGGESTED_QUESTION_ALIASES.items():
        if norm in phrases:
            return key
    return None


def build_suggested_question_report(
    question: str,
    p5: dict[str, Any] | None,
    p6: dict[str, Any] | None,
    p7: dict[str, Any] | None,
) -> dict[str, Any] | None:
    """
    Build exact Indian-formatted numbers and Markdown tables in Python for the
    4 Stock Advisor suggested questions. Returns None for free-form queries.
    """
    q_key = detect_suggested_question_key(question)
    if q_key is None or not p5:
        return None

    summary = p5.get('summary') or {}
    snap_date = summary.get('stock_snapshot_date') or (p6 or {}).get('summary', {}).get('snapshot_date') or 'latest snapshot'
    sales_start = summary.get('sales_start_date') or 'N/A'
    sales_end = summary.get('sales_end_date') or 'N/A'
    sales_period = f'{sales_start} to {sales_end}' if summary.get('sales_start_date') else 'N/A'

    if q_key == 'reorder':
        if not p7 or not p7.get('summary'):
            return {
                'key': 'reorder',
                'markdown': (
                    '### Draft Reorder Plan\n\n'
                    'Reorder calculations have not been run yet for this dataset. Run Reorder Analysis on Recommendations first.'
                ),
                'facts': ['No reorder analysis has been completed yet.'],
            }
        ps = p7['summary']
        req_count = int(ps.get('products_requiring_reorder') or 0)
        tot_qty = float(ps.get('total_recommended_quantity') or 0.0)
        est_cost = ps.get('estimated_total_purchase_cost')
        neg_count = int(ps.get('reconciliation_required_count') or summary.get('negative_stock_count') or 0)
        suppliers = p7.get('supplier_orders') or []
        urgent_items = [r for r in (p7.get('recommendations') or []) if r.get('needs_reorder')]

        if req_count == 0 or not urgent_items:
            lines = [
                '### Draft Reorder Plan',
                '',
                f'As of {snap_date}, 0 products require reordering (estimated cost ₹0).',
            ]
            if neg_count > 0:
                lines.append(
                    f'{format_indian_integer(neg_count)} negative-stock '
                    f'{"product is" if neg_count == 1 else "products are"} listed separately under Check stock for physical verification before ordering.'
                )
            return {
                'key': 'reorder',
                'markdown': '\n'.join(lines),
                'facts': lines[2:],
            }

        sup_word = 'supplier' if len(suppliers) == 1 else 'suppliers'
        prod_phrase = '1 product needs' if req_count == 1 else f'{format_indian_integer(req_count)} products need'
        lines = [
            '### Draft Reorder Plan',
            '',
            (
                f'As of {snap_date}, {prod_phrase} reordering, '
                f'totaling {format_quantity_text(tot_qty, "units")} for an estimated {format_compact_inr(est_cost)} '
                f'across {format_indian_integer(len(suppliers))} {sup_word}.'
            ),
        ]
        if neg_count > 0:
            lines.append(
                f'{format_indian_integer(neg_count)} negative-stock '
                f'{"product is" if neg_count == 1 else "products are"} kept in Check stock for physical recount instead of auto-reordering.'
            )
        lines.extend([
            '',
            '| Priority | Product | Current Stock | Order Qty | Supplier | Est. Cost |',
            '|---|---|---:|---:|---|---:|',
        ])
        for item in urgent_items[:10]:
            prio = _clean_cell(item.get('priority') or 'MEDIUM', 16).title()
            name = _clean_cell(item.get('product_name'), 52)
            stock_txt = format_quantity_text(item.get('current_stock'), item.get('unit'))
            qty_txt = format_quantity_text(item.get('suggested_quantity'), item.get('unit'))
            sup_txt = _clean_cell(item.get('supplier_display') or 'Supplier unavailable', 34)
            cost_txt = format_compact_inr(item.get('estimated_cost'), fallback='Rate unavailable')
            lines.append(f'| {prio} | {name} | {stock_txt} | {qty_txt} | {sup_txt} | {cost_txt} |')

        return {
            'key': 'reorder',
            'markdown': '\n'.join(lines),
            'facts': [
                f'{format_indian_integer(req_count)} items need reorder totaling {format_quantity_text(tot_qty, "units")} and {format_compact_inr(est_cost)}.',
                f'Top urgent item: {_clean_cell(urgent_items[0].get("product_name"), 45)} (order {format_quantity_text(urgent_items[0].get("suggested_quantity"))}).',
                f'{format_indian_integer(neg_count)} negative-stock items belong in Check stock.',
            ],
        }

    if q_key == 'recount':
        products = p5.get('products') or []
        neg_products = sorted(
            [
                p for p in products
                if p.get('current_stock') is not None and float(p['current_stock']) < 0
            ],
            key=lambda p: (float(p['current_stock']), str(p.get('product_name') or '')),
        )
        missing_products = [
            p for p in products
            if p.get('current_stock') is None
        ]
        neg_count = len(neg_products)
        missing_count = len(missing_products)
        neg_val_sum = sum(
            float(p['stock_value'])
            for p in neg_products
            if p.get('stock_value') is not None and math.isfinite(float(p['stock_value']))
        )

        lines = [
            '### Items Needing Stock Verification',
            '',
            (
                f'As of {snap_date}, {format_indian_integer(neg_count)} products have negative stock '
                f'({format_compact_inr(neg_val_sum)} recorded value) and {format_indian_integer(missing_count)} products are missing a stock balance.'
            ),
            '',
            '| Issue Type | Products | Total Recorded Value | Recommended Action |',
            '|---|---:|---:|---|',
            f'| Negative stock | {format_indian_integer(neg_count)} | {format_compact_inr(neg_val_sum)} | Recount shelf stock and fix ledger before ordering |',
            f'| Missing stock balance | {format_indian_integer(missing_count)} | Unavailable | Enter verified physical count in stock sheet |',
        ]
        if neg_products:
            lines.extend([
                '',
                '| Largest Negative-Stock Products | Recorded Stock | Stock Value | Avg Monthly Sales |',
                '|---|---:|---:|---:|',
            ])
            for p in neg_products[:10]:
                name = _clean_cell(p.get('product_name'), 52)
                qty_txt = format_quantity_text(p.get('current_stock'), p.get('unit'))
                val_txt = format_compact_inr(p.get('stock_value'), fallback='Missing value')
                avg_sales = format_quantity_text(p.get('avg_monthly_demand'), None, fallback='0')
                lines.append(f'| {name} | {qty_txt} | {val_txt} | {avg_sales} |')

        if missing_products:
            sample_mis = ', '.join(_clean_cell(p.get('product_name'), 36) for p in missing_products[:5])
            lines.append('')
            lines.append(f'Examples missing stock balance: {sample_mis}.')

        return {
            'key': 'recount',
            'markdown': '\n'.join(lines),
            'facts': [
                f'{format_indian_integer(neg_count)} products have negative stock totaling {format_compact_inr(neg_val_sum)}.',
                f'{format_indian_integer(missing_count)} products have missing stock information.',
                f'Most negative item: {_clean_cell(neg_products[0].get("product_name"), 45) if neg_products else "None"} ({format_quantity_text(neg_products[0].get("current_stock")) if neg_products else "0"}).',
            ],
        }

    if q_key == 'not_selling':
        total_stock_val = float(summary.get('total_stock_value') or 0.0)
        hl = p5.get('highlights') or {}
        zero_sales_count = int(hl.get('zero_sales_products_count') or summary.get('inactive_products') or 0)
        zero_samples = ', '.join(_clean_cell(x.get('product_name'), 32) for x in (hl.get('zero_sales_products_sample') or [])[:3]) or 'None'

        if p6 and p6.get('summary'):
            diag = p6['summary'].get('overlapping_diagnostics') or {}
            dead_count = int(diag.get('dead_stock_products') or 0)
            dead_val = float(diag.get('dead_stock_value') or 0.0)
            slow_count = int(diag.get('slow_moving_products') or 0)
            slow_val = float(diag.get('slow_moving_stock_value') or 0.0)
            dead_list = p6.get('dead_stock') or []
            slow_list = p6.get('slow_moving') or []
        else:
            dead_count = 0
            dead_val = 0.0
            slow_count = 0
            slow_val = 0.0
            dead_list = []
            slow_list = []

        dead_pct = (dead_val / total_stock_val * 100.0) if total_stock_val > 0 else 0.0
        slow_pct = (slow_val / total_stock_val * 100.0) if total_stock_val > 0 else 0.0
        stuck_val = dead_val + slow_val
        dead_examples = ', '.join(_clean_cell(d.get('product_name'), 32) for d in dead_list[:3]) or 'None'
        slow_examples = ', '.join(_clean_cell(s.get('product_name'), 32) for s in slow_list[:3]) or 'None'

        lines = [
            '### Slow-Moving, Dead & Unsold Stock',
            '',
            (
                f'As of {snap_date} (total stock value {format_compact_inr(total_stock_val)}, sales period {sales_period}): '
                f'combined slow and dead stock ties up {format_compact_inr(stuck_val)} across '
                f'{format_indian_integer(dead_count + slow_count)} products.'
            ),
            '',
            '| Category | Products | Stock Value | Share of Total Stock | Example Products |',
            '|---|---:|---:|---:|---|',
            f'| Dead stock (180+ days no sale) | {format_indian_integer(dead_count)} | {format_compact_inr(dead_val)} | {dead_pct:.1f}% | {dead_examples} |',
            f'| Slow-moving stock | {format_indian_integer(slow_count)} | {format_compact_inr(slow_val)} | {slow_pct:.1f}% | {slow_examples} |',
            f'| Zero sales ({sales_period}) | {format_indian_integer(zero_sales_count)} | Included above | — | {zero_samples} |',
        ]
        return {
            'key': 'not_selling',
            'markdown': '\n'.join(lines),
            'facts': [
                f'Dead stock: {format_indian_integer(dead_count)} items worth {format_compact_inr(dead_val)} ({dead_pct:.1f}% of {format_compact_inr(total_stock_val)} total stock).',
                f'Slow-moving stock: {format_indian_integer(slow_count)} items worth {format_compact_inr(slow_val)} ({slow_pct:.1f}%).',
                f'{format_indian_integer(zero_sales_count)} products had zero sales in {sales_period}.',
            ],
        }

    # q_key == 'top_earners'
    hl = p5.get('highlights') or {}
    top_by_val = list(hl.get('top_selling_by_value') or [])
    if not top_by_val:
        top_by_val = sorted(
            [p for p in (p5.get('products') or []) if float(p.get('sales_value') or 0) > 0],
            key=lambda x: -float(x.get('sales_value') or 0),
        )[:10]

    total_sales = float(summary.get('total_sales_value') or 0.0)
    total_qty = float(summary.get('total_sales_quantity') or 0.0)
    active_products = int(summary.get('active_products') or 0)
    top10 = top_by_val[:10]
    top10_sum = sum(float(p.get('sales_value') or 0.0) for p in top10)
    top10_pct = (top10_sum / total_sales * 100.0) if total_sales > 0 else 0.0

    if not top_by_val:
        return {
            'key': 'top_earners',
            'markdown': (
                f'### Top Products by Revenue\n\n'
                f'No product sales transactions were found in {sales_period}.'
            ),
            'facts': ['No sales transactions were recorded for this period.'],
        }

    lines = [
        '### Top Products by Revenue',
        '',
        (
            f'Across {sales_period}, total sales reached {format_compact_inr(total_sales)} '
            f'({format_quantity_text(total_qty, "units")} across {format_indian_integer(active_products)} active products). '
            f'Your top {len(top10)} products generated {format_compact_inr(top10_sum)} ({top10_pct:.1f}% of revenue).'
        ),
        '',
        '| Rank | Product | Units Sold | Sales Revenue | Current Stock |',
        '|---:|---|---:|---:|---:|',
    ]
    for idx, prod in enumerate(top_by_val[:8], start=1):
        name = _clean_cell(prod.get('product_name'), 52)
        units = format_quantity_text(prod.get('sales_quantity'), prod.get('unit'))
        rev = format_compact_inr(prod.get('sales_value'))
        stk = (
            format_quantity_text(prod.get('current_stock'), prod.get('unit'))
            if prod.get('current_stock') is not None
            else 'Missing'
        )
        lines.append(f'| {idx} | {name} | {units} | {rev} | {stk} |')

    return {
        'key': 'top_earners',
        'markdown': '\n'.join(lines),
        'facts': [
            f'Total sales: {format_compact_inr(total_sales)} across {format_indian_integer(active_products)} active products.',
            f'Top {len(top10)} products contributed {format_compact_inr(top10_sum)} ({top10_pct:.1f}% of total sales).',
            f'Top earner: {_clean_cell(top_by_val[0].get("product_name"), 45)} with {format_compact_inr(top_by_val[0].get("sales_value"))} ({format_quantity_text(top_by_val[0].get("sales_quantity"), "units")}).',
        ],
    }


def format_context_for_prompt(ctx: dict[str, Any]) -> dict[str, Any]:
    """
    Produce a Qwen-ready context dictionary where every monetary value is already
    formatted in Indian units (₹ / L / Cr) and internal snake_case keys are
    replaced with readable labels so Qwen never converts units or leaks schema names.
    """
    if not ctx.get('analysis_available'):
        return {
            'Business Name': ctx.get('business', {}).get('business_name'),
            'Status': ctx.get('message'),
            'Products In Catalog': format_indian_integer(ctx.get('products_in_catalog') or 0),
        }

    meta = ctx.get('metadata') or {}
    ov = ctx.get('overview') or {}
    rs = ctx.get('inventory_risk_summary') or {}
    ps = ctx.get('reorder_summary') or {}

    out: dict[str, Any] = {
        'Business': ctx.get('business', {}).get('business_name'),
        'Sales Period': meta.get('sales_date_range'),
        'Stock Date': meta.get('stock_snapshot_date'),
        'Forecast Month': meta.get('forecast_date'),
        'Data Source': meta.get('dataset_origin'),
        'Overview': {
            'Total Sales': format_compact_inr(ov.get('total_sales_value')),
            'Total Units Sold': format_quantity_text(ov.get('total_sales_quantity'), 'units'),
            'Sales Growth': f"{ov['sales_growth_pct']}%" if ov.get('sales_growth_pct') is not None else 'N/A',
            'Total Purchases': format_compact_inr(ov.get('total_purchase_value')),
            'Total Units Purchased': format_quantity_text(ov.get('total_purchase_quantity'), 'units'),
            'Unique Products': format_indian_integer(ov.get('total_unique_products') or 0),
            'Active Products': format_indian_integer(ov.get('active_products') or 0),
            'Products With No Sales': format_indian_integer(ov.get('inactive_products') or 0),
            'Total Stock Value': format_compact_inr(ov.get('total_stock_value')),
            'Total Stock Units': format_quantity_text(ov.get('total_stock_units'), 'units'),
            'Negative Stock Products': format_indian_integer(ov.get('negative_stock_count') or 0),
            'Missing Stock Products': format_indian_integer(ov.get('missing_stock_info_count') or 0),
            'Products Forecasted': format_indian_integer(ov.get('products_forecasted') or 0),
        },
    }

    if meta.get('warnings'):
        out['Data Warnings'] = list(meta['warnings'])

    if rs:
        total_stk = float(ov.get('total_stock_value') or 0.0)
        dead_v = float(rs.get('dead_stock_value') or 0.0)
        slow_v = float(rs.get('slow_moving_stock_value') or 0.0)
        out['Inventory Health'] = {
            'Critical Stockout Risk': format_indian_integer(rs.get('critical_stockout_total') or 0),
            'Negative Stock Count': format_indian_integer(rs.get('negative_stock_critical') or 0),
            'High Risk Count': format_indian_integer(rs.get('high_risk_products') or 0),
            'Medium Risk Count': format_indian_integer(rs.get('medium_risk_products') or 0),
            'Excess Stock Products': format_indian_integer(rs.get('excess_stock_products') or 0),
            'Excess Stock Value': format_compact_inr(rs.get('total_excess_value')),
            'Slow-Moving Products': format_indian_integer(rs.get('slow_moving_products') or 0),
            'Slow-Moving Stock Value': format_compact_inr(slow_v),
            'Dead Stock Products': format_indian_integer(rs.get('dead_stock_products') or 0),
            'Dead Stock Value': format_compact_inr(dead_v),
            'Dead Stock Share Of Total Stock': f'{(dead_v / total_stk * 100):.1f}%' if total_stk > 0 else 'N/A',
            'Combined Slow + Dead Value': format_compact_inr(dead_v + slow_v),
        }

    if ps:
        cfg = ps.get('config') or {}
        out['Reorder Plan Summary'] = {
            'Products To Reorder': format_indian_integer(ps.get('products_requiring_reorder') or 0),
            'Critical Reorder Count': format_indian_integer(ps.get('critical_reorder_products') or 0),
            'High Priority Count': format_indian_integer(ps.get('high_priority_reorder_products') or 0),
            'Medium Priority Count': format_indian_integer(ps.get('medium_priority_reorder_products') or 0),
            'Total Order Quantity': format_quantity_text(ps.get('total_recommended_quantity'), 'units'),
            'Estimated Order Value': format_compact_inr(ps.get('estimated_total_purchase_cost')),
            'Negative Stock Items In Check Stock': format_indian_integer(ps.get('reconciliation_required_count') or 0),
            'Assumed Lead Time Days': cfg.get('lead_time_days', 7),
            'Review Period Days': cfg.get('review_period_days', 30),
            'Note': 'Draft suggestions only (never sent to suppliers). Negative-stock items are excluded from reorder until recounted.',
        }

    if ctx.get('ambiguous_product_matches'):
        out['Matching Products Found'] = [
            {
                'Product Name': m.get('product_name'),
                'Category': m.get('category'),
                'Current Stock': m.get('current_stock'),
                'Sales Qty': m.get('sales_quantity'),
            }
            for m in ctx['ambiguous_product_matches']
        ]

    if ctx.get('matched_product_details'):
        details = []
        for det in ctx['matched_product_details']:
            s = det.get('sales') or {}
            pu = det.get('purchases') or {}
            st = det.get('stock_snapshot') or {}
            fc = det.get('phase5_forecast') or {}
            r6 = det.get('phase6_risk') or {}
            r7 = det.get('phase7_reorder') or {}
            entry: dict[str, Any] = {
                'Product Name': det.get('product_name'),
                'Category': det.get('category'),
                'Sales': {
                    'Units Sold': format_quantity_text(s.get('total_sales_qty')),
                    'Sales Revenue': format_compact_inr(s.get('total_sales_value')),
                    'Avg Monthly Demand': s.get('avg_monthly_demand'),
                    'Last Sale Date': s.get('last_sale_date'),
                    'Movement': s.get('movement_class'),
                },
                'Purchases': {
                    'Primary Supplier': pu.get('primary_supplier') or 'Unavailable',
                    'Latest Purchase Rate': format_exact_inr(pu.get('avg_purchase_rate')),
                    'Last Purchase Date': pu.get('last_purchase_date'),
                },
                'Stock': {
                    'Stock Date': st.get('snapshot_date'),
                    'Current Stock': st.get('current_stock'),
                    'Stock Value': format_compact_inr(st.get('stock_value')),
                },
                'Forecast': {
                    'Forecast Month': fc.get('forecast_date'),
                    'Status': fc.get('status'),
                    'Selected Method': fc.get('selected_model'),
                    'Predicted Demand': fc.get('predicted_quantity'),
                    'Validation Error (MAE)': fc.get('validation_mae'),
                },
            }
            if r6:
                entry['Risk'] = {
                    'Stockout Risk': (r6.get('stockout_risk') or {}).get('risk_level'),
                    'Excess Stock': bool(r6.get('excess_stock')),
                    'Slow Or Dead': (r6.get('slow_dead_status') or {}).get('status'),
                }
            if r7:
                entry['Reorder'] = {
                    'Priority': r7.get('priority'),
                    'Needs Reorder': r7.get('needs_reorder'),
                    'Needs Stock Check': r7.get('reconciliation_required'),
                    'Reorder Point': r7.get('reorder_point'),
                    'Safety Stock': r7.get('safety_stock'),
                    'Recommended Qty': r7.get('suggested_quantity'),
                    'Supplier': r7.get('suggested_supplier'),
                    'Estimated Unit Rate': format_exact_inr(r7.get('estimated_unit_rate')),
                    'Estimated Cost': format_compact_inr(r7.get('estimated_cost')),
                    'Reason': r7.get('reason'),
                }
            details.append(entry)
        out['Selected Product Details'] = details

    sc = ctx.get('sales_context') or {}
    if sc:
        out['Top Revenue Products'] = [
            {
                'Product Name': x.get('product_name'),
                'Sales Revenue': format_compact_inr(x.get('sales_value')),
                'Units Sold': format_quantity_text(x.get('sales_quantity')),
            }
            for x in (sc.get('top_selling_by_value') or [])[:8]
        ]
        out['Monthly Sales & Purchases'] = [
            {
                'Month': m.get('month'),
                'Sales': format_compact_inr(m.get('sales_value')),
                'Units Sold': format_quantity_text(m.get('sales_quantity')),
                'Purchases': format_compact_inr(m.get('purchase_value')),
            }
            for m in (sc.get('monthly_trends_recent') or [])[-6:]
        ]

    rk = ctx.get('risk_context') or {}
    if rk:
        if rk.get('negative_stock_sample'):
            out['Negative-Stock Products (Check Stock)'] = [
                {
                    'Product Name': r.get('product_name'),
                    'Recorded Stock': r.get('current_stock'),
                    'Stock Value': format_compact_inr(r.get('stock_value')),
                }
                for r in rk['negative_stock_sample'][:8]
            ]
        if rk.get('top_dead_stock'):
            out['Top Dead Stock Products'] = [
                {
                    'Product Name': d.get('product_name'),
                    'Stock Qty': d.get('current_stock'),
                    'Stock Value': format_compact_inr(d.get('stock_value')),
                }
                for d in rk['top_dead_stock'][:6]
            ]
        if rk.get('top_slow_moving'):
            out['Top Slow-Moving Products'] = [
                {
                    'Product Name': s.get('product_name'),
                    'Stock Qty': s.get('current_stock'),
                    'Stock Value': format_compact_inr(s.get('stock_value')),
                }
                for s in rk['top_slow_moving'][:6]
            ]

    ro = ctx.get('reorder_context') or {}
    if ro and ro.get('top_urgent_reorders'):
        out['Urgent Reorder Products'] = [
            {
                'Product Name': u.get('product_name'),
                'Priority': u.get('priority'),
                'Current Stock': u.get('current_stock'),
                'Order Qty': u.get('suggested_quantity'),
                'Supplier': u.get('supplier'),
                'Estimated Cost': format_compact_inr(u.get('estimated_cost')),
            }
            for u in ro['top_urgent_reorders'][:8]
        ]

    return out


_INTERNAL_KEY_REPLACEMENTS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r'\(?\s*`?is_draft_only`?\s*:\s*(true|false)\s*\)?', re.IGNORECASE), ''),
    (re.compile(r'`?is_draft_only`?', re.IGNORECASE), 'draft suggestion'),
    (re.compile(r'`?sales_date_range`?', re.IGNORECASE), 'sales period'),
    (re.compile(r'`?stock_snapshot_date`?', re.IGNORECASE), 'stock date'),
    (re.compile(r'`?snapshot_date`?', re.IGNORECASE), 'stock date'),
    (re.compile(r'`?dead_stock_lookback_days`?', re.IGNORECASE), '180-day dead-stock window'),
    (re.compile(r'`?slow_moving_days_without_sale`?', re.IGNORECASE), 'slow-moving threshold'),
    (re.compile(r'`?products_requiring_reorder`?', re.IGNORECASE), 'products needing reorder'),
    (re.compile(r'`?estimated_total_purchase_cost`?', re.IGNORECASE), 'estimated purchase cost'),
    (re.compile(r'`?reconciliation_required_count`?', re.IGNORECASE), 'items needing stock check'),
    (re.compile(r'`?reconciliation_required`?', re.IGNORECASE), 'stock check needed'),
    (re.compile(r'`?needs_reorder`?', re.IGNORECASE), 'needs reorder'),
    (re.compile(r'`?available_quantity`?', re.IGNORECASE), 'stock quantity'),
    (re.compile(r'`?current_stock`?', re.IGNORECASE), 'current stock'),
    (re.compile(r'`?selling_rate`?', re.IGNORECASE), 'selling rate'),
    (re.compile(r'`?purchase_rate`?', re.IGNORECASE), 'purchase rate'),
]

_WORD_COUNT_RE = re.compile(
    r'(?:^|\n|\s)[\[(]?(?:total\s+)?word\s*count\s*[:=]?\s*\d+(?:\s*words?)?[\])]?\.?$',
    re.IGNORECASE,
)
_INLINE_WORDS_PAREN_RE = re.compile(r'\s*[\[(]\s*~?\d+\s+words?\s*[\])]', re.IGNORECASE)


def sanitize_advisor_reply(text: str) -> str:
    """
    Remove raw asterisks, leaked internal snake_case schema keys, and word counts
    from generated Stock Advisor responses while preserving clean tables and bullets.
    """
    if not text:
        return ''

    cleaned = text.strip()
    for pat, repl in _INTERNAL_KEY_REPLACEMENTS:
        cleaned = pat.sub(repl, cleaned)

    # Convert '*' list bullets to '-' before removing all remaining asterisks
    cleaned_lines: list[str] = []
    for line in cleaned.splitlines():
        stripped_bullet = re.sub(r'^(\s*)\*\s+', r'\1- ', line)
        # Drop any standalone divider lines made of asterisks
        if re.fullmatch(r'\s*\*{3,}\s*', stripped_bullet):
            continue
        no_stars = stripped_bullet.replace('*', '')
        cleaned_lines.append(no_stars)

    cleaned = '\n'.join(cleaned_lines)
    cleaned = _INLINE_WORDS_PAREN_RE.sub('', cleaned)
    cleaned = _WORD_COUNT_RE.sub('', cleaned)
    # Collapse leftover empty parentheses like "()" after stripping "(is_draft_only: true)"
    cleaned = re.sub(r'\(\s*\)', '', cleaned)
    cleaned = re.sub(r'[ \t]{2,}', ' ', cleaned)
    cleaned = re.sub(r'\n{3,}', '\n\n', cleaned)
    return cleaned.strip()
