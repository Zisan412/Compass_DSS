# COMPASS: Inventory Decision Support System — Project Overview

## 1. What COMPASS Does
**COMPASS** is an Inventory Decision Support System designed for small and mid-sized wholesale/retail businesses (such as automotive tyre, tube, and spare-parts dealers using Tally or spreadsheet ledgers). Instead of relying on guesswork or manually inspecting multi-sheet Excel exports, business owners upload their Sales, Purchase, and Stock files and get:

1. **Automated Data Cleaning & Validation** (raw vs standardized previews, Tally voucher/header extraction, validation warnings).
2. **Sales, Purchase & Inventory Analytics** (monthly revenue/spend trends, top/low/zero-sale products, movement classes, stock valuation).
3. **Product-Level Demand Forecasting** (evaluates five forecasting models per SKU chronologically and picks the lowest validation MAE winner).
4. **Inventory Risk Detection** (critical/high/medium/low stockout cover, negative stock reconciliation alerts, excess inventory, slow-moving & dead stock).
5. **Reorder & Draft Purchase Planning** (safety stock, reorder points, unit-rounded order quantities, historical supplier suggestions, estimated spend, CSV export).
6. **Local AI Business Advisor** powered by **Qwen3:4B** via local **Ollama** (explains actual calculated metrics and answers follow-up questions in plain English without inventing numbers or sending data to cloud LLMs).

---

## 2. The Business Problem It Solves
Businesses exporting data from Tally or spreadsheets face four common operational challenges:
- **Messy multi-row voucher exports**: Tally sheets mix invoice headers, product rows, narration notes, and subtotal lines.
- **Hidden stockouts & negative balances**: Unrecorded opening balances or missed entries create negative stock figures alongside critical shortages on high-demand SKUs.
- **Capital locked in stagnant stock**: Cash gets tied up in excess stock, slow-moving inventory, and dead stock that has not sold for months.
- **Unstructured reordering**: Ordering without lead-time demand or safety stock causes either emergency shortages or overbuying.

COMPASS turns those raw ledgers into a structured, reproducible, business-isolated decision pipeline.

---

## 3. System Architecture & Technology Stack

| Layer | Technology | Responsibility |
| --- | --- | --- |
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS 4 | Interactive dashboards, upload wizard, charts, risk/reorder explorer, AI chat UI |
| **Backend API** | Python 3.12, Django, Django REST Framework, SimpleJWT | Authentication, business isolation, data pipelines, REST endpoints |
| **Database** | Neon PostgreSQL (18 domain tables + Django auth tables) | Multi-tenant persistence for users, batches, transactions, analyses, and chat logs |
| **Analytics & ML** | Pandas, NumPy, Statsmodels (`ExponentialSmoothing`), XGBoost (`XGBRegressor`) | Data cleaning, aggregation, rolling-origin validation, forecasting, risk & EOQ/ROP math |
| **Local AI Runtime** | Ollama + `qwen3:4b` | Private on-device natural language explanation grounded in Python-calculated context |

### Key Architectural Principles
- **Python calculates; Qwen explains**: All forecasts, MAE metrics, risk classifications, and reorder quantities are computed deterministically by Python services and saved in PostgreSQL. Qwen3:4B never fabricates metrics or modifies database records.
- **Strict Business Data Isolation**: Every API uses JWT authentication and filters queries by `request.user`'s owned `Business` record.
- **Draft-Only Purchase Planning**: Reorder recommendations and supplier groupings are draft planning outputs (with CSV export) and never automatically place external supplier orders.
