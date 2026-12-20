# COMPASS End-to-End Data Flow

This guide explains how data moves from a user's spreadsheet in the browser all the way through PostgreSQL, analytics, forecasting, risk analysis, reorder planning, and the local Qwen3:4B AI Business Advisor.

```text
React Frontend (Vite + TypeScript)
   │  (JWT Bearer Auth via src/api/client.ts -> VITE_API_BASE_URL)
   ▼
Django REST Framework APIs (backend/compass_config/urls.py)
   ├──► 1. accounts      ──► Register / Login / Refresh JWT / Business Profile
   ├──► 2. ingestion     ──► Parse CSV/XLSX/XLS -> Clean -> Preview -> Confirm to Neon
   ├──► 3. inventory     ──► Stores Products, SalesRecord, PurchaseRecord, StockRecord
   ├──► 4. analytics     ──► Phase 5: Aggregations + 5-Model Forecasting (lowest MAE)
   │                     ──► Phase 6: Stockout, Excess, Slow-Moving & Dead Stock Risks
   │                     ──► Phase 7: Reorder Point, Safety Stock, Qty & Draft Supplier POs
   └──► 5. advisor       ──► Phase 8: Build Context Snapshot -> Local Ollama (qwen3:4b)
```

---

## Step-by-Step Pipeline Walkthrough

### Step 1: Authentication (`accounts`)
- User logs in or registers from `LoginPage.tsx` or `SignupPage.tsx` via `/api/auth/login/` or `/api/auth/register/`.
- Django hashes passwords safely and issues JWT `access` and `refresh` tokens via SimpleJWT.
- `src/api/client.ts` attaches `Authorization: Bearer <access>` to API calls and automatically refreshes expired access tokens using `/api/auth/refresh/`.

### Step 2: File Upload, Cleaning & Persistence (`ingestion` -> `inventory`)
- On `UploadDataPage.tsx`, the user selects Sales, Purchase, or Inventory/Stock files (`.csv`, `.xlsx`, `.xls`).
- `POST /api/ingestion/upload/` creates an `UploadBatch` (`status='PENDING'`), parses raw rows cleanly (`file_parser.py`), maps headers (`column_mapper.py`), runs dataset-specific Tally/tabular cleaners (`sales_processor.py`, `purchase_processor.py`, `stock_processor.py`), records `ValidationIssue` entries, and returns **Before Cleaning** (raw) and **After Cleaning** previews.
- Nothing is committed to core ledger tables until the user clicks **Confirm & Process**, triggering `POST /api/ingestion/batches/<id>/process/` (`import_service.py`), which saves `Product`, `SalesRecord`, `PurchaseRecord`, and `StockRecord` rows atomically in PostgreSQL and flips the batch to `status='PROCESSED'`.

### Step 3: Analytics & 5-Model Demand Forecasting (`analytics` — Phase 5)
- `UploadDataPage.tsx` (or Home / Insights buttons) triggers `POST /api/analytics/run/` (`analysis_service.py`).
- `data_loader.py` reads strictly `PROCESSED` batches belonging to the authenticated business (never `PENDING` batches), sorted deterministically by primary key, and checks date alignment between Sales and Stock snapshots (flagging gaps > 90 days).
- `analytics_engine.py` computes revenue/purchase trends, movement classes (`FAST_MOVING`, `MEDIUM_MOVING`, `SLOW_MOVING`, `NON_MOVING`), and snapshot stock totals (preserving negative/zero/missing stock without inventing opening balances).
- `forecasting_engine.py` runs chronological rolling-origin validation across **five approaches**: **Naive**, **Moving Average**, **Holt-Winters**, **XGBoost**, and **Croston/SBA** (for intermittent demand). Each eligible SKU receives the prediction of whichever candidate achieved the lowest validation **MAE**, persisted in `AnalysisRun`, `AnalyticsSummary`, `DemandForecast`, and `ModelMetric`.

### Step 4: Inventory Risk Analysis (`analytics` — Phase 6)
- `POST /api/analytics/risks/run/` (`risk_service.py`) reuses the completed Phase 5 `AnalysisRun` without retraining ML models.
- `stockout_risk_service.py`, `excess_stock_service.py`, and `slow_dead_stock_service.py` evaluate stock cover windows (`CRITICAL <=7d`, `HIGH 7–14d`, `MEDIUM 14–30d`, `LOW >30d`), negative stock reconciliation flags, confirmed excess inventory (`>90d` cover), and stagnant stock (`>=60d` slow-moving, `>=180d` dead stock), persisting into `StockoutRisk`, `ExcessStock`, and `SlowDeadStock`.

### Step 5: Reorder & Draft Purchase Planning (`analytics` — Phase 7)
- `POST /api/analytics/reorder/run/` (`reorder_service.py`) pairs Phase 5 forecasts + Phase 6 risks + daily sales variability + `PurchaseRecord` supplier history (`supplier_service.py`).
- It computes `Safety Stock`, `Reorder Point`, unit-rounded `Recommended Order Quantity`, `Priority`, `Suggested Supplier`, and `Estimated Purchase Cost`, saving atomically into `ReorderRecommendation` and grouping replenish SKUs into draft supplier purchase lists (`GET /api/analytics/reorder/suppliers/`, CSV via `GET /api/analytics/reorder/export/`).

### Step 6: Local Qwen3:4B AI Business Advisor (`advisor` — Phase 8)
- On `AdvisorPage.tsx`, each question calls `POST /api/advisor/conversations/<id>/messages/`.
- `context_service.py` pulls compact summaries and product-specific 360-degree details (including multi-turn follow-up resolution via recent `ChatMessage` history) from the same completed `AnalysisRun` shown on the dashboard.
- `prompt_builder.py` injects the read-only COMPASS rules + sanitized context JSON and sends it via `ollama_client.py` to local Ollama (`http://127.0.0.1:11434/api/chat`, model `qwen3:4b`).
- Only upon a valid response are the `USER` and `ASSISTANT` turns saved atomically in `ChatConversation` and `ChatMessage`.
