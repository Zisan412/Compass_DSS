# COMPASS Module Reference Guide

## 1. Authentication & Accounts (`accounts`)
- **Purpose**: User registration, email/password authentication via SimpleJWT, profile/business management, and multi-tenant data isolation.
- **Backend Files**:
  - `backend/apps/accounts/models.py` (`User`, `Business`)
  - `backend/apps/accounts/serializers.py`, `backend/apps/accounts/views.py`, `backend/apps/accounts/urls.py`
  - `backend/apps/accounts/tests.py`
- **Frontend Files**:
  - `src/api/client.ts`, `src/api/auth.ts`, `src/context/CompassContext.tsx`
  - `src/pages/LoginPage.tsx`, `src/pages/SignupPage.tsx`, `src/pages/ProfilePage.tsx`
- **APIs**: `POST /api/auth/register/`, `POST /api/auth/login/`, `POST /api/auth/refresh/`, `GET / PATCH /api/auth/me/`
- **Input / Output**: Email, password, full name, and business name -> JWT `access`/`refresh` tokens plus user & business profile JSON.
- **Business Example**: Signing up creates both the `users` account and a `businesses` row so every uploaded ledger stays isolated to that business.

---

## 2. Data Ingestion & Cleaning (`ingestion` & `inventory`)
- **Purpose**: Parse Sales, Purchase, and Stock CSV/XLSX/XLS exports, clean Tally headers/rows, surface validation issues, and store clean transactions.
- **Backend Files**:
  - `backend/apps/ingestion/models.py` (`UploadBatch`, `ValidationIssue`)
  - `backend/apps/inventory/models.py` (`Product`, `SalesRecord`, `PurchaseRecord`, `StockRecord`)
  - `backend/apps/ingestion/services/` (`file_parser.py`, `column_mapper.py`, `sales_processor.py`, `purchase_processor.py`, `stock_processor.py`, `cleaning_service.py`, `validation_service.py`, `import_service.py`)
  - `backend/apps/ingestion/views.py`, `backend/apps/ingestion/urls.py`, `backend/apps/ingestion/tests.py`
- **Frontend Files**: `src/api/ingestion.ts`, `src/pages/UploadDataPage.tsx`, `src/components/ImportModal.tsx`
- **APIs**: `POST /api/ingestion/upload/`, `GET /api/ingestion/batches/`, `GET /api/ingestion/batches/<id>/`, `GET /api/ingestion/batches/<id>/issues/`, `POST /api/ingestion/batches/<id>/process/`
- **Input / Output**: Uploaded `.xlsx`/`.xls`/`.csv` file + `dataset_type` -> raw preview, cleaned preview, validation issues (`MISSING`, `DUPLICATE`, `INVALID`), and persisted PostgreSQL batch counts.
- **Business Example**: A Tally Sales export with voucher header rows (`MT/1/26-27`) and child item rows is unpacked so each product row keeps its voucher date and customer without losing repeated legitimate sales.

---

## 3. Analytics & 5-Model Forecasting (`analytics` — Phase 5)
- **Purpose**: Aggregate business/product performance and evaluate five demand forecasting models per SKU using chronological validation.
- **Backend Files**:
  - `backend/apps/analytics/models.py` (`AnalysisRun`, `AnalyticsSummary`, `DemandForecast`, `ModelMetric`)
  - `backend/apps/analytics/services/data_loader.py`
  - `backend/apps/analytics/services/analytics_engine.py`
  - `backend/apps/analytics/services/forecasting_engine.py` (`Naive`, `Moving Average`, `Holt-Winters`, `XGBoost`, `Croston/SBA`)
  - `backend/apps/analytics/services/analysis_service.py`
  - `backend/apps/analytics/views.py`, `backend/apps/analytics/urls.py`
- **Frontend Files**: `src/api/analytics.ts`, `src/pages/HomePage.tsx`, `src/pages/InsightsPage.tsx`
- **APIs**: `POST /api/analytics/run/`, `GET /api/analytics/latest/`, `GET /api/analytics/runs/`, `GET /api/analytics/trends/sales/`, `GET /api/analytics/trends/purchase/`, `GET /api/analytics/products/`, `GET /api/analytics/inventory-summary/`, `GET /api/analytics/forecasts/`, `GET /api/analytics/forecasts/<id>/comparison/`, `GET /api/analytics/models/summary/`
- **Input / Output**: Processed Sales/Purchase/Stock batches -> monthly KPIs, product performance, movement classifications, winning forecast per SKU, and candidate validation MAEs/RMSEs.
- **Business Example**: For an intermittent tube SKU, Croston/SBA and Naive are evaluated across rolling validation folds without future leakage, and the model with lower validation MAE supplies next month's forecast.

---

## 4. Inventory Risk Analysis (`analytics` — Phase 6)
- **Purpose**: Identify critical/high stockout threats, negative stock reconciliation issues, excess inventory, and slow/dead stock.
- **Backend Files**:
  - `backend/apps/analytics/models.py` (`StockoutRisk`, `ExcessStock`, `SlowDeadStock`)
  - `backend/apps/analytics/services/` (`risk_config.py`, `stockout_risk_service.py`, `excess_stock_service.py`, `slow_dead_stock_service.py`, `risk_service.py`)
  - `backend/apps/analytics/risk_views.py`
- **Frontend Files**: `src/api/analytics.ts`, `src/pages/HomePage.tsx`, `src/pages/InsightsPage.tsx`, `src/pages/RecommendationsPage.tsx`
- **APIs**: `POST /api/analytics/risks/run/`, `GET /api/analytics/risks/latest/`, `GET /api/analytics/risks/history/`, `GET /api/analytics/risks/stockouts/`, `GET /api/analytics/risks/critical-high/`, `GET /api/analytics/risks/excess/`, `GET /api/analytics/risks/slow-moving/`, `GET /api/analytics/risks/dead-stock/`, `GET /api/analytics/risks/products/<id>/`
- **Input / Output**: Completed Phase 5 `AnalysisRun` + optional thresholds -> mutually exclusive primary risk partition plus excess/slow/dead capital diagnostics.
- **Business Example**: A tyre holding 982 units against ~71/month forecasted demand (414.9 days cover) is flagged as `ExcessStock` (>90d threshold) showing the exact capital locked in excess units.

---

## 5. Reorder Recommendations & Draft Supplier POs (`analytics` — Phase 7)
- **Purpose**: Compute statistical safety stock, reorder points, unit-rounded replenishment quantities, historical suppliers, estimated costs, and downloadable draft purchase CSVs.
- **Backend Files**:
  - `backend/apps/analytics/models.py` (`ReorderRecommendation`)
  - `backend/apps/analytics/services/` (`reorder_config.py`, `supplier_service.py`, `reorder_service.py`)
  - `backend/apps/analytics/reorder_views.py`
- **Frontend Files**: `src/api/analytics.ts`, `src/pages/RecommendationsPage.tsx`, `src/pages/HomePage.tsx`
- **APIs**: `POST /api/analytics/reorder/run/`, `GET /api/analytics/reorder/latest/`, `GET /api/analytics/reorder/critical-high/`, `GET /api/analytics/reorder/suppliers/`, `GET /api/analytics/reorder/summary/`, `GET /api/analytics/reorder/history/`, `GET /api/analytics/reorder/export/`, `GET /api/analytics/reorder/products/<id>/`
- **Input / Output**: Phase 5 + 6 outputs + configurable `lead_time_days`, `review_period_days`, `service_level` (`90%`/`95%`/`97.5%`) -> priority-sorted reorder queue and supplier-grouped Draft POs.
- **Business Example**: With 7-day lead time, 30-day review cycle, and 95% service level (`Z=1.6449`), a SKU with negative/zero stock and verified demand receives a `CRITICAL` order recommendation paired with its latest historical supplier and purchase rate.

---

## 6. Local Qwen AI Business Advisor (`advisor` — Phase 8)
- **Purpose**: Answer natural-language inventory and analytics questions using real PostgreSQL results via local Ollama (`qwen3:4b`).
- **Backend Files**:
  - `backend/apps/advisor/models.py` (`ChatConversation`, `ChatMessage`)
  - `backend/apps/advisor/services/` (`ollama_client.py`, `context_service.py`, `prompt_builder.py`)
  - `backend/apps/advisor/serializers.py`, `backend/apps/advisor/views.py`, `backend/apps/advisor/urls.py`, `backend/apps/advisor/tests.py`
- **Frontend Files**: `src/api/advisor.ts`, `src/pages/AdvisorPage.tsx`
- **APIs**: `GET /api/advisor/status/`, `GET / POST /api/advisor/conversations/`, `GET / DELETE /api/advisor/conversations/<id>/`, `POST /api/advisor/conversations/<id>/messages/`
- **Input / Output**: Natural-language business question + recent conversation turns -> grounded Markdown/table explanation persisted in PostgreSQL.
- **Business Example**: Asking *"For MRF 90/100-10 NGRIP ZAPPER N4 TL, what is its forecast and MAE?"* retrieves that SKU's exact Phase 5–7 record and lets Qwen explain the Naive forecast, MAE `19.25`, negative balance warning, and suggested supplier.
