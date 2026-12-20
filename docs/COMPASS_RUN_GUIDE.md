# COMPASS Setup & Run Guide

This guide explains how to run the COMPASS backend, frontend, Neon PostgreSQL checks, and local Ollama (`qwen3:4b`) service on Windows.

---

## 1. Prerequisites
- **Python 3.12** with virtual environment in `backend/venv/`
- **Node.js & npm** (for React 19 + Vite frontend)
- **Neon PostgreSQL** connection string configured in `backend/.env`
- **Ollama** installed locally with `qwen3:4b` pulled

---

## 2. Environment Variables (`backend/.env` & Frontend)
Refer to `backend/.env.example` (never commit `backend/.env`):
- `DJANGO_SECRET_KEY`: Django secret key
- `DEBUG`: `True` for local development
- `ALLOWED_HOSTS`: `localhost,127.0.0.1`
- `DATABASE_URL`: Neon PostgreSQL URI (`postgresql://USER:PASSWORD@HOST/DBNAME?sslmode=require`)
- `DB_SSL_REQUIRE`: `True`
- `CORS_ALLOWED_ORIGINS`: `http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,http://127.0.0.1:3000`
- `OLLAMA_BASE_URL`: `http://127.0.0.1:11434`
- `OLLAMA_MODEL`: `qwen3:4b`
- `OLLAMA_TIMEOUT`: `120`
- `AI_ADVISOR_ENABLED`: `True`

Frontend defaults to `http://localhost:8000` for Django unless overridden via `VITE_API_BASE_URL`.

---

## 3. Start Local Ollama (`qwen3:4b`)
Check Ollama and pull the exact required model if not present:
```powershell
ollama --version
ollama list
# If qwen3:4b is missing:
ollama pull qwen3:4b
# Start daemon if not already running in background:
ollama serve
```

---

## 4. Start the Django Backend
```powershell
cd c:\compass_dss
backend\venv\Scripts\python.exe backend\manage.py check
backend\venv\Scripts\python.exe backend\manage.py runserver 8000
```

Verify database and backend health:
```powershell
Invoke-RestMethod -Uri "http://localhost:8000/api/health/" -Method Get
```
Expected response confirms `status: "ok"` and PostgreSQL `SELECT 1` connectivity.

---

## 5. Start the React Frontend
In a separate terminal:
```powershell
cd c:\compass_dss
npm run dev
```
Open `http://localhost:3000` in your browser (or `npx vite` at `http://localhost:5173` if preferred).

---

## 6. Run Automated Checks & Tests
```powershell
# Backend system & migration checks
backend\venv\Scripts\python.exe backend\manage.py check
backend\venv\Scripts\python.exe backend\manage.py makemigrations --check --dry-run

# Full Phase 1-8 Django test suite (uses test_neondb)
backend\venv\Scripts\python.exe backend\manage.py test apps.accounts apps.ingestion apps.analytics apps.advisor --keepdb --verbosity=2

# Frontend TypeScript check & Vite production build
npm run lint
npm run build
```

---

## 7. Sample End-to-End User Workflow
1. Open COMPASS in the browser (`#/signup`) and register an account + business name (or sign in at `#/login`).
2. Click **Import Data** (`#/upload`) and upload Sales, Purchase, and Stock CSV/XLSX files.
3. Click **Next: Preview & Clean** to inspect original raw rows vs standardized COMPASS rows and validation warnings.
4. Click **Next: Validation Summary**, then **Confirm & Process** to save records to Neon and automatically compute Analytics, Forecasts, Risk Analysis, and Reorders.
5. Inspect KPIs on **Home** (`#/`), explore charts and model comparisons on **Insights** (`#/insights`), tune lead time/service level and export supplier Draft PO CSVs on **Recommendations** (`#/recommendations`), and ask questions on **Stock Advisor** (`#/advisor`).
