"""
Phase 5 Demand Forecasting Engine — ONLY FIVE APPROACHES:
1. Naive Forecast
2. Moving Average
3. Holt-Winters Exponential Smoothing
4. XGBoost Regressor (pooled across qualifying products, leak-free lagged features)
5. Croston / SBA (eligible ONLY for intermittent / lumpy demand)

Every model is evaluated strictly on chronological rolling-origin validation folds
using MAE (primary selection metric), RMSE, and MASE (plus MAPE only when actuals > 0).
"""

from __future__ import annotations

from datetime import date as date_type
import math
from typing import Any
import warnings

import numpy as np
import pandas as pd
from statsmodels.tsa.holtwinters import ExponentialSmoothing
from xgboost import XGBRegressor

ALLOWED_MODELS = ('Naive', 'Moving Average', 'Holt-Winters', 'XGBoost', 'Croston/SBA')
SIMPLICITY_RANK = {
    'Naive': 1,
    'Moving Average': 2,
    'Croston/SBA': 3,
    'Holt-Winters': 4,
    'XGBoost': 5,
}


def _safe_float(val: Any, digits: int = 4) -> float | None:
    if val is None or pd.isna(val):
        return None
    f = float(val)
    if not math.isfinite(f):
        return None
    return round(f, digits)


def _predict_naive(train: np.ndarray) -> float:
    return max(0.0, float(train[-1]))


def _predict_moving_average(train: np.ndarray, window: int = 3) -> float:
    w = min(window, len(train))
    return max(0.0, float(np.mean(train[-w:])))


def _predict_croston_sba(train: np.ndarray, alpha: float = 0.15) -> float:
    """Syntetos-Boylan Approximation for intermittent demand (uses strictly historical `train`)."""
    positives = np.flatnonzero(train > 0)
    if len(positives) == 0:
        return 0.0

    z = float(train[positives[0]])
    intervals = [positives[0] + 1]
    p = float(intervals[0])
    since_last = 0

    for idx in range(positives[0] + 1, len(train)):
        since_last += 1
        val = float(train[idx])
        if val > 0:
            z = alpha * val + (1.0 - alpha) * z
            p = alpha * float(since_last) + (1.0 - alpha) * p
            since_last = 0

    if p <= 0:
        return max(0.0, z)
    return max(0.0, (1.0 - alpha / 2.0) * (z / p))


def _predict_holt_winters(train: np.ndarray) -> tuple[float | None, str | None]:
    """Fit damped-trend or additive-seasonal Holt-Winters only on valid training slice."""
    n = len(train)
    if n < 7 or float(np.std(train)) <= 1e-9:
        return None, None
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('ignore')
            if n >= 24:
                model = ExponentialSmoothing(
                    train.astype(float),
                    trend='add',
                    damped_trend=True,
                    seasonal='add',
                    seasonal_periods=12,
                    initialization_method='estimated',
                ).fit(optimized=True, use_brute=False)
                variant = 'additive_seasonal_12'
            else:
                model = ExponentialSmoothing(
                    train.astype(float),
                    trend='add',
                    damped_trend=True,
                    seasonal=None,
                    initialization_method='estimated',
                ).fit(optimized=True, use_brute=False)
                variant = 'damped_linear_trend'
            pred = float(model.forecast(1)[0])
            if not math.isfinite(pred):
                return None, None
            return max(0.0, pred), variant
    except Exception:
        return None, None


def _compute_metrics(actuals: np.ndarray, preds: np.ndarray, train_prefix: np.ndarray) -> dict[str, float | None]:
    errors = np.abs(actuals - preds)
    mae = float(np.mean(errors))
    rmse = float(np.sqrt(np.mean((actuals - preds) ** 2)))

    mase: float | None = None
    if len(train_prefix) >= 2:
        naive_diffs = np.abs(np.diff(train_prefix))
        scale = float(np.mean(naive_diffs))
        if scale > 1e-9:
            mase = mae / scale

    mape: float | None = None
    # Never compute MAPE if any actual validation month is zero
    if len(actuals) > 0 and bool(np.all(actuals > 0)):
        mape = float(np.mean(errors / actuals) * 100.0)

    return {
        'mae': _safe_float(mae, 4),
        'rmse': _safe_float(rmse, 4),
        'mase': _safe_float(mase, 4),
        'mape': _safe_float(mape, 4),
    }


def _build_xgb_feature_row(
    series: np.ndarray,
    first_g: int,
    target_g: int,
    target_month_num: int,
    cat_code: int,
) -> list[float] | None:
    """Construct strictly causal lag/rolling/calendar features using ONLY indices < target_g."""
    local_t = target_g - first_g
    if local_t < 3:
        return None
    hist = series[:local_t]
    lag_1 = float(hist[-1])
    lag_2 = float(hist[-2])
    lag_3 = float(hist[-3])
    w3 = hist[-3:]
    w6 = hist[-6:] if len(hist) >= 6 else hist
    roll_mean_3 = float(np.mean(w3))
    roll_std_3 = float(np.std(w3))
    roll_mean_6 = float(np.mean(w6))
    expanding_mean = float(np.mean(hist))
    nz_ratio_6 = float(np.mean(w6 > 0))
    angle = 2.0 * math.pi * (target_month_num / 12.0)
    return [
        lag_1,
        lag_2,
        lag_3,
        roll_mean_3,
        roll_std_3,
        roll_mean_6,
        expanding_mean,
        nz_ratio_6,
        float(target_month_num),
        math.sin(angle),
        math.cos(angle),
        float(cat_code),
    ]


def run_demand_forecasting(
    sales_df: pd.DataFrame,
    products_df: pd.DataFrame,
) -> dict[str, Any]:
    """
    Build monthly demand series per product from cleaned Sales records, evaluate eligible
    forecasting models via rolling-origin validation, select lowest-MAE algorithm per SKU,
    and forecast the next monthly period.
    """
    if sales_df.empty or products_df.empty:
        return {
            'forecast_date': None,
            'history_months': 0,
            'products_analyzed': int(len(products_df)),
            'products_forecasted': 0,
            'insufficient_data_count': int(len(products_df)),
            'model_win_counts': {m: 0 for m in ALLOWED_MODELS},
            'model_summary': [],
            'forecasts': [],
            'metrics': [],
        }

    work_sales = sales_df.copy()
    work_sales['period'] = work_sales['sale_date'].dt.to_period('M')
    min_period = work_sales['period'].min()
    max_period = work_sales['period'].max()
    global_periods = pd.period_range(min_period, max_period, freq='M')
    next_period = max_period + 1
    forecast_date: date_type = next_period.to_timestamp(how='start').date()
    T = len(global_periods)

    # Monthly quantity pivot (products x global_periods)
    piv = (
        work_sales.groupby(['product_id', 'period'])['quantity']
        .sum()
        .unstack(fill_value=0.0)
        .reindex(columns=global_periods, fill_value=0.0)
    )
    period_months = [int(p.month) for p in global_periods] + [int(next_period.month)]

    # Encode category numerically for pooled XGBoost
    cat_series = products_df['category'].fillna('Uncategorized').astype(str).str.strip()
    cat_codes = {cat: idx for idx, cat in enumerate(sorted(cat_series.unique().tolist()))}

    # Prepare per-SKU local slices starting from first active month
    sku_info: dict[int, dict[str, Any]] = {}
    for _, prow in products_df.iterrows():
        pid = int(prow['product_id'])
        pname = str(prow['product_name'])
        pcat = str(prow['category']) if pd.notna(prow['category']) and str(prow['category']).strip() else 'Uncategorized'

        if pid not in piv.index:
            sku_info[pid] = {
                'product_id': pid,
                'product_code': prow['product_code'] if pd.notna(prow['product_code']) else None,
                'product_name': pname,
                'category': pcat,
                'total_sales_qty': 0.0,
                'active_months': 0,
                'span_months': 0,
                'first_g': None,
                'local_y': np.array([], dtype=float),
                'eligible': False,
                'insufficient_reason': 'No sales transactions recorded in the selected dataset.',
            }
            continue

        full_row = piv.loc[pid].to_numpy(dtype=float)
        nonzero_indices = np.flatnonzero(full_row > 0)
        if len(nonzero_indices) == 0:
            sku_info[pid] = {
                'product_id': pid,
                'product_code': prow['product_code'] if pd.notna(prow['product_code']) else None,
                'product_name': pname,
                'category': pcat,
                'total_sales_qty': 0.0,
                'active_months': 0,
                'span_months': 0,
                'first_g': None,
                'local_y': np.array([], dtype=float),
                'eligible': False,
                'insufficient_reason': 'Zero sales quantity recorded in the selected dataset.',
            }
            continue

        first_g = int(nonzero_indices[0])
        local_y = full_row[first_g:]
        L = len(local_y)
        active_m = int((local_y > 0).sum())
        total_qty = float(np.sum(local_y))

        # Chronological 3-way split: train -> validation (model selection) -> held-out test (reported MAE)
        if L >= 12:
            val_len, test_len = 3, 2
        elif L >= 8:
            val_len, test_len = 2, 2
        elif L >= 6:
            val_len, test_len = 2, 1
        elif L >= 4:
            val_len, test_len = 1, 1
        else:
            val_len, test_len = 0, 0

        eligible = bool(L >= 4 and active_m >= 3 and val_len >= 1 and test_len >= 1)
        reason = None
        if not eligible:
            reason = (
                f'Insufficient historical data ({active_m} active sale month(s) over {L}-month span; '
                f'minimum 3 active months and 4-month span required for chronological validation and test evaluation).'
            )

        zero_share = float(np.mean(local_y == 0))
        adi = float(L / max(active_m, 1))
        is_intermittent = bool(adi >= 1.32 or zero_share >= 0.30)

        sku_info[pid] = {
            'product_id': pid,
            'product_code': prow['product_code'] if pd.notna(prow['product_code']) else None,
            'product_name': pname,
            'category': pcat,
            'cat_code': cat_codes.get(pcat, 0),
            'total_sales_qty': total_qty,
            'avg_monthly_qty': round(total_qty / max(L, 1), 2),
            'last_observed_qty': round(float(local_y[-1]), 2),
            'active_months': active_m,
            'span_months': L,
            'first_g': first_g,
            'local_y': local_y,
            'val_len': val_len,
            'test_len': test_len,
            'zero_share': round(zero_share, 3),
            'adi': round(adi, 2),
            'is_intermittent': is_intermittent,
            'eligible': eligible,
            'insufficient_reason': reason,
        }

    # --- Step 1: Pooled XGBoost Regressor (strictly causal chronological backtesting) ---
    xgb_val_preds: dict[tuple[int, int], float] = {}
    xgb_next_preds: dict[int, float] = {}

    # Qualifying SKUs for XGBoost need >= 6 months span and >= 4 active months
    xgb_candidates = sorted(
        pid for pid, info in sku_info.items()
        if info['eligible'] and info['span_months'] >= 6 and info['active_months'] >= 4
    )
    if xgb_candidates and T >= 7:
        max_eval_len = max(sku_info[pid]['val_len'] + sku_info[pid]['test_len'] for pid in xgb_candidates)
        val_cutoffs = list(range(max(4, T - max_eval_len), T))

        def _fit_and_predict_pooled(cutoff_g: int, target_pids: list[int], pred_g: int) -> dict[int, float]:
            X_train: list[list[float]] = []
            y_train: list[float] = []
            for pid in xgb_candidates:
                info = sku_info[pid]
                fg = info['first_g']
                loc_y = info['local_y']
                for g_idx in range(fg + 3, cutoff_g):
                    feats = _build_xgb_feature_row(loc_y, fg, g_idx, period_months[g_idx], info['cat_code'])
                    if feats is not None:
                        X_train.append(feats)
                        y_train.append(float(loc_y[g_idx - fg]))

            if len(X_train) < 40:
                return {}

            model = XGBRegressor(
                n_estimators=120,
                max_depth=4,
                learning_rate=0.06,
                subsample=0.85,
                colsample_bytree=0.85,
                min_child_weight=3,
                objective='reg:squarederror',
                random_state=42,
                n_jobs=1,
            )
            model.fit(np.asarray(X_train, dtype=float), np.asarray(y_train, dtype=float))

            X_pred: list[list[float]] = []
            pred_pids: list[int] = []
            for pid in target_pids:
                info = sku_info[pid]
                fg = info['first_g']
                loc_y = info['local_y']
                feats = _build_xgb_feature_row(loc_y, fg, pred_g, period_months[pred_g], info['cat_code'])
                if feats is not None:
                    X_pred.append(feats)
                    pred_pids.append(pid)

            if not X_pred:
                return {}
            preds_arr = model.predict(np.asarray(X_pred, dtype=float))
            return {pid: max(0.0, float(val)) for pid, val in zip(pred_pids, preds_arr)}

        # Chronological expanding folds across validation & test periods for pooled XGBoost
        for cutoff in val_cutoffs:
            fold_targets = [
                pid for pid in xgb_candidates
                if cutoff >= (T - sku_info[pid]['val_len'] - sku_info[pid]['test_len'])
                and cutoff >= (sku_info[pid]['first_g'] + 4)
            ]
            if not fold_targets:
                continue
            preds_for_cutoff = _fit_and_predict_pooled(cutoff_g=cutoff, target_pids=fold_targets, pred_g=cutoff)
            for pid, pval in preds_for_cutoff.items():
                xgb_val_preds[(pid, cutoff)] = pval

        # Final pooled XGBoost fit on all months < T to forecast T
        xgb_next_preds = _fit_and_predict_pooled(cutoff_g=T, target_pids=xgb_candidates, pred_g=T)

    # --- Step 2: Evaluate All Eligible Approaches Per Product & Select Lowest-MAE Winner ---
    forecasts: list[dict[str, Any]] = []
    all_metrics: list[dict[str, Any]] = []
    model_win_counts = {m: 0 for m in ALLOWED_MODELS}
    model_eval_stats: dict[str, list[tuple[float, float, float | None]]] = {m: [] for m in ALLOWED_MODELS}

    for pid in sorted(sku_info.keys()):
        info = sku_info[pid]
        if not info['eligible']:
            forecasts.append({
                'product_id': pid,
                'product_code': info['product_code'],
                'product_name': info['product_name'],
                'category': info['category'],
                'forecast_date': forecast_date.isoformat(),
                'predicted_quantity': 0.0,
                'lower_bound': None,
                'upper_bound': None,
                'model_name': 'Insufficient Data',
                'status': 'INSUFFICIENT_DATA',
                'historical_total_demand': round(info['total_sales_qty'], 2),
                'avg_monthly_demand': round(info['total_sales_qty'] / max(info['span_months'], 1), 2) if info['span_months'] > 0 else 0.0,
                'active_months': info['active_months'],
                'span_months': info['span_months'],
                'validation_mae': None,
                'validation_rmse': None,
                'validation_mase': None,
                'validation_mape': None,
                'eligible_models': [],
                'limitation': info['insufficient_reason'],
            })
            continue

        local_y = info['local_y']
        L = info['span_months']
        val_len = info['val_len']
        test_len = info['test_len']
        fg = info['first_g']
        val_start = L - val_len - test_len
        test_start = L - test_len

        val_train_prefix = local_y[:val_start]
        val_actuals = local_y[val_start:test_start]
        val_local_indices = list(range(val_start, test_start))
        val_global_indices = [fg + lt for lt in val_local_indices]

        test_train_prefix = local_y[:test_start]
        test_actuals = local_y[test_start:]
        test_local_indices = list(range(test_start, L))
        test_global_indices = [fg + lt for lt in test_local_indices]

        candidate_results: list[dict[str, Any]] = []

        # 1. Naive Forecast
        naive_sel_vals = np.array([_predict_naive(local_y[:lt]) for lt in val_local_indices], dtype=float)
        naive_test_vals = np.array([_predict_naive(local_y[:lt]) for lt in test_local_indices], dtype=float)
        naive_sel_m = _compute_metrics(val_actuals, naive_sel_vals, val_train_prefix)
        naive_test_m = _compute_metrics(test_actuals, naive_test_vals, test_train_prefix)
        candidate_results.append({
            'model_name': 'Naive',
            **naive_test_m,
            'selection_mae': naive_sel_m['mae'],
            'selection_rmse': naive_sel_m['rmse'],
            'next_pred': _predict_naive(local_y),
            'note': 'Baseline last-observed monthly demand',
        })

        # 2. Moving Average
        ma_sel_vals = np.array([_predict_moving_average(local_y[:lt], window=3) for lt in val_local_indices], dtype=float)
        ma_test_vals = np.array([_predict_moving_average(local_y[:lt], window=3) for lt in test_local_indices], dtype=float)
        ma_sel_m = _compute_metrics(val_actuals, ma_sel_vals, val_train_prefix)
        ma_test_m = _compute_metrics(test_actuals, ma_test_vals, test_train_prefix)
        candidate_results.append({
            'model_name': 'Moving Average',
            **ma_test_m,
            'selection_mae': ma_sel_m['mae'],
            'selection_rmse': ma_sel_m['rmse'],
            'next_pred': _predict_moving_average(local_y, window=3),
            'note': f'Trailing {min(3, len(local_y))}-month moving average',
        })

        # 3. Holt-Winters Exponential Smoothing (only with sufficient history & variance)
        if L >= 12 and info['active_months'] >= 6 and float(np.std(val_train_prefix)) > 1e-9:
            hw_sel_vals: list[float] = []
            hw_test_vals: list[float] = []
            hw_ok = True
            for lt in val_local_indices:
                p_hw, _ = _predict_holt_winters(local_y[:lt])
                if p_hw is None:
                    hw_ok = False
                    break
                hw_sel_vals.append(p_hw)
            if hw_ok:
                for lt in test_local_indices:
                    p_hw, _ = _predict_holt_winters(local_y[:lt])
                    if p_hw is None:
                        hw_ok = False
                        break
                    hw_test_vals.append(p_hw)
            next_hw, hw_variant = _predict_holt_winters(local_y) if hw_ok else (None, None)
            if hw_ok and next_hw is not None:
                hw_sel_m = _compute_metrics(val_actuals, np.asarray(hw_sel_vals, dtype=float), val_train_prefix)
                hw_test_m = _compute_metrics(test_actuals, np.asarray(hw_test_vals, dtype=float), test_train_prefix)
                candidate_results.append({
                    'model_name': 'Holt-Winters',
                    **hw_test_m,
                    'selection_mae': hw_sel_m['mae'],
                    'selection_rmse': hw_sel_m['rmse'],
                    'next_pred': next_hw,
                    'note': 'Seasonal additive (12m)' if hw_variant == 'additive_seasonal_12' else 'Damped additive trend (no full 24m seasonal cycle in fold)',
                })

        # 4. XGBoost Regressor (pooled; eligible only if all validation, test & final preds exist)
        if pid in xgb_candidates and pid in xgb_next_preds:
            if all((pid, gt) in xgb_val_preds for gt in val_global_indices + test_global_indices):
                xgb_sel_vals = np.array([xgb_val_preds[(pid, gt)] for gt in val_global_indices], dtype=float)
                xgb_test_vals = np.array([xgb_val_preds[(pid, gt)] for gt in test_global_indices], dtype=float)
                xgb_sel_m = _compute_metrics(val_actuals, xgb_sel_vals, val_train_prefix)
                xgb_test_m = _compute_metrics(test_actuals, xgb_test_vals, test_train_prefix)
                candidate_results.append({
                    'model_name': 'XGBoost',
                    **xgb_test_m,
                    'selection_mae': xgb_sel_m['mae'],
                    'selection_rmse': xgb_sel_m['rmse'],
                    'next_pred': xgb_next_preds[pid],
                    'note': 'Pooled XGBoost with lag, rolling, and seasonal calendar features',
                })

        # 5. Croston / SBA (strictly only for intermittent demand)
        if info['is_intermittent'] and L >= 5:
            cr_sel_vals = np.array([_predict_croston_sba(local_y[:lt], alpha=0.15) for lt in val_local_indices], dtype=float)
            cr_test_vals = np.array([_predict_croston_sba(local_y[:lt], alpha=0.15) for lt in test_local_indices], dtype=float)
            cr_sel_m = _compute_metrics(val_actuals, cr_sel_vals, val_train_prefix)
            cr_test_m = _compute_metrics(test_actuals, cr_test_vals, test_train_prefix)
            candidate_results.append({
                'model_name': 'Croston/SBA',
                **cr_test_m,
                'selection_mae': cr_sel_m['mae'],
                'selection_rmse': cr_sel_m['rmse'],
                'next_pred': _predict_croston_sba(local_y, alpha=0.15),
                'note': f'Syntetos-Boylan Approximation (ADI={info["adi"]}, zero_share={info["zero_share"]:.0%})',
            })

        # Record held-out test metrics for all evaluated candidates (separate from validation selection!)
        for cand in candidate_results:
            m_name = cand['model_name']
            all_metrics.append({
                'product_id': pid,
                'product_name': info['product_name'],
                'model_name': m_name,
                'mae': cand['mae'],
                'rmse': cand['rmse'],
                'mase': cand['mase'],
                'mape': cand['mape'],
                'selection_mae': cand.get('selection_mae'),
                'note': cand['note'],
                'predicted_quantity': round(float(cand['next_pred']), 2),
            })
            if cand['mae'] is not None and cand['rmse'] is not None:
                model_eval_stats[m_name].append((float(cand['mae']), float(cand['rmse']), cand['mase']))

        # Select model strictly on validation folds (separate from reported held-out test MAE!)
        valid_cands = [c for c in candidate_results if c.get('selection_mae') is not None]
        winner = min(
            valid_cands,
            key=lambda c: (
                float(c['selection_mae']),
                float(c['selection_rmse']) if c.get('selection_rmse') is not None else float('inf'),
                SIMPLICITY_RANK.get(c['model_name'], 99),
            ),
        )
        win_name = str(winner['model_name'])
        model_win_counts[win_name] = model_win_counts.get(win_name, 0) + 1

        pred_qty = round(max(0.0, float(winner['next_pred'])), 2)
        val_rmse = float(winner['rmse']) if winner['rmse'] is not None else float(winner['mae'])
        margin = round(1.28 * val_rmse, 2)
        lower_b = round(max(0.0, pred_qty - margin), 2)
        upper_b = round(pred_qty + margin, 2)

        limitation = None
        if not info['is_intermittent'] and info['span_months'] < 24:
            limitation = (
                f'History covers {info["span_months"]} month(s); full 24-month seasonal cycle not available.'
            )
        elif info['is_intermittent']:
            limitation = f'Intermittent demand pattern ({info["zero_share"]:.0%} zero-sale months).'

        forecasts.append({
            'product_id': pid,
            'product_code': info['product_code'],
            'product_name': info['product_name'],
            'category': info['category'],
            'forecast_date': forecast_date.isoformat(),
            'predicted_quantity': pred_qty,
            'lower_bound': lower_b,
            'upper_bound': upper_b,
            'model_name': win_name,
            'status': 'FORECASTED',
            'historical_total_demand': round(info['total_sales_qty'], 2),
            'avg_monthly_demand': info['avg_monthly_qty'],
            'active_months': info['active_months'],
            'span_months': info['span_months'],
            'validation_mae': winner['mae'],
            'validation_rmse': winner['rmse'],
            'validation_mase': winner['mase'],
            'validation_mape': winner['mape'],
            'eligible_models': [c['model_name'] for c in candidate_results],
            'limitation': limitation,
        })

    # Aggregate model summary across all evaluated SKUs
    model_summary: list[dict[str, Any]] = []
    for m_name in ALLOWED_MODELS:
        rows_m = model_eval_stats[m_name]
        mase_vals = [r[2] for r in rows_m if r[2] is not None]
        model_summary.append({
            'model_name': m_name,
            'evaluated_products': len(rows_m),
            'selected_products': model_win_counts[m_name],
            'avg_mae': round(float(np.mean([r[0] for r in rows_m])), 4) if rows_m else None,
            'avg_rmse': round(float(np.mean([r[1] for r in rows_m])), 4) if rows_m else None,
            'avg_mase': round(float(np.mean(mase_vals)), 4) if mase_vals else None,
        })

    forecasted_count = sum(1 for f in forecasts if f['status'] == 'FORECASTED')
    insufficient_count = len(forecasts) - forecasted_count

    return {
        'forecast_date': forecast_date.isoformat(),
        'history_months': T,
        'products_analyzed': len(forecasts),
        'products_forecasted': forecasted_count,
        'insufficient_data_count': insufficient_count,
        'model_win_counts': model_win_counts,
        'model_summary': model_summary,
        'forecasts': forecasts,
        'metrics': all_metrics,
    }
