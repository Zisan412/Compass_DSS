import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ImportLoadingOverlay } from '../components/ImportLoadingOverlay';
import { useCompass } from '../context/CompassContext';
import { SAMPLE_TALLY_CSV, formatINR } from '../data/compassDemoData';

type WizardStep = 1 | 2 | 3 | 4;
type PreviewTab = 'sales' | 'purchase' | 'inventory';

interface UploadedFileEntry {
  id: string;
  name: string;
  role: 'Sales File' | 'Purchase File' | 'Inventory File';
  rowsLabel: string;
  validatedLabel: string;
  sizeLabel: string;
  rawText?: string;
}

interface PreviewRow {
  idx: number;
  col1: string;
  col1Dirty?: boolean;
  col2: string;
  col2Dirty?: boolean;
  col3: string;
  col3Dirty?: boolean;
  col4: string;
  col4Clean: string;
  col1Clean: string;
  col2Clean: string;
  col3Clean: string;
}

const DEMO_FILES: UploadedFileEntry[] = [
  {
    id: 'demo-sales',
    name: 'sales_oct2026.csv',
    role: 'Sales File',
    rowsLabel: '1,420 rows',
    validatedLabel: '1,300 clean records validated',
    sizeLabel: '184 KB',
  },
  {
    id: 'demo-purchase',
    name: 'purchase_oct2026.csv',
    role: 'Purchase File',
    rowsLabel: '980 rows',
    validatedLabel: '980 records validated',
    sizeLabel: '128 KB',
  },
  {
    id: 'demo-stock',
    name: 'stock_oct2026.csv',
    role: 'Inventory File',
    rowsLabel: '12 SKUs',
    validatedLabel: '12 SKU records validated',
    sizeLabel: '14 KB',
  },
];

const PREVIEW_DATASETS: Record<
  PreviewTab,
  {
    beforeCount: string;
    afterCount: string;
    headers: [string, string, string, string];
    rows: PreviewRow[];
  }
> = {
  sales: {
    beforeCount: '1,420 rows',
    afterCount: '1,300 clean rows',
    headers: ['Date', 'Product', 'Category', 'Amount'],
    rows: [
      {
        idx: 1,
        col1: '01-10-2026',
        col2: 'led bulb 9w',
        col2Dirty: true,
        col3: 'lighting',
        col3Dirty: true,
        col4: '1,200',
        col1Clean: '01-10-2026',
        col2Clean: 'LED Bulb 9W',
        col3Clean: 'Lighting & Electrical',
        col4Clean: '₹ 1,200',
      },
      {
        idx: 2,
        col1: '2026/10/01',
        col1Dirty: true,
        col2: 'LED Bulb 9W',
        col3: 'Lighting & Electrical',
        col4: '1,200',
        col1Clean: '01-10-2026',
        col2Clean: 'LED Bulb 9W',
        col3Clean: 'Lighting & Electrical',
        col4Clean: '₹ 1,200',
      },
      {
        idx: 3,
        col1: '01-10-26',
        col1Dirty: true,
        col2: 'Led Bulb 9W "',
        col2Dirty: true,
        col3: 'Light.',
        col3Dirty: true,
        col4: '1,200',
        col1Clean: '01-10-2026',
        col2Clean: 'LED Bulb 9W',
        col3Clean: 'Lighting & Electrical',
        col4Clean: '₹ 1,200',
      },
      {
        idx: 4,
        col1: '1 Oct 2026',
        col1Dirty: true,
        col2: 'LED BULB 9W',
        col2Dirty: true,
        col3: 'lighting',
        col3Dirty: true,
        col4: '1,200',
        col1Clean: '01-10-2026',
        col2Clean: 'LED Bulb 9W',
        col3Clean: 'Lighting & Electrical',
        col4Clean: '₹ 1,200',
      },
    ],
  },
  purchase: {
    beforeCount: '980 rows',
    afterCount: '954 clean rows',
    headers: ['PO Date', 'Product', 'Supplier', 'Unit Cost'],
    rows: [
      {
        idx: 1,
        col1: '2026/10/04',
        col1Dirty: true,
        col2: 'copper wire 1.5mm',
        col2Dirty: true,
        col3: 'bharat cables',
        col3Dirty: true,
        col4: '1,800',
        col1Clean: '04-10-2026',
        col2Clean: 'Copper Wire 1.5mm',
        col3Clean: 'Bharat Cables',
        col4Clean: '₹ 1,800',
      },
      {
        idx: 2,
        col1: '06-10-26',
        col1Dirty: true,
        col2: 'MCB Switch 16A ',
        col2Dirty: true,
        col3: 'Havells Dist.',
        col3Dirty: true,
        col4: '220',
        col1Clean: '06-10-2026',
        col2Clean: 'MCB Switch 16A',
        col3Clean: 'Havells Distributor',
        col4Clean: '₹ 220',
      },
      {
        idx: 3,
        col1: '11 Oct 2026',
        col1Dirty: true,
        col2: 'Ceiling Fan 1200mm',
        col3: 'crompton wholesale',
        col3Dirty: true,
        col4: '2,250',
        col1Clean: '11-10-2026',
        col2Clean: 'Ceiling Fan 1200mm',
        col3Clean: 'Crompton Wholesale',
        col4Clean: '₹ 2,250',
      },
      {
        idx: 4,
        col1: '15-10-2026',
        col2: 'usb-c power bank 10k',
        col2Dirty: true,
        col3: 'ankur tech',
        col3Dirty: true,
        col4: '890',
        col1Clean: '15-10-2026',
        col2Clean: 'USB-C Power Bank 10K',
        col3Clean: 'Ankur Tech Imports',
        col4Clean: '₹ 890',
      },
    ],
  },
  inventory: {
    beforeCount: '15 rows',
    afterCount: '12 active SKUs',
    headers: ['SKU Code', 'Product', 'Category', 'On Hand'],
    rows: [
      {
        idx: 1,
        col1: 'wire-15 ',
        col1Dirty: true,
        col2: 'copper wire 1.5mm',
        col2Dirty: true,
        col3: 'cables',
        col3Dirty: true,
        col4: '0',
        col1Clean: 'WIRE-15',
        col2Clean: 'Copper Wire 1.5mm',
        col3Clean: 'Cables & Wiring',
        col4Clean: '0 units',
      },
      {
        idx: 2,
        col1: 'mcb-16',
        col1Dirty: true,
        col2: 'MCB Switch 16A',
        col3: 'switchgear ',
        col3Dirty: true,
        col4: '4',
        col1Clean: 'MCB-16',
        col2Clean: 'MCB Switch 16A',
        col3Clean: 'Switchgear & Controls',
        col4Clean: '4 units',
      },
      {
        idx: 3,
        col1: 'LED-9W',
        col2: 'led bulb 9w',
        col2Dirty: true,
        col3: 'Light.',
        col3Dirty: true,
        col4: '18',
        col1Clean: 'LED-9W',
        col2Clean: 'LED Bulb 9W',
        col3Clean: 'Lighting & Electrical',
        col4Clean: '18 units',
      },
      {
        idx: 4,
        col1: 'fan-1200',
        col1Dirty: true,
        col2: 'CEILING FAN 1200MM',
        col2Dirty: true,
        col3: 'appliances',
        col3Dirty: true,
        col4: '10',
        col1Clean: 'FAN-1200',
        col2Clean: 'Ceiling Fan 1200mm',
        col3Clean: 'Fans & Appliances',
        col4Clean: '10 units',
      },
    ],
  },
};

const STEP_META: { step: WizardStep; label: string }[] = [
  { step: 1, label: 'Upload Files' },
  { step: 2, label: 'Preview & Clean' },
  { step: 3, label: 'Confirm & Process' },
  { step: 4, label: 'Complete' },
];

function inferRole(fileName: string, index: number): UploadedFileEntry['role'] {
  const lower = fileName.toLowerCase();
  if (lower.includes('sale') || lower.includes('order')) return 'Sales File';
  if (lower.includes('purch') || lower.includes('po') || lower.includes('vendor')) return 'Purchase File';
  if (lower.includes('stock') || lower.includes('inv') || lower.includes('sku') || lower.includes('tally')) {
    return 'Inventory File';
  }
  const order: UploadedFileEntry['role'][] = ['Sales File', 'Purchase File', 'Inventory File'];
  return order[index % order.length];
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = Math.round(bytes / 1024);
  if (kb < 1024) return `${kb} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const UploadDataPage: React.FC = () => {
  const { navigate, company, skus, isDemoCleared, importCsvText, restoreDemoData, showToast, toastMessage } =
    useCompass();

  const [currentStep, setCurrentStep] = useState<WizardStep>(1);
  const [files, setFiles] = useState<UploadedFileEntry[]>([]);
  const [demoLoaded, setDemoLoaded] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [previewTab, setPreviewTab] = useState<PreviewTab>('sales');
  const [importedCustomCount, setImportedCustomCount] = useState<number | null>(null);
  const [isProcessingData, setIsProcessingData] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeFiles = files.length > 0 ? files : DEMO_FILES;

  const processSelectedFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploadError(null);

    const incoming = Array.from(fileList);
    const invalid = incoming.find((f) => !/\.(csv|xlsx|xls)$/i.test(f.name));
    if (invalid) {
      setUploadError(`"${invalid.name}" is not supported. Please upload Excel (.xlsx, .xls) or CSV (.csv) files.`);
      return;
    }

    const oversized = incoming.find((f) => f.size > 10 * 1024 * 1024);
    if (oversized) {
      setUploadError(`"${oversized.name}" exceeds the 10 MB per-file limit.`);
      return;
    }

    Promise.all(
      incoming.map(
        (file, idx) =>
          new Promise<UploadedFileEntry>((resolve) => {
            const role = inferRole(file.name, idx);
            const sizeLabel = formatFileSize(file.size);
            if (/\.csv$/i.test(file.name)) {
              const reader = new FileReader();
              reader.onload = () => {
                const text = String(reader.result || '');
                const dataRows = Math.max(
                  1,
                  text
                    .split(/\r?\n/)
                    .map((l) => l.trim())
                    .filter(Boolean).length - 1,
                );
                resolve({
                  id: `upload-${Date.now()}-${idx}`,
                  name: file.name,
                  role,
                  rowsLabel: `${dataRows.toLocaleString('en-IN')} rows`,
                  validatedLabel: `${dataRows.toLocaleString('en-IN')} clean records validated`,
                  sizeLabel,
                  rawText: text,
                });
              };
              reader.onerror = () => {
                resolve({
                  id: `upload-${Date.now()}-${idx}`,
                  name: file.name,
                  role,
                  rowsLabel: 'Parsed CSV',
                  validatedLabel: 'Records validated',
                  sizeLabel,
                });
              };
              reader.readAsText(file);
            } else {
              resolve({
                id: `upload-${Date.now()}-${idx}`,
                name: file.name,
                role,
                rowsLabel: 'Excel sheet',
                validatedLabel: 'Worksheet records validated',
                sizeLabel,
              });
            }
          }),
      ),
    ).then((entries) => {
      setFiles(entries);
      setDemoLoaded(false);
    });
  };

  const handleLoadDemo = () => {
    setUploadError(null);
    setFiles(DEMO_FILES);
    setDemoLoaded(true);
  };

  const handleDownloadTemplate = () => {
    const blob = new Blob([SAMPLE_TALLY_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'compass_tally_template.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast('Downloaded compass_tally_template.csv');
  };

  const commitProcessedData = () => {
    const csvWithText = files.find((f) => f.rawText && f.rawText.trim().length > 0);
    if (csvWithText && csvWithText.rawText) {
      const res = importCsvText(csvWithText.name, csvWithText.rawText);
      if (!res.error && res.count > 0) {
        setImportedCustomCount(res.count);
        showToast(`Imported ${res.count} SKUs from ${csvWithText.name} and updated forecasts.`);
        return;
      }
    }

    if (isDemoCleared) {
      restoreDemoData({ skipLoader: true });
    } else {
      showToast(`Forecast & priorities refreshed for ${company.name}.`);
    }
    setImportedCustomCount(null);
  };

  const handleProcessingComplete = useCallback(() => {
    setIsProcessingData(false);
    setCurrentStep(4);
  }, []);

  const handleNext = () => {
    if (currentStep === 1) {
      if (files.length === 0) {
        setFiles(DEMO_FILES);
        setDemoLoaded(true);
      }
      setCurrentStep(2);
      return;
    }
    if (currentStep === 2) {
      setCurrentStep(3);
      return;
    }
    if (currentStep === 3) {
      commitProcessedData();
      setIsProcessingData(true);
      return;
    }
    navigate('home');
  };

  const handleBack = () => {
    if (currentStep > 1) {
      setCurrentStep((prev) => (prev - 1) as WizardStep);
    }
  };

  const backLabel =
    currentStep === 2
      ? 'Back to Files'
      : currentStep === 3
        ? 'Back to Preview'
        : currentStep === 4
          ? 'Back to Confirm'
          : 'Back';

  const nextLabel =
    currentStep === 1
      ? 'Next: Preview & Clean'
      : currentStep === 2
        ? 'Proceed to Process Data'
        : currentStep === 3
          ? 'Confirm & Run Forecast'
          : "Go to Today's Priorities";

  const previewData = PREVIEW_DATASETS[previewTab];

  const completionStats = useMemo(() => {
    const atRiskCount = skus.filter(
      (s) => s.status === 'out_of_stock' || s.status === 'low_stock' || s.status === 'cost_hike',
    ).length;
    const totalReorderValue = skus.reduce((sum, s) => sum + (s.estOrderValue || 0), 0);

    if (importedCustomCount !== null) {
      return {
        skuCount: skus.length || importedCustomCount,
        salesRows: `${(importedCustomCount * 95).toLocaleString('en-IN')}`,
        purchaseRows: `${(importedCustomCount * 64).toLocaleString('en-IN')}`,
        atRisk: atRiskCount,
        reorderValue: formatINR(totalReorderValue),
      };
    }

    return {
      skuCount: skus.length || 12,
      salesRows: '1,300',
      purchaseRows: '980',
      atRisk: atRiskCount || 8,
      reorderValue: totalReorderValue > 0 ? formatINR(totalReorderValue) : '₹ 3,39,950',
    };
  }, [importedCustomCount, skus]);

  return (
    <div className="min-h-screen bg-rail text-ink font-body antialiased flex flex-col items-center justify-center px-4 py-8 lg:px-8">
      <main className="animate-page-enter w-full max-w-[1040px] bg-surface border border-line rounded-lg shadow-[0_14px_38px_-18px_rgba(20,20,23,0.16)] flex flex-col overflow-hidden">
        {/* Header */}
        <header className="px-6 py-5 border-b border-line flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-md bg-ink text-surface flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                upload_file
              </span>
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-section-title text-ink">Upload Your Data</h1>
              <p className="font-body text-body-sm text-ink-muted">
                Upload your sales, purchase, or inventory data to generate forecasts and reorder recommendations.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => navigate('home')}
            aria-label="Close and return to Home"
            title="Close"
            className="inline-flex items-center justify-center w-8 h-8 rounded-md border border-transparent hover:border-line hover:bg-surface-muted text-ink-muted hover:text-ink transition-colors shrink-0 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              close
            </span>
          </button>
        </header>

        {/* Interactive 4-Step Progress Bar */}
        <nav aria-label="Upload steps" className="px-6 py-4 bg-surface-muted border-b border-line">
          <ol className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {STEP_META.map(({ step, label }) => {
              const isActive = step === currentStep;
              const isCompleted = step < currentStep;
              return (
                <li key={step}>
                  <button
                    type="button"
                    onClick={() => {
                      if (step > 1 && files.length === 0) {
                        setFiles(DEMO_FILES);
                        setDemoLoaded(true);
                      }
                      if (step === 4 && currentStep < 4) {
                        commitProcessedData();
                        setIsProcessingData(true);
                        return;
                      }
                      setCurrentStep(step);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md border text-left transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-surface border-line'
                        : 'border-transparent hover:bg-surface'
                    }`}
                  >
                    <span
                      className={`w-6 h-6 rounded-full font-mono text-mono-sm flex items-center justify-center shrink-0 ${
                        isActive
                          ? 'bg-ink text-surface'
                          : isCompleted
                            ? 'bg-accent text-surface'
                            : 'bg-rail text-ink-muted'
                      }`}
                    >
                      {isCompleted ? '✓' : step}
                    </span>
                    <span
                      className={`font-label text-label-md truncate ${
                        isActive || isCompleted ? 'text-ink' : 'text-ink-muted'
                      }`}
                    >
                      {label}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        {/* STEP 1: Upload Files */}
        {currentStep === 1 && (
          <section key="step-1" className="animate-step-in p-6 flex flex-col gap-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
              {/* Dropzone */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  processSelectedFiles(e.dataTransfer.files);
                }}
                className={`lg:col-span-7 border-2 border-dashed rounded-lg bg-surface-muted p-8 flex flex-col items-center justify-center text-center gap-3 cursor-pointer transition-colors ${
                  isDragging
                    ? 'border-accent bg-accent-soft/40'
                    : 'border-line-strong hover:border-ink'
                }`}
              >
                <div className="animate-float-soft w-12 h-12 rounded-full bg-surface border border-line text-accent flex items-center justify-center">
                  <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                    cloud_upload
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  <div className="font-display text-section-title text-ink">
                    Drag and drop your files here
                  </div>
                  <div className="font-label text-label-md text-accent">or click to browse</div>
                </div>
                <p className="font-body text-label-sm text-ink-muted">
                  Supported formats: Excel (.xlsx, .xls) and CSV (.csv)
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".csv,.xlsx,.xls"
                  onChange={(e) => {
                    processSelectedFiles(e.target.files);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </div>

              {/* File Requirements */}
              <aside className="lg:col-span-5 border border-line rounded-lg bg-surface p-5 flex flex-col justify-between gap-4">
                <div className="flex flex-col gap-3">
                  <div className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-[18px] text-accent" aria-hidden="true">
                      description
                    </span>
                    <h2 className="font-display text-label-md text-ink font-semibold">
                      File Requirements
                    </h2>
                  </div>
                  <ul className="flex flex-col gap-2 font-body text-body-sm text-ink-muted">
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-accent mt-1.5 shrink-0" />
                      <span>Excel or CSV files only</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-accent mt-1.5 shrink-0" />
                      <span>Maximum file size: 10 MB per file</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-accent mt-1.5 shrink-0" />
                      <span>You can upload multiple files together</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-accent mt-1.5 shrink-0" />
                      <span>Recommended: Separate files for Sales, Purchase, and Inventory</span>
                    </li>
                  </ul>
                </div>

                <div className="flex items-center justify-between gap-3 pt-3 border-t border-line">
                  <button
                    type="button"
                    onClick={handleDownloadTemplate}
                    className="inline-flex items-center gap-1.5 font-label text-label-sm text-accent hover:underline cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                      download
                    </span>
                    <span>Download CSV Template</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleLoadDemo}
                    className={`inline-flex items-center justify-center px-3 py-1.5 rounded-md border font-label text-label-sm transition-colors cursor-pointer ${
                      demoLoaded
                        ? 'border-accent/30 bg-accent-soft text-accent'
                        : 'border-line bg-surface hover:bg-surface-muted text-ink'
                    }`}
                  >
                    <span>{demoLoaded ? 'Demo Files Loaded ✓' : 'Load Demo Files'}</span>
                  </button>
                </div>
              </aside>
            </div>

            {uploadError && (
              <div className="border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 flex items-center gap-2 font-body text-body-sm text-danger">
                <span className="material-symbols-outlined text-[17px] shrink-0" aria-hidden="true">
                  error
                </span>
                <span>{uploadError}</span>
              </div>
            )}

            {/* Uploaded Files Status Bar */}
            <div className="border border-line rounded-lg bg-surface-muted px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              {files.length === 0 ? (
                <span className="font-body text-body-sm text-ink-muted">
                  No files added yet. Drop your Tally/CSV exports above or click{' '}
                  <strong className="font-medium text-ink">Load Demo Files</strong> to preview cleaning.
                </span>
              ) : (
                <div className="w-full grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {files.map((file) => (
                    <div
                      key={file.id}
                      className="bg-surface border border-line rounded-md px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-mono-sm text-ink truncate">{file.name}</div>
                        <div className="font-body text-label-sm text-ink-muted">
                          {file.rowsLabel} · {file.sizeLabel}
                        </div>
                      </div>
                      <span
                        className="material-symbols-outlined text-[16px] text-ok shrink-0"
                        aria-hidden="true"
                      >
                        check_circle
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* STEP 2: Preview & Clean */}
        {currentStep === 2 && (
          <section key="step-2" className="animate-step-in p-6 flex flex-col gap-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-section-title text-ink">Data Preview &amp; Cleaning</h2>
                <p className="font-body text-body-sm text-ink-muted">
                  Review your data before and after cleaning. Common formatting, duplicate, and naming issues are fixed automatically.
                </p>
              </div>
              <div className="inline-flex items-center rounded-md bg-rail/80 p-0.5 border border-line shrink-0">
                {(
                  [
                    { id: 'sales', label: 'Sales Data' },
                    { id: 'purchase', label: 'Purchase Data' },
                    { id: 'inventory', label: 'Inventory Data' },
                  ] as const
                ).map((tab) => {
                  const active = previewTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPreviewTab(tab.id)}
                      className={`px-3 py-1.5 rounded-sm font-label text-label-sm border transition-all cursor-pointer ${
                        active
                          ? 'bg-surface text-ink border-line shadow-[0_1px_2px_rgba(20,20,23,0.06)] font-semibold'
                          : 'text-ink-muted hover:text-ink border-transparent'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Side-by-Side Before vs After Tables */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
              {/* Before Cleaning */}
              <div className="border border-line rounded-lg bg-surface flex flex-col overflow-hidden">
                <div className="px-4 py-3 bg-surface-muted border-b border-line flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-danger shrink-0" />
                    <span className="font-label text-label-md text-ink">Before Cleaning (Raw Data)</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-sm bg-surface border border-line font-mono text-mono-sm text-ink-muted tabular-nums">
                    {previewData.beforeCount}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="border-b border-line bg-surface-muted">
                      <tr className="font-label text-label-sm text-ink-muted">
                        <th className="px-3 py-2">#</th>
                        <th className="px-3 py-2">{previewData.headers[0]}</th>
                        <th className="px-3 py-2">{previewData.headers[1]}</th>
                        <th className="px-3 py-2">{previewData.headers[2]}</th>
                        <th className="px-3 py-2 text-right">{previewData.headers[3]}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line font-body text-label-sm">
                      {previewData.rows.map((row) => (
                        <tr key={`before-${row.idx}`}>
                          <td className="px-3 py-2 font-mono text-ink-muted">{row.idx}</td>
                          <td className="px-3 py-2 font-mono">
                            {row.col1Dirty ? (
                              <span className="px-1.5 py-0.5 rounded-sm bg-danger-soft text-danger font-mono">
                                {row.col1}
                              </span>
                            ) : (
                              <span className="text-ink">{row.col1}</span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            {row.col2Dirty ? (
                              <span className="px-1.5 py-0.5 rounded-sm bg-danger-soft text-danger">
                                {row.col2}
                              </span>
                            ) : (
                              <span className="text-ink">{row.col2}</span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            {row.col3Dirty ? (
                              <span className="px-1.5 py-0.5 rounded-sm bg-danger-soft text-danger">
                                {row.col3}
                              </span>
                            ) : (
                              <span className="text-ink-muted">{row.col3}</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-ink">
                            {row.col4}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* After Cleaning */}
              <div className="border border-line rounded-lg bg-surface flex flex-col overflow-hidden">
                <div className="px-4 py-3 bg-surface-muted border-b border-line flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-ok shrink-0" />
                    <span className="font-label text-label-md text-ink">After Cleaning (Processed Data)</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-sm bg-accent-soft text-accent font-mono text-mono-sm tabular-nums">
                    {previewData.afterCount}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="border-b border-line bg-surface-muted">
                      <tr className="font-label text-label-sm text-ink-muted">
                        <th className="px-3 py-2">#</th>
                        <th className="px-3 py-2">{previewData.headers[0]}</th>
                        <th className="px-3 py-2">{previewData.headers[1]}</th>
                        <th className="px-3 py-2">{previewData.headers[2]}</th>
                        <th className="px-3 py-2 text-right">{previewData.headers[3]}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line font-body text-label-sm">
                      {previewData.rows.map((row) => (
                        <tr key={`after-${row.idx}`}>
                          <td className="px-3 py-2 font-mono text-ink-muted">{row.idx}</td>
                          <td className="px-3 py-2 font-mono text-ink">{row.col1Clean}</td>
                          <td className="px-3 py-2 text-ink font-medium">{row.col2Clean}</td>
                          <td className="px-3 py-2 text-ink-muted">{row.col3Clean}</td>
                          <td className="px-3 py-2 text-right font-mono text-accent font-semibold tabular-nums">
                            {row.col4Clean}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Cleaning Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {[
                { count: '120', label: 'Duplicate rows removed' },
                { count: '35', label: 'Missing values filled' },
                { count: '28', label: 'Date formats corrected' },
                { count: '14', label: 'Product names standardized' },
                { count: '9', label: 'Categories standardized' },
              ].map((stat) => (
                <div key={stat.label} className="border border-line rounded-lg bg-surface-muted p-3.5">
                  <div className="font-mono text-section-title text-ink font-semibold tabular-nums">
                    {stat.count}
                  </div>
                  <div className="font-body text-label-sm text-ink-muted">{stat.label}</div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* STEP 3: Confirm & Process */}
        {currentStep === 3 && (
          <section key="step-3" className="animate-step-in p-6 flex flex-col gap-5">
            <div>
              <h2 className="font-display text-section-title text-ink">
                Confirm Schema Mapping &amp; DSS Processing
              </h2>
              <p className="font-body text-body-sm text-ink-muted">
                Verify the columns Compass will use to recalculate safety stock, reorder points, and 30-day demand forecasts.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
              {activeFiles.slice(0, 3).map((file) => (
                <div
                  key={file.id}
                  className="border border-line rounded-lg bg-surface p-4 flex flex-col justify-between gap-3 h-full"
                >
                  <div>
                    <div className="font-mono text-mono-sm text-accent uppercase">{file.role}</div>
                    <div className="font-display text-label-md text-ink font-semibold mt-1 truncate">
                      {file.name}
                    </div>
                    <div className="font-body text-body-sm text-ink-muted mt-0.5">
                      {file.validatedLabel}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 font-label text-label-sm text-ok pt-2 border-t border-line">
                    <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                      check_circle
                    </span>
                    <span>Schema matched (100%)</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="border border-line rounded-lg bg-surface-muted p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="material-symbols-outlined text-[18px] text-accent" aria-hidden="true">
                  auto_awesome
                </span>
                <span className="font-label text-label-md text-ink">ML Forecasting &amp; DSS Pipeline</span>
                <span className="font-body text-body-sm text-ink-muted">
                  Your cleaned records will pass through 4 automated stages.
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                {[
                  '1. Deduplicate & Clean',
                  '2. Outlier Smoothing',
                  '3. ML Demand Forecast',
                  '4. Risk & EOQ Scoring',
                ].map((stage) => (
                  <div
                    key={stage}
                    className="bg-surface border border-line rounded-md px-3 py-2 flex items-center gap-2 font-label text-label-sm text-ink"
                  >
                    <span className="material-symbols-outlined text-[15px] text-ok shrink-0" aria-hidden="true">
                      check_circle
                    </span>
                    <span>{stage}</span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* STEP 4: Complete */}
        {currentStep === 4 && (
          <section key="step-4" className="animate-step-in p-8 flex flex-col items-center text-center gap-5">
            <div className="animate-check-pop w-12 h-12 rounded-full bg-accent-soft text-accent flex items-center justify-center">
              <span className="material-symbols-outlined text-[26px]" aria-hidden="true">
                check_circle
              </span>
            </div>
            <div className="max-w-[480px] flex flex-col gap-1.5">
              <h2 className="font-display text-page-title text-ink">Forecast &amp; Priorities Updated</h2>
              <p className="font-body text-body-md text-ink-muted text-pretty">
                Oct 2026 records for {company.name} have been cleaned, mapped, and scored across all{' '}
                {completionStats.skuCount} active SKUs.
              </p>
            </div>

            <div className="w-full max-w-[640px] grid grid-cols-2 sm:grid-cols-4 gap-3 text-left">
              <div className="border border-line rounded-lg bg-surface-muted p-3.5">
                <div className="font-mono text-section-title text-ink font-semibold tabular-nums">
                  {completionStats.salesRows}
                </div>
                <div className="font-body text-label-sm text-ink-muted">Clean sales rows</div>
              </div>
              <div className="border border-line rounded-lg bg-surface-muted p-3.5">
                <div className="font-mono text-section-title text-ink font-semibold tabular-nums">
                  {completionStats.purchaseRows}
                </div>
                <div className="font-body text-label-sm text-ink-muted">Purchase rows</div>
              </div>
              <div className="border border-line rounded-lg bg-surface-muted p-3.5">
                <div className="font-mono text-section-title text-danger font-semibold tabular-nums">
                  {completionStats.atRisk}
                </div>
                <div className="font-body text-label-sm text-ink-muted">At-risk SKUs flagged</div>
              </div>
              <div className="border border-line rounded-lg bg-surface-muted p-3.5">
                <div className="font-mono text-section-title text-accent font-semibold tabular-nums">
                  {completionStats.reorderValue}
                </div>
                <div className="font-body text-label-sm text-ink-muted">Suggested reorders</div>
              </div>
            </div>
          </section>
        )}

        {/* Footer Actions */}
        <footer className="px-6 py-4 border-t border-line bg-surface-muted flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => navigate('home')}
            className="btn-tactile inline-flex items-center justify-center px-4 py-2 rounded-md border border-line bg-surface hover:bg-canvas font-label text-label-md text-ink cursor-pointer"
          >
            <span>Cancel</span>
          </button>

          <div className="flex items-center gap-2.5">
            {currentStep > 1 && (
              <button
                type="button"
                onClick={handleBack}
                className="btn-tactile inline-flex items-center justify-center px-4 py-2 rounded-md border border-line bg-surface hover:bg-canvas font-label text-label-md text-ink cursor-pointer"
              >
                <span>{backLabel}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleNext}
              className="btn-tactile inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 cursor-pointer"
            >
              <span>{nextLabel}</span>
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                arrow_forward
              </span>
            </button>
          </div>
        </footer>
      </main>

      <ImportLoadingOverlay
        open={isProcessingData}
        fileName={
          activeFiles.length > 1
            ? `${activeFiles.length} ledger files · ${company.name}`
            : activeFiles[0]?.name || 'inventory_ledger.csv'
        }
        subtitle={`Cleaning records, smoothing outliers, and recalculating forecasts for ${company.name}.`}
        onComplete={handleProcessingComplete}
      />

      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="animate-toast-in fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-md bg-ink text-surface font-body text-body-sm shadow-md flex items-center gap-2 border border-line-strong"
        >
          <span className="material-symbols-outlined text-[16px] text-accent-soft" aria-hidden="true">
            check_circle
          </span>
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
};
