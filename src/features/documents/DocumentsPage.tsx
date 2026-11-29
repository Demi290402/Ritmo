import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Download,
  Dumbbell,
  FileSpreadsheet,
  FileText,
  Info,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { getMondayOfWeek } from '../../domain/dates';
import { formatEuro, formatFileSize, formatGrams, formatKcal, formatNumber } from '../../domain/format';
import {
  buildAdaptiveDraftFromExcelPreview,
  buildAdaptiveDraftFromRawText,
  convertAdaptivePlanToImportPreview,
  normalizeAdaptiveMealPlanFromAi,
  serializeWorkbookForAi,
  type AdaptiveMealPlanDraft,
} from '../../domain/mealAlternatives';
import {
  parseExcelMealPlan,
  parseExcelWithManualMapping,
  type ExcelImportPreview,
  type ManualExcelMappingConfig,
} from '../../import/excelPlanParser';
import { readXlsxBuffer } from '../../import/xlsxReader';
import { AdaptiveMealPlanReview } from './AdaptiveMealPlanReview';
import { ExcelColumnMapperCard } from './ExcelColumnMapperCard';
import {
  parseGenericDocument,
  type ParsedDocumentPreview,
} from '../../import/documentParser';
import { generateUuid } from '../../offline/idbStore';
import type { DocumentRecord } from '../../domain/types';
import { ReceiptVerifySheet } from '../shopping/ReceiptVerifySheet';
import { WorkoutImportSheet } from '../workouts/WorkoutImportSheet';

export function DocumentsPage() {
  const {
    dataset,
    todayIso,
    confirmExcelImport,
    cancelExcelImport,
    archiveDocument,
    getDocumentDownloadUrl,
    deleteDocument,
    saveTarget,
    upsertFood,
    requestAiMealPlanExtraction,
    showToast,
  } = useApp();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  // Anteprima Excel (M1 strutturato + flessibile multi-layout + mappatura colonne)
  const [excelPreview, setExcelPreview] = useState<ExcelImportPreview | null>(null);
  const [selectedExcelBuffer, setSelectedExcelBuffer] = useState<ArrayBuffer | null>(null);
  const [showManualMapper, setShowManualMapper] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [confirmMutationId, setConfirmMutationId] = useState<string>(() => generateUuid());

  // Anteprima adattiva AI / chiarimenti piano alimentare
  const [adaptiveDraft, setAdaptiveDraft] = useState<AdaptiveMealPlanDraft | null>(null);
  const [aiMealLoading, setAiMealLoading] = useState(false);
  const [aiMealNotice, setAiMealNotice] = useState<string | null>(null);

  // Anteprima documenti generici M4 (PDF guida, PDF scansione, DOCX, CSV, TXT, JSON, HEIC, non supportati)
  const [genericPreview, setGenericPreview] = useState<ParsedDocumentPreview | null>(null);

  // Scontrino fotografato sheet
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptDoc, setReceiptDoc] = useState<DocumentRecord | null>(null);

  // Importa scheda allenamento (foto PT, screenshot multipli, link Hevy, file/testo)
  const [workoutImportOpen, setWorkoutImportOpen] = useState(false);

  // Opzioni Excel / PDF Guida prima della conferma
  const [weekStartDate, setWeekStartDate] = useState(() => getMondayOfWeek(todayIso));
  const [importCatalog, setImportCatalog] = useState(true);
  const [importPlan, setImportPlan] = useState(true);
  const [applyGuideTarget, setApplyGuideTarget] = useState(false);
  const [targetKcal, setTargetKcal] = useState('');
  const [targetProtein, setTargetProtein] = useState('');
  const [targetCarbs, setTargetCarbs] = useState('');
  const [targetFat, setTargetFat] = useState('');
  const [targetFibre, setTargetFibre] = useState('');
  const [targetValidFrom, setTargetValidFrom] = useState(todayIso);
  const [importCsvFoods, setImportCsvFoods] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const documents = dataset?.documents ?? [];

  const existingDuplicateDoc = useMemo(() => {
    const sha = excelPreview?.sha256_hex ?? genericPreview?.sha256_hex ?? null;
    if (!sha) return null;
    return documents.find((d) => d.sha256_hex === sha && d.status === 'confirmed') ?? null;
  }, [excelPreview, genericPreview, documents]);

  async function handleFileSelection(file: File | null) {
    if (!file) return;
    setParseError(null);
    setExcelPreview(null);
    setGenericPreview(null);
    setAdaptiveDraft(null);
    setAiMealNotice(null);
    setSelectedFile(null);

    const lowerName = file.name.toLowerCase();
    setParsing(true);
    try {
      const buf = await file.arrayBuffer();

      // 1. Excel (.xlsx) -> parser strutturato Ritmo (I01–I13) con fallback automatico flessibile multi-layout + mappatura colonne
      if (lowerName.endsWith('.xlsx')) {
        const parsed = await parseExcelMealPlan(buf, file.name);
        setExcelPreview(parsed);
        setSelectedExcelBuffer(buf);
        setShowManualMapper(parsed.import_mode === 'manual_mapping_needed');
        setSelectedFile(file);
        setConfirmMutationId(generateUuid());
        setImportCatalog(parsed.counts.foods > 0 || parsed.counts.recipes > 0);
        setImportPlan(parsed.counts.planned_meal_occurrences > 0);
        setApplyGuideTarget(false);
        if (parsed.guide) {
          setTargetKcal(
            String(Math.round(parsed.guide.proposed_kcal ?? parsed.guide.menu_average_kcal)),
          );
          setTargetProtein(String(Math.round(parsed.guide.menu_average_protein_g)));
          setTargetCarbs(String(Math.round(parsed.guide.menu_average_carbohydrate_g)));
          setTargetFat(String(Math.round(parsed.guide.menu_average_fat_g)));
          setTargetFibre(String(Math.round(parsed.guide.menu_average_fibre_g)));
        }
        setTargetValidFrom(todayIso);
        return;
      }

      // 2. Tutti gli altri formati (PDF, DOCX, CSV, TXT, MD, JSON, immagini, HEIC, altri)
      const parsedDoc = await parseGenericDocument(buf, file.name, file.type);
      setGenericPreview(parsedDoc);
      setSelectedFile(file);
      setApplyGuideTarget(false); // Sempre opt-in esplicito (F01)
      setImportCsvFoods(false);

      if (parsedDoc.pdf_guide) {
        const pt = parsedDoc.pdf_guide.proposedTargets;
        setTargetKcal(pt.kcal !== null ? String(pt.kcal) : '');
        setTargetProtein(pt.protein_g !== null ? String(pt.protein_g) : '');
        setTargetCarbs(pt.carbohydrate_g !== null ? String(pt.carbohydrate_g) : '');
        setTargetFat(pt.fat_g !== null ? String(pt.fat_g) : '');
        setTargetFibre(pt.fibre_g !== null ? String(pt.fibre_g) : '');
        setTargetValidFrom(todayIso);
      }
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Errore nella lettura del documento.');
    } finally {
      setParsing(false);
    }
  }

  async function handleConfirmExcel() {
    if (!excelPreview || confirming) return;
    setConfirming(true);
    try {
      const parseNum = (s: string) => {
        const v = Number(s.replace(',', '.'));
        return s.trim() === '' || !Number.isFinite(v) ? null : v;
      };
      const normalizedMonday = getMondayOfWeek(weekStartDate);
      const res = await confirmExcelImport(
        excelPreview,
        {
          weekStartDate: normalizedMonday,
          importCatalog,
          importPlan,
          applyProposedTarget: applyGuideTarget,
          proposedTargetOverride: applyGuideTarget
            ? {
                kcal: parseNum(targetKcal),
                protein_g: parseNum(targetProtein),
                carbohydrate_g: parseNum(targetCarbs),
                fat_g: parseNum(targetFat),
                fibre_g: parseNum(targetFibre),
                water_ml: null,
                valid_from: targetValidFrom,
                notes: `Proposta dal foglio Guida (${excelPreview.file_name})`,
              }
            : undefined,
          planName: `Piano da ${excelPreview.file_name.replace(/\.xlsx$/i, '')}`,
          originalFile: selectedFile,
        },
        confirmMutationId,
      );

      showToast(
        `Import confermato: ${res.foods_count} alimenti, ${res.recipes_count} ricette, ${res.planned_meals_count} pasti previsti (0 consumati).`,
      );
      setExcelPreview(null);
      setSelectedFile(null);
      navigate('/alimentazione');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore durante la conferma import.', 'error');
    } finally {
      setConfirming(false);
    }
  }

  async function handleConfirmGenericDocument() {
    if (!genericPreview || confirming) return;
    setConfirming(true);
    try {
      const parseNum = (s: string) => {
        const v = Number(s.replace(',', '.'));
        return s.trim() === '' || !Number.isFinite(v) ? null : v;
      };

      let targetApplied = false;
      if (applyGuideTarget && genericPreview.pdf_guide) {
        await saveTarget({
          valid_from: targetValidFrom,
          kcal: parseNum(targetKcal),
          protein_g: parseNum(targetProtein),
          carbohydrate_g: parseNum(targetCarbs),
          fat_g: parseNum(targetFat),
          fibre_g: parseNum(targetFibre),
          water_ml: null,
          source_kind: genericPreview.kind === 'pdf_text' ? 'pdf_guide' : 'manual',
          notes: `Target confermati da ${genericPreview.file_name} (${genericPreview.pdf_guide.proposedTargets.kcalSource ?? 'documento'})`,
        });
        targetApplied = true;
      }

      let csvImportedCount = 0;
      if (importCsvFoods && genericPreview.csv_food_candidates?.length) {
        for (const cand of genericPreview.csv_food_candidates) {
          await upsertFood({
            name: cand.name,
            unit: cand.unit,
            kcal_per_100: cand.kcal_per_100,
            protein_g_per_100: cand.protein_g_per_100,
            carbohydrate_g_per_100: cand.carbohydrate_g_per_100,
            fat_g_per_100: cand.fat_g_per_100,
            fibre_g_per_100: cand.fibre_g_per_100,
            package_price_eur: cand.package_price_eur,
            package_usable_quantity: cand.package_usable_quantity,
            category: cand.category,
            macro_source: `CSV ${genericPreview.file_name} (R${cand.rowNumber})`,
          });
          csvImportedCount += 1;
        }
      }

      await archiveDocument({
        file_name: genericPreview.file_name,
        mime_type: genericPreview.mime_type,
        size_bytes: genericPreview.size_bytes,
        sha256_hex: genericPreview.sha256_hex,
        status:
          genericPreview.status === 'unsupported'
            ? 'unsupported'
            : targetApplied || csvImportedCount > 0
              ? 'confirmed'
              : 'uploaded',
        destination:
          genericPreview.kind === 'pdf_text'
            ? 'pdf_guide'
            : genericPreview.kind === 'csv'
              ? 'csv_import'
              : genericPreview.kind === 'image'
                ? 'image_archive'
                : 'archive',
        parser_version: genericPreview.parser_version,
        metadata_json: {
          kind: genericPreview.kind,
          pages_count: genericPreview.pages_count ?? null,
          target_applied: targetApplied,
          csv_imported_count: csvImportedCount,
          contains_untrusted_directives: genericPreview.contains_untrusted_directives,
        },
        file_blob: selectedFile,
      });

      const parts = ['Documento archiviato privatamente'];
      if (targetApplied) parts.push('obiettivi confermati nel profilo');
      if (csvImportedCount > 0) parts.push(`${csvImportedCount} alimenti importati da CSV`);
      showToast(`${parts.join(' · ')}.`);

      setGenericPreview(null);
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore archiviazione documento.', 'error');
    } finally {
      setConfirming(false);
    }
  }

  async function handleCancelExcelPreview() {
    if (!excelPreview) return;
    try {
      await cancelExcelImport(excelPreview);
      showToast('Anteprima annullata: nessun alimento, piano o target è stato modificato.');
    } finally {
      setExcelPreview(null);
      setSelectedExcelBuffer(null);
      setShowManualMapper(false);
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleApplyManualExcelMapping(config: ManualExcelMappingConfig) {
    if (!selectedExcelBuffer || !excelPreview) return;
    setParsing(true);
    try {
      const remapped = await parseExcelWithManualMapping(
        selectedExcelBuffer,
        excelPreview.file_name,
        config,
      );
      setExcelPreview(remapped);
      setConfirmMutationId(generateUuid());
      setImportCatalog(remapped.counts.foods > 0 || remapped.counts.recipes > 0);
      setImportPlan(remapped.counts.planned_meal_occurrences > 0);
      setShowManualMapper(remapped.counts.foods === 0 && remapped.counts.planned_meal_occurrences === 0);
      showToast(
        `Anteprima aggiornata: ${remapped.counts.foods} alimenti, ${remapped.counts.recipes} ricette, ${remapped.counts.planned_meal_occurrences} pasti.`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore nella mappatura colonne.', 'error');
    } finally {
      setParsing(false);
    }
  }

  async function handleArchiveOnlyExcel() {
    if (!excelPreview || confirming) return;
    setConfirming(true);
    try {
      await archiveDocument({
        file_name: excelPreview.file_name,
        mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        size_bytes: excelPreview.size_bytes,
        sha256_hex: excelPreview.sha256_hex,
        status: 'uploaded',
        destination: 'archive',
        parser_version: excelPreview.parser_version,
        metadata_json: {
          sheets_found: excelPreview.sheets_found,
          archived_without_import: true,
        },
        file_blob: selectedFile,
      });
      showToast('File Excel archiviato privatamente senza modificare catalogo o piano.');
      setExcelPreview(null);
      setSelectedExcelBuffer(null);
      setShowManualMapper(false);
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore archiviazione Excel.', 'error');
    } finally {
      setConfirming(false);
    }
  }

  async function handleAnalyzeExcelWithAi() {
    if (!excelPreview || !selectedExcelBuffer || aiMealLoading) return;
    setAiMealLoading(true);
    setAiMealNotice(null);
    try {
      const wb = await readXlsxBuffer(selectedExcelBuffer);
      const serialized = serializeWorkbookForAi(wb);
      const res = await requestAiMealPlanExtraction({
        rawTextPayload: serialized,
        fileName: excelPreview.file_name,
        fileSha256: excelPreview.sha256_hex,
        sizeBytes: excelPreview.size_bytes,
      });
      if (res.ai_enabled && res.extraction) {
        const draft = normalizeAdaptiveMealPlanFromAi(res.extraction, {
          file_name: excelPreview.file_name,
          sha256_hex: excelPreview.sha256_hex,
          size_bytes: excelPreview.size_bytes,
          model_used: res.model_used ?? null,
          cached: res.cached,
        });
        setAdaptiveDraft(draft);
        showToast(
          `Piano compreso con AI: ${draft.meals.length} pasti rilevati (${draft.clarifications.length} chiarimenti).`,
        );
        return;
      }
      // Fallback trasparente al parser adattivo locale con alternative e chiarimenti
      setAiMealNotice(
        res.error ??
          'AI backend non attiva: aperto l’editor adattivo locale con rilevazione opzioni e chiarimenti.',
      );
      setAdaptiveDraft(buildAdaptiveDraftFromExcelPreview(excelPreview));
    } catch (err) {
      setAiMealNotice(
        err instanceof Error ? err.message : 'Analisi AI non riuscita: uso l’editor adattivo locale.',
      );
      setAdaptiveDraft(buildAdaptiveDraftFromExcelPreview(excelPreview));
    } finally {
      setAiMealLoading(false);
    }
  }

  function handleOpenLocalAdaptiveReview() {
    if (!excelPreview) return;
    setAiMealNotice(null);
    setAdaptiveDraft(buildAdaptiveDraftFromExcelPreview(excelPreview));
  }

  async function handleAnalyzeGenericMealPlan() {
    if (!genericPreview || aiMealLoading) return;
    setAiMealLoading(true);
    setAiMealNotice(null);
    try {
      let documentId: string | undefined;
      if (
        selectedFile &&
        (genericPreview.kind === 'image' ||
          genericPreview.kind === 'pdf_scanned' ||
          genericPreview.kind === 'pdf_text')
      ) {
        const archived = await archiveDocument({
          file_name: genericPreview.file_name,
          mime_type: genericPreview.mime_type,
          size_bytes: genericPreview.size_bytes,
          sha256_hex: genericPreview.sha256_hex,
          status: 'to_verify',
          destination: 'nutrition_plan',
          parser_version: genericPreview.parser_version,
          metadata_json: { kind: genericPreview.kind, adaptive_ai_requested: true },
          file_blob: selectedFile,
        });
        documentId = archived.id;
      }

      const res = await requestAiMealPlanExtraction({
        documentId,
        rawTextPayload: genericPreview.text_excerpt ?? undefined,
        fileName: genericPreview.file_name,
        fileSha256: genericPreview.sha256_hex,
        sizeBytes: genericPreview.size_bytes,
      });

      if (res.ai_enabled && res.extraction) {
        const draft = normalizeAdaptiveMealPlanFromAi(res.extraction, {
          file_name: genericPreview.file_name,
          sha256_hex: genericPreview.sha256_hex,
          size_bytes: genericPreview.size_bytes,
          model_used: res.model_used ?? null,
          cached: res.cached,
        });
        setAdaptiveDraft(draft);
        showToast(`Piano estratto con AI: ${draft.meals.length} pasti da rivedere.`);
        return;
      }

      setAiMealNotice(
        res.error ??
          'AI backend non attiva: aperto il parser adattivo locale sul testo estratto.',
      );
      setAdaptiveDraft(
        buildAdaptiveDraftFromRawText(genericPreview.text_excerpt ?? '', {
          file_name: genericPreview.file_name,
          sha256_hex: genericPreview.sha256_hex,
          size_bytes: genericPreview.size_bytes,
        }),
      );
    } catch (err) {
      setAiMealNotice(err instanceof Error ? err.message : 'Errore analisi piano alimentare.');
      setAdaptiveDraft(
        buildAdaptiveDraftFromRawText(genericPreview.text_excerpt ?? '', {
          file_name: genericPreview.file_name,
          sha256_hex: genericPreview.sha256_hex,
          size_bytes: genericPreview.size_bytes,
        }),
      );
    } finally {
      setAiMealLoading(false);
    }
  }

  async function handleConfirmAdaptiveDraft(
    cleanedDraft: AdaptiveMealPlanDraft,
    weekStartMonday: string,
    applyTarget: boolean,
  ) {
    if (confirming) return;
    setConfirming(true);
    try {
      const converted = convertAdaptivePlanToImportPreview(cleanedDraft);
      const res = await confirmExcelImport(
        converted,
        {
          weekStartDate: weekStartMonday,
          importCatalog: true,
          importPlan: true,
          applyProposedTarget: applyTarget && Boolean(cleanedDraft.proposed_targets),
          proposedTargetOverride:
            applyTarget && cleanedDraft.proposed_targets
              ? {
                  kcal: cleanedDraft.proposed_targets.kcal,
                  protein_g: cleanedDraft.proposed_targets.protein_g,
                  carbohydrate_g: cleanedDraft.proposed_targets.carbohydrate_g,
                  fat_g: cleanedDraft.proposed_targets.fat_g,
                  fibre_g: cleanedDraft.proposed_targets.fibre_g,
                  water_ml: null,
                  valid_from: todayIso,
                  notes: `Obiettivi confermati da ${cleanedDraft.source_file_name}`,
                }
              : undefined,
          planName: cleanedDraft.plan_title,
          originalFile: selectedFile,
        },
        generateUuid(),
      );
      showToast(
        `Piano attivato: ${res.planned_meals_count} pasti previsti con alternative (0 consumati).`,
      );
      setAdaptiveDraft(null);
      setExcelPreview(null);
      setGenericPreview(null);
      setSelectedFile(null);
      navigate('/alimentazione');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore salvataggio piano adattivo.', 'error');
    } finally {
      setConfirming(false);
    }
  }

  async function handleDownloadDoc(doc: DocumentRecord) {
    if (!doc.storage_path) {
      showToast('File binario non presente nello Storage per questa voce (solo metadati import).', 'error');
      return;
    }
    const url = await getDocumentDownloadUrl(doc.storage_path);
    if (!url) {
      showToast('Impossibile aprire il file protetto.', 'error');
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  const x1Recipe = excelPreview?.recipes.find((r) => r.is_manual_estimate);

  return (
    <div className="stack-md">
      <div className="row-between" style={{ flexWrap: 'wrap' }}>
        <div>
          <h1 className="page-title">Documenti e Import</h1>
          <p className="subtitle">
            Archivio privato persistente. I documenti sono letti solo come dati con anteprima, provenienza e conferma esplicita.
          </p>
        </div>
        <div className="row-wrap" style={{ gap: 6 }}>
          <button
            type="button"
            className="btn btn-soft btn-sm"
            onClick={() => setWorkoutImportOpen(true)}
          >
            <Dumbbell size={16} /> Importa scheda allenamento
          </button>
          <button
            type="button"
            className="btn btn-soft btn-sm"
            onClick={() => {
              setReceiptFile(null);
              setReceiptDoc(null);
              setReceiptOpen(true);
            }}
          >
            <Camera size={16} /> Verifica scontrino
          </button>
        </div>
      </div>

      {/* Upload unificato multi-formato */}
      <section className="card stack-sm" aria-label="Carica documento">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: 8 }}>
            <FileSpreadsheet size={20} color="var(--forest)" />
            <h2 className="card-title">Carica documento o file di piano</h2>
          </div>
          <span className="badge badge-forest">Max 15 MB · 50 pag. PDF</span>
        </div>

        <p className="muted">
          Import adattivo (locale + AI Gemini opzionale lato server): <strong>Excel (.xlsx) di qualsiasi struttura</strong>,{' '}
          <strong>PDF (.pdf)</strong>, <strong>DOCX</strong>, <strong>CSV</strong>, <strong>TXT/MD</strong>,{' '}
          <strong>JSON</strong> e <strong>foto/screenshot (JPG/PNG/WebP)</strong> con fase di chiarimento,
          alternative nei pasti (es. <em>salmone o merluzzo</em>) e import schede allenamento (foto PT, screen multipli e link Hevy).
        </p>

        <input
          ref={fileInputRef}
          type="file"
          className="sr-only"
          id="excel-file-input"
          onChange={(e) => void handleFileSelection(e.target.files?.[0] ?? null)}
        />

        <div className="row-wrap">
          <label htmlFor="excel-file-input" className="btn btn-primary" style={{ cursor: 'pointer' }}>
            <Upload size={17} />
            <span>{parsing ? 'Lettura in corso...' : 'Scegli file (XLSX, PDF, DOCX, CSV, foto...)'}</span>
          </label>
          <button
            type="button"
            className="btn btn-soft"
            onClick={() => navigate('/alimentazione')}
          >
            Non hai un piano? Compilane uno temporaneo
          </button>
        </div>

        <div className="callout" style={{ fontSize: '0.82rem' }}>
          <strong>Non hai ancora un piano alimentare da caricare?</strong> Puoi compilarne uno
          temporaneo nella sezione <strong>Alimentazione</strong> partendo dai tuoi pasti abituali,
          prima di stilarne uno nuovo con un professionista (nutrizionista o dietista).
        </div>

        {parseError && <div className="callout callout-danger">{parseError}</div>}
      </section>

      {/* ====================================================================
          ANTEPRIMA ADATTIVA AI / CHIARIMENTI PIANO ALIMENTARE
         ==================================================================== */}
      {aiMealNotice && (
        <div className="callout callout-amber" role="status">
          {aiMealNotice}
        </div>
      )}

      {adaptiveDraft && (
        <AdaptiveMealPlanReview
          draft={adaptiveDraft}
          initialWeekStart={weekStartDate}
          confirming={confirming}
          onConfirm={(cleaned, monday, applyTgt) =>
            void handleConfirmAdaptiveDraft(cleaned, monday, applyTgt)
          }
          onCancel={() => {
            setAdaptiveDraft(null);
            setAiMealNotice(null);
          }}
        />
      )}

      {/* ====================================================================
          ANTEPRIMA 1: EXCEL PIANO ALIMENTARE (STRUTTURATO RITMO + FLESSIBILE)
         ==================================================================== */}
      {excelPreview && !adaptiveDraft && (
        <section className="card card-strong stack-md" aria-label="Anteprima importazione Excel">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div>
              <span
                className={`badge ${
                  excelPreview.import_mode === 'manual_mapping_needed' ? 'badge-amber' : 'badge-forest'
                }`}
              >
                {excelPreview.import_mode_label ?? 'Anteprima Excel da confermare'}
              </span>
              <h2 style={{ fontSize: '1.2rem', marginTop: 6 }}>{excelPreview.file_name}</h2>
              <p className="muted tnum">
                {formatFileSize(excelPreview.size_bytes)} · SHA-256 {excelPreview.sha256_hex.slice(0, 12)}… ·{' '}
                {excelPreview.sheets_found.length} fogli ({excelPreview.sheets_found.join(', ')})
              </p>
            </div>

            <div className="row-wrap" style={{ gap: 6 }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={aiMealLoading || confirming}
                onClick={() => void handleAnalyzeExcelWithAi()}
              >
                <Sparkles size={15} />
                <span>{aiMealLoading ? 'Analisi AI...' : 'Comprendi con AI (opzioni & pasti diversi)'}</span>
              </button>
              <button
                type="button"
                className="btn btn-soft btn-sm"
                disabled={aiMealLoading || confirming}
                onClick={handleOpenLocalAdaptiveReview}
              >
                Rivedi opzioni e chiarimenti
              </button>
              {excelPreview.raw_sheets_preview && excelPreview.raw_sheets_preview.length > 0 && (
                <button
                  type="button"
                  className="btn btn-soft btn-sm"
                  onClick={() => setShowManualMapper((v) => !v)}
                >
                  {showManualMapper ? 'Nascondi mappatura colonne' : 'Scegli foglio / mappa colonne'}
                </button>
              )}
            </div>
          </div>

          {existingDuplicateDoc && (
            <div className="callout callout-amber">
              <div className="row" style={{ gap: 8 }}>
                <AlertTriangle size={17} />
                <strong>Questo file è già stato importato</strong>
              </div>
              <p style={{ marginTop: 4 }}>
                Esiste già un import confermato con lo stesso hash ({existingDuplicateDoc.file_name}). Se confermi di nuovo,
                alimenti e ricette verranno aggiornati senza duplicati silenziosi e senza alterare lo storico pasti.
              </p>
            </div>
          )}

          {excelPreview.warnings.length > 0 && (
            <div className="callout callout-amber stack-xs">
              {excelPreview.warnings.map((w, idx) => (
                <div key={idx} style={{ fontSize: '0.84rem' }}>
                  • {w}
                </div>
              ))}
            </div>
          )}

          {showManualMapper && excelPreview.raw_sheets_preview && (
            <ExcelColumnMapperCard
              sheets={excelPreview.raw_sheets_preview}
              busy={parsing}
              onApplyMapping={handleApplyManualExcelMapping}
            />
          )}

          <div className="kpi-grid kpi-grid-4">
            <div className="kpi-box">
              <span className="kpi-label">Alimenti</span>
              <span className="kpi-value">{excelPreview.counts.foods}</span>
              <span className="muted" style={{ fontSize: '0.72rem' }}>
                {excelPreview.header_provenance['Alimenti']
                  ? `Header R${excelPreview.header_provenance['Alimenti']}`
                  : excelPreview.counts.foods > 0
                    ? 'Rilevati dal foglio'
                    : 'Facoltativi'}
              </span>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Ricette · Legami</span>
              <span className="kpi-value">
                {excelPreview.counts.recipes} · {excelPreview.counts.recipe_ingredient_links}
              </span>
              <span className="muted" style={{ fontSize: '0.72rem' }}>
                {excelPreview.header_provenance['Pasti']
                  ? `Pasti R${excelPreview.header_provenance['Pasti']} / Ing. R${excelPreview.header_provenance['Ingredienti'] ?? '?'}`
                  : 'Pasti riconosciuti'}
              </span>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Pasti previsti</span>
              <span className="kpi-value">{excelPreview.counts.planned_meal_occurrences}</span>
              <span className="muted" style={{ fontSize: '0.72rem' }}>
                {excelPreview.counts.template_days} giorni · 0 consumati creati
              </span>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Misure da Progressi</span>
              <span className="kpi-value">{excelPreview.counts.body_measurements_from_empty_Progressi}</span>
              <span className="muted" style={{ fontSize: '0.72rem' }}>Date vuote ignorate</span>
            </div>
          </div>

          {excelPreview.counts.planned_meal_occurrences > 0 && (
            <div className="grid-2">
              <div className="card stack-xs">
                <h3 className="card-title">Media settimanale del piano</h3>
                <div className="tnum" style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--forest-ink)' }}>
                  {excelPreview.daily_average.kcal > 0
                    ? `${formatNumber(excelPreview.daily_average.kcal, 2)} kcal / giorno`
                    : 'kcal non indicate nel file'}
                </div>
                <div className="tnum subtitle">
                  Proteine {formatGrams(excelPreview.daily_average.protein_g, 2)} · Carboidrati{' '}
                  {formatGrams(excelPreview.daily_average.carbohydrate_g, 2)} · Grassi{' '}
                  {formatGrams(excelPreview.daily_average.fat_g, 2)} · Fibre{' '}
                  {formatGrams(excelPreview.daily_average.fibre_g, 2)}
                </div>
                {excelPreview.import_mode === 'structured_ritmo' && x1Recipe && (
                  <div className="callout callout-amber" style={{ marginTop: 6 }}>
                    <strong>{x1Recipe.external_source_id} ({x1Recipe.name})</strong>: voce manuale stimata (
                    {formatKcal(x1Recipe.computed_totals.kcal)}, {formatEuro(x1Recipe.computed_totals.planned_cost_eur)}).
                    Nessun ingrediente inventato.
                  </div>
                )}
              </div>

              {excelPreview.import_mode === 'structured_ritmo' ? (
                <div className="card stack-xs">
                  <h3 className="card-title">Costi separati (dispensa vuota)</h3>
                  <div className="data-table-wrap">
                    <table className="data-table">
                      <tbody>
                        <tr>
                          <td>Costo porzioni ingredienti</td>
                          <td className="num-col"><strong>{formatEuro(excelPreview.costs_eur.planned_ingredient_portions)}</strong></td>
                        </tr>
                        <tr>
                          <td>Confezioni da acquistare (cassa)</td>
                          <td className="num-col"><strong>{formatEuro(excelPreview.costs_eur.initial_checkout_empty_pantry)}</strong></td>
                        </tr>
                        <tr>
                          <td>Cena fuori stimata (separata)</td>
                          <td className="num-col">{formatEuro(excelPreview.costs_eur.separate_restaurant_estimate)}</td>
                        </tr>
                        <tr>
                          <td>Totale teorico piano (porzioni + cena)</td>
                          <td className="num-col">{formatEuro(excelPreview.costs_eur.plan_portions_plus_restaurant)}</td>
                        </tr>
                        <tr>
                          <td>Speso reale (acquisti datati)</td>
                          <td className="num-col"><strong>{formatEuro(excelPreview.costs_eur.actual_purchases_created)}</strong></td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="card stack-xs">
                  <h3 className="card-title">Anteprima primi pasti riconosciuti</h3>
                  <div className="stack-xs" style={{ fontSize: '0.84rem' }}>
                    {excelPreview.daily_template.slice(0, 3).map((d) => (
                      <div key={d.weekday_index} className="callout" style={{ padding: '8px 10px' }}>
                        <strong>{d.weekday}</strong>:{' '}
                        {d.slots
                          .map((s) => {
                            const rec = excelPreview.recipes.find(
                              (r) => r.external_source_id === s.recipe_external_id,
                            );
                            return `${s.slot_type} (${rec?.name ?? s.recipe_external_id})`;
                          })
                          .join(' · ')}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {(excelPreview.counts.foods > 0 ||
            excelPreview.counts.recipes > 0 ||
            excelPreview.counts.planned_meal_occurrences > 0) && (
            <div className="card stack-sm">
              <h3 className="card-title">Scegli cosa importare e da quale lunedì</h3>
              {(excelPreview.counts.foods > 0 || excelPreview.counts.recipes > 0) && (
                <label className="row" style={{ cursor: 'pointer' }}>
                  <input type="checkbox" checked={importCatalog} onChange={(e) => setImportCatalog(e.target.checked)} />
                  <span>
                    Importa catalogo: <strong>{excelPreview.counts.foods} alimenti</strong> e{' '}
                    <strong>{excelPreview.counts.recipes} ricette</strong>
                  </span>
                </label>
              )}
              {excelPreview.counts.planned_meal_occurrences > 0 && (
                <label className="row" style={{ cursor: 'pointer' }}>
                  <input type="checkbox" checked={importPlan} onChange={(e) => setImportPlan(e.target.checked)} />
                  <span>
                    Importa piano settimanale ({excelPreview.counts.planned_meal_occurrences} pasti previsti; 0 consumati)
                  </span>
                </label>
              )}
              {importPlan && excelPreview.counts.planned_meal_occurrences > 0 && (
                <div className="field" style={{ maxWidth: 320, marginLeft: 24 }}>
                  <label htmlFor="week-start-input">Settimana di inizio (lunedì)</label>
                  <input
                    id="week-start-input"
                    className="input tnum"
                    type="date"
                    value={weekStartDate}
                    onChange={(e) => setWeekStartDate(getMondayOfWeek(e.target.value))}
                  />
                </div>
              )}

              {excelPreview.guide && (
                <div className="callout stack-sm" style={{ marginTop: 6 }}>
                  <div className="row" style={{ gap: 6 }}>
                    <Info size={16} color="var(--forest)" />
                    <strong>Foglio Guida: proposta obiettivi (facoltativa)</strong>
                  </div>
                  <label className="row" style={{ cursor: 'pointer' }}>
                    <input type="checkbox" checked={applyGuideTarget} onChange={(e) => setApplyGuideTarget(e.target.checked)} />
                    <span>Applica obiettivi giornalieri proposti al mio profilo ({excelPreview.guide.kcal_source_cell ?? 'media'})</span>
                  </label>
                </div>
              )}
            </div>
          )}

          <div className="row-wrap" style={{ justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn" disabled={confirming} onClick={() => void handleCancelExcelPreview()}>
              Annulla
            </button>
            <button type="button" className="btn btn-soft" disabled={confirming} onClick={() => void handleArchiveOnlyExcel()}>
              Archivia solo file
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={
                confirming ||
                (excelPreview.counts.foods === 0 &&
                  excelPreview.counts.recipes === 0 &&
                  excelPreview.counts.planned_meal_occurrences === 0 &&
                  !applyGuideTarget) ||
                (!importCatalog && !importPlan && !applyGuideTarget)
              }
              onClick={() => void handleConfirmExcel()}
            >
              <CheckCircle2 size={17} />
              <span>{confirming ? 'Importazione...' : 'Conferma import'}</span>
            </button>
          </div>
        </section>
      )}

      {/* ====================================================================
          ANTEPRIMA 2: DOCUMENTI AVANZATI M4 (PDF GUIDA, DOCX, CSV, TXT, JSON, FOTO, NON SUPPORTATI)
         ==================================================================== */}
      {genericPreview && !adaptiveDraft && (
        <section className="card card-strong stack-md" aria-label="Anteprima documento">
          <div className="row-between" style={{ flexWrap: 'wrap' }}>
            <div>
              <span
                className={`badge ${
                  genericPreview.status === 'unsupported'
                    ? 'badge-amber'
                    : genericPreview.status === 'error'
                      ? 'badge-danger'
                      : 'badge-forest'
                }`}
              >
                {genericPreview.kind === 'pdf_text'
                  ? `PDF testuale (${genericPreview.pages_count} pagine)`
                  : genericPreview.kind === 'pdf_scanned'
                    ? 'PDF scansionato (nessun testo)'
                    : genericPreview.kind === 'docx'
                      ? 'Documento DOCX'
                      : genericPreview.kind === 'csv'
                        ? `Tabella CSV (${genericPreview.csv_rows_count ?? 0} righe)`
                        : genericPreview.kind === 'json'
                          ? 'Documento JSON'
                          : genericPreview.kind === 'image'
                            ? 'Immagine supportata'
                            : genericPreview.kind === 'heic_unsupported'
                              ? 'HEIC non decodificabile'
                              : 'Estrazione non supportata'}
              </span>
              <h2 style={{ fontSize: '1.15rem', marginTop: 6 }}>{genericPreview.file_name}</h2>
              <p className="muted tnum">
                {formatFileSize(genericPreview.size_bytes)} · SHA-256 {genericPreview.sha256_hex.slice(0, 12)}…
              </p>
            </div>
          </div>

          {genericPreview.contains_untrusted_directives && genericPreview.untrusted_directive_notice && (
            <div className="callout callout-amber row" style={{ alignItems: 'flex-start' }}>
              <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{genericPreview.untrusted_directive_notice}</span>
            </div>
          )}

          {genericPreview.warnings.map((w, i) => (
            <div key={i} className="callout callout-amber">
              {w}
            </div>
          ))}

          {/* Guida PDF: proposta obiettivi con pagina di provenienza + separazione scenari/dispendio (F01) */}
          {genericPreview.pdf_guide && (
            <div className="card stack-sm">
              <div className="row-between" style={{ flexWrap: 'wrap' }}>
                <h3 className="card-title">Proposta dalla guida (da confermare)</h3>
                <span className="badge badge-forest">Nessuna modifica automatica</span>
              </div>

              {(genericPreview.pdf_guide.proposedTargets.kcal !== null ||
                genericPreview.pdf_guide.proposedTargets.protein_g !== null) && (
                <div className="callout callout-forest stack-sm">
                  <div className="tnum" style={{ fontSize: '0.86rem' }}>
                    {genericPreview.pdf_guide.proposedTargets.kcalSource && (
                      <div><strong>Fonte kcal:</strong> {genericPreview.pdf_guide.proposedTargets.kcalSource}</div>
                    )}
                    {genericPreview.pdf_guide.proposedTargets.macrosSource && (
                      <div><strong>Fonte macro:</strong> {genericPreview.pdf_guide.proposedTargets.macrosSource}</div>
                    )}
                  </div>

                  <label className="row" style={{ cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={applyGuideTarget}
                      onChange={(e) => setApplyGuideTarget(e.target.checked)}
                    />
                    <span>
                      <strong>Applica questi obiettivi giornalieri al mio profilo</strong> (scegli valori e data)
                    </span>
                  </label>

                  {applyGuideTarget && (
                    <div className="form-grid-3">
                      <div className="field">
                        <label htmlFor="pdf-kcal">Energia (kcal)</label>
                        <input id="pdf-kcal" className="input tnum" type="number" value={targetKcal} onChange={(e) => setTargetKcal(e.target.value)} />
                      </div>
                      <div className="field">
                        <label htmlFor="pdf-p">Proteine (g)</label>
                        <input id="pdf-p" className="input tnum" type="number" value={targetProtein} onChange={(e) => setTargetProtein(e.target.value)} />
                      </div>
                      <div className="field">
                        <label htmlFor="pdf-c">Carboidrati (g)</label>
                        <input id="pdf-c" className="input tnum" type="number" value={targetCarbs} onChange={(e) => setTargetCarbs(e.target.value)} />
                      </div>
                      <div className="field">
                        <label htmlFor="pdf-g">Grassi (g)</label>
                        <input id="pdf-g" className="input tnum" type="number" value={targetFat} onChange={(e) => setTargetFat(e.target.value)} />
                      </div>
                      <div className="field">
                        <label htmlFor="pdf-f">Fibre (g)</label>
                        <input id="pdf-f" className="input tnum" type="number" value={targetFibre} onChange={(e) => setTargetFibre(e.target.value)} />
                      </div>
                      <div className="field" style={{ gridColumn: '1 / -1' }}>
                        <label htmlFor="pdf-date">Valido dal</label>
                        <input id="pdf-date" className="input tnum" type="date" value={targetValidFrom} onChange={(e) => setTargetValidFrom(e.target.value)} />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {genericPreview.pdf_guide.referenceReportItems.length > 0 && (
                <div className="stack-xs">
                  <strong style={{ fontSize: '0.84rem' }}>
                    Referto citato nel documento (solo informativo, non salvato come nuova misura)
                  </strong>
                  <div className="row-wrap" style={{ gap: 6 }}>
                    {genericPreview.pdf_guide.referenceReportItems.map((it, i) => (
                      <span key={i} className="badge tnum">
                        Pag. {it.page} · {it.label}: {it.value}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {genericPreview.pdf_guide.hypotheticalScenarios.length > 0 && (
                <div className="callout stack-xs">
                  <strong>
                    Scenari ipotetici peso/BF rilevati ({genericPreview.pdf_guide.hypotheticalScenarios.length}) — NON importati come misure effettuate (F01)
                  </strong>
                  {genericPreview.pdf_guide.hypotheticalScenarios.slice(0, 3).map((sc, i) => (
                    <div key={i} className="muted" style={{ fontSize: '0.8rem' }}>
                      Pag. {sc.page}: {sc.snippet}
                    </div>
                  ))}
                </div>
              )}

              {genericPreview.pdf_guide.expenditureEstimates.length > 0 && (
                <div className="callout stack-xs">
                  <strong>
                    Stime di dispendio ipotizzato ({genericPreview.pdf_guide.expenditureEstimates.length}) — NON importate come calorie consumate (F01)
                  </strong>
                  <div className="row-wrap" style={{ gap: 6 }}>
                    {genericPreview.pdf_guide.expenditureEstimates.map((ex, i) => (
                      <span key={i} className="badge tnum">
                        Pag. {ex.page} · {ex.value}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* CSV: anteprima candidati alimenti */}
          {genericPreview.kind === 'csv' && (
            <div className="card stack-xs">
              <div className="muted tnum">
                Colonne: {(genericPreview.csv_headers ?? []).join(', ') || '—'} ·{' '}
                {genericPreview.csv_rows_count ?? 0} righe
              </div>
              {genericPreview.csv_food_candidates && genericPreview.csv_food_candidates.length > 0 ? (
                <label className="row" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={importCsvFoods}
                    onChange={(e) => setImportCsvFoods(e.target.checked)}
                  />
                  <span>
                    Importa <strong>{genericPreview.csv_food_candidates.length} alimenti</strong> nel tuo catalogo personale
                  </span>
                </label>
              ) : (
                <p className="muted">
                  Nessuna colonna alimenti/kcal riconosciuta automaticamente: puoi comunque archiviare il CSV privatamente.
                </p>
              )}
            </div>
          )}

          {/* JSON summary */}
          {genericPreview.json_summary && (
            <div className="callout tnum">
              Tipo radice JSON: <strong>{genericPreview.json_summary.rootType}</strong>
              {genericPreview.json_summary.itemCount !== null
                ? ` (${genericPreview.json_summary.itemCount} elementi)`
                : ''}
              {genericPreview.json_summary.topLevelKeys.length > 0
                ? ` · Chiavi: ${genericPreview.json_summary.topLevelKeys.join(', ')}`
                : ''}
            </div>
          )}

          {/* Estratto testuale sicuro (sempre reso come puro testo, mai HTML) */}
          {genericPreview.text_excerpt && (
            <details>
              <summary style={{ cursor: 'pointer', fontSize: '0.84rem', fontWeight: 600 }}>
                Mostra estratto testuale letto (sola lettura, dato inerte)
              </summary>
              <pre
                style={{
                  marginTop: 8,
                  padding: 12,
                  borderRadius: 10,
                  background: 'var(--bg)',
                  border: '1px solid var(--border)',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  fontSize: '0.78rem',
                  maxHeight: 220,
                  overflowY: 'auto',
                }}
              >
                {genericPreview.text_excerpt}
              </pre>
            </details>
          )}

          <div className="row-wrap" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setGenericPreview(null);
                setSelectedFile(null);
                if (fileInputRef.current) fileInputRef.current.value = '';
              }}
            >
              Annulla
            </button>
            {genericPreview.status !== 'unsupported' && genericPreview.status !== 'error' && (
              <button
                type="button"
                className="btn btn-soft"
                disabled={aiMealLoading || confirming}
                onClick={() => void handleAnalyzeGenericMealPlan()}
              >
                <Sparkles size={16} />{' '}
                {aiMealLoading ? 'Analisi piano...' : 'Estrai piano alimentare (AI / Adattivo)'}
              </button>
            )}
            {genericPreview.kind === 'image' && selectedFile && (
              <button
                type="button"
                className="btn btn-soft"
                onClick={() => {
                  const f = selectedFile;
                  setGenericPreview(null);
                  setReceiptDoc(null);
                  setReceiptFile(f);
                  setReceiptOpen(true);
                }}
              >
                <Camera size={16} /> Apri in Verifica scontrino
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={confirming || genericPreview.status === 'error'}
              onClick={() => void handleConfirmGenericDocument()}
            >
              <CheckCircle2 size={16} />
              {confirming
                ? 'Salvataggio...'
                : applyGuideTarget
                  ? 'Archivia e applica target'
                  : importCsvFoods
                    ? 'Archivia e importa CSV'
                    : 'Archivia documento privato'}
            </button>
          </div>
        </section>
      )}

      {/* Archivio documenti persistenti */}
      <section className="card stack-sm" aria-label="Archivio documenti">
        <div className="row-between">
          <h2 className="card-title">Archivio documenti ({documents.length})</h2>
        </div>

        {documents.length === 0 ? (
          <p className="muted">
            Nessun documento archiviato per questo account. I file caricati restano privati nel tuo spazio personale.
          </p>
        ) : (
          <div className="stack-sm">
            {documents.map((doc) => {
              const isReceipt =
                doc.destination === 'receipt' ||
                (doc.mime_type.startsWith('image/') && !doc.file_name.toLowerCase().endsWith('.heic'));
              return (
                <div
                  key={doc.id}
                  className="card card-strong row-between"
                  style={{ padding: '12px 14px', borderRadius: 14, flexWrap: 'wrap' }}
                >
                  <div className="row" style={{ gap: 10, minWidth: 0 }}>
                    <FileText size={19} color="var(--forest)" style={{ flexShrink: 0 }} />
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontWeight: 700,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {doc.file_name}
                      </div>
                      <div className="muted tnum" style={{ fontSize: '0.78rem' }}>
                        {formatFileSize(doc.size_bytes)} · {new Date(doc.created_at).toLocaleString('it-IT')} ·{' '}
                        {doc.sha256_hex.slice(0, 10)}…
                      </div>
                    </div>
                  </div>
                  <div className="row-wrap" style={{ gap: 6 }}>
                    <span
                      className={`badge ${
                        doc.status === 'confirmed'
                          ? 'badge-forest'
                          : doc.status === 'cancelled' || doc.status === 'unsupported' || doc.status === 'to_verify'
                            ? 'badge-amber'
                            : ''
                      }`}
                    >
                      {doc.status === 'confirmed'
                        ? 'Confermato'
                        : doc.status === 'cancelled'
                          ? 'Annullato'
                          : doc.status === 'unsupported'
                            ? 'Estrazione non supportata'
                            : doc.status === 'to_verify'
                              ? 'Da verificare'
                              : 'Archiviato'}
                    </span>
                    {isReceipt && (
                      <button
                        type="button"
                        className="btn btn-soft btn-sm"
                        onClick={() => {
                          setReceiptFile(null);
                          setReceiptDoc(doc);
                          setReceiptOpen(true);
                        }}
                      >
                        <Camera size={14} /> Verifica
                      </button>
                    )}
                    {doc.storage_path && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-label={`Scarica ${doc.file_name}`}
                        onClick={() => void handleDownloadDoc(doc)}
                        style={{ minWidth: 34, padding: '0 6px' }}
                      >
                        <Download size={15} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Elimina ${doc.file_name}`}
                      onClick={() => {
                        void deleteDocument(doc.id).then(() => showToast('Documento eliminato.'));
                      }}
                      style={{ minWidth: 34, padding: '0 6px', color: 'var(--danger)' }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <ReceiptVerifySheet
        open={receiptOpen}
        initialFile={receiptFile}
        initialDocument={receiptDoc}
        planWeekStart={getMondayOfWeek(todayIso)}
        onClose={() => setReceiptOpen(false)}
      />

      <WorkoutImportSheet
        open={workoutImportOpen}
        onClose={() => setWorkoutImportOpen(false)}
        onImported={() => navigate('/allenamento')}
      />
    </div>
  );
}
