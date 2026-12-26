"""
Business-isolated AI Business Context Builder for COMPASS Phase 8 (Qwen3:4B via Ollama).
Retrieves strictly verified Python/PostgreSQL Phase 5-7 calculations for the authenticated
business without loading the entire database or mixing businesses/dataset periods.
"""

from __future__ import annotations

import re
from typing import Any

from apps.accounts.models import Business
from apps.advisor.services.structured_answers import build_suggested_question_report
from apps.analytics.models import AnalysisRun
from apps.analytics.services.analysis_service import load_analysis_report
from apps.analytics.services.reorder_service import load_reorder_report
from apps.analytics.services.risk_service import load_risk_report
from apps.ingestion.models import UploadBatch
from apps.inventory.models import Product

_CONTROL_WS_RE = re.compile(r'[\r\n\t]+')
_TOKEN_RE = re.compile(r'[a-z0-9]+(?:[/-][a-z0-9]+)*')

STOPWORDS = {
    'the', 'is', 'are', 'was', 'were', 'am', 'be', 'been', 'for', 'and', 'or', 'of', 'to', 'in', 'on',
    'at', 'by', 'with', 'from', 'as', 'an', 'a', 'this', 'that', 'these', 'those', 'it', 'its',
    'my', 'our', 'me', 'we', 'you', 'your', 'what', 'which', 'who', 'why', 'how', 'when', 'where',
    'tell', 'give', 'show', 'explain', 'summarize', 'summary', 'list', 'please', 'can', 'could',
    'should', 'would', 'will', 'do', 'does', 'did', 'have', 'has', 'had', 'much', 'many', 'about',
    'product', 'products', 'item', 'items', 'sku', 'skus', 'stock', 'inventory', 'sales', 'sale',
    'sell', 'selling', 'sold', 'purchase', 'purchases', 'demand', 'forecast', 'forecasts', 'forecasted',
    'algorithm', 'model', 'mae', 'rmse', 'mape', 'risk', 'risks', 'stockout', 'excess', 'overstock',
    'slow', 'dead', 'moving', 'reorder', 'order', 'quantity', 'qty', 'supplier', 'suppliers', 'cost',
    'price', 'rate', 'value', 'business', 'performance', 'report', 'status', 'data', 'attention',
    'first', 'issue', 'issues', 'problem', 'problems', 'negative', 'zero', 'missing', 'current',
    'safety', 'point', 'rop', 'lead', 'time', 'recommendation', 'recommendations', 'high', 'critical',
    'medium', 'low', 'top', 'most', 'least', 'best', 'worst', 'declining', 'increase', 'month', 'monthly',
}

FOLLOW_UP_PRONOUNS = {
    'it', 'its', 'that', 'this', 'same', 'above', 'them', 'they', 'their', 'those', 'previous',
}


def _clean_str(val: Any, max_len: int = 160) -> str | None:
    if val is None:
        return None
    s = _CONTROL_WS_RE.sub(' ', str(val)).strip()
    if len(s) > max_len:
        return s[: max_len - 3] + '...'
    return s


def _normalize_text(text: str) -> str:
    return re.sub(r'\s+', ' ', (text or '').lower()).strip()


def _extract_query_tokens(text: str) -> list[str]:
    norm = _normalize_text(text)
    raw = _TOKEN_RE.findall(norm)
    tokens: list[str] = []
    for tok in raw:
        if tok in STOPWORDS:
            continue
        if len(tok) >= 2 or any(ch.isdigit() for ch in tok):
            tokens.append(tok)
    return tokens


def classify_question_intents(question: str) -> set[str]:
    q = _normalize_text(question)
    intents: set[str] = {'overview'}

    if any(k in q for k in ('sale', 'sold', 'selling', 'revenue', 'trend', 'month', 'top', 'low', 'no sale', 'declin', 'growth', 'movement')):
        intents.add('sales')
    if any(k in q for k in ('forecast', 'demand', 'predict', 'algorithm', 'model', 'mae', 'rmse', 'mase', 'mape', 'naive', 'moving average', 'holt', 'xgboost', 'croston', 'reliab', 'accuracy')):
        intents.add('forecast')
    if any(k in q for k in ('risk', 'stockout', 'out of stock', 'critical', 'high risk', 'negative', 'zero stock', 'missing', 'excess', 'overstock', 'slow', 'dead', 'stagnant', 'capital')):
        intents.add('risk')
    if any(k in q for k in ('reorder', 'order', 'purchase', 'buy', 'replenish', 'safety stock', 'reorder point', 'rop', 'lead time', 'supplier', 'cost', 'budget', 'draft po', 'estimate')):
        intents.add('reorder')
    if any(k in q for k in ('attention', 'first', 'priority', 'action', 'overview', 'summarize', 'summary', 'perform', 'issue', 'problem', 'resolve')):
        intents.update({'sales', 'risk', 'reorder'})

    return intents


def _score_products_against_text(
    text: str,
    products: list[dict[str, Any]],
) -> list[tuple[float, dict[str, Any]]]:
    norm_text = _normalize_text(text)
    q_tokens = _extract_query_tokens(text)
    if not norm_text:
        return []

    scored: list[tuple[float, dict[str, Any]]] = []
    for p in products:
        pname = _normalize_text(str(p.get('product_name') or ''))
        pcode = _normalize_text(str(p.get('product_code') or ''))
        if not pname:
            continue

        score = 0.0
        # Exact SKU code or full product name inside question
        if pcode and len(pcode) >= 3 and re.search(rf'\b{re.escape(pcode)}\b', norm_text):
            score += 120.0
        if len(pname) >= 4 and pname in norm_text:
            score += 100.0

        if q_tokens:
            p_tokens = set(_TOKEN_RE.findall(pname))
            # Also split hyphenated/slash parts so "90/100" matches "90" / "100" cleanly if typed closely
            expanded_p_tokens = set(p_tokens)
            for pt in list(p_tokens):
                for sub in re.split(r'[/-]', pt):
                    if len(sub) >= 2:
                        expanded_p_tokens.add(sub)

            matched = []
            for qt in q_tokens:
                if qt in p_tokens:
                    matched.append((qt, 1.0))
                elif qt in expanded_p_tokens:
                    matched.append((qt, 0.7))
                elif len(qt) >= 4 and any(qt in pt for pt in p_tokens):
                    matched.append((qt, 0.65))

            if matched:
                has_digit_match = any(any(ch.isdigit() for ch in qt) for qt, _ in matched)
                # Reject weak single-word generic match unless it's a numeric/size spec or matched >= 2 tokens
                if len(matched) >= 2 or has_digit_match or (len(matched) == 1 and len(p_tokens) <= 2):
                    token_pts = sum((18.0 if any(c.isdigit() for c in qt) else 10.0) * w for qt, w in matched)
                    coverage = len(matched) / max(len(p_tokens), 1)
                    score += token_pts + coverage * 20.0

        if score >= 18.0:
            scored.append((round(score, 2), p))

    scored.sort(key=lambda item: (-item[0], str(item[1].get('product_name') or '')))
    return scored


def resolve_target_products(
    question: str,
    recent_history: list[dict[str, str]],
    products: list[dict[str, Any]],
) -> dict[str, Any]:
    """
    Match product(s) mentioned in the current question or resolved from recent conversation turns.
    Detects close ties so ambiguous SKU queries trigger clarification instead of guessing.
    """
    direct_matches = _score_products_against_text(question, products)
    source = 'current_question'

    if not direct_matches:
        q_words = set(_TOKEN_RE.findall(_normalize_text(question)))
        is_followup = bool(q_words & FOLLOW_UP_PRONOUNS) or len(q_words) <= 9
        if is_followup and recent_history:
            # Walk backward through recent turns to find the most recently discussed product
            for turn in reversed(recent_history):
                hist_matches = _score_products_against_text(turn.get('message_text', ''), products)
                if hist_matches:
                    direct_matches = hist_matches
                    source = 'conversation_followup'
                    break

    if not direct_matches:
        return {'matched_products': [], 'ambiguous_matches': [], 'resolution_source': None}

    top_score, top_prod = direct_matches[0]
    close_ties = [
        p for sc, p in direct_matches[:6]
        if sc >= top_score - 8.0 and (sc / max(top_score, 1.0)) >= 0.85
    ]

    if len(close_ties) > 1 and source == 'current_question' and top_score < 95.0:
        return {
            'matched_products': [top_prod],
            'ambiguous_matches': close_ties,
            'resolution_source': 'ambiguous',
        }

    return {
        'matched_products': close_ties[:2] if source == 'conversation_followup' else [top_prod],
        'ambiguous_matches': [],
        'resolution_source': source,
    }


def _detect_dataset_origin(batches_meta: dict[str, Any]) -> dict[str, Any]:
    files = [
        str(batches_meta.get('sales_file_name') or ''),
        str(batches_meta.get('purchase_file_name') or ''),
        str(batches_meta.get('stock_file_name') or ''),
    ]
    joined = ' '.join(files).lower()
    is_synthetic = 'synthetic' in joined or '2024_2025' in joined
    return {
        'is_synthetic': is_synthetic,
        'dataset_origin_label': 'Synthetic 2024-2025 Test Dataset' if is_synthetic else 'Uploaded Business Ledger',
        'files': {
            'sales': _clean_str(batches_meta.get('sales_file_name')),
            'purchase': _clean_str(batches_meta.get('purchase_file_name')),
            'stock': _clean_str(batches_meta.get('stock_file_name')),
        },
    }


def build_business_context(
    business: Business,
    question: str,
    recent_history: list[dict[str, str]],
    analysis_id: int | None = None,
) -> dict[str, Any]:
    """
    Construct a concise, accurate JSON context snapshot from the authenticated user's
    completed Phase 5-7 runs & PostgreSQL records tailored strictly to `question`.
    """
    run_qs = AnalysisRun.objects.filter(business=business, status='COMPLETED').select_related(
        'sales_batch', 'purchase_batch', 'stock_batch'
    )
    if analysis_id is not None:
        run = run_qs.filter(analysis_id=analysis_id).first()
    else:
        run = run_qs.order_by('-created_at', '-analysis_id').first()

    processed_batches = list(
        UploadBatch.objects.filter(business=business, status='PROCESSED')
        .values('batch_id', 'dataset_type', 'file_name', 'row_count', 'uploaded_at')
        .order_by('-uploaded_at')[:6]
    )
    pending_count = UploadBatch.objects.filter(business=business, status='PENDING').count()

    if run is None:
        prod_count = Product.objects.filter(business=business).count()
        return {
            'business': {
                'business_name': _clean_str(business.business_name),
                'business_type': _clean_str(business.business_type),
            },
            'analysis_available': False,
            'message': (
                'No completed COMPASS Analytics, Risk, or Reorder run exists yet for this business. '
                'Ask the owner to process their uploaded files and run Analytics first.'
            ),
            'products_in_catalog': prod_count,
            'processed_batches_count': len(processed_batches),
            'pending_batches_count': pending_count,
            'processed_batches': [
                {
                    'dataset_type': b['dataset_type'],
                    'file_name': _clean_str(b['file_name']),
                    'row_count': b['row_count'],
                }
                for b in processed_batches
            ],
        }

    p5 = load_analysis_report(run)
    p6 = load_risk_report(run)
    p7 = load_reorder_report(run)

    summary = p5.get('summary', {})
    products = p5.get('products', [])
    fc_data = p5.get('forecasting', {})
    intents = classify_question_intents(question)

    # Index helper lookups cleanly in memory
    fc_by_pid = {int(f['product_id']): f for f in fc_data.get('forecasts', [])}
    metrics_by_pid: dict[int, list[dict[str, Any]]] = {}
    for m in fc_data.get('metrics', []):
        if m.get('product_id') is not None:
            metrics_by_pid.setdefault(int(m['product_id']), []).append({
                'model_name': m['model_name'],
                'mae': m['mae'],
                'rmse': m['rmse'],
                'mase': m['mase'],
                'mape': m['mape'],
                'predicted_quantity': m.get('predicted_quantity'),
                'note': _clean_str(m.get('note'), 120),
            })

    p6_map = p6.get('product_risk_map', {}) if p6 else {}
    p7_map = p7.get('product_reorder_map', {}) if p7 else {}

    batches_meta = {
        'sales_file_name': run.sales_batch.file_name if run.sales_batch else None,
        'purchase_file_name': run.purchase_batch.file_name if run.purchase_batch else None,
        'stock_file_name': run.stock_batch.file_name if run.stock_batch else None,
    }
    origin = _detect_dataset_origin(batches_meta)

    combined_warnings = list(dict.fromkeys(
        list(p5.get('warnings', []))
        + (list(p6.get('warnings', [])) if p6 else [])
        + (list(p7.get('warnings', [])) if p7 else [])
    ))

    context: dict[str, Any] = {
        'business': {
            'business_name': _clean_str(business.business_name),
            'business_type': _clean_str(business.business_type),
        },
        'analysis_available': True,
        'metadata': {
            'analysis_id': run.analysis_id,
            'analysis_completed_at': p5.get('completed_at'),
            'sales_date_range': f"{summary.get('sales_start_date') or 'N/A'} to {summary.get('sales_end_date') or 'N/A'}",
            'sales_months_covered': summary.get('sales_months_covered', 0),
            'stock_snapshot_date': summary.get('stock_snapshot_date'),
            'forecast_date': fc_data.get('forecast_date'),
            'dataset_origin': origin['dataset_origin_label'],
            'is_synthetic': origin['is_synthetic'],
            'source_files': origin['files'],
            'pending_batches_not_included': pending_count,
            'warnings': [_clean_str(w, 220) for w in combined_warnings[:6]],
        },
        'overview': {
            'total_sales_value': summary.get('total_sales_value'),
            'total_sales_quantity': summary.get('total_sales_quantity'),
            'sales_growth_pct': summary.get('sales_growth_pct'),
            'total_purchase_value': summary.get('total_purchase_value'),
            'total_purchase_quantity': summary.get('total_purchase_quantity'),
            'total_unique_products': summary.get('unique_products') or summary.get('total_unique_products'),
            'active_products': summary.get('active_products'),
            'inactive_products': summary.get('inactive_products'),
            'total_stock_units': summary.get('total_stock_units'),
            'total_stock_value': summary.get('total_stock_value'),
            'negative_stock_count': summary.get('negative_stock_count'),
            'zero_stock_count': summary.get('zero_stock_count'),
            'missing_stock_info_count': summary.get('missing_stock_info_count'),
            'products_forecasted': fc_data.get('products_forecasted'),
            'forecast_insufficient_data': fc_data.get('insufficient_data_count'),
        },
    }

    if p6 and p6.get('summary'):
        rs = p6['summary']
        diag = rs.get('overlapping_diagnostics', {})
        context['inventory_risk_summary'] = {
            'snapshot_date': rs.get('snapshot_date'),
            'total_products_analysed': rs.get('total_products_analysed'),
            'critical_stockout_total': rs.get('critical_stockout_products'),
            'critical_cover_or_zero': rs.get('critical_cover_or_zero_products'),
            'negative_stock_critical': rs.get('negative_stock_products'),
            'high_risk_products': rs.get('high_risk_products'),
            'medium_risk_products': rs.get('medium_risk_products'),
            'low_risk_products': rs.get('low_risk_products'),
            'insufficient_data_products': rs.get('insufficient_data_products'),
            'missing_stock_products': rs.get('missing_stock_products'),
            'excess_stock_products': diag.get('excess_stock_products'),
            'total_excess_value': diag.get('total_excess_value'),
            'slow_moving_products': diag.get('slow_moving_products'),
            'slow_moving_stock_value': diag.get('slow_moving_stock_value'),
            'dead_stock_products': diag.get('dead_stock_products'),
            'dead_stock_value': diag.get('dead_stock_value'),
            'thresholds': p6.get('thresholds'),
        }

    if p7 and p7.get('summary'):
        ps = p7['summary']
        context['reorder_summary'] = {
            'is_draft_only': True,
            'config': p7.get('config'),
            'lead_time_note': p7.get('assumptions', {}).get('lead_time_note'),
            'products_requiring_reorder': ps.get('products_requiring_reorder'),
            'critical_reorder_products': ps.get('critical_reorder_products'),
            'high_priority_reorder_products': ps.get('high_priority_reorder_products'),
            'medium_priority_reorder_products': ps.get('medium_priority_reorder_products'),
            'sufficient_stock_products': ps.get('sufficient_stock_products'),
            'insufficient_information_products': ps.get('insufficient_information_products'),
            'total_recommended_quantity': ps.get('total_recommended_quantity'),
            'estimated_total_purchase_cost': ps.get('estimated_total_purchase_cost'),
            'priced_items': ps.get('priced_reorder_items_count'),
            'unpriced_items': ps.get('unpriced_reorder_items_count'),
            'reconciliation_required_count': ps.get('reconciliation_required_count'),
        }

    # --- Product-Specific Deep Context (or Ambiguity Clarification) ---
    resolved = resolve_target_products(question, recent_history, products)
    if resolved['ambiguous_matches']:
        context['ambiguous_product_matches'] = [
            {
                'product_code': m.get('product_code'),
                'product_name': _clean_str(m.get('product_name'), 100),
                'category': _clean_str(m.get('category'), 50),
                'current_stock': m.get('current_stock'),
                'sales_quantity': m.get('sales_quantity'),
            }
            for m in resolved['ambiguous_matches']
        ]
    elif resolved['matched_products']:
        prod_details: list[dict[str, Any]] = []
        for mp in resolved['matched_products']:
            pid = int(mp['product_id'])
            fc = fc_by_pid.get(pid)
            r6 = p6_map.get(str(pid), {})
            r7 = p7_map.get(str(pid), {})
            prod_details.append({
                'resolution_source': resolved['resolution_source'],
                'product_code': mp.get('product_code'),
                'product_name': _clean_str(mp.get('product_name'), 120),
                'category': _clean_str(mp.get('category'), 60),
                'sales': {
                    'total_sales_qty': mp.get('sales_quantity'),
                    'total_sales_value': mp.get('sales_value'),
                    'avg_monthly_demand': mp.get('avg_monthly_demand'),
                    'active_months': mp.get('sales_months_active'),
                    'first_sale_date': mp.get('first_sale_date'),
                    'last_sale_date': mp.get('last_sale_date'),
                    'movement_class': mp.get('movement_class'),
                    'recent_6m_qty': mp.get('recent_trend'),
                },
                'purchases': {
                    'total_purchase_qty': mp.get('purchase_quantity'),
                    'total_purchase_value': mp.get('purchase_value'),
                    'primary_supplier': _clean_str(mp.get('primary_supplier'), 100),
                    'avg_purchase_rate': mp.get('avg_purchase_rate'),
                    'last_purchase_date': mp.get('last_purchase_date'),
                },
                'stock_snapshot': {
                    'snapshot_date': mp.get('stock_date') or summary.get('stock_snapshot_date'),
                    'current_stock': mp.get('current_stock'),
                    'stock_value': mp.get('stock_value'),
                },
                'phase5_forecast': {
                    'forecast_date': fc.get('forecast_date') if fc else None,
                    'status': fc.get('status') if fc else 'UNAVAILABLE',
                    'selected_model': fc.get('model_name') if fc else None,
                    'predicted_quantity': fc.get('predicted_quantity') if fc else None,
                    'validation_mae': fc.get('validation_mae') if fc else None,
                    'validation_rmse': fc.get('validation_rmse') if fc else None,
                    'validation_mase': fc.get('validation_mase') if fc else None,
                    'limitation': _clean_str(fc.get('limitation'), 160) if fc else None,
                    'all_candidate_models': metrics_by_pid.get(pid, []),
                },
                'phase6_risk': {
                    'stockout_risk': r6.get('stockout_risk'),
                    'excess_stock': r6.get('excess_stock'),
                    'slow_dead_status': r6.get('slow_dead_status'),
                } if r6 else None,
                'phase7_reorder': {
                    'priority': r7.get('priority'),
                    'status': r7.get('status'),
                    'needs_reorder': r7.get('needs_reorder'),
                    'forecast_horizon_days': r7.get('forecast_horizon_days'),
                    'forecast_daily_demand': r7.get('forecast_daily_demand'),
                    'daily_demand_std': r7.get('daily_demand_std'),
                    'lead_time_days': r7.get('lead_time_days'),
                    'lead_time_source': _clean_str(r7.get('lead_time_source'), 140),
                    'review_period_days': r7.get('review_period_days'),
                    'service_level': r7.get('service_level'),
                    'z_score': r7.get('z_score'),
                    'safety_stock': r7.get('safety_stock'),
                    'safety_stock_method': r7.get('safety_stock_method'),
                    'reorder_point': r7.get('reorder_point'),
                    'target_stock': r7.get('target_stock'),
                    'suggested_quantity': r7.get('suggested_quantity'),
                    'unit': r7.get('unit'),
                    'suggested_supplier': _clean_str(r7.get('supplier_display'), 100),
                    'supplier_source': _clean_str(r7.get('supplier_source'), 120),
                    'estimated_unit_rate': r7.get('estimated_unit_rate'),
                    'estimated_cost': r7.get('estimated_cost'),
                    'reconciliation_required': r7.get('reconciliation_required'),
                    'reason': _clean_str(r7.get('reason'), 240),
                } if r7 else None,
            })
        context['matched_product_details'] = prod_details

    # --- Intent-Routed Compact Business Highlights (Never dump entire 615-SKU table) ---
    if 'sales' in intents:
        hl = p5.get('highlights', {})
        trends = p5.get('monthly_trends', [])
        context['sales_context'] = {
            'monthly_trends_recent': [
                {
                    'month': t['label'],
                    'sales_value': t['sales_value'],
                    'sales_quantity': t['sales_quantity'],
                    'purchase_value': t['purchase_value'],
                }
                for t in trends[-12:]
            ],
            'top_selling_by_qty': [
                {
                    'product_name': _clean_str(x['product_name'], 90),
                    'sales_quantity': x['sales_quantity'],
                    'sales_value': x['sales_value'],
                    'current_stock': x.get('current_stock'),
                }
                for x in hl.get('top_selling_by_qty', [])[:8]
            ],
            'top_selling_by_value': [
                {
                    'product_name': _clean_str(x['product_name'], 90),
                    'sales_value': x['sales_value'],
                    'sales_quantity': x['sales_quantity'],
                }
                for x in hl.get('top_selling_by_value', [])[:8]
            ],
            'low_selling_sample': [
                {
                    'product_name': _clean_str(x['product_name'], 90),
                    'sales_quantity': x['sales_quantity'],
                    'last_sale_date': x.get('last_sale_date'),
                }
                for x in hl.get('low_selling_products', [])[:6]
            ],
            'zero_sales_count': hl.get('zero_sales_products_count', 0),
            'zero_sales_sample': [
                {
                    'product_name': _clean_str(x['product_name'], 90),
                    'current_stock': x.get('current_stock'),
                }
                for x in hl.get('zero_sales_products_sample', [])[:6]
            ],
            'top_categories': p5.get('categories', [])[:6],
        }

    if 'forecast' in intents:
        top_fc = sorted(
            [f for f in fc_data.get('forecasts', []) if f.get('status') == 'FORECASTED'],
            key=lambda f: -float(f.get('predicted_quantity') or 0.0),
        )[:8]
        context['forecast_context'] = {
            'forecast_date': fc_data.get('forecast_date'),
            'history_months': fc_data.get('history_months'),
            'model_summary': fc_data.get('model_summary', []),
            'top_forecasted_products': [
                {
                    'product_name': _clean_str(f['product_name'], 90),
                    'predicted_quantity': f['predicted_quantity'],
                    'model_name': f['model_name'],
                    'validation_mae': f['validation_mae'],
                    'limitation': _clean_str(f.get('limitation'), 100),
                }
                for f in top_fc
            ],
        }

    if 'risk' in intents and p6:
        crit_cover = [r for r in p6.get('stockout_risks', []) if r['risk_level'] == 'CRITICAL' and not r['is_negative_stock']][:6]
        neg_sample = sorted(
            [r for r in p6.get('stockout_risks', []) if r['is_negative_stock']],
            key=lambda r: float(r.get('current_stock') or 0.0),
        )[:10]
        high_sample = [r for r in p6.get('stockout_risks', []) if r['risk_level'] == 'HIGH'][:6]
        context['risk_context'] = {
            'critical_cover_or_zero_sample': [
                {
                    'product_name': _clean_str(r['product_name'], 90),
                    'current_stock': r['current_stock'],
                    'predicted_demand': r['predicted_demand'],
                    'days_until_stockout': r['days_until_stockout'],
                    'reason': _clean_str(r['reason'], 150),
                }
                for r in crit_cover
            ],
            'negative_stock_sample': [
                {
                    'product_name': _clean_str(r['product_name'], 90),
                    'current_stock': r['current_stock'],
                    'stock_value': r.get('stock_value'),
                    'predicted_demand': r['predicted_demand'],
                }
                for r in neg_sample
            ],
            'high_risk_sample': [
                {
                    'product_name': _clean_str(r['product_name'], 90),
                    'current_stock': r['current_stock'],
                    'days_until_stockout': r['days_until_stockout'],
                }
                for r in high_sample
            ],
            'top_excess_stock': [
                {
                    'product_name': _clean_str(x['product_name'], 90),
                    'current_stock': x['current_stock'],
                    'excess_quantity': x['excess_quantity'],
                    'excess_value': x['excess_value'],
                    'stock_cover_days': x['stock_cover_days'],
                }
                for x in p6.get('excess_stock', [])[:8]
            ],
            'top_dead_stock': [
                {
                    'product_name': _clean_str(d['product_name'], 90),
                    'current_stock': d['current_stock'],
                    'stock_value': d['stock_value'],
                    'days_without_sale': d['days_without_sale'],
                    'last_sale_date': d['last_sale_date'],
                }
                for d in p6.get('dead_stock', [])[:8]
            ],
            'top_slow_moving': [
                {
                    'product_name': _clean_str(s['product_name'], 90),
                    'current_stock': s['current_stock'],
                    'stock_value': s['stock_value'],
                    'days_without_sale': s['days_without_sale'],
                    'avg_monthly_demand': s['avg_monthly_demand'],
                }
                for s in p6.get('slow_moving', [])[:6]
            ],
        }

    if 'reorder' in intents and p7:
        urgent_reorders = [r for r in p7.get('recommendations', []) if r.get('needs_reorder')][:10]
        context['reorder_context'] = {
            'top_urgent_reorders': [
                {
                    'product_name': _clean_str(r['product_name'], 90),
                    'priority': r['priority'],
                    'current_stock': r['current_stock'],
                    'reorder_point': r['reorder_point'],
                    'safety_stock': r['safety_stock'],
                    'suggested_quantity': r['suggested_quantity'],
                    'unit': r['unit'],
                    'supplier': _clean_str(r['supplier_display'], 80),
                    'estimated_unit_rate': r['estimated_unit_rate'],
                    'estimated_cost': r['estimated_cost'],
                }
                for r in urgent_reorders
            ],
            'top_supplier_draft_orders': [
                {
                    'supplier_name': _clean_str(s['supplier_name'], 80),
                    'item_count': s['item_count'],
                    'total_recommended_quantity': s['total_recommended_quantity'],
                    'estimated_total_cost': s['estimated_total_cost'],
                    'critical_count': s['critical_count'],
                }
                for s in p7.get('supplier_orders', [])[:8]
            ],
        }

    suggested_report = build_suggested_question_report(question, p5, p6, p7)
    if suggested_report is not None:
        context['_suggested_report'] = suggested_report

    return context
