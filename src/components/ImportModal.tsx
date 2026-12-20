import React, { useCallback, useRef, useState } from 'react';
import { getStoredTokens } from '../api/client';
import { type DatasetTypeSlug, processBatchApi, uploadDatasetApi } from '../api/ingestion';
import { useCompass } from '../context/CompassContext';
import { SAMPLE_TALLY_CSV } from '../data/compassDemoData';
import { ImportLoadingOverlay } from './ImportLoadingOverlay';

function inferDatasetTypeFromCsv(fileName: string, csvText: string): DatasetTypeSlug {
  const lowerName = fileName.toLowerCase();
  const headerLine = (csvText.split(/\r?\n/)[0] || '').toLowerCase();
  if (lowerName.includes('sale') || headerLine.includes('sale_date') || headerLine.includes('selling_rate')) {
    return 'sales';
  }
  if (lowerName.includes('purch') || headerLine.includes('purchase_date') || headerLine.includes('purchase_rate')) {
    return 'purchase';
  }
  return 'stock';
}

export const ImportModal: React.FC = () => {
  const { importModalOpen, setImportModalOpen, importCsvText, refreshUploadBatches, recordBatchImported, showToast } =
    useCompass();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [csvDraft, setCsvDraft] = useState('');
  const [fileName, setFileName] = useState('tally_stock_upload.csv');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingImport, setPendingImport] = useState<{ fileName: string; count: number } | null>(null);

  const handleLoaderComplete = useCallback(() => {
    if (pendingImport) {
      showToast(`Imported ${pendingImport.count} records from ${pendingImport.fileName}`);
      setPendingImport(null);
    }
  }, [pendingImport, showToast]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setSelectedFile(file);
    setErrorMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      setCsvDraft(content);
    };
    reader.readAsText(file);
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    const payload = csvDraft.trim();
    if (!payload) {
      setErrorMsg('Please select a CSV file or paste Tally CSV rows first.');
      return;
    }

    const res = importCsvText(fileName, payload);
    if (res.error) {
      setErrorMsg(res.error);
      return;
    }

    if (getStoredTokens()) {
      setIsSubmitting(true);
      setErrorMsg(null);
      try {
        const uploadFile =
          selectedFile && selectedFile.name === fileName
            ? selectedFile
            : new File([payload], fileName.endsWith('.csv') ? fileName : `${fileName}.csv`, { type: 'text/csv' });
        const datasetType = inferDatasetTypeFromCsv(uploadFile.name, payload);
        const uploaded = await uploadDatasetApi(uploadFile, datasetType);
        const processed = await processBatchApi(uploaded.batch.batch_id);
        await refreshUploadBatches();
        recordBatchImported(
          `${fileName.slice(0, 14)} · Just now`,
          `Imported ${processed.summary.inserted_rows} ${datasetType} records from ${fileName}`,
        );
      } catch (err) {
        setIsSubmitting(false);
        setErrorMsg(err instanceof Error ? err.message : 'Unable to save uploaded records to Neon.');
        return;
      } finally {
        setIsSubmitting(false);
      }
    }

    const importedName = fileName;
    setImportModalOpen(false);
    setCsvDraft('');
    setSelectedFile(null);
    setErrorMsg(null);
    setPendingImport({ fileName: importedName, count: res.count });
  };

  const handleDownloadSample = () => {
    const blob = new Blob([SAMPLE_TALLY_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'compass_tally_sample_oct2026.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <ImportLoadingOverlay
        open={Boolean(pendingImport)}
        fileName={pendingImport?.fileName || fileName}
        subtitle={
          pendingImport
            ? `Syncing ${pendingImport.count} SKUs and recalculating stockout risks & PO suggestions.`
            : undefined
        }
        onComplete={handleLoaderComplete}
      />

      {importModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="import-modal-title"
          className="animate-backdrop-in fixed inset-0 z-50 bg-ink/40 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="animate-step-in w-full max-w-xl bg-surface border border-line rounded-lg shadow-xl flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-line flex items-center justify-between gap-3 bg-surface-muted">
              <div>
                <h2 id="import-modal-title" className="font-display text-section-title text-ink">
                  Import Data
                </h2>
                <p className="font-body text-body-sm text-ink-muted">
                  Upload your Tally stock export or CSV ledger to refresh forecasts and reorder signals.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close import modal"
                onClick={() => setImportModalOpen(false)}
                className="w-8 h-8 rounded-md border border-line bg-surface text-ink-muted hover:text-ink inline-flex items-center justify-center cursor-pointer transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  close
                </span>
              </button>
            </div>

            <form onSubmit={(e) => void handleImportSubmit(e)} className="p-6 flex flex-col gap-4">
              <div className="border border-dashed border-line-strong rounded-lg p-5 bg-surface-muted flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-md bg-surface border border-line flex items-center justify-center text-ink shrink-0">
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      upload_file
                    </span>
                  </div>
                  <div>
                    <div className="font-label text-label-md text-ink">{fileName}</div>
                    <div className="font-body text-label-sm text-ink-muted">
                      Supports CSV with columns: name, category, supplier, current_stock, demand_15d, unit_cost
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.txt"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="btn-tactile px-3 py-1.5 rounded-md border border-line bg-surface font-label text-label-sm text-ink hover:bg-canvas transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Choose File
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="csv-paste-area" className="font-label text-label-sm text-ink-muted">
                    CSV Preview / Paste Data
                  </label>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setFileName('compass_tally_oct2026.csv');
                        setCsvDraft(SAMPLE_TALLY_CSV);
                        setErrorMsg(null);
                      }}
                      className="font-label text-label-sm text-accent hover:underline cursor-pointer"
                    >
                      Load sample data
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadSample}
                      className="font-label text-label-sm text-ink-muted hover:text-ink hover:underline cursor-pointer"
                    >
                      Download template
                    </button>
                  </div>
                </div>
                <textarea
                  id="csv-paste-area"
                  rows={6}
                  value={csvDraft}
                  onChange={(e) => {
                    setCsvDraft(e.target.value);
                    setErrorMsg(null);
                  }}
                  placeholder="sku_code,name,category,supplier,lead_time_days,current_stock,demand_15d,unit_cost"
                  className="w-full px-3 py-2 rounded-md border border-line bg-surface font-mono text-mono-sm text-ink placeholder:text-ink-subtle focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                />
              </div>

              {errorMsg && (
                <div className="px-3 py-2 rounded-md bg-danger-soft text-danger font-body text-body-sm">
                  {errorMsg}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-line">
                <button
                  type="button"
                  onClick={() => setImportModalOpen(false)}
                  className="btn-tactile px-4 py-2 rounded-md border border-line bg-surface text-ink-muted hover:text-ink font-label text-label-md transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="btn-tactile px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 disabled:opacity-60 transition-opacity cursor-pointer"
                >
                  {isSubmitting ? 'Importing…' : 'Import Inventory'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
