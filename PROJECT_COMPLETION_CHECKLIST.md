# COMPASS: Inventory Decision Support System — Project Completion Checklist

**Scope:** Local MCA Capstone Demonstration & Viva (Cloud Deployment: `NOT REQUIRED – OUT OF PROJECT SCOPE`)
**Database:** Neon PostgreSQL (`DATABASE_URL` configured locally in `backend/.env`, `SSL` enabled)
**AI Runtime:** Local Ollama (`qwen3:4b`) via Django backend (no Gemini / cloud LLM fallback)

---

## Phase-by-Phase Sign-Off Checklist

| Phase | Milestone | Verification Evidence | Status |
| :--- | :--- | :--- | :--- |
| **Phase 1** | Django Backend Setup & Neon PostgreSQL Connection | `manage.py check` (0 issues); 5 apps (`accounts`, `ingestion`, `inventory`, `analytics`, `advisor`) configured | Completed & Verified |
| **Phase 2** | 18-Table DBML Schema Migration | `manage.py makemigrations --check --dry-run` (`No changes detected`) | Completed & Verified |
| **Phase 3** | JWT Authentication, Account Isolation & Profile Management | 9 tests in `apps.accounts.tests.AuthFlowTests` passed (`OK`) | Completed & Verified |
| **Phase 4** | CSV/XLSX/XLS Ingestion, Cleaning & Preview Pipeline | 7 tests in `apps.ingestion.tests.IngestionPipelineTests` passed (`OK`) | Completed & Verified |
| **Phase 5** | Business Analytics & 5-Model Demand Forecasting | 4 tests in `apps.analytics.tests.AnalyticsAndForecastingTests` passed (`OK`); Naive, Moving Average, Holt-Winters, pooled XGBoost, Croston/SBA evaluated by lowest chronological validation MAE | Completed & Verified |
| **Phase 6** | Inventory Risk Analysis Engine (Stockout, Excess, Slow/Dead) | 3 tests in `apps.analytics.tests.InventoryRiskAnalysisTests` passed (`OK`) | Completed & Verified |
| **Phase 7** | Reorder Point, Safety Stock, Supplier Suggestions & Draft CSV Export | 3 tests in `apps.analytics.tests.ReorderRecommendationTests` passed (`OK`) | Completed & Verified |
| **Phase 8** | Local Qwen (`qwen3:4b`) AI Business Advisor | 3 tests in `apps.advisor.tests.AdvisorTests` passed (`OK`); L/Cr concise business-friendly prompt rules verified in `prompt_builder.py` | Completed & Verified |
| **Phase 9** | Frontend Integration & Consistency | `npm run lint` (`tsc --noEmit`) & `npm run build` (`vite build`) passed cleanly; shared `src/utils/formatters.ts` wired across `HomePage`, `InsightsPage`, `RecommendationsPage`, and `AdvisorPage` | Completed & Verified |
| **Phase 10** | Repeatability Check, Final UI Simplification & Sign-Off Readiness | Two consecutive identical synthetic runs returned identical results (`4203.0` units, `₹26,62,494.88`); automated backend (29/29) & frontend (`tsc` + `vite build`) passed | Completed & Verified |

---

## Pre-Sign-Off Refinements Completed

- **Unified Indian Currency Formatting (`src/utils/formatters.ts`):**
  - `formatCompactINR`: Exact rupees under ₹1,00,000 (`₹25,000`), Lakhs with 2 decimals from ₹1,00,000 to ₹99,99,999 (`₹1.25 L`), Crores with 2 decimals from ₹1,00,00,000+ (`₹1.28 Cr`).
  - `formatExactINR`: Full Indian-grouped rupees preserved in hover tooltips, Supplier Draft PO breakdowns, and `Inspect` modals.
  - `formatAxisINR`: Compact Y-axis ticks (`₹0`, `₹50k`, `₹1.25 L`, `₹1.28 Cr`).
  - `formatQuantity`: Clean numeric quantities with units (never formatted as currency).
- **Dashboard (`src/pages/HomePage.tsx`):** Compact L/Cr KPI cards with exact-rupee hover titles, expanded `lg:col-span-8` unit outlook chart (`h-[260px] sm:h-[296px]`), streamlined model summary without redundant technical counts.
- **Insights (`src/pages/InsightsPage.tsx`):** Full-width Monthly Sales & Purchase Trend chart (`h-[290px] sm:h-[340px] lg:h-[360px]`) supporting `6m`, `12m`, `24m` (default), and `all`; 2-column Monthly Units Sold vs Purchased & Category Share; side-by-side Horizontal Bar Charts for Top-Selling and Low-Selling SKUs + collapsible Product Ledger table; Actual vs Forecasted Demand line chart + streamlined forecast table (all 5 model MAE/RMSE/MASE metrics preserved in Compare modal); visual Stockout Risk Distribution bar.
- **Recommendations (`src/pages/RecommendationsPage.tsx`):** Visual Reorder Priority Breakdown & Largest Recommended Orders horizontal bar summary, 7-column Reorder Queue primary view (`Product`, `Current Stock`, `Order Qty`, `Priority`, `Suggested Supplier`, `Est. Cost`, `Details`), exact INR inside `Inspect` modal and Supplier Draft PO tables.
- **AI Advisor (`backend/apps/advisor/services/prompt_builder.py` & `src/pages/AdvisorPage.tsx`):** Concise business-friendly Qwen response guidance using Indian L/Cr currency conventions unless detailed technical formulas are requested.

---

## Reorder Discrepancy Investigation (`4,190` vs `4,203`)

Two consecutive Phase 5 -> Phase 6 -> Phase 7 runs (`Analysis #52` and `Analysis #53`) on identical Phase-4-ingested `synthetic_sales_data_2024_2025.csv`, `synthetic_purchase_data_2024_2025.csv`, and `stock_december_2025_synthetic_v2.csv` records with `lead_time_days=7`, `review_period_days=30`, and `service_level=95.0` produced **100% identical outputs**:
- **Run 1 (`#52`):** `4203.0` recommended units · `₹26,62,494.88`
- **Run 2 (`#53`):** `4203.0` recommended units · `₹26,62,494.88`
- **Root Cause of Earlier Difference:** Phase 9 verification (`verify_cross_module_consistency.py`) bypassed Phase 4 ingestion and bulk-created `Product` rows directly using `Particulars` with `Product.category` pre-populated from `stock_df['Stock_Group']`, whereas Phase 10 end-to-end verification ingested the CSVs via `POST /api/ingestion/upload/` -> `POST /api/ingestion/batches/<id>/process/` (where Sales CSV creates `Product` rows with normalized `make_product_key` names and no `Stock_Group` column, changing category encoding `cat_code` in the pooled XGBoost feature vector).

---

## Manual Browser Verification Checklist

> **Note:** Automated browser verification could not connect in this environment because Chrome remote debugging (`DevToolsActivePort` at `C:\Users\Zisan\AppData\Local\Google\Chrome\User Data\DevToolsActivePort`) was unavailable (`ENOENT`). Perform the manual visual walkthrough below before live viva:

1. Start Ollama (`ollama serve`, confirm `qwen3:4b` in `ollama list`), Django (`backend\venv\Scripts\python.exe backend\manage.py runserver 8000`), and Vite (`npm run dev`).
2. Open `http://localhost:3000`, sign in, and confirm `Home` displays compact L/Cr KPIs with exact rupee hover tooltips and clean Outlook/Movement charts.
3. Open `Insights` and verify:
   - Monthly Sales & Purchase Trend spans full width (~340–360px tall), defaults to `24 Months` when 24+ months exist, and switches cleanly between `6m`, `12m`, `24m`, and `all`.
   - Horizontal Top-Selling and Low-Selling bars truncate long product names cleanly without overlapping bars/numbers, and **View Detailed Table** expands/collapses the ledger.
   - Forecast line chart distinguishes historical solid line vs dashed teal forecast, main table stays compact (`Forecast`, `Period`, `Selected Model`, `MAE`), and **Compare** modal opens all 5 models (Naive, Moving Average, Holt-Winters, XGBoost, Croston/SBA).
   - Inventory Risk Distribution visual bar reflects Critical, High, Medium, and Low counts accurately.
4. Open `Recommendations` and verify the Priority Breakdown bar, 7-column `Reorder Queue`, `Draft POs`, CSV export, and `Inspect` modal exact INR breakdown.
5. Open `Stock Advisor` and verify concise L/Cr responses from `qwen3:4b` match Dashboard/Recommendations totals.
6. Test laptop (~1024px) and mobile (~390px) viewports in browser DevTools to confirm stacked responsive grids and clean horizontal scrolling in wide tables.
