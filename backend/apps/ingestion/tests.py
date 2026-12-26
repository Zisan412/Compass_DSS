"""Comprehensive tests for COMPASS Phase 4 data ingestion, cleaning, APIs, and Neon DB persistence."""

from datetime import date
from decimal import Decimal
import io
import tempfile

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.urls import reverse
import openpyxl
from rest_framework import status
from rest_framework.test import APITestCase

from apps.accounts.models import Business, User
from apps.ingestion.models import UploadBatch, ValidationIssue
from apps.inventory.models import Product, PurchaseRecord, SalesRecord, StockRecord


def _build_xlsx_bytes(rows: list[list[object]]) -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    for row in rows:
        ws.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


class IngestionPipelineTests(APITestCase):
    def setUp(self):
        self._tmp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp_dir.cleanup)
        self._media_override = override_settings(MEDIA_ROOT=self._tmp_dir.name)
        self._media_override.enable()
        self.addCleanup(self._media_override.disable)

        self.upload_url = reverse('ingestion-upload')
        self.batches_url = reverse('ingestion-batch-list')

        self.user_a = User.objects.create_user(
            email='alpha@example.com',
            full_name='Alpha Owner',
            password='Password@123',
        )
        self.biz_a = Business.objects.create(owner_user=self.user_a, business_name='Alpha Electronics')

        self.user_b = User.objects.create_user(
            email='beta@example.com',
            full_name='Beta Owner',
            password='Password@123',
        )
        self.biz_b = Business.objects.create(owner_user=self.user_b, business_name='Beta Tyres')

        login_a = self.client.post(
            reverse('auth-login'),
            {'email': 'alpha@example.com', 'password': 'Password@123'},
            format='json',
        ).json()
        self.token_a = login_a['access']

        login_b = self.client.post(
            reverse('auth-login'),
            {'email': 'beta@example.com', 'password': 'Password@123'},
            format='json',
        ).json()
        self.token_b = login_b['access']

    def _auth_a(self):
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {self.token_a}')

    def _auth_b(self):
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {self.token_b}')

    def test_1_sales_csv_upload_preview_and_process(self):
        self._auth_a()
        csv_content = (
            'Date,Product Name,Voucher No.,Quantity,Rate,Value,Category\n'
            '01-10-2026,"  led   bulb 9w ",MT/1/26-27,10,100,1000,Lighting\n'
            '2026/10/02,LED BULB 9W,MT/2/26-27,5,100,500,Lighting\n'
            '2026/10/02,LED BULB 9W,MT/2/26-27,5,100,500,Lighting\n'
            'bad-date,Broken Item,MT/3/26-27,-2,100,\n'
        ).encode('utf-8')
        file_obj = SimpleUploadedFile('sales_oct.csv', csv_content, content_type='text/csv')

        upload_resp = self.client.post(
            self.upload_url,
            {'file': file_obj, 'dataset_type': 'sales', 'business_id': self.biz_b.business_id},
            format='multipart',
        )
        self.assertEqual(upload_resp.status_code, status.HTTP_201_CREATED)
        body = upload_resp.json()
        batch_id = body['batch']['batch_id']
        self.assertEqual(body['batch']['dataset_type'], 'Sales')
        self.assertEqual(body['batch']['status'], 'PENDING')

        stats = body['preview']['stats']
        self.assertEqual(stats['original_row_count'], 4)
        self.assertEqual(stats['valid_row_count'], 3)
        self.assertEqual(stats['invalid_row_count'], 1)
        self.assertEqual(stats['duplicate_count'], 1)
        self.assertEqual(stats['unique_products'], 1)
        self.assertGreaterEqual(len(body['preview']['raw_preview']['rows']), 1)
        self.assertGreaterEqual(len(body['preview']['cleaned_preview']['rows']), 1)

        # Confirm processing
        proc_url = reverse('ingestion-batch-process', kwargs={'batch_id': batch_id})
        proc_resp = self.client.post(proc_url)
        self.assertEqual(proc_resp.status_code, status.HTTP_200_OK)
        summary = proc_resp.json()['summary']
        self.assertEqual(summary['inserted_rows'], 3)
        self.assertEqual(summary['products_created'], 1)

        # Verify DB persistence & business isolation (ignored spoofed business_id)
        batch = UploadBatch.objects.get(pk=batch_id)
        self.assertEqual(batch.business_id, self.biz_a.business_id)
        self.assertEqual(batch.status, 'PROCESSED')
        self.assertEqual(SalesRecord.objects.filter(batch=batch, business=self.biz_a).count(), 3)
        self.assertEqual(SalesRecord.objects.filter(business=self.biz_b).count(), 0)
        self.assertEqual(Product.objects.filter(business=self.biz_a).count(), 1)

        # Prevent duplicate processing
        dup_proc = self.client.post(proc_url)
        self.assertEqual(dup_proc.status_code, status.HTTP_409_CONFLICT)

    def test_2_tally_sales_xlsx_voucher_header_separation(self):
        self._auth_a()
        xlsx_bytes = _build_xlsx_bytes([
            ['ABC Tyres Sales Register'],
            ['From 1-Apr-2026 to 30-Sep-2026'],
            ['Date', 'Particulars', 'Voucher Type', 'Voucher No.', 'Quantity', 'Rate', 'Value', 'Gross Total'],
            ['2026-04-01', 'NEW RAJPRABA CYCLE STORES', 'GST SALES', 'MT/1/26-27', None, None, None, 885.0],
            [None, 'TVS 275-18 525 FRONT', None, None, 1, 750.0, 750.0, None],
            [None, 'CEAT 90/90-12 MILAZE X5 TL', None, None, 2, 1059.32, 2118.64, None],
            ['2026-04-02', 'CASH SALES', 'GST SALES', 'MT/2/26-27', None, None, None, 1200.0],
            [None, '  ceat   90/90-12 milaze x5 tl ', None, None, 1, 1059.32, 1059.32, None],
            [None, 'Grand Total', None, None, None, None, 3927.96, 2085.0],
        ])
        file_obj = SimpleUploadedFile(
            'tally_sales.xlsx',
            xlsx_bytes,
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        )
        resp = self.client.post(self.upload_url, {'file': file_obj, 'dataset_type': 'sales'}, format='multipart')
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        stats = resp.json()['preview']['stats']
        self.assertEqual(stats['grand_total_rows_removed'], 1)
        self.assertEqual(stats['non_product_rows_separated'], 2)
        self.assertEqual(stats['valid_row_count'], 3)
        self.assertEqual(stats['unique_products'], 2)

        batch_id = resp.json()['batch']['batch_id']
        proc_resp = self.client.post(reverse('ingestion-batch-process', kwargs={'batch_id': batch_id}))
        self.assertEqual(proc_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(proc_resp.json()['summary']['inserted_rows'], 3)

        records = list(SalesRecord.objects.filter(batch_id=batch_id).order_by('sales_id'))
        self.assertEqual(records[0].voucher_number, 'MT/1/26-27')
        self.assertEqual(records[1].voucher_number, 'MT/1/26-27')
        self.assertEqual(records[2].voucher_number, 'MT/2/26-27')
        self.assertEqual(records[1].product_id, records[2].product_id)

    def test_3_tally_purchase_xlsx_invoice_extraction_and_product_matching(self):
        self._auth_a()
        # Pre-create product with matching name to confirm cross-dataset matching
        existing_prod = Product.objects.create(
            business=self.biz_a,
            product_name='TVS 275-18 525 FRONT',
            category='Tyres',
        )
        xlsx_bytes = _build_xlsx_bytes([
            ['Purchase Register'],
            ['Date', 'Particulars', 'Voucher Type', 'Voucher No.', 'Supplier Invoice No.', 'Supplier Invoice Date', 'Quantity', 'Rate', 'Value', 'Gross Total'],
            ['2026-04-03', 'T.V.S Tyres', 'Purchase', None, 9116600143.0, '2026-04-03', None, None, None, 2500.0],
            [None, 'tvs 275-18 525 front', None, None, None, None, 5, 450.0, 2250.0, None],
            [None, 'TVS 90/90-12 DURA PRO TL', None, None, None, None, 2, 500.0, 1000.0, None],
            [None, 'Grand Total', None, None, None, None, None, None, 3250.0, 2500.0],
        ])
        file_obj = SimpleUploadedFile(
            'purchase_register.xlsx',
            xlsx_bytes,
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        )
        resp = self.client.post(self.upload_url, {'file': file_obj, 'dataset_type': 'purchase'}, format='multipart')
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        stats = resp.json()['preview']['stats']
        self.assertEqual(stats['valid_row_count'], 2)
        self.assertEqual(stats['unique_suppliers'], 1)

        batch_id = resp.json()['batch']['batch_id']
        proc_resp = self.client.post(reverse('ingestion-batch-process', kwargs={'batch_id': batch_id}))
        self.assertEqual(proc_resp.status_code, status.HTTP_200_OK)
        summary = proc_resp.json()['summary']
        self.assertEqual(summary['inserted_rows'], 2)
        self.assertEqual(summary['products_matched'], 1)
        self.assertEqual(summary['products_created'], 1)

        purchase_rows = list(PurchaseRecord.objects.filter(batch_id=batch_id).order_by('purchase_id'))
        self.assertEqual(purchase_rows[0].product_id, existing_prod.product_id)
        self.assertEqual(purchase_rows[0].supplier_name, 'T.V.S Tyres')
        self.assertEqual(purchase_rows[0].voucher_number, '9116600143')

    def test_4_tally_stock_xlsx_group_extraction_and_anomalies(self):
        self._auth_a()
        xlsx_bytes = _build_xlsx_bytes([
            ['ABC Tyres Stock Summary'],
            ['1-Aug-2026 to 31-Aug-2026'],
            [None, None, None, None, None, None, None],
            ['Particulars', 'Inwards', None, 'Outwards', None, 'Closing', None],
            [None, 'Quantity', 'Value', 'Quantity', 'Value', 'Quantity', 'Value'],
            [None, None, None, None, None, None, None],
            ['Tubes', None, None, None, None, None, None],
            ['16X4 KRISHNA TUBE', None, None, None, None, '-2', None],
            ['900-16 BUTYL TUBE', '5', '2,500.00', '1', '600.00', '9', '5,194.98'],
            ['Tyres', None, None, None, None, None, None],
            ['CEAT 350-10 MILAZE TL', '10', '7,800.00', '2', '1,800.00', '8', '6,240.00'],
            ['Grand Total', '15', '10,300.00', '3', '2,400.00', '15', '11,434.98'],
        ])
        file_obj = SimpleUploadedFile(
            'stock_august.xlsx',
            xlsx_bytes,
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        )
        resp = self.client.post(self.upload_url, {'file': file_obj, 'dataset_type': 'stock'}, format='multipart')
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        stats = resp.json()['preview']['stats']
        self.assertEqual(stats['group_rows_removed'], 2)
        self.assertEqual(stats['valid_row_count'], 3)
        self.assertEqual(stats['negative_stock_count'], 1)
        self.assertEqual(stats['missing_value_count'], 1)

        batch_id = resp.json()['batch']['batch_id']
        proc_resp = self.client.post(reverse('ingestion-batch-process', kwargs={'batch_id': batch_id}))
        self.assertEqual(proc_resp.status_code, status.HTTP_200_OK)

        tube = StockRecord.objects.get(batch_id=batch_id, product__product_name='16X4 KRISHNA TUBE')
        self.assertEqual(tube.available_quantity, Decimal('-2.00'))
        self.assertIsNone(tube.stock_value)
        self.assertEqual(tube.product.category, 'Tubes')

        issues_resp = self.client.get(reverse('ingestion-batch-issues', kwargs={'batch_id': batch_id}))
        self.assertEqual(issues_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(issues_resp.json()['count'], 2)  # negative qty + missing stock value

    def test_5_validation_errors_security_and_cross_business_isolation(self):
        # Unauthenticated rejection
        unauth_resp = self.client.get(self.batches_url)
        self.assertEqual(unauth_resp.status_code, status.HTTP_401_UNAUTHORIZED)

        self._auth_a()
        # Unsupported extension
        bad_ext = SimpleUploadedFile('notes.txt', b'hello', content_type='text/plain')
        resp_ext = self.client.post(self.upload_url, {'file': bad_ext, 'dataset_type': 'sales'}, format='multipart')
        self.assertEqual(resp_ext.status_code, status.HTTP_400_BAD_REQUEST)

        # Missing required columns -> clear ColumnMappingError
        bad_cols = SimpleUploadedFile('bad.csv', b'foo,bar\n1,2\n', content_type='text/csv')
        resp_cols = self.client.post(self.upload_url, {'file': bad_cols, 'dataset_type': 'sales'}, format='multipart')
        self.assertEqual(resp_cols.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('missing_fields', resp_cols.json())

        # Create a valid batch as User A
        good_csv = SimpleUploadedFile(
            'stock.csv',
            b'sku_code,name,category,current_stock,unit_cost\nSKU-1,Test Fan,Fans,10,500\n',
            content_type='text/csv',
        )
        ok_resp = self.client.post(self.upload_url, {'file': good_csv, 'dataset_type': 'stock'}, format='multipart')
        self.assertEqual(ok_resp.status_code, status.HTTP_201_CREATED)
        batch_id = ok_resp.json()['batch']['batch_id']

        # User B must NOT see, inspect, or process User A's batch
        self._auth_b()
        list_b = self.client.get(self.batches_url)
        self.assertEqual(list_b.status_code, status.HTTP_200_OK)
        self.assertEqual(len(list_b.json()['batches']), 0)

        detail_b = self.client.get(reverse('ingestion-batch-detail', kwargs={'batch_id': batch_id}))
        self.assertEqual(detail_b.status_code, status.HTTP_404_NOT_FOUND)

        issues_b = self.client.get(reverse('ingestion-batch-issues', kwargs={'batch_id': batch_id}))
        self.assertEqual(issues_b.status_code, status.HTTP_404_NOT_FOUND)

        proc_b = self.client.post(reverse('ingestion-batch-process', kwargs={'batch_id': batch_id}))
        self.assertEqual(proc_b.status_code, status.HTTP_404_NOT_FOUND)

    def test_6_legacy_xls_validation_and_malformed_handling(self):
        self._auth_a()
        empty_file = SimpleUploadedFile('empty.csv', b'', content_type='text/csv')
        empty_resp = self.client.post(self.upload_url, {'file': empty_file, 'dataset_type': 'sales'}, format='multipart')
        self.assertEqual(empty_resp.status_code, status.HTTP_400_BAD_REQUEST)

        # Confirm .xls extension is accepted and routed to xlrd with clean 400 error on malformed bytes
        malformed_xls = SimpleUploadedFile(
            'legacy.xls',
            b'not-a-valid-biff8-xls',
            content_type='application/vnd.ms-excel',
        )
        xls_resp = self.client.post(self.upload_url, {'file': malformed_xls, 'dataset_type': 'stock'}, format='multipart')
        self.assertEqual(xls_resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('detail', xls_resp.json())

    def test_7_tally_populated_qty_headers_narration_and_flat_stock_summary(self):
        self._auth_a()

        # 1. Sales Register: voucher header has Quantity populated & Rate blank, plus serial narration lines
        sales_bytes = _build_xlsx_bytes([
            ['Sales Register'],
            ['1-Apr-26 to 30-Sep-26'],
            ['Date', 'Particulars', 'Voucher Type', 'Voucher No.', 'Quantity', 'Rate', 'Value', 'Gross Total'],
            ['2026-04-01', 'NEW RAJPRABA CYCLE STORES', 'GST SALES', 'MT/1/26-27', '1 pc', None, 750.0, 885.0],
            [None, 'TVS 275-18 525 FRONT', None, None, '1 pc', '750.00/pc', 750.0, None],
            [None, 'TYRE NOP0826', None, None, None, None, None, None],
            ['2026-04-01', 'CASH  SALES', 'GST SALES', 'MT/2/26-27', 2, None, 1949.16, 2300.0],
            [None, 'CEAT 90-90-12 ZOOM D TL', None, None, 2, 974.58, 1949.16, None],
            [None, 'TYR EN-P1126', None, None, None, None, None, None],
            [None, 'Grand Total', None, None, None, None, 2699.16, 3185.0],
        ])
        s_resp = self.client.post(
            self.upload_url,
            {
                'file': SimpleUploadedFile(
                    'apr_to_sep_26_saales_musab.xlsx',
                    sales_bytes,
                    content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                ),
                'dataset_type': 'sales',
            },
            format='multipart',
        )
        self.assertEqual(s_resp.status_code, status.HTTP_201_CREATED)
        s_stats = s_resp.json()['preview']['stats']
        self.assertEqual(s_stats['non_product_rows_separated'], 4)
        self.assertEqual(s_stats['valid_row_count'], 2)
        self.assertEqual(s_stats['invalid_row_count'], 0)
        self.assertEqual(
            s_resp.json()['preview']['cleaned_preview']['rows'][0]['product_name'],
            'TVS 275-18 525 FRONT',
        )
        self.assertEqual(
            s_resp.json()['preview']['cleaned_preview']['rows'][1]['voucher_number'],
            'MT/2/26-27',
        )

        # 2. Purchase Register: invoice header has Quantity='26 pc' & blank Rate, plus CLAIM narration line
        purchase_bytes = _build_xlsx_bytes([
            ['Purchase Register'],
            ['1-Apr-26 to 30-Sep-26'],
            ['Date', 'Particulars', 'Voucher Type', 'Voucher No.', 'Supplier Invoice No.', 'Supplier Invoice Date', 'Quantity', 'Rate', 'Value', 'Gross Total'],
            ['2026-04-03', 'CEAT LIMITED', 'GST PURCHASE', None, '9357560705', '2026-04-03', '26 pc', None, '23,175.31', '27347.00 Cr'],
            [None, 'CEAT 185/55R16 SECURADRIVE TL', None, None, None, None, '1 pc', '4016.36/pc', 4016.36, None],
            [None, 'CLAIM', None, None, None, None, None, None, None, None],
            [None, 'CEAT 90-90-12 ZOOM D TL', None, None, None, None, '15 pc', '886.22/pc', 13293.30, None],
            [None, 'Grand Total', None, None, None, None, None, None, 17309.66, 27347.0],
        ])
        p_resp = self.client.post(
            self.upload_url,
            {
                'file': SimpleUploadedFile(
                    'purchase musab 1_4 to sep_ 2026.xlsx',
                    purchase_bytes,
                    content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                ),
                'dataset_type': 'purchase',
            },
            format='multipart',
        )
        self.assertEqual(p_resp.status_code, status.HTTP_201_CREATED)
        p_stats = p_resp.json()['preview']['stats']
        self.assertEqual(p_stats['non_product_rows_separated'], 2)
        self.assertEqual(p_stats['valid_row_count'], 2)
        self.assertEqual(p_stats['invalid_row_count'], 0)
        self.assertEqual(
            p_resp.json()['preview']['cleaned_preview']['rows'][0]['supplier_name'],
            'CEAT LIMITED',
        )

        # 3. Stock Group Summary without group rows (directly item rows after Closing Balance header)
        stock_bytes = _build_xlsx_bytes([
            ['Stock Group Summary', None, None, None, None, None, None],
            ['1-Sep-26 to 30-Sep-26', None, None, None, None, None, None],
            [None, 'Manoj Tyres', None, None, None, None, None],
            ['Particulars', '1-Sep-26 to 30-Sep-26', None, None, None, None, None],
            [None, 'Inwards', None, 'Outwards', None, 'Closing Balance', None],
            [None, 'Quantity', 'Value', 'Quantity', 'Value', 'Quantity', 'Value'],
            ['16X4 ARL MARUTI GOLD', None, None, None, None, '-187 pc', -153975.01],
            ['16X4 KRISHNA TUBE', None, None, None, None, '-2', None],
            ['Grand Total', None, 2735919.0, None, 2765024.77, None, 43396057.32],
        ])
        st_resp = self.client.post(
            self.upload_url,
            {
                'file': SimpleUploadedFile(
                    'sep_stock_musab.xlsx',
                    stock_bytes,
                    content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                ),
                'dataset_type': 'stock',
            },
            format='multipart',
        )
        self.assertEqual(st_resp.status_code, status.HTTP_201_CREATED)
        st_stats = st_resp.json()['preview']['stats']
        self.assertEqual(st_stats['group_rows_removed'], 0)
        self.assertEqual(st_stats['valid_row_count'], 2)
        self.assertEqual(st_stats['negative_stock_count'], 2)
        self.assertEqual(
            st_resp.json()['preview']['cleaned_preview']['rows'][0]['product_name'],
            '16X4 ARL MARUTI GOLD',
        )

        # Confirm raw_preview preserves exact source structure & blank cells,
        # while cleaned_preview exposes full standardized COMPASS fields
        s_raw_preview = s_resp.json()['preview']['raw_preview']
        self.assertIn('Voucher Type', s_raw_preview['headers'])
        self.assertEqual(s_raw_preview['rows'][0]['Particulars'], 'NEW RAJPRABA CYCLE STORES')
        self.assertIsNone(s_raw_preview['rows'][0]['Rate'])
        s_clean_preview = s_resp.json()['preview']['cleaned_preview']
        self.assertIn('customer_name', s_clean_preview['headers'])
        self.assertIn('voucher_type', s_clean_preview['headers'])
        self.assertEqual(s_clean_preview['rows'][0]['customer_name'], 'NEW RAJPRABA CYCLE STORES')

        p_raw_preview = p_resp.json()['preview']['raw_preview']
        self.assertEqual(p_raw_preview['rows'][0]['Quantity'], '26 pc')
        self.assertEqual(p_raw_preview['rows'][1]['Rate'], '4016.36/pc')
        p_clean_preview = p_resp.json()['preview']['cleaned_preview']
        self.assertIn('voucher_type', p_clean_preview['headers'])
        self.assertIn('supplier_invoice_date', p_clean_preview['headers'])

        st_raw_preview = st_resp.json()['preview']['raw_preview']
        self.assertEqual(st_raw_preview['rows'][0]['Closing Balance Quantity'], '-187 pc')
        self.assertIsNone(st_raw_preview['rows'][0]['Inwards Quantity'])
        st_clean_preview = st_resp.json()['preview']['cleaned_preview']
        self.assertIn('inwards_quantity', st_clean_preview['headers'])
        self.assertIn('outwards_quantity', st_clean_preview['headers'])

    def test_8_tally_stock_defaults_to_sales_end_date(self):
        self._auth_a()
        sales_csv = SimpleUploadedFile(
            'sales_sep.csv',
            b'Date,Product,Quantity,Rate,Value\n2026-04-01,CEAT 90-90-12 ZOOM D TL,1,974.58,974.58\n2026-09-30,TVS 275-18 525 FRONT,2,750,1500\n',
            content_type='text/csv',
        )
        s_resp = self.client.post(self.upload_url, {'file': sales_csv, 'dataset_type': 'sales'}, format='multipart')
        self.assertEqual(s_resp.status_code, status.HTTP_201_CREATED)
        s_batch_id = s_resp.json()['batch']['batch_id']
        s_proc = self.client.post(reverse('ingestion-batch-process', kwargs={'batch_id': s_batch_id}))
        self.assertEqual(s_proc.status_code, status.HTTP_200_OK)

        stock_bytes = _build_xlsx_bytes([
            ['Stock Group Summary', None, None, None, None, None, None],
            ['1-Sep-26 to 30-Sep-26', None, None, None, None, None, None],
            ['Particulars', 'Inwards', None, 'Outwards', None, 'Closing Balance', None],
            [None, 'Quantity', 'Value', 'Quantity', 'Value', 'Quantity', 'Value'],
            ['TVS 275-18 525 FRONT', '5', '3000', '2', '1500', '3', '1800'],
            ['Grand Total', '5', '3000', '2', '1500', '3', '1800'],
        ])
        st_resp = self.client.post(
            self.upload_url,
            {
                'file': SimpleUploadedFile(
                    'sep_stock_musab.xlsx',
                    stock_bytes,
                    content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                ),
                'dataset_type': 'stock',
            },
            format='multipart',
        )
        self.assertEqual(st_resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(st_resp.json()['preview']['cleaned_preview']['rows'][0]['stock_date'], '2026-09-30')

        st_batch_id = st_resp.json()['batch']['batch_id']
        st_proc = self.client.post(reverse('ingestion-batch-process', kwargs={'batch_id': st_batch_id}))
        self.assertEqual(st_proc.status_code, status.HTTP_200_OK)

        rec = StockRecord.objects.get(batch_id=st_batch_id)
        self.assertEqual(rec.stock_date, date(2026, 9, 30))
