import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { runAnalyticsApi, runReorderAnalysisApi, runRiskAnalysisApi } from '../api/analytics';
import {
  type DatasetTypeSlug,
  type IngestionPreview,
  type ProcessBatchSummary,
  type UploadBatchItem,
  processBatchApi,
  uploadDatasetApi,
} from '../api/ingestion';
import { getStoredTokens } from '../api/client';
import { ImportLoadingOverlay } from '../components/ImportLoadingOverlay';
import { useCompass } from '../context/CompassContext';
import { SAMPLE_TALLY_CSV, formatINR } from '../data/compassDemoData';

type WizardStep = 1 | 2 | 3 | 4;
type PreviewTab = 'sales' | 'purchase' | 'inventory';

interface UploadedFileEntry {
  id: string;
  name: string;
  role: 'Sales File' | 'Purchase File' | 'Inventory File';
  datasetType: DatasetTypeSlug;
  rowsLabel: string;
  validatedLabel: string;
  sizeLabel: string;
  rawText?: string;
  rawFile?: File;
  batch?: UploadBatchItem;
  preview?: IngestionPreview;
  error?: string;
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
    datasetType: 'sales',
    rowsLabel: '1,420 rows',
    validatedLabel: '1,300 clean records validated',
    sizeLabel: '184 KB',
  },
  {
    id: 'demo-purchase',
    name: 'purchase_oct2026.csv',
    role: 'Purchase File',
    datasetType: 'purchase',
    rowsLabel: '980 rows',
    validatedLabel: '980 records validated',
    sizeLabel: '128 KB',
  },
  {
    id: 'demo-stock',
    name: 'stock_oct2026.csv',
    role: 'Inventory File',
    datasetType: 'stock',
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

function inferRole(fileName: string, index: number): {
  role: UploadedFileEntry['role'];
  datasetType: DatasetTypeSlug;
} {
  const lower = fileName.toLowerCase();
  if (lower.includes('sale') || lower.includes('saale') || lower.includes('order')) {
    return { role: 'Sales File', datasetType: 'sales' };
  }
  if (
    lower.includes('purch') ||
    lower.includes('po') ||
    lower.includes('vendor') ||
    lower.includes('supplier')
  ) {
    return { role: 'Purchase File', datasetType: 'purchase' };
  }
  if (lower.includes('stock') || lower.includes('inv') || lower.includes('sku') || lower.includes('tally')) {
    return { role: 'Inventory File', datasetType: 'stock' };
  }
  const order: Array<{ role: UploadedFileEntry['role']; datasetType: DatasetTypeSlug }> = [
    { role: 'Sales File', datasetType: 'sales' },
    { role: 'Purchase File', datasetType: 'purchase' },
    { role: 'Inventory File', datasetType: 'stock' },
  ];
  return order[index % order.length];
}

function roleFromDatasetType(datasetType: DatasetTypeSlug): UploadedFileEntry['role'] {
  if (datasetType === 'sales') return 'Sales File';
  if (datasetType === 'purchase') return 'Purchase File';
  return 'Inventory File';
}

function tabToDatasetType(tab: PreviewTab): DatasetTypeSlug {
  return tab === 'inventory' ? 'stock' : tab;
}

function datasetTypeToTab(dt: DatasetTypeSlug): PreviewTab {
  return dt === 'stock' ? 'inventory' : dt;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = Math.round(bytes / 1024);
  if (kb < 1024) return `${kb} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const CLEANED_COLUMN_LABELS: Record<string, string> = {
  sale_date: 'Sale Date',
  customer_name: 'Customer',
  purchase_date: 'Purchase Date',
  supplier_name: 'Supplier',
  stock_date: 'Stock Date',
  product_code: 'Product Code',
  product_name: 'Product Name',
  category: 'Category',
  unit: 'Unit',
  voucher_type: 'Voucher Type',
  voucher_number: 'Voucher / Invoice No.',
  voucher_ref_no: 'Ref. No.',
  supplier_invoice_date: 'Invoice Date',
  gstin_uin: 'GSTIN/UIN',
  quantity: 'Quantity',
  selling_rate: 'Selling Rate',
  sales_value: 'Sales Value',
  purchase_rate: 'Purchase Rate',
  purchase_value: 'Purchase Value',
  gross_total: 'Gross Total',
  sgst: 'SGST',
  cgst: 'CGST',
  igst: 'IGST',
  inwards_quantity: 'Inwards Qty',
  inwards_value: 'Inwards Value',
  outwards_quantity: 'Outwards Qty',
  outwards_value: 'Outwards Value',
  available_quantity: 'Closing Qty',
  unit_rate: 'Rate',
  stock_value: 'Closing Value',
};

function formatCleanedColumnLabel(col: string): string {
  return CLEANED_COLUMN_LABELS[col] || col;
}

export const UploadDataPage: React.FC = () => {
  const {
    navigate,
    company,
    skus,
    isDemoCleared,
    uploadBatches,
    refreshUploadBatches,
    recordBatchImported,
    importCsvText,
    restoreDemoData,
    showToast,
    toastMessage,
  } = useCompass();

  const [currentStep, setCurrentStep] = useState<WizardStep>(1);
  const [files, setFiles] = useState<UploadedFileEntry[]>([]);
  const [demoLoaded, setDemoLoaded] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [previewTab, setPreviewTab] = useState<PreviewTab>('sales');
  const [importedCustomCount, setImportedCustomCount] = useState<number | null>(null);
  const [isProcessingData, setIsProcessingData] = useState(false);
  const [processedSummaries, setProcessedSummaries] = useState<ProcessBatchSummary[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void refreshUploadBatches();
  }, [refreshUploadBatches]);

  const activeFiles = files.length > 0 ? files : DEMO_FILES;
  const hasRealBackendFiles = useMemo(() => files.some((f) => Boolean(f.rawFile || f.batch)), [files]);

  const processSelectedFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploadError(null);
    setProcessedSummaries([]);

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

    const existingRealCount = files.filter((f) => Boolean(f.rawFile || f.batch)).length;

    Promise.all(
      incoming.map(
        (file, idx) =>
          new Promise<UploadedFileEntry>((resolve) => {
            const { role, datasetType } = inferRole(file.name, existingRealCount + idx);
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
                  id: `upload-${Date.now()}-${existingRealCount + idx}`,
                  name: file.name,
                  role,
                  datasetType,
                  rowsLabel: `${dataRows.toLocaleString('en-IN')} rows`,
                  validatedLabel: 'Ready for backend parsing & cleaning',
                  sizeLabel,
                  rawText: text,
                  rawFile: file,
                });
              };
              reader.onerror = () => {
                resolve({
                  id: `upload-${Date.now()}-${existingRealCount + idx}`,
                  name: file.name,
                  role,
                  datasetType,
                  rowsLabel: 'CSV file',
                  validatedLabel: 'Ready for backend parsing & cleaning',
                  sizeLabel,
                  rawFile: file,
                });
              };
              reader.readAsText(file);
            } else {
              resolve({
                id: `upload-${Date.now()}-${existingRealCount + idx}`,
                name: file.name,
                role,
                datasetType,
                rowsLabel: 'Excel sheet',
                validatedLabel: 'Ready for backend parsing & cleaning',
                sizeLabel,
                rawFile: file,
              });
            }
          }),
      ),
    ).then((entries) => {
      setFiles((prev) => {
        const prevReal = prev.filter((f) => Boolean(f.rawFile || f.batch));
        const byKey = new Map<string, UploadedFileEntry>();
        for (const item of prevReal) {
          byKey.set(`${item.name}::${item.sizeLabel}`, item);
        }
        for (const item of entries) {
          byKey.set(`${item.name}::${item.sizeLabel}`, item);
        }
        return Array.from(byKey.values());
      });
      setDemoLoaded(false);
    });
  };

  const handleRemoveFile = (entryId: string) => {
    setFiles((prev) => prev.filter((f) => f.id !== entryId));
    setUploadError(null);
  };

  const handleFileDatasetTypeChange = (entryId: string, nextType: DatasetTypeSlug) => {
    setFiles((prev) =>
      prev.map((f) =>
        f.id === entryId
          ? {
              ...f,
              datasetType: nextType,
              role: roleFromDatasetType(nextType),
              batch: undefined,
              preview: undefined,
              error: undefined,
            }
          : f,
      ),
    );
    setUploadError(null);
  };

  const handleLoadDemo = () => {
    setUploadError(null);
    setProcessedSummaries([]);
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

  const uploadQueuedFilesToBackend = async (): Promise<boolean> => {
    if (!hasRealBackendFiles) return false;
    if (!getStoredTokens()) {
      setUploadError('Please sign in to upload and process files.');
      return false;
    }

    setUploadError(null);
    setIsUploading(true);
    try {
      const updatedEntries: UploadedFileEntry[] = [];
      const errors: string[] = [];

      for (const entry of files) {
        if (entry.batch && entry.preview && !entry.error) {
          updatedEntries.push(entry);
          continue;
        }
        if (!entry.rawFile) {
          updatedEntries.push(entry);
          continue;
        }
        try {
          const res = await uploadDatasetApi(entry.rawFile, entry.datasetType);
          const st = res.preview.stats;
          updatedEntries.push({
            ...entry,
            batch: res.batch,
            preview: res.preview,
            error: undefined,
            rowsLabel: `${st.original_row_count.toLocaleString('en-IN')} rows`,
            validatedLabel: `${st.valid_row_count.toLocaleString('en-IN')} valid · ${st.invalid_row_count} invalid · ${st.duplicate_count} dup`,
          });
        } catch (fileErr) {
          const msg =
            fileErr instanceof Error
              ? fileErr.message
              : `Unable to parse and clean "${entry.name}".`;
          errors.push(`${entry.name}: ${msg}`);
          updatedEntries.push({
            ...entry,
            batch: undefined,
            preview: undefined,
            error: msg,
          });
        }
      }

      setFiles(updatedEntries);

      const firstSuccess = updatedEntries.find((u) => Boolean(u.preview));
      if (firstSuccess) {
        setPreviewTab(datasetTypeToTab(firstSuccess.datasetType));
      }

      if (errors.length > 0) {
        setUploadError(errors.join(' | '));
        await refreshUploadBatches();
        return false;
      }

      await refreshUploadBatches();
      return updatedEntries.some((u) => Boolean(u.preview));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to parse and clean the uploaded file.');
      return false;
    } finally {
      setIsUploading(false);
    }
  };

  const commitBackendBatches = async () => {
    const pendingBatches = files.filter((f) => f.batch && f.batch.status !== 'PROCESSED');
    if (pendingBatches.length === 0) {
      // Check if already processed in this session
      const alreadyDone = files.some((f) => f.batch?.status === 'PROCESSED');
      if (alreadyDone) {
        setIsProcessingData(false);
        setCurrentStep(4);
        return;
      }
      // Demo fallback
      commitDemoFallback();
      return;
    }

    setUploadError(null);
    try {
      const summaries: ProcessBatchSummary[] = [];
      for (const entry of pendingBatches) {
        if (!entry.batch) continue;
        const res = await processBatchApi(entry.batch.batch_id);
        summaries.push(res.summary);
        setFiles((prev) =>
          prev.map((item) =>
            item.id === entry.id && res.batch ? { ...item, batch: res.batch } : item,
          ),
        );
      }

      setProcessedSummaries(summaries);
      const totalInserted = summaries.reduce((acc, s) => acc + s.inserted_rows, 0);
      const firstFile = summaries[0]?.file_name || 'upload';
      recordBatchImported(
        `${firstFile.slice(0, 14)} · Just now`,
        `Processed ${summaries.length} batch(es): ${totalInserted.toLocaleString('en-IN')} clean records saved to Neon`,
      );
      await refreshUploadBatches();

      // Trigger Phase 5 analytics & 5-model forecasting using this session's batches
      const salesBatchId = files.find((f) => f.datasetType === 'sales' && f.batch)?.batch?.batch_id;
      const purchaseBatchId = files.find((f) => f.datasetType === 'purchase' && f.batch)?.batch?.batch_id;
      const stockBatchId = files.find((f) => f.datasetType === 'stock' && f.batch)?.batch?.batch_id;
      let forecastNote = '';
      try {
        const analysisRes = await runAnalyticsApi({
          ...(salesBatchId ? { sales_batch_id: salesBatchId } : {}),
          ...(purchaseBatchId ? { purchase_batch_id: purchaseBatchId } : {}),
          ...(stockBatchId ? { stock_batch_id: stockBatchId } : {}),
        });
        if (analysisRes.has_analysis && analysisRes.forecasting_overview) {
          forecastNote = ` · ${analysisRes.forecasting_overview.products_forecasted} SKU forecasts computed.`;
          if (analysisRes.analysis_id) {
            try {
              const riskRes = await runRiskAnalysisApi({ analysis_id: analysisRes.analysis_id });
              if (riskRes.has_risk_analysis && riskRes.summary) {
                forecastNote += ` ${riskRes.summary.critical_stockout_products} critical risks detected.`;
              }
              try {
                const reoRes = await runReorderAnalysisApi({ analysis_id: analysisRes.analysis_id });
                if (reoRes.has_reorder_analysis && reoRes.summary) {
                  forecastNote += ` ${reoRes.summary.products_requiring_reorder} SKUs need reorder.`;
                }
              } catch {
                // Phase 7 reorder recommendations can be recalculated cleanly from Recommendations page
              }
            } catch {
              // Phase 6 risk analysis can still be triggered cleanly from Home / Recommendations
            }
          }
        }
      } catch {
        forecastNote = ' · Analytics can be run from Home or Insights.';
      }

      showToast(`Saved ${totalInserted.toLocaleString('en-IN')} cleaned records to Neon PostgreSQL${forecastNote}`);
      setIsProcessingData(false);
      setCurrentStep(4);
    } catch (err) {
      setIsProcessingData(false);
      setUploadError(err instanceof Error ? err.message : 'Failed to process batch into Neon PostgreSQL.');
    }
  };

  const commitDemoFallback = () => {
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

  const handleNext = async () => {
    if (currentStep === 1) {
      if (files.length === 0 && !demoLoaded) {
        setUploadError(
          'Please upload at least one Sales, Purchase, or Stock file first (or click "Load Demo Files" to inspect sample data).',
        );
        return;
      }
      if (hasRealBackendFiles) {
        const ok = await uploadQueuedFilesToBackend();
        if (!ok) return;
      }
      setCurrentStep(2);
      return;
    }
    if (currentStep === 2) {
      if (!demoLoaded && !files.some((f) => Boolean(f.preview))) {
        setUploadError('No valid parsed preview is available yet. Please go back and upload valid files.');
        return;
      }
      setCurrentStep(3);
      return;
    }
    if (currentStep === 3) {
      if (hasRealBackendFiles) {
        setIsProcessingData(true);
        await commitBackendBatches();
        return;
      }
      commitDemoFallback();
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
      ? isUploading
        ? 'Parsing & Cleaning…'
        : 'Next: Preview & Clean'
      : currentStep === 2
        ? 'Proceed to Process Data'
        : currentStep === 3
          ? 'Confirm & Run Forecast'
          : "Go to Today's Priorities";

  const previewData = PREVIEW_DATASETS[previewTab];

  const activeRealEntry = useMemo(() => {
    if (!hasRealBackendFiles || demoLoaded) return null;
    const targetType = tabToDatasetType(previewTab);
    return files.find((f) => f.datasetType === targetType) || null;
  }, [demoLoaded, files, hasRealBackendFiles, previewTab]);

  const realStatsCards = useMemo(() => {
    const st = activeRealEntry?.preview?.stats;
    if (!st) return null;
    return [
      { count: st.original_row_count.toLocaleString('en-IN'), label: 'Original rows parsed' },
      { count: st.valid_row_count.toLocaleString('en-IN'), label: 'Valid rows ready' },
      { count: st.invalid_row_count.toLocaleString('en-IN'), label: 'Invalid rows excluded' },
      { count: st.duplicate_count.toLocaleString('en-IN'), label: 'Duplicate warnings' },
      { count: st.missing_value_count.toLocaleString('en-IN'), label: 'Missing values flagged' },
    ];
  }, [activeRealEntry]);

  const completionStats = useMemo(() => {
    if (processedSummaries.length > 0) {
      const salesCount = processedSummaries
        .filter((s) => s.dataset_type === 'Sales')
        .reduce((acc, s) => acc + s.inserted_rows, 0);
      const purchaseCount = processedSummaries
        .filter((s) => s.dataset_type === 'Purchase')
        .reduce((acc, s) => acc + s.inserted_rows, 0);
      const stockCount = processedSummaries
        .filter((s) => s.dataset_type === 'Stock')
        .reduce((acc, s) => acc + s.inserted_rows, 0);
      const totalInserted = salesCount + purchaseCount + stockCount;
      const totalProducts = processedSummaries.reduce((acc, s) => acc + s.products_created + s.products_matched, 0);
      const totalSkipped = processedSummaries.reduce((acc, s) => acc + s.skipped_invalid_rows, 0);

      return {
        isBackend: true,
        skuCount: totalProducts,
        salesRows: salesCount.toLocaleString('en-IN'),
        purchaseRows: purchaseCount.toLocaleString('en-IN'),
        stockRows: stockCount.toLocaleString('en-IN'),
        totalInserted: totalInserted.toLocaleString('en-IN'),
        atRisk: totalSkipped,
        reorderValue: `${totalProducts.toLocaleString('en-IN')} SKUs`,
      };
    }

    const atRiskCount = skus.filter(
      (s) => s.status === 'out_of_stock' || s.status === 'low_stock' || s.status === 'cost_hike',
    ).length;
    const totalReorderValue = skus.reduce((sum, s) => sum + (s.estOrderValue || 0), 0);

    if (importedCustomCount !== null) {
      return {
        isBackend: false,
        skuCount: skus.length || importedCustomCount,
        salesRows: `${(importedCustomCount * 95).toLocaleString('en-IN')}`,
        purchaseRows: `${(importedCustomCount * 64).toLocaleString('en-IN')}`,
        stockRows: '0',
        totalInserted: '0',
        atRisk: atRiskCount,
        reorderValue: formatINR(totalReorderValue),
      };
    }

    return {
      isBackend: false,
      skuCount: skus.length || 12,
      salesRows: '1,300',
      purchaseRows: '980',
      stockRows: '12',
      totalInserted: '2,292',
      atRisk: atRiskCount || 8,
      reorderValue: totalReorderValue > 0 ? formatINR(totalReorderValue) : '₹ 3,39,950',
    };
  }, [importedCustomCount, processedSummaries, skus]);

  return (
    <div className="min-h-screen bg-rail text-ink font-body antialiased flex flex-col items-center justify-center px-4 py-6 lg:px-6">
      <main
        className={`animate-page-enter w-full ${
          currentStep === 2 ? 'max-w-[1440px]' : 'max-w-[1040px]'
        } bg-surface border border-line rounded-lg shadow-[0_14px_38px_-18px_rgba(20,20,23,0.16)] flex flex-col overflow-hidden transition-[max-width] duration-200`}
      >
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
                      void (async () => {
                        if (step > 1 && files.length === 0 && !demoLoaded) {
                          setUploadError(
                            'Please upload at least one Sales, Purchase, or Stock file first (or click "Load Demo Files" to inspect sample data).',
                          );
                          return;
                        }
                        if (step >= 2 && hasRealBackendFiles && files.some((f) => f.rawFile && !f.batch)) {
                          const ok = await uploadQueuedFilesToBackend();
                          if (!ok) return;
                        }
                        if (step === 4 && currentStep < 4) {
                          if (hasRealBackendFiles) {
                            setIsProcessingData(true);
                            await commitBackendBatches();
                            return;
                          }
                          commitDemoFallback();
                          setIsProcessingData(true);
                          return;
                        }
                        setCurrentStep(step);
                      })();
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
                      className={`bg-surface border rounded-md px-3 py-2 flex items-center justify-between gap-2 ${
                        file.error ? 'border-danger/50' : 'border-line'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-mono text-mono-sm text-ink truncate">{file.name}</div>
                        <div className="font-body text-label-sm text-ink-muted">
                          {file.rowsLabel} · {file.sizeLabel}
                          {file.batch ? ` · Batch #${file.batch.batch_id}` : ''}
                        </div>
                        {file.error && (
                          <div className="mt-1 font-body text-[11px] text-danger line-clamp-2">{file.error}</div>
                        )}
                        {file.rawFile && (
                          <select
                            aria-label={`Dataset type for ${file.name}`}
                            value={file.datasetType}
                            onChange={(e) =>
                              handleFileDatasetTypeChange(file.id, e.target.value as DatasetTypeSlug)
                            }
                            className="mt-1 px-2 py-0.5 rounded-sm border border-line bg-surface-muted font-label text-[11px] text-ink focus:outline-none focus:border-ink"
                          >
                            <option value="sales">Sales File</option>
                            <option value="purchase">Purchase File</option>
                            <option value="stock">Inventory / Stock File</option>
                          </select>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <span
                          className={`material-symbols-outlined text-[16px] ${
                            file.error ? 'text-danger' : 'text-ok'
                          }`}
                          aria-hidden="true"
                        >
                          {file.error ? 'error' : 'check_circle'}
                        </span>
                        {!demoLoaded && (
                          <button
                            type="button"
                            onClick={() => handleRemoveFile(file.id)}
                            aria-label={`Remove ${file.name}`}
                            title="Remove file"
                            className="w-6 h-6 rounded-sm inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-muted cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                              close
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {uploadBatches.length > 0 && (
              <div className="border border-line rounded-lg bg-surface px-4 py-3 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-label text-label-sm text-ink">Recent Upload History (Neon PostgreSQL)</span>
                  <span className="font-mono text-mono-sm text-ink-muted">{uploadBatches.length} batches</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {uploadBatches.slice(0, 4).map((b) => (
                    <span
                      key={b.batch_id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm bg-surface-muted border border-line font-mono text-[11px] text-ink-muted"
                    >
                      <span className="text-ink font-medium">{b.dataset_type}</span>
                      <span>·</span>
                      <span className="truncate max-w-[160px]">{b.file_name}</span>
                      <span>·</span>
                      <span className={b.status === 'PROCESSED' ? 'text-ok' : 'text-warn'}>
                        {b.status} ({b.row_count})
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}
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
            {activeRealEntry?.preview ? (
              <>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
                  {/* Before Cleaning (Real Raw Data) */}
                  <div className="border border-line rounded-lg bg-surface flex flex-col overflow-hidden">
                    <div className="px-4 py-3 bg-surface-muted border-b border-line flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-2 h-2 rounded-full bg-danger shrink-0" />
                        <span className="font-label text-label-md text-ink truncate">
                          Before Cleaning ({activeRealEntry.name})
                        </span>
                        {activeRealEntry.batch && (
                          <span className="px-2 py-0.5 rounded-sm bg-surface border border-line font-mono text-[11px] text-ink-muted shrink-0">
                            Batch #{activeRealEntry.batch.batch_id}
                          </span>
                        )}
                      </div>
                      <span className="px-2 py-0.5 rounded-sm bg-surface border border-line font-mono text-mono-sm text-ink-muted tabular-nums shrink-0">
                        {activeRealEntry.preview.stats.original_row_count.toLocaleString('en-IN')} rows ·{' '}
                        {activeRealEntry.preview.raw_preview.headers.length} cols
                      </span>
                    </div>
                    <div className="overflow-auto max-h-[460px]">
                      <table className="w-full text-left border-collapse">
                        <thead className="sticky top-0 z-10 border-b border-line bg-surface-muted">
                          <tr className="font-label text-label-sm text-ink-muted">
                            <th className="px-3 py-2 whitespace-nowrap bg-surface-muted">#</th>
                            {activeRealEntry.preview.raw_preview.headers.map((h) => (
                              <th key={h} className="px-3 py-2 whitespace-nowrap bg-surface-muted">
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line font-body text-label-sm">
                          {activeRealEntry.preview.raw_preview.rows.map((row, idx) => (
                            <tr key={`real-before-${idx}`} className="hover:bg-surface-muted/40">
                              <td className="px-3 py-2 font-mono text-ink-muted whitespace-nowrap">
                                {String(row._row ?? idx + 1)}
                              </td>
                              {activeRealEntry.preview!.raw_preview.headers.map((h) => (
                                <td key={h} className="px-3 py-2 font-mono text-ink whitespace-nowrap">
                                  {row[h] === null || row[h] === undefined || row[h] === '' ? (
                                    <span className="text-ink-muted/50" aria-label="blank cell">
                                      —
                                    </span>
                                  ) : (
                                    String(row[h])
                                  )}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="px-4 py-2 border-t border-line bg-surface-muted/60 font-body text-[11px] text-ink-muted flex items-center justify-between gap-2">
                      <span>Original uploaded file rows &amp; blank cells preserved</span>
                      <span className="font-mono">Showing {activeRealEntry.preview.raw_preview.rows.length} rows</span>
                    </div>
                  </div>

                  {/* After Cleaning (Real Processed Data) */}
                  <div className="border border-line rounded-lg bg-surface flex flex-col overflow-hidden">
                    <div className="px-4 py-3 bg-surface-muted border-b border-line flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-2 h-2 rounded-full bg-ok shrink-0" />
                        <span className="font-label text-label-md text-ink truncate">
                          After Cleaning ({activeRealEntry.preview.dataset_type})
                        </span>
                      </div>
                      <span className="px-2 py-0.5 rounded-sm bg-accent-soft text-accent font-mono text-mono-sm tabular-nums shrink-0">
                        {activeRealEntry.preview.stats.valid_row_count.toLocaleString('en-IN')} valid ·{' '}
                        {activeRealEntry.preview.cleaned_preview.headers.length} fields
                      </span>
                    </div>
                    <div className="overflow-auto max-h-[460px]">
                      <table className="w-full text-left border-collapse">
                        <thead className="sticky top-0 z-10 border-b border-line bg-surface-muted">
                          <tr className="font-label text-label-sm text-ink-muted">
                            <th className="px-3 py-2 whitespace-nowrap bg-surface-muted">#</th>
                            {activeRealEntry.preview.cleaned_preview.headers.map((h) => (
                              <th key={h} className="px-3 py-2 whitespace-nowrap bg-surface-muted">
                                {formatCleanedColumnLabel(h)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line font-body text-label-sm">
                          {activeRealEntry.preview.cleaned_preview.rows.map((row, idx) => (
                            <tr key={`real-after-${idx}`} className="hover:bg-surface-muted/40">
                              <td className="px-3 py-2 font-mono text-ink-muted whitespace-nowrap">
                                {String(row._row ?? idx + 1)}
                              </td>
                              {activeRealEntry.preview!.cleaned_preview.headers.map((h) => (
                                <td key={h} className="px-3 py-2 font-mono text-ink whitespace-nowrap">
                                  {row[h] === null || row[h] === undefined ? (
                                    <span className="text-ink-muted/50">—</span>
                                  ) : (
                                    String(row[h])
                                  )}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="px-4 py-2 border-t border-line bg-surface-muted/60 font-body text-[11px] text-ink-muted flex items-center justify-between gap-2">
                      <span>Standardized COMPASS records</span>
                      <span className="font-mono">
                        Showing {activeRealEntry.preview.cleaned_preview.rows.length} rows
                      </span>
                    </div>
                  </div>
                </div>

                {/* Real Cleaning Summary Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  {(realStatsCards || []).map((stat) => (
                    <div key={stat.label} className="border border-line rounded-lg bg-surface-muted p-3.5">
                      <div className="font-mono text-section-title text-ink font-semibold tabular-nums">
                        {stat.count}
                      </div>
                      <div className="font-body text-label-sm text-ink-muted">{stat.label}</div>
                    </div>
                  ))}
                </div>

                {/* Real Validation Warnings & Issues */}
                {activeRealEntry.preview.issues_preview.length > 0 && (
                  <div className="border border-line rounded-lg bg-surface p-4 flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-label text-label-md text-ink">
                        Validation Issues &amp; Warnings ({activeRealEntry.preview.warnings_count})
                      </span>
                      <span className="font-mono text-mono-sm text-ink-muted">
                        Dates normalized: {activeRealEntry.preview.stats.date_formats_corrected} · Names standardized:{' '}
                        {activeRealEntry.preview.stats.product_names_standardized}
                      </span>
                    </div>
                    <div className="max-h-56 overflow-y-auto divide-y divide-line border border-line rounded-md">
                      {activeRealEntry.preview.issues_preview.slice(0, 12).map((iss, idx) => (
                        <div key={`iss-${idx}`} className="px-3 py-2 flex items-center justify-between gap-3 text-body-sm">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`px-1.5 py-0.5 rounded-sm font-mono text-[11px] shrink-0 ${
                                iss.severity === 'error'
                                  ? 'bg-danger-soft text-danger'
                                  : 'bg-warn-soft text-warn'
                              }`}
                            >
                              {iss.issue_type}
                            </span>
                            <span className="font-body text-ink truncate">{iss.message}</span>
                          </div>
                          <span className="font-mono text-mono-sm text-ink-muted shrink-0">
                            {iss.row_number ? `Row ${iss.row_number}` : ''}
                            {iss.column_name ? ` · ${iss.column_name}` : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : !demoLoaded ? (
              <div className="border border-line rounded-lg bg-surface-muted p-6 flex flex-col items-start gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`material-symbols-outlined text-[18px] ${
                      activeRealEntry?.error ? 'text-danger' : 'text-ink-muted'
                    }`}
                    aria-hidden="true"
                  >
                    {activeRealEntry?.error ? 'error' : 'info'}
                  </span>
                  <span className="font-label text-label-md text-ink">
                    {activeRealEntry?.error
                      ? `Failed to parse "${activeRealEntry.name}"`
                      : `No ${previewTab === 'inventory' ? 'Inventory' : previewTab === 'purchase' ? 'Purchase' : 'Sales'} file uploaded for this batch`}
                  </span>
                </div>
                <p className="font-body text-body-sm text-ink-muted">
                  {activeRealEntry?.error
                    ? activeRealEntry.error
                    : 'Switch to another uploaded tab above, or go back to Step 1 to attach this file.'}
                </p>
              </div>
            ) : (
              <>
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
              </>
            )}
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
                    <span>
                      {file.preview
                        ? `${Object.keys(file.preview.detected_columns).length} columns mapped · ${file.preview.warnings_count} warnings`
                        : 'Schema matched (100%)'}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {uploadError && (
              <div className="border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 flex items-center gap-2 font-body text-body-sm text-danger">
                <span className="material-symbols-outlined text-[17px] shrink-0" aria-hidden="true">
                  error
                </span>
                <span>{uploadError}</span>
              </div>
            )}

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
              <h2 className="font-display text-page-title text-ink">
                {completionStats.isBackend ? 'Cleaned Records Saved to Neon' : 'Forecast & Priorities Updated'}
              </h2>
              <p className="font-body text-body-md text-ink-muted text-pretty">
                {completionStats.isBackend
                  ? `${completionStats.totalInserted} clean records for ${company.name} have been validated and persisted across ${completionStats.skuCount} products.`
                  : `Oct 2026 records for ${company.name} have been cleaned, mapped, and scored across all ${completionStats.skuCount} active SKUs.`}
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
                  {completionStats.isBackend ? completionStats.stockRows : completionStats.atRisk}
                </div>
                <div className="font-body text-label-sm text-ink-muted">
                  {completionStats.isBackend ? 'Stock rows' : 'At-risk SKUs flagged'}
                </div>
              </div>
              <div className="border border-line rounded-lg bg-surface-muted p-3.5">
                <div className="font-mono text-section-title text-accent font-semibold tabular-nums">
                  {completionStats.reorderValue}
                </div>
                <div className="font-body text-label-sm text-ink-muted">
                  {completionStats.isBackend ? 'Products matched/created' : 'Suggested reorders'}
                </div>
              </div>
            </div>

            {completionStats.isBackend && (
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => navigate('insights')}
                  className="btn-tactile px-3.5 py-2 rounded-md border border-line bg-surface hover:bg-canvas font-label text-label-sm text-ink cursor-pointer"
                >
                  Explore Insights &amp; Forecasts
                </button>
                <button
                  type="button"
                  onClick={() => navigate('recommendations')}
                  className="btn-tactile px-3.5 py-2 rounded-md border border-line bg-surface hover:bg-canvas font-label text-label-sm text-ink cursor-pointer"
                >
                  Review Risks &amp; Reorder Plan
                </button>
                <button
                  type="button"
                  onClick={() => navigate('advisor')}
                  className="btn-tactile px-3.5 py-2 rounded-md bg-accent text-surface font-label text-label-sm hover:opacity-90 cursor-pointer"
                >
                  Ask Qwen AI Advisor
                </button>
              </div>
            )}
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
              disabled={isUploading || isProcessingData}
              onClick={() => void handleNext()}
              className="btn-tactile inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 disabled:opacity-60 cursor-pointer"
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
        durationMs={hasRealBackendFiles ? null : 3500}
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
