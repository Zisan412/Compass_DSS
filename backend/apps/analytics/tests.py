"""Comprehensive automated tests for COMPASS Phase 5 analytics and 5-model demand forecasting."""

from datetime import date
from decimal import Decimal
import math
import tempfile

from django.test import override_settings
from django.urls import reverse
import pandas as pd
from rest_framework import status
from rest_framework.test import APITestCase

from apps.accounts.models import Business, User
from apps.analytics.models import AnalysisRun, AnalyticsSummary, DemandForecast, ModelMetric
from apps.analytics.services.forecasting_engine import ALLOWED_MODELS, run_demand_forecasting
from apps.ingestion.models import UploadBatch
from apps.inventory.models import Product, PurchaseRecord, SalesRecord, StockRecord


def _month_date(year: int, month: int) -> date:
    y_adj = year + (month - 1) // 12
    m_adj = ((month - 1) % 12) + 1
    return date(y_adj, m_adj, 15)


class AnalyticsAndForecastingTests(APITestCase):
    def setUp(self):
        self._tmp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp_dir.cleanup)
        self._media_override = override_settings(MEDIA_ROOT=self._tmp_dir.name)
        self._media_override.enable()
        self.addCleanup(self._media_override.disable)

        self.user_a = User.objects.create_user(
            email='phase5_a@example.com',
            full_name='Phase5 Owner A',
            password='Password@123',
        )
        self.biz_a = Business.objects.create(owner_user=self.user_a, business_name='Alpha Tyres')

        self.user_b = User.objects.create_user(
            email='phase5_b@example.com',
            full_name='Phase5 Owner B',
            password='Password@123',
        )
        self.biz_b = Business.objects.create(owner_user=self.user_b, business_name='Beta Motors')

        token_a = self.client.post(
            reverse('auth-login'),
            {'email': 'phase5_a@example.com', 'password': 'Password@123'},
            format='json',
        ).json()['access']
        token_b = self.client.post(
            reverse('auth-login'),
            {'email': 'phase5_b@example.com', 'password': 'Password@123'},
            format='json',
        ).json()['access']

        self.token_a = token_a
        self.token_b = token_b

        # Seed Business A with processed Sales, Purchase, and Stock batches covering 15 months (2024-10 to 2025-12)
        self.sales_batch = UploadBatch.objects.create(
            business=self.biz_a, dataset_type='Sales', file_name='sales_15m.csv', status='PROCESSED', row_count=0
        )
        self.purchase_batch = UploadBatch.objects.create(
            business=self.biz_a, dataset_type='Purchase', file_name='purch_15m.csv', status='PROCESSED', row_count=0
        )
        self.stock_batch = UploadBatch.objects.create(
            business=self.biz_a, dataset_type='Stock', file_name='stock_dec25.csv', status='PROCESSED', row_count=0
        )
        # Also create a PENDING sales batch that must NEVER be mixed into analytics automatically
        self.pending_sales_batch = UploadBatch.objects.create(
            business=self.biz_a, dataset_type='Sales', file_name='pending_unconfirmed.csv', status='PENDING', row_count=10
        )

        self.p_steady = Product.objects.create(
            business=self.biz_a, product_code='TYR-01', product_name='CEAT MILAZE TL', category='Tyres'
        )
        self.p_seasonal = Product.objects.create(
            business=self.biz_a, product_code='TYR-02', product_name='MRF ZAPPER FX', category='Tyres'
        )
        self.p_intermittent = Product.objects.create(
            business=self.biz_a, product_code='TUB-01', product_name='SPARSE BUTYL TUBE', category='Tubes'
        )
        self.p_insufficient = Product.objects.create(
            business=self.biz_a, product_code='NEW-01', product_name='NEW LAUNCH VALVE', category='Accessories'
        )
        self.p_zero_sales = Product.objects.create(
            business=self.biz_a, product_code='DEAD-01', product_name='ZERO SALE RIM', category='Rims'
        )
        # Extra pooled products so pooled XGBoost has >= 40 causal training samples
        self.extra_skus = [
            Product.objects.create(
                business=self.biz_a,
                product_code=f'POOL-{i}',
                product_name=f'POOLED TYRE {i}',
                category='Tyres',
            )
            for i in range(1, 5)
        ]

        sales_rows: list[SalesRecord] = []
        purch_rows: list[PurchaseRecord] = []

        # 15 months: Jan 2024..Mar 2025 -> month offset 1..15
        for m_idx in range(1, 16):
            dt = _month_date(2024, m_idx)
            # Steady constant demand (qty=10 every month)
            sales_rows.append(
                SalesRecord(
                    business=self.biz_a,
                    product=self.p_steady,
                    batch=self.sales_batch,
                    sale_date=dt,
                    quantity=Decimal('10.00'),
                    selling_rate=Decimal('1000.00'),
                    sales_value=Decimal('10000.00'),
                )
            )
            # Smooth upward trend (10 + 2*m_idx)
            q_tr = 10 + 2 * m_idx
            sales_rows.append(
                SalesRecord(
                    business=self.biz_a,
                    product=self.p_seasonal,
                    batch=self.sales_batch,
                    sale_date=dt,
                    quantity=Decimal(str(q_tr)),
                    selling_rate=Decimal('1200.00'),
                    sales_value=Decimal(str(q_tr * 1200)),
                )
            )
            # Intermittent demand (only every 3rd month, zero in others -> tests Croston/SBA & MAPE zero safety)
            if m_idx % 3 == 1:
                sales_rows.append(
                    SalesRecord(
                        business=self.biz_a,
                        product=self.p_intermittent,
                        batch=self.sales_batch,
                        sale_date=dt,
                        quantity=Decimal('6.00'),
                        selling_rate=Decimal('200.00'),
                        sales_value=Decimal('1200.00'),
                    )
                )
            # Extra pooled SKUs
            for idx_e, ep in enumerate(self.extra_skus, start=1):
                qe = 8 + idx_e + (m_idx % 4) * 3
                sales_rows.append(
                    SalesRecord(
                        business=self.biz_a,
                        product=ep,
                        batch=self.sales_batch,
                        sale_date=dt,
                        quantity=Decimal(str(qe)),
                        selling_rate=Decimal('500.00'),
                        sales_value=Decimal(str(qe * 500)),
                    )
                )
            # Purchases
            purch_rows.append(
                PurchaseRecord(
                    business=self.biz_a,
                    product=self.p_steady,
                    batch=self.purchase_batch,
                    supplier_name='CEAT LIMITED',
                    purchase_date=dt,
                    quantity=Decimal('12.00'),
                    purchase_rate=Decimal('800.00'),
                    purchase_value=Decimal('9600.00'),
                )
            )

        # Insufficient data SKU: only 2 active months (months 14 and 15)
        for m_idx in (14, 15):
            sales_rows.append(
                SalesRecord(
                    business=self.biz_a,
                    product=self.p_insufficient,
                    batch=self.sales_batch,
                    sale_date=_month_date(2024, m_idx),
                    quantity=Decimal('4.00'),
                    selling_rate=Decimal('100.00'),
                    sales_value=Decimal('400.00'),
                )
            )

        # Pending batch rogue sale that MUST NEVER appear in processed totals
        sales_rows.append(
            SalesRecord(
                business=self.biz_a,
                product=self.p_steady,
                batch=self.pending_sales_batch,
                sale_date=date(2025, 3, 20),
                quantity=Decimal('999.00'),
                selling_rate=Decimal('1000.00'),
                sales_value=Decimal('999000.00'),
            )
        )

        SalesRecord.objects.bulk_create(sales_rows)
        PurchaseRecord.objects.bulk_create(purch_rows)

        # Stock snapshot at 2025-03-31 (includes NEGATIVE stock, ZERO stock, and skips p_insufficient to test missing_stock_info!)
        snap_dt = date(2025, 3, 31)
        StockRecord.objects.bulk_create([
            StockRecord(
                business=self.biz_a, product=self.p_steady, batch=self.stock_batch,
                stock_date=snap_dt, available_quantity=Decimal('-5.00'), stock_value=Decimal('-4000.00'),
            ),
            StockRecord(
                business=self.biz_a, product=self.p_seasonal, batch=self.stock_batch,
                stock_date=snap_dt, available_quantity=Decimal('0.00'), stock_value=Decimal('0.00'),
            ),
            StockRecord(
                business=self.biz_a, product=self.p_intermittent, batch=self.stock_batch,
                stock_date=snap_dt, available_quantity=Decimal('25.00'), stock_value=None,
            ),
            StockRecord(
                business=self.biz_a, product=self.p_zero_sales, batch=self.stock_batch,
                stock_date=snap_dt, available_quantity=Decimal('14.00'), stock_value=Decimal('7000.00'),
            ),
        ])

    def _auth_a(self):
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {self.token_a}')

    def _auth_b(self):
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {self.token_b}')

    def test_1_run_analytics_and_forecasting_persistence_and_metrics(self):
        self._auth_a()
        resp = self.client.post(reverse('analytics-run'), {}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        data = resp.json()
        self.assertTrue(data['has_analysis'])
        run_id = data['analysis_id']

        summary = data['summary']
        # Pending batch (999 units) MUST be excluded; steady (150*1000=150000) + seasonal (390*1200=468000) + inter (30*200=6000) + insuff (800) + 4 pooled SKUs
        self.assertEqual(summary['sales_months_covered'], 15)
        self.assertEqual(summary['unique_products'], 9)
        self.assertEqual(summary['active_products'], 8)
        self.assertEqual(summary['inactive_products'], 1)
        # Negative stock must remain -5, NEVER converted to +5
        self.assertEqual(summary['negative_stock_count'], 1)
        self.assertEqual(summary['zero_stock_count'], 1)
        self.assertEqual(summary['missing_stock_value_count'], 1)
        self.assertEqual(summary['missing_stock_info_count'], 5)  # p_insufficient + 4 extra_skus not in StockRecord
        self.assertEqual(summary['total_stock_units'], 34.0)  # -5 + 0 + 25 + 14

        # Verify ONLY the 5 allowed models appear
        fc_overview = data['forecasting_overview']
        self.assertEqual(fc_overview['products_analyzed'], 9)
        self.assertEqual(fc_overview['products_forecasted'], 7)
        self.assertEqual(fc_overview['insufficient_data_count'], 2)  # p_insufficient + p_zero_sales
        self.assertEqual(fc_overview['forecast_date'], '2025-04-01')
        for m_row in fc_overview['model_summary']:
            self.assertIn(m_row['model_name'], ALLOWED_MODELS)

        # Verify PostgreSQL persistence across the 4 existing tables
        self.assertEqual(AnalysisRun.objects.filter(business=self.biz_a, analysis_id=run_id).count(), 1)
        self.assertEqual(AnalyticsSummary.objects.filter(analysis_id=run_id).count(), 1)
        self.assertEqual(DemandForecast.objects.filter(analysis_id=run_id).count(), 9)
        self.assertGreaterEqual(ModelMetric.objects.filter(analysis_id=run_id, product__isnull=False).count(), 10)
        self.assertEqual(ModelMetric.objects.filter(analysis_id=run_id, product__isnull=True).count(), 5)

        # Verify steady constant product (10/month every month): Naive & Moving Average achieve MAE=0.0,
        # and Croston/SBA is NOT forced onto non-intermittent steady product
        steady_comp = self.client.get(
            reverse('analytics-forecast-comparison', kwargs={'product_id': self.p_steady.product_id})
        ).json()
        steady_models = [c['model_name'] for c in steady_comp['comparisons']]
        self.assertNotIn('Croston/SBA', steady_models)
        self.assertEqual(steady_comp['selected_forecast']['model_name'], 'Naive')
        self.assertEqual(steady_comp['selected_forecast']['validation_mae'], 0.0)
        self.assertEqual(steady_comp['selected_forecast']['predicted_quantity'], 10.0)

        # Verify intermittent product: Croston/SBA IS evaluated and MAPE is None because validation actuals include 0
        inter_comp = self.client.get(
            reverse('analytics-forecast-comparison', kwargs={'product_id': self.p_intermittent.product_id})
        ).json()
        inter_models = {c['model_name']: c for c in inter_comp['comparisons']}
        self.assertIn('Croston/SBA', inter_models)
        for m in inter_models.values():
            self.assertIsNone(m['mape'])

        # Verify insufficient data & zero-sales SKUs are clearly marked INSUFFICIENT_DATA
        fc_resp = self.client.get(reverse('analytics-forecasts'), {'status': 'INSUFFICIENT_DATA'}).json()
        insuff_names = {f['product_name'] for f in fc_resp['forecasts']}
        self.assertEqual(insuff_names, {'NEW LAUNCH VALVE', 'ZERO SALE RIM'})

    def test_2_chronological_leakage_prevention_and_lowest_mae_selection(self):
        # Construct an isolated DataFrame where future value jumps strictly in last validation fold:
        # at step t, models must NOT see month t!
        dates = [date(2024, m, 10) for m in range(1, 13)]
        rows = [
            {
                'sales_id': i + 1,
                'product_id': 101,
                'sale_date': pd.Timestamp(dt),
                'quantity': 10.0 if i < 11 else 500.0,  # huge spike strictly in final month 12
                'selling_rate': 100.0,
                'sales_value': (10.0 if i < 11 else 500.0) * 100.0,
            }
            for i, dt in enumerate(dates)
        ]
        prods = pd.DataFrame([{
            'product_id': 101,
            'product_code': 'LEAK-1',
            'product_name': 'Leakage Test SKU',
            'category': 'Tyres',
            'unit': 'pc',
            'is_active': True,
        }])
        res = run_demand_forecasting(pd.DataFrame(rows), prods)
        fc = res['forecasts'][0]
        # Months 8..10 are validation (selection_mae=0.0 across flat 10s);
        # months 11..12 are the separate held-out test period where month 12 jumps to 500
        # without leaking into Naive/MA prediction (|500 - 10| / 2 test months = 245.0).
        self.assertAlmostEqual(fc['validation_mae'], 245.0, places=2)
        sku_metrics = [m for m in res['metrics'] if m['product_id'] == 101 and m.get('selection_mae') is not None]
        self.assertTrue(all(m['selection_mae'] == 0.0 for m in sku_metrics))
        winner_metric = next(m for m in sku_metrics if m['model_name'] == fc['model_name'])
        self.assertEqual(fc['validation_mae'], winner_metric['mae'])

        # Verify selection happens strictly on validation slice, independent of held-out test error
        # SKU with 8 months: [10,10,10,10, 10,10 (val: Naive=0.0, MA=0.0 -> picks Naive), 50,10 (test: Naive=40.0 > MA=26.67)]
        dates8 = [date(2024, m, 10) for m in range(1, 9)]
        qty8 = [10.0, 10.0, 10.0, 10.0, 10.0, 10.0, 50.0, 10.0]
        rows8 = [
            {
                'sales_id': i + 1,
                'product_id': 202,
                'sale_date': pd.Timestamp(dt),
                'quantity': q,
                'selling_rate': 100.0,
                'sales_value': q * 100.0,
            }
            for i, (dt, q) in enumerate(zip(dates8, qty8))
        ]
        prods8 = pd.DataFrame([{
            'product_id': 202,
            'product_code': 'SPLIT-8',
            'product_name': 'Separate Split SKU',
            'category': 'Tyres',
            'unit': 'pc',
            'is_active': True,
        }])
        res8 = run_demand_forecasting(pd.DataFrame(rows8), prods8)
        fc8 = res8['forecasts'][0]
        m8 = {m['model_name']: m for m in res8['metrics'] if m['product_id'] == 202}
        # Validation slice picks Naive (selection_mae=0.0), while separate test MAE reports Naive=40.0 vs MA=26.6667
        self.assertEqual(fc8['model_name'], 'Naive')
        self.assertEqual(m8['Naive']['selection_mae'], 0.0)
        self.assertAlmostEqual(m8['Naive']['mae'], 40.0, places=4)
        self.assertAlmostEqual(m8['Moving Average']['mae'], 26.6667, places=4)
        self.assertGreater(m8['Naive']['mae'], m8['Moving Average']['mae'])
        self.assertAlmostEqual(fc8['validation_mae'], m8['Naive']['mae'], places=4)

    def test_3_api_auth_isolation_pending_rejection_and_date_gap_warning(self):
        # Unauthenticated rejection
        self.assertEqual(self.client.get(reverse('analytics-latest')).status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertEqual(self.client.post(reverse('analytics-run')).status_code, status.HTTP_401_UNAUTHORIZED)

        self._auth_a()
        # Reject explicitly running analytics on a PENDING batch
        bad_run = self.client.post(
            reverse('analytics-run'),
            {'sales_batch_id': self.pending_sales_batch.batch_id},
            format='json',
        )
        self.assertEqual(bad_run.status_code, status.HTTP_400_BAD_REQUEST)

        # Create a 2026 stock batch (>90 days away from Mar 2025 sales) to verify temporal mismatch warning
        future_stock_batch = UploadBatch.objects.create(
            business=self.biz_a, dataset_type='Stock', file_name='sep_2026_stock.xlsx', status='PROCESSED', row_count=1
        )
        StockRecord.objects.create(
            business=self.biz_a, product=self.p_steady, batch=future_stock_batch,
            stock_date=date(2026, 9, 30), available_quantity=Decimal('20.00'), stock_value=Decimal('16000.00'),
        )
        warn_run = self.client.post(
            reverse('analytics-run'),
            {'sales_batch_id': self.sales_batch.batch_id, 'stock_batch_id': future_stock_batch.batch_id},
            format='json',
        )
        self.assertEqual(warn_run.status_code, status.HTTP_201_CREATED)
        self.assertTrue(any('Date gap detected' in w for w in warn_run.json()['warnings']))
        run_id_a = warn_run.json()['analysis_id']

        # Read all remaining GET endpoints for User A
        for url_name in (
            'analytics-run-list',
            'analytics-latest',
            'analytics-sales-trends',
            'analytics-purchase-trends',
            'analytics-products',
            'analytics-inventory-summary',
            'analytics-forecasts',
            'analytics-models-summary',
        ):
            r = self.client.get(reverse(url_name))
            self.assertEqual(r.status_code, status.HTTP_200_OK, url_name)

        # Verify User B isolation (empty list, has_analysis=False, 404 on User A analysis_id or product)
        self._auth_b()
        self.assertEqual(self.client.get(reverse('analytics-run-list')).json()['runs'], [])
        self.assertFalse(self.client.get(reverse('analytics-latest')).json()['has_analysis'])
        self.assertEqual(
            self.client.get(reverse('analytics-latest'), {'analysis_id': run_id_a}).status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(
            self.client.get(
                reverse('analytics-forecast-comparison', kwargs={'product_id': self.p_steady.product_id})
            ).status_code,
            status.HTTP_404_NOT_FOUND,
        )
        # Running analytics as User B with no batches returns 400
        self.assertEqual(self.client.post(reverse('analytics-run'), {}, format='json').status_code, status.HTTP_400_BAD_REQUEST)

    def test_4_no_synthetic_opening_stock_and_zero_sales_stock_preserved(self):
        self._auth_a()
        self.client.post(reverse('analytics-run'), {}, format='json')
        inv = self.client.get(reverse('analytics-inventory-summary')).json()['inventory_summary']
        self.assertEqual(inv['snapshot_date'], '2025-03-31')
        self.assertEqual(inv['negative_stock_count'], 1)
        self.assertEqual(inv['zero_stock_count'], 1)
        self.assertEqual(inv['negative_stock_sample'][0]['current_stock'], -5.0)

    def test_5_stock_ageing_endpoint_positive_only_snapshot_ref_never_sold_no_1000_limit(self):
        from datetime import timedelta

        snap_dt = date(2026, 9, 30)
        sales_b = UploadBatch.objects.create(
            business=self.biz_a, dataset_type='Sales', file_name='ageing_sales.xlsx', status='PROCESSED', row_count=6
        )
        stock_b = UploadBatch.objects.create(
            business=self.biz_a, dataset_type='Stock', file_name='ageing_stock.xlsx', status='PROCESSED', row_count=1062
        )

        # Create 4 sold products at 10, 45, 75, and 120 days before snapshot date 2026-09-30
        aged_specs = [
            ('AGE-0-30', 'Sold 10d Ago', 10, Decimal('5.00'), Decimal('1000.00')),
            ('AGE-31-60', 'Sold 45d Ago', 45, Decimal('5.00'), Decimal('2000.00')),
            ('AGE-61-90', 'Sold 75d Ago', 75, Decimal('5.00'), Decimal('3000.00')),
            ('AGE-90P', 'Sold 120d Ago', 120, Decimal('5.00'), Decimal('4000.00')),
        ]
        aged_products = [
            Product.objects.create(business=self.biz_a, product_code=code, product_name=name, category='Tyres')
            for code, name, _, _, _ in aged_specs
        ]
        p_neg = Product.objects.create(business=self.biz_a, product_code='AGE-NEG', product_name='Negative Stock', category='Tyres')
        p_zero = Product.objects.create(business=self.biz_a, product_code='AGE-ZERO', product_name='Zero Stock', category='Tyres')
        p_null_val = Product.objects.create(business=self.biz_a, product_code='AGE-NULLV', product_name='Never Sold Null Val', category='Tyres')

        never_sold_products = Product.objects.bulk_create([
            Product(business=self.biz_a, product_code=f'NS-{i:04d}', product_name=f'Never Sold Item {i}', category='Tubes')
            for i in range(1055)
        ], batch_size=500)

        sales_objs = [
            SalesRecord(
                business=self.biz_a,
                product=prod,
                batch=sales_b,
                sale_date=snap_dt - timedelta(days=days_ago),
                quantity=Decimal('1.00'),
                selling_rate=Decimal('500.00'),
                sales_value=Decimal('500.00'),
            )
            for prod, (_, _, days_ago, _, _) in zip(aged_products, aged_specs)
        ]
        # Negative & zero stock also have recent sales; both must be excluded (positive stock only)
        for p in (p_neg, p_zero):
            sales_objs.append(
                SalesRecord(
                    business=self.biz_a,
                    product=p,
                    batch=sales_b,
                    sale_date=snap_dt - timedelta(days=10),
                    quantity=Decimal('1.00'),
                    selling_rate=Decimal('100.00'),
                    sales_value=Decimal('100.00'),
                )
            )
        SalesRecord.objects.bulk_create(sales_objs)

        stock_objs = [
            StockRecord(
                business=self.biz_a, product=prod, batch=stock_b, stock_date=snap_dt, available_quantity=qty, stock_value=val
            )
            for prod, (_, _, _, qty, val) in zip(aged_products, aged_specs)
        ] + [
            StockRecord(business=self.biz_a, product=p_neg, batch=stock_b, stock_date=snap_dt, available_quantity=Decimal('-5.00'), stock_value=Decimal('-500.00')),
            StockRecord(business=self.biz_a, product=p_zero, batch=stock_b, stock_date=snap_dt, available_quantity=Decimal('0.00'), stock_value=Decimal('0.00')),
            StockRecord(business=self.biz_a, product=p_null_val, batch=stock_b, stock_date=snap_dt, available_quantity=Decimal('3.00'), stock_value=None),
        ] + [
            StockRecord(business=self.biz_a, product=p, batch=stock_b, stock_date=snap_dt, available_quantity=Decimal('2.00'), stock_value=Decimal('100.00'))
            for p in never_sold_products
        ]
        StockRecord.objects.bulk_create(stock_objs, batch_size=500)

        self._auth_a()
        run_resp = self.client.post(
            reverse('analytics-run'),
            {'sales_batch_id': sales_b.batch_id, 'stock_batch_id': stock_b.batch_id},
            format='json',
        )
        self.assertEqual(run_resp.status_code, status.HTTP_201_CREATED)
        run_id = run_resp.json()['analysis_id']

        # Confirm products endpoint stays capped at 1,000 rows
        prod_resp = self.client.get(reverse('analytics-products'), {'movement': 'NON_MOVING', 'limit': 1000, 'analysis_id': run_id}).json()
        self.assertGreater(prod_resp['total'], 1000)
        self.assertEqual(len(prod_resp['products']), 1000)

        # Stock ageing endpoint returns full server-side bucket totals with snapshot date reference (2026-09-30)
        age_resp = self.client.get(reverse('analytics-stock-ageing'), {'analysis_id': run_id})
        self.assertEqual(age_resp.status_code, status.HTTP_200_OK)
        data = age_resp.json()
        self.assertTrue(data['has_analysis'])
        self.assertTrue(data['has_stock_snapshot'])
        self.assertEqual(data['snapshot_date'], '2026-09-30')
        self.assertEqual(data['total_products'], 1060)  # 4 aged + 1055 never sold + 1 null-val never sold (neg & zero excluded)
        self.assertEqual(data['total_missing_value'], 1)
        self.assertEqual(data['total_stock_value'], 115500.0)

        by_key = {b['key']: b for b in data['buckets']}
        self.assertEqual(by_key['d0_30']['product_count'], 1)
        self.assertEqual(by_key['d0_30']['stock_value'], 1000.0)
        self.assertEqual(by_key['d31_60']['product_count'], 1)
        self.assertEqual(by_key['d31_60']['stock_value'], 2000.0)
        self.assertEqual(by_key['d61_90']['product_count'], 1)
        self.assertEqual(by_key['d61_90']['stock_value'], 3000.0)
        self.assertEqual(by_key['d90_plus']['product_count'], 1057)  # 1 sold 120d ago + 1056 never sold
        self.assertEqual(by_key['d90_plus']['never_sold_count'], 1056)
        self.assertEqual(by_key['d90_plus']['missing_value_count'], 1)
        self.assertEqual(by_key['d90_plus']['stock_value'], 109500.0)

        # User B isolation
        self._auth_b()
        b_resp = self.client.get(reverse('analytics-stock-ageing')).json()
        self.assertFalse(b_resp['has_analysis'])
        self.assertEqual(
            self.client.get(reverse('analytics-stock-ageing'), {'analysis_id': run_id}).status_code,
            status.HTTP_404_NOT_FOUND,
        )

        # Verify server-side paginated drilldown endpoints (20 per page, no 1,000 cap, search + totals match charts)
        self._auth_a()
        age_page1 = self.client.get(
            reverse('analytics-stock-ageing-products'),
            {'bucket': 'd90_plus', 'page': 1, 'page_size': 20, 'analysis_id': run_id},
        )
        self.assertEqual(age_page1.status_code, status.HTTP_200_OK)
        ap1 = age_page1.json()
        self.assertEqual(ap1['group_total_count'], by_key['d90_plus']['product_count'])
        self.assertEqual(ap1['group_total_value'], by_key['d90_plus']['stock_value'])
        self.assertEqual(ap1['total'], 1057)
        self.assertEqual(len(ap1['products']), 20)
        self.assertEqual(ap1['total_pages'], 53)  # ceil(1057 / 20)

        age_last = self.client.get(
            reverse('analytics-stock-ageing-products'),
            {'bucket': 'd90_plus', 'page': 53, 'page_size': 20, 'analysis_id': run_id},
        ).json()
        self.assertEqual(len(age_last['products']), 17)  # 1057 % 20 == 17

        age_search = self.client.get(
            reverse('analytics-stock-ageing-products'),
            {'bucket': 'd90_plus', 'search': 'Sold 120d', 'page': 1, 'page_size': 20, 'analysis_id': run_id},
        ).json()
        self.assertEqual(age_search['total'], 1)
        self.assertEqual(age_search['group_total_count'], 1057)
        self.assertEqual(age_search['products'][0]['product_name'], 'Sold 120d Ago')

        # Movement donut drilldown (> 1,000 NON_MOVING items paginated at 20 per page)
        mv_page1 = self.client.get(
            reverse('analytics-movement-products'),
            {'movement': 'NON_MOVING', 'page': 1, 'page_size': 20, 'analysis_id': run_id},
        )
        self.assertEqual(mv_page1.status_code, status.HTTP_200_OK)
        mp1 = mv_page1.json()
        self.assertGreater(mp1['total'], 1000)
        self.assertEqual(mp1['group_total_count'], mp1['total'])
        self.assertEqual(len(mp1['products']), 20)
        self.assertEqual(
            self.client.get(reverse('analytics-movement-products'), {'movement': 'INVALID'}).status_code,
            status.HTTP_400_BAD_REQUEST,
        )

        # User B isolation on drilldowns
        self._auth_b()
        self.assertEqual(
            self.client.get(
                reverse('analytics-stock-ageing-products'), {'bucket': 'd90_plus', 'analysis_id': run_id}
            ).status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(
            self.client.get(
                reverse('analytics-movement-products'), {'movement': 'NON_MOVING', 'analysis_id': run_id}
            ).status_code,
            status.HTTP_404_NOT_FOUND,
        )


class InventoryRiskAnalysisTests(APITestCase):
    """Comprehensive Phase 6 unit, integration, and API tests for Inventory Risk Analysis."""

    def setUp(self):
        from apps.analytics.models import ExcessStock, SlowDeadStock, StockoutRisk
        self.StockoutRisk = StockoutRisk
        self.ExcessStock = ExcessStock
        self.SlowDeadStock = SlowDeadStock

        self._tmp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp_dir.cleanup)
        self._media_override = override_settings(MEDIA_ROOT=self._tmp_dir.name)
        self._media_override.enable()
        self.addCleanup(self._media_override.disable)

        self.user_a = User.objects.create_user(
            email='phase6_a@example.com',
            full_name='Phase6 Owner A',
            password='Password@123',
        )
        self.biz_a = Business.objects.create(owner_user=self.user_a, business_name='Alpha Risk Traders')

        self.user_b = User.objects.create_user(
            email='phase6_b@example.com',
            full_name='Phase6 Owner B',
            password='Password@123',
        )
        self.biz_b = Business.objects.create(owner_user=self.user_b, business_name='Beta Isolated Corp')

        self.token_a = self.client.post(
            reverse('auth-login'),
            {'email': 'phase6_a@example.com', 'password': 'Password@123'},
            format='json',
        ).json()['access']
        self.token_b = self.client.post(
            reverse('auth-login'),
            {'email': 'phase6_b@example.com', 'password': 'Password@123'},
            format='json',
        ).json()['access']

        self.sales_batch = UploadBatch.objects.create(
            business=self.biz_a, dataset_type='Sales', file_name='p6_sales.csv', status='PROCESSED', row_count=0
        )
        self.purchase_batch = UploadBatch.objects.create(
            business=self.biz_a, dataset_type='Purchase', file_name='p6_purch.csv', status='PROCESSED', row_count=0
        )
        self.stock_batch = UploadBatch.objects.create(
            business=self.biz_a, dataset_type='Stock', file_name='p6_stock.csv', status='PROCESSED', row_count=0
        )

        # Products covering critical zero, negative, excess, dead, slow-moving, and missing stock
        self.p_crit_zero = Product.objects.create(
            business=self.biz_a, product_code='P6-ZRO', product_name='CRITICAL ZERO TYRE', category='Tyres'
        )
        self.p_neg_stock = Product.objects.create(
            business=self.biz_a, product_code='P6-NEG', product_name='NEGATIVE RECON ITEM', category='Tubes'
        )
        self.p_excess = Product.objects.create(
            business=self.biz_a, product_code='P6-EXC', product_name='OVERSTOCKED HELMET', category='Gear'
        )
        self.p_dead = Product.objects.create(
            business=self.biz_a, product_code='P6-DED', product_name='DEAD STOCK MIRROR', category='Spares'
        )
        self.p_slow = Product.objects.create(
            business=self.biz_a, product_code='P6-SLW', product_name='SLOW MOVING LOCK', category='Accessories'
        )
        self.p_missing_stock = Product.objects.create(
            business=self.biz_a, product_code='P6-MIS', product_name='MISSING STOCK BRAKE', category='Brakes'
        )

        # 12 months history: 2025-01 to 2025-12
        for idx in range(12):
            dt = _month_date(2025, idx + 1)
            for prod, qty, rate in [
                (self.p_crit_zero, 30, 500),
                (self.p_neg_stock, 15, 200),
                (self.p_excess, 10, 400),
                (self.p_missing_stock, 20, 300),
            ]:
                SalesRecord.objects.create(
                    business=self.biz_a, product=prod, batch=self.sales_batch,
                    sale_date=dt, quantity=Decimal(str(qty)), selling_rate=Decimal(str(rate)),
                    sales_value=Decimal(str(qty * rate)),
                )
            # Slow moving: sold strictly in Jan 2025 only (>180d -> dead, so put last sale in Oct 2025 = ~76d ago)
            if idx in (0, 1, 2, 9):
                SalesRecord.objects.create(
                    business=self.biz_a, product=self.p_slow, batch=self.sales_batch,
                    sale_date=dt, quantity=Decimal('5.00'), selling_rate=Decimal('150.00'),
                    sales_value=Decimal('750.00'),
                )
            PurchaseRecord.objects.create(
                business=self.biz_a, product=self.p_crit_zero, batch=self.purchase_batch,
                purchase_date=dt, quantity=Decimal('25.00'), purchase_rate=Decimal('400.00'),
                purchase_value=Decimal('10000.00'),
            )

        # Stock snapshot on 2025-12-31 (NOTE: p_missing_stock intentionally omitted)
        snap = date(2025, 12, 31)
        StockRecord.objects.create(
            business=self.biz_a, product=self.p_crit_zero, batch=self.stock_batch,
            stock_date=snap, available_quantity=Decimal('0.00'), stock_value=Decimal('0.00'),
        )
        StockRecord.objects.create(
            business=self.biz_a, product=self.p_neg_stock, batch=self.stock_batch,
            stock_date=snap, available_quantity=Decimal('-4.00'), stock_value=Decimal('-800.00'),
        )
        StockRecord.objects.create(
            business=self.biz_a, product=self.p_excess, batch=self.stock_batch,
            stock_date=snap, available_quantity=Decimal('120.00'), stock_value=Decimal('48000.00'),
        )
        StockRecord.objects.create(
            business=self.biz_a, product=self.p_dead, batch=self.stock_batch,
            stock_date=snap, available_quantity=Decimal('25.00'), stock_value=Decimal('5000.00'),
        )
        StockRecord.objects.create(
            business=self.biz_a, product=self.p_slow, batch=self.stock_batch,
            stock_date=snap, available_quantity=Decimal('2.00'), stock_value=Decimal('300.00'),
        )

    def _auth_a(self):
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {self.token_a}')

    def _auth_b(self):
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {self.token_b}')

    def test_1_unit_stockout_boundaries_and_special_cases(self):
        from apps.analytics.services.risk_config import RiskThresholds
        from apps.analytics.services.stockout_risk_service import evaluate_stockout_risk

        th = RiskThresholds()
        as_of = date(2025, 12, 31)
        fc_30 = {'status': 'FORECASTED', 'predicted_quantity': 30.0, 'model_name': 'Naive'}  # 1.0/day

        # Boundary tests: <=7 CRITICAL, 8..14 HIGH, 15..30 MEDIUM, >30 LOW
        for qty, expected_level in [(7.0, 'CRITICAL'), (8.0, 'HIGH'), (14.0, 'HIGH'), (15.0, 'MEDIUM'), (30.0, 'MEDIUM'), (31.0, 'LOW')]:
            r = evaluate_stockout_risk(
                {'product_id': 1, 'product_name': 'SKU', 'current_stock': qty, 'stock_value': qty * 10},
                fc_30, as_of, th,
            )
            self.assertEqual(r['risk_level'], expected_level)
            self.assertEqual(r['days_until_stockout'], qty)

        # Negative stock -> CRITICAL reconciliation flag, no synthetic cover calculation
        neg = evaluate_stockout_risk(
            {'product_id': 2, 'product_name': 'NEG', 'current_stock': -3.0, 'stock_value': -30.0},
            fc_30, as_of, th,
        )
        self.assertEqual(neg['risk_level'], 'CRITICAL')
        self.assertTrue(neg['is_negative_stock'])
        self.assertIsNone(neg['days_until_stockout'])
        self.assertIsNone(neg['expected_stockout_date'])

        # Zero stock with demand -> CRITICAL, 0.0 cover
        zero = evaluate_stockout_risk(
            {'product_id': 3, 'product_name': 'ZRO', 'current_stock': 0.0, 'stock_value': 0.0},
            fc_30, as_of, th,
        )
        self.assertEqual(zero['risk_level'], 'CRITICAL')
        self.assertTrue(zero['is_zero_stock'])
        self.assertEqual(zero['days_until_stockout'], 0.0)

        # Zero demand -> ZERO_DEMAND, no division by zero
        zd = evaluate_stockout_risk(
            {'product_id': 4, 'product_name': 'ZD', 'current_stock': 15.0, 'stock_value': 150.0},
            {'status': 'FORECASTED', 'predicted_quantity': 0.0, 'model_name': 'Croston/SBA'}, as_of, th,
        )
        self.assertEqual(zd['risk_level'], 'ZERO_DEMAND')
        self.assertIsNone(zd['days_until_stockout'])

        # Insufficient forecast history -> INSUFFICIENT_DATA, never LOW
        ins = evaluate_stockout_risk(
            {'product_id': 5, 'product_name': 'INS', 'current_stock': 50.0, 'stock_value': 500.0},
            {'status': 'INSUFFICIENT_DATA', 'predicted_quantity': 0.0, 'model_name': 'Insufficient Data', 'limitation': 'Only 2 months'},
            as_of, th,
        )
        self.assertEqual(ins['risk_level'], 'INSUFFICIENT_DATA')
        self.assertIsNone(ins['days_until_stockout'])

        # Missing stock -> MISSING_STOCK, must NOT persist fake 0 stock into stockout_risks table
        mis = evaluate_stockout_risk(
            {'product_id': 6, 'product_name': 'MIS', 'current_stock': None, 'stock_value': None},
            fc_30, as_of, th,
        )
        self.assertEqual(mis['risk_level'], 'MISSING_STOCK')
        self.assertFalse(mis['persist_in_stockout_table'])

    def test_2_unit_excess_and_slow_dead_stock_rules(self):
        from apps.analytics.services.excess_stock_service import evaluate_excess_stock
        from apps.analytics.services.risk_config import RiskThresholds
        from apps.analytics.services.slow_dead_stock_service import analyze_slow_dead_stock

        th = RiskThresholds()
        fc_30 = {'status': 'FORECASTED', 'predicted_quantity': 30.0, 'model_name': 'Naive'}  # 90d demand = 90

        # Missing stock value must preserve excess_value=None instead of assuming 0
        ex = evaluate_excess_stock(
            {'product_id': 1, 'product_name': 'EXC-NOVAL', 'current_stock': 150.0, 'stock_value': None},
            fc_30, th,
        )
        self.assertIsNotNone(ex)
        self.assertEqual(ex['excess_quantity'], 60.0)
        self.assertIsNone(ex['excess_value'])

        # Negative or insufficient-data products are NEVER classified as confirmed excess
        self.assertIsNone(evaluate_excess_stock(
            {'product_id': 2, 'product_name': 'NEG', 'current_stock': -10.0, 'stock_value': -100.0}, fc_30, th
        ))
        self.assertIsNone(evaluate_excess_stock(
            {'product_id': 3, 'product_name': 'INS', 'current_stock': 200.0, 'stock_value': 2000.0},
            {'status': 'INSUFFICIENT_DATA', 'predicted_quantity': 0.0}, th,
        ))

        as_of = date(2025, 12, 31)
        items = [
            {'product_id': 10, 'product_name': 'ZERO-SALE-POS', 'current_stock': 10.0, 'stock_value': 100.0, 'sales_quantity': 0.0, 'last_sale_date': None, 'first_sale_date': None, 'movement_class': 'NON_MOVING', 'sales_frequency_pct': 0.0, 'avg_monthly_demand': 0.0},
            {'product_id': 11, 'product_name': 'ZERO-STOCK-OLD', 'current_stock': 0.0, 'stock_value': 0.0, 'sales_quantity': 0.0, 'last_sale_date': None, 'first_sale_date': None, 'movement_class': 'NON_MOVING', 'sales_frequency_pct': 0.0, 'avg_monthly_demand': 0.0},
            {'product_id': 12, 'product_name': 'SLOW-GAP', 'current_stock': 8.0, 'stock_value': 800.0, 'sales_quantity': 12.0, 'last_sale_date': '2025-10-15', 'first_sale_date': '2025-01-15', 'movement_class': 'SLOW_MOVING', 'sales_frequency_pct': 25.0, 'avg_monthly_demand': 1.0},
        ]
        # With only 60 days history: zero-sale item is NO_SALES_INSUFFICIENT_HISTORY, NOT dead stock
        short_res = analyze_slow_dead_stock(items, as_of, business_history_days=60, thresholds=th)
        self.assertEqual(len(short_res['dead_stock']), 0)
        self.assertEqual([x['product_id'] for x in short_res['no_sales_insufficient_history']], [10])
        # With 365 days history: zero-sale positive-stock item becomes DEAD_STOCK, zero-stock item excluded
        long_res = analyze_slow_dead_stock(items, as_of, business_history_days=365, thresholds=th)
        self.assertEqual([x['product_id'] for x in long_res['dead_stock']], [10])
        self.assertEqual([x['product_id'] for x in long_res['slow_moving']], [12])

    def test_3_end_to_end_persistence_idempotency_and_api_endpoints(self):
        # Unauthenticated rejection
        self.assertEqual(self.client.post(reverse('risks-run')).status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertEqual(self.client.get(reverse('risks-latest')).status_code, status.HTTP_401_UNAUTHORIZED)

        self._auth_a()
        # Run Phase 5 first
        p5 = self.client.post(reverse('analytics-run'), {}, format='json')
        self.assertEqual(p5.status_code, status.HTTP_201_CREATED)
        analysis_id = p5.json()['analysis_id']

        # Invalid thresholds rejected
        bad_th = self.client.post(
            reverse('risks-run'),
            {'analysis_id': analysis_id, 'critical_days': 20, 'high_days': 10},
            format='json',
        )
        self.assertEqual(bad_th.status_code, status.HTTP_400_BAD_REQUEST)

        # Incompatible stock batch rejected
        other_stock = UploadBatch.objects.create(
            business=self.biz_a, dataset_type='Stock', file_name='other_stock.csv', status='PROCESSED', row_count=1
        )
        bad_batch = self.client.post(
            reverse('risks-run'),
            {'analysis_id': analysis_id, 'stock_batch_id': other_stock.batch_id},
            format='json',
        )
        self.assertEqual(bad_batch.status_code, status.HTTP_400_BAD_REQUEST)

        # Run Phase 6 risk analysis
        p6 = self.client.post(reverse('risks-run'), {'analysis_id': analysis_id}, format='json')
        self.assertEqual(p6.status_code, status.HTTP_201_CREATED)
        body = p6.json()
        summary = body['summary']
        self.assertEqual(summary['total_products_analysed'], 6)
        part = summary['primary_risk_partition']
        self.assertEqual(sum(part.values()), summary['total_products_analysed'])
        self.assertEqual(summary['missing_stock_products'], 1)
        self.assertEqual(summary['negative_stock_products'], 1)
        self.assertEqual(summary['excess_stock_products'], 1)
        self.assertEqual(summary['dead_stock_products'], 1)
        self.assertEqual(summary['slow_moving_products'], 1)

        # Missing-stock SKU must NOT be inserted with fake 0 into stockout_risks table (5 persistable)
        self.assertEqual(self.StockoutRisk.objects.filter(analysis_id=analysis_id).count(), 5)
        self.assertFalse(
            self.StockoutRisk.objects.filter(analysis_id=analysis_id, product=self.p_missing_stock).exists()
        )
        self.assertEqual(self.ExcessStock.objects.filter(analysis_id=analysis_id).count(), 1)
        self.assertEqual(self.SlowDeadStock.objects.filter(analysis_id=analysis_id).count(), 2)  # 1 dead + 1 slow

        # Rerun idempotency: no duplicate rows created in PostgreSQL
        p6_rerun = self.client.post(reverse('risks-run'), {'analysis_id': analysis_id}, format='json')
        self.assertEqual(p6_rerun.status_code, status.HTTP_201_CREATED)
        self.assertEqual(self.StockoutRisk.objects.filter(analysis_id=analysis_id).count(), 5)
        self.assertEqual(self.ExcessStock.objects.filter(analysis_id=analysis_id).count(), 1)
        self.assertEqual(self.SlowDeadStock.objects.filter(analysis_id=analysis_id).count(), 2)

        # Verify all Phase 6 GET endpoints, filters, sorting, and detail lookup
        for url_name in ('risks-latest', 'risks-history', 'risks-stockouts', 'risks-critical-high', 'risks-excess', 'risks-slow-moving', 'risks-dead-stock'):
            r = self.client.get(reverse(url_name))
            self.assertEqual(r.status_code, status.HTTP_200_OK, url_name)

        so_filtered = self.client.get(reverse('risks-stockouts'), {'level': 'CRITICAL', 'limit': 10, 'offset': 0}).json()
        self.assertEqual(so_filtered['total'], 2)  # p_crit_zero + p_neg_stock

        mis_filtered = self.client.get(reverse('risks-stockouts'), {'level': 'MISSING_STOCK'}).json()
        self.assertEqual([x['product_name'] for x in mis_filtered['results']], ['MISSING STOCK BRAKE'])

        detail = self.client.get(reverse('risks-product-detail', kwargs={'product_id': self.p_excess.product_id}))
        self.assertEqual(detail.status_code, status.HTTP_200_OK)
        self.assertIsNotNone(detail.json()['product_risk']['excess_stock'])

        # Business B isolation
        self._auth_b()
        self.assertFalse(self.client.get(reverse('risks-latest')).json()['has_risk_analysis'])
        self.assertEqual(self.client.get(reverse('risks-history')).json()['history'], [])
        self.assertEqual(
            self.client.get(reverse('risks-product-detail', kwargs={'product_id': self.p_excess.product_id})).status_code,
            status.HTTP_404_NOT_FOUND,
        )


class ReorderRecommendationTests(APITestCase):
    """Comprehensive Phase 7 unit, integration, and API tests for Reorder Recommendations."""

    def setUp(self):
        from apps.analytics.models import ReorderRecommendation
        self.ReorderRecommendation = ReorderRecommendation

        self._tmp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp_dir.cleanup)
        self._media_override = override_settings(MEDIA_ROOT=self._tmp_dir.name)
        self._media_override.enable()
        self.addCleanup(self._media_override.disable)

        self.user_a = User.objects.create_user(
            email='phase7_a@example.com',
            full_name='Phase7 Owner A',
            password='Password@123',
        )
        self.biz_a = Business.objects.create(owner_user=self.user_a, business_name='Alpha Reorder Hub')

        self.user_b = User.objects.create_user(
            email='phase7_b@example.com',
            full_name='Phase7 Owner B',
            password='Password@123',
        )
        self.biz_b = Business.objects.create(owner_user=self.user_b, business_name='Beta Isolated Ltd')

        self.token_a = self.client.post(
            reverse('auth-login'),
            {'email': 'phase7_a@example.com', 'password': 'Password@123'},
            format='json',
        ).json()['access']
        self.token_b = self.client.post(
            reverse('auth-login'),
            {'email': 'phase7_b@example.com', 'password': 'Password@123'},
            format='json',
        ).json()['access']

        self.sales_batch = UploadBatch.objects.create(
            business=self.biz_a, dataset_type='Sales', file_name='p7_sales.csv', status='PROCESSED', row_count=0
        )
        self.purchase_batch = UploadBatch.objects.create(
            business=self.biz_a, dataset_type='Purchase', file_name='p7_purch.csv', status='PROCESSED', row_count=0
        )
        self.stock_batch = UploadBatch.objects.create(
            business=self.biz_a, dataset_type='Stock', file_name='p7_stock.csv', status='PROCESSED', row_count=0
        )

        self.p_crit = Product.objects.create(
            business=self.biz_a, product_code='P7-CRT', product_name='CRITICAL ZERO TYRE', category='Tyres', unit='pcs'
        )
        self.p_neg = Product.objects.create(
            business=self.biz_a, product_code='P7-NEG', product_name='NEGATIVE BALANCE TUBE', category='Tubes', unit='pcs'
        )
        self.p_low_stock = Product.objects.create(
            business=self.biz_a, product_code='P7-LOW', product_name='REORDER BELOW ROP OIL', category='Fluids', unit='ltr'
        )
        self.p_sufficient = Product.objects.create(
            business=self.biz_a, product_code='P7-OK', product_name='SUFFICIENT STOCK HELMET', category='Gear', unit='pcs'
        )
        self.p_insuff = Product.objects.create(
            business=self.biz_a, product_code='P7-INS', product_name='INSUFFICIENT NEW SKU', category='Spares', unit='pcs'
        )
        self.p_missing_stock = Product.objects.create(
            business=self.biz_a, product_code='P7-MIS', product_name='MISSING SNAPSHOT VALVE', category='Accessories', unit='pcs'
        )

        # 12 months history (2025-01..2025-12 -> forecast_date 2026-01-01 = 31 days horizon)
        for idx in range(12):
            dt = _month_date(2025, idx + 1)
            for prod, qty, rate in [
                (self.p_crit, 31, 600),
                (self.p_neg, 31, 200),
                (self.p_low_stock, 62, 350),
                (self.p_sufficient, 10, 500),
                (self.p_missing_stock, 31, 100),
            ]:
                SalesRecord.objects.create(
                    business=self.biz_a, product=prod, batch=self.sales_batch,
                    sale_date=dt, quantity=Decimal(str(qty)), selling_rate=Decimal(str(rate)),
                    sales_value=Decimal(str(qty * rate)),
                )

        # Purchase records with suppliers & rates (p_low_stock intentionally has NO supplier/rate -> Unavailable cost!)
        PurchaseRecord.objects.create(
            business=self.biz_a, product=self.p_crit, batch=self.purchase_batch,
            supplier_name='Old Supplier Corp', purchase_date=date(2025, 3, 10),
            quantity=Decimal('20.00'), purchase_rate=Decimal('410.00'), purchase_value=Decimal('8200.00'),
        )
        PurchaseRecord.objects.create(
            business=self.biz_a, product=self.p_crit, batch=self.purchase_batch,
            supplier_name='Kesar Tyre Traders', purchase_date=date(2025, 11, 20),
            quantity=Decimal('30.00'), purchase_rate=Decimal('450.00'), purchase_value=Decimal('13500.00'),
        )
        PurchaseRecord.objects.create(
            business=self.biz_a, product=self.p_neg, batch=self.purchase_batch,
            supplier_name='Kesar Tyre Traders', purchase_date=date(2025, 10, 5),
            quantity=Decimal('40.00'), purchase_rate=Decimal('140.00'), purchase_value=Decimal('5600.00'),
        )

        # Stock snapshot 2025-12-31 (p_missing_stock omitted intentionally)
        snap = date(2025, 12, 31)
        StockRecord.objects.create(
            business=self.biz_a, product=self.p_crit, batch=self.stock_batch,
            stock_date=snap, available_quantity=Decimal('0.00'), stock_value=Decimal('0.00'),
        )
        StockRecord.objects.create(
            business=self.biz_a, product=self.p_neg, batch=self.stock_batch,
            stock_date=snap, available_quantity=Decimal('-12.00'), stock_value=Decimal('-1680.00'),
        )
        StockRecord.objects.create(
            business=self.biz_a, product=self.p_low_stock, batch=self.stock_batch,
            stock_date=snap, available_quantity=Decimal('10.00'), stock_value=Decimal('2500.00'),
        )
        StockRecord.objects.create(
            business=self.biz_a, product=self.p_sufficient, batch=self.stock_batch,
            stock_date=snap, available_quantity=Decimal('90.00'), stock_value=Decimal('45000.00'),
        )
        StockRecord.objects.create(
            business=self.biz_a, product=self.p_insuff, batch=self.stock_batch,
            stock_date=snap, available_quantity=Decimal('3.00'), stock_value=Decimal('900.00'),
        )

    def _auth_a(self):
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {self.token_a}')

    def _auth_b(self):
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {self.token_b}')

    def test_1_unit_rop_safety_stock_horizon_and_rounding(self):
        from apps.analytics.services.reorder_config import ReorderConfig
        from apps.analytics.services.reorder_service import evaluate_product_reorder

        # Verify actual calendar horizon days (Feb 2025 = 28 days vs Jan 2026 = 31 days)
        fc_feb = {'status': 'FORECASTED', 'predicted_quantity': 28.0, 'forecast_date': '2025-02-01', 'model_name': 'Naive'}
        fc_jan = {'status': 'FORECASTED', 'predicted_quantity': 31.0, 'forecast_date': '2026-01-01', 'model_name': 'Naive'}
        stats = {'active_days': 30, 'span_days': 180, 'daily_std': 2.0}
        sup = {'suggested_supplier': 'Apollo Traders', 'estimated_unit_rate': 100.0, 'rate_source': 'LATEST_PURCHASE_RATE', 'supplier_source': 'Latest', 'supplier_options': []}

        cfg95 = ReorderConfig(lead_time_days=9, review_period_days=21, service_level=95.0)  # Z=1.6449, sqrt(9)=3
        r_feb = evaluate_product_reorder(
            {'product_id': 1, 'product_name': 'TYRE', 'unit': 'pcs', 'current_stock': 5.0},
            fc_feb, {'risk_level': 'CRITICAL'}, stats, sup, cfg95, True,
        )
        self.assertEqual(r_feb['forecast_horizon_days'], 28)
        self.assertEqual(r_feb['forecast_daily_demand'], 1.0)
        # SS = 1.6449 * 2.0 * 3 = 9.87; LT demand = 9.0 -> ROP = 18.87; Target = 9 + 21 + 9.87 = 39.87; Raw = 34.87 -> ceil = 35
        self.assertAlmostEqual(r_feb['safety_stock'], 9.87, places=2)
        self.assertAlmostEqual(r_feb['reorder_point'], 18.87, places=2)
        self.assertEqual(r_feb['rounding_rule'], 'INTEGER_CEIL')
        self.assertEqual(r_feb['suggested_quantity'], 35.0)
        self.assertEqual(r_feb['estimated_cost'], 3500.0)

        # Continuous unit ('ltr') keeps 2 decimals instead of ceil, and Jan has 31-day horizon (daily=1.0)
        cfg975 = ReorderConfig(lead_time_days=9, review_period_days=21, service_level=97.5)  # Z=1.96
        r_jan_ltr = evaluate_product_reorder(
            {'product_id': 2, 'product_name': 'OIL', 'unit': 'ltr', 'current_stock': 5.0},
            fc_jan, {'risk_level': 'HIGH'}, stats, None, cfg975, True,
        )
        self.assertEqual(r_jan_ltr['forecast_horizon_days'], 31)
        self.assertAlmostEqual(r_jan_ltr['safety_stock'], round(1.96 * 2.0 * 3.0, 2), places=2)  # 11.76
        self.assertEqual(r_jan_ltr['rounding_rule'], 'DECIMAL_2DP')
        self.assertEqual(r_jan_ltr['supplier_display'], 'Supplier not available')
        self.assertIsNone(r_jan_ltr['estimated_cost'])  # Missing purchase rate -> None, never 0

        # Short history fallback safety stock (< 3 active days) -> ESTIMATED_FALLBACK
        r_est = evaluate_product_reorder(
            {'product_id': 3, 'product_name': 'NEW-EST', 'unit': 'pcs', 'current_stock': 2.0},
            fc_jan, {'risk_level': 'CRITICAL'}, {'active_days': 2, 'span_days': 10, 'daily_std': 1.0}, None, cfg95, False,
        )
        self.assertEqual(r_est['safety_stock_method'], 'ESTIMATED_FALLBACK')
        self.assertFalse(r_est['safety_stock_verified'])

        # Negative stock with ZERO forecasted demand -> NOT blindly reordered!
        r_neg_zero = evaluate_product_reorder(
            {'product_id': 4, 'product_name': 'NEG-NODEM', 'unit': 'pcs', 'current_stock': -10.0},
            {'status': 'FORECASTED', 'predicted_quantity': 0.0, 'forecast_date': '2026-01-01', 'model_name': 'Croston/SBA'},
            {'risk_level': 'CRITICAL'}, stats, sup, cfg95, True,
        )
        self.assertFalse(r_neg_zero['needs_reorder'])
        self.assertEqual(r_neg_zero['suggested_quantity'], 0.0)
        self.assertEqual(r_neg_zero['priority'], 'INSUFFICIENT_DATA')
        self.assertTrue(r_neg_zero['reconciliation_required'])

        # Negative stock WITH positive demand -> belongs in Check stock (reconcile first), NOT reorder
        r_neg_pos = evaluate_product_reorder(
            {'product_id': 5, 'product_name': 'NEG-DEM', 'unit': 'pcs', 'current_stock': -500.0},
            fc_jan, {'risk_level': 'CRITICAL'}, stats, sup, cfg95, True,
        )
        self.assertFalse(r_neg_pos['needs_reorder'])
        self.assertTrue(r_neg_pos['reconciliation_required'])
        self.assertEqual(r_neg_pos['status'], 'CHECK_STOCK_NEGATIVE')
        self.assertEqual(r_neg_pos['priority'], 'INSUFFICIENT_DATA')
        self.assertEqual(r_neg_pos['suggested_quantity'], 0.0)
        self.assertIsNone(r_neg_pos['estimated_cost'])

        # Missing snapshot stock -> UNAVAILABLE, persist_in_reorder_table=False
        r_mis = evaluate_product_reorder(
            {'product_id': 6, 'product_name': 'MIS', 'unit': 'pcs', 'current_stock': None},
            fc_jan, {'risk_level': 'MISSING_STOCK'}, stats, sup, cfg95, True,
        )
        self.assertFalse(r_mis['persist_in_reorder_table'])
        self.assertEqual(r_mis['priority'], 'INSUFFICIENT_DATA')
        self.assertEqual(r_mis['suggested_quantity'], 0.0)

    def test_2_unit_supplier_profile_uses_purchase_rate_only(self):
        from apps.analytics.services.supplier_service import extract_supplier_profiles

        df = pd.DataFrame([
            {'purchase_id': 1, 'product_id': 10, 'supplier_name': 'Supplier A', 'purchase_date': '2025-01-10', 'quantity': 5, 'purchase_rate': 100.0, 'purchase_value': 500.0},
            {'purchase_id': 2, 'product_id': 10, 'supplier_name': 'Supplier B', 'purchase_date': '2025-08-15', 'quantity': 10, 'purchase_rate': None, 'purchase_value': 1250.0},
        ])
        prof = extract_supplier_profiles(df)[10]
        self.assertEqual(prof['suggested_supplier'], 'Supplier B')
        self.assertEqual(prof['estimated_unit_rate'], 125.0)
        self.assertEqual(prof['rate_source'], 'DERIVED_FROM_PURCHASE_VALUE')
        self.assertEqual(prof['supplier_count'], 2)

    def test_3_end_to_end_reorder_persistence_draft_pos_csv_and_isolation(self):
        self.assertEqual(self.client.post(reverse('reorder-run')).status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertEqual(self.client.get(reverse('reorder-latest')).status_code, status.HTTP_401_UNAUTHORIZED)

        self._auth_a()
        p5 = self.client.post(reverse('analytics-run'), {}, format='json')
        self.assertEqual(p5.status_code, status.HTTP_201_CREATED)
        analysis_id = p5.json()['analysis_id']

        # Invalid parameters validation
        self.assertEqual(
            self.client.post(reverse('reorder-run'), {'analysis_id': analysis_id, 'service_level': 85.0}, format='json').status_code,
            status.HTTP_400_BAD_REQUEST,
        )
        other_stock = UploadBatch.objects.create(
            business=self.biz_a, dataset_type='Stock', file_name='other.csv', status='PROCESSED', row_count=1
        )
        self.assertEqual(
            self.client.post(reverse('reorder-run'), {'analysis_id': analysis_id, 'stock_batch_id': other_stock.batch_id}, format='json').status_code,
            status.HTTP_400_BAD_REQUEST,
        )

        # Execute Phase 7 with custom parameters (automatically runs/reuses Phase 6 too)
        p7 = self.client.post(
            reverse('reorder-run'),
            {'analysis_id': analysis_id, 'lead_time_days': 10, 'review_period_days': 20, 'service_level': 97.5},
            format='json',
        )
        self.assertEqual(p7.status_code, status.HTTP_201_CREATED)
        data = p7.json()
        self.assertTrue(data['is_draft_only'])
        summary = data['summary']
        self.assertEqual(summary['total_products_evaluated'], 6)
        self.assertEqual(sum(summary['priority_partition'].values()), 6)
        self.assertEqual(summary['products_requiring_reorder'], 2)  # p_crit, p_low_stock (p_neg goes to Check stock)
        self.assertEqual(summary['sufficient_stock_products'], 1)  # p_sufficient (90 units >> ROP)
        self.assertEqual(summary['insufficient_information_products'], 3)  # p_neg + p_insuff + p_missing_stock
        self.assertEqual(summary['reconciliation_required_count'], 1)  # p_neg
        self.assertEqual(summary['priced_reorder_items_count'], 1)  # p_crit only
        self.assertEqual(summary['unpriced_reorder_items_count'], 1)  # p_low_stock has no purchase record

        # Missing stock SKU must NOT be inserted with fake 0 into reorder_recommendations
        self.assertEqual(self.ReorderRecommendation.objects.filter(analysis_id=analysis_id).count(), 5)
        self.assertFalse(
            self.ReorderRecommendation.objects.filter(analysis_id=analysis_id, product=self.p_missing_stock).exists()
        )

        # Rerun idempotency: no duplicate DB rows created
        p7_rerun = self.client.post(reverse('reorder-run'), {'analysis_id': analysis_id}, format='json')
        self.assertEqual(p7_rerun.status_code, status.HTTP_201_CREATED)
        self.assertEqual(self.ReorderRecommendation.objects.filter(analysis_id=analysis_id).count(), 5)

        # Verify all Phase 7 GET endpoints
        for url_name in ('reorder-latest', 'reorder-critical-high', 'reorder-suppliers', 'reorder-summary', 'reorder-history'):
            r = self.client.get(reverse(url_name))
            self.assertEqual(r.status_code, status.HTTP_200_OK, url_name)

        sups = self.client.get(reverse('reorder-suppliers')).json()['suppliers']
        sup_names = [s['supplier_name'] for s in sups]
        self.assertIn('Kesar Tyre Traders', sup_names)
        self.assertIn('Supplier not available', sup_names)
        kesar = next(s for s in sups if s['supplier_name'] == 'Kesar Tyre Traders')
        self.assertEqual(kesar['item_count'], 1)  # p_crit only; p_neg excluded from reorder PO drafts
        self.assertTrue(kesar['is_draft_only'])

        det = self.client.get(reverse('reorder-product-detail', kwargs={'product_id': self.p_crit.product_id}))
        self.assertEqual(det.status_code, status.HTTP_200_OK)
        self.assertEqual(det.json()['recommendation']['suggested_supplier'], 'Kesar Tyre Traders')
        self.assertEqual(len(det.json()['recommendation']['supplier_options']), 2)

        csv_resp = self.client.get(reverse('reorder-export'))
        self.assertEqual(csv_resp.status_code, status.HTTP_200_OK)
        self.assertIn('text/csv', csv_resp['Content-Type'])
        csv_text = csv_resp.content.decode('utf-8')
        self.assertIn('DRAFT_SUGGESTION_NO_EXTERNAL_PO', csv_text)
        self.assertIn('CRITICAL ZERO TYRE', csv_text)

        # Business B isolation
        self._auth_b()
        self.assertFalse(self.client.get(reverse('reorder-latest')).json()['has_reorder_analysis'])
        self.assertEqual(self.client.get(reverse('reorder-history')).json()['history'], [])
        self.assertEqual(
            self.client.get(reverse('reorder-product-detail', kwargs={'product_id': self.p_crit.product_id})).status_code,
            status.HTTP_404_NOT_FOUND,
        )


