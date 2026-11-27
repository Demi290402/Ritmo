import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Info,
  Trash2,
  Upload,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { getMondayOfWeek } from '../../domain/dates';
import { formatEuro, formatFileSize, formatGrams, formatKcal, formatNumber } from '../../domain/format';
import { parseExcelMealPlan, type ExcelImportPreview } from '../../import/excelPlanParser';
import { generateUuid } from '../../offline/idbStore';

export function DocumentsPage() {
  const {
    dataset,
    todayIso,
    confirmExcelImport,
    cancelExcelImport,
    deleteDocument,
    showToast,
  } = useApp();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ExcelImportPreview | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [confirmMutationId, setConfirmMutationId] = useState<string>(() => generateUuid());

  // Opzioni esplicite prima della conferma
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
  const [confirming, setConfirming] = useState(false);

  const documents = dataset?.documents ?? [];

  // Rilevazione deduplicazione per utente (hash file + versione parser)
  const existingDuplicateDoc = useMemo(() => {
    if (!preview) return null;
    return (
      documents.find(
        (d) =>
          d.sha256_hex === preview.sha256_hex &&
          d.parser_version === preview.parser_version &&
          d.status === 'confirmed',
      ) ?? null
    );
  }, [preview, documents]);

  async function handleFileSelection(file: File | null) {
    if (!file) return;
    setParseError(null);
    setPreview(null);
    setSelectedFile(null);

    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      setParseError(
        'In M1 l’importazione strutturata supporta i file Excel (.xlsx). PDF, DOCX, CSV e scontrini fotografati verranno attivati in M4.',
      );
      return;
    }

    setParsing(true);
    try {
      const buf = await file.arrayBuffer();
      const parsed = await parseExcelMealPlan(buf, file.name);
      setPreview(parsed);
      setSelectedFile(file);
      setConfirmMutationId(generateUuid());
      setImportCatalog(true);
      setImportPlan(parsed.counts.planned_meal_occurrences > 0);
      setApplyGuideTarget(false); // Sempre opt-in esplicito (I09)
      if (parsed.guide) {
        setTargetKcal(
          String(
            Math.round(parsed.guide.proposed_kcal ?? parsed.guide.menu_average_kcal),
          ),
        );
        setTargetProtein(String(Math.round(parsed.guide.menu_average_protein_g)));
        setTargetCarbs(String(Math.round(parsed.guide.menu_average_carbohydrate_g)));
        setTargetFat(String(Math.round(parsed.guide.menu_average_fat_g)));
        setTargetFibre(String(Math.round(parsed.guide.menu_average_fibre_g)));
      }
      setTargetValidFrom(todayIso);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Errore nella lettura del file Excel.');
    } finally {
      setParsing(false);
    }
  }

  async function handleConfirm() {
    if (!preview || confirming) return;
    setConfirming(true);
    try {
      const parseNum = (s: string) => {
        const v = Number(s.replace(',', '.'));
        return s.trim() === '' || !Number.isFinite(v) ? null : v;
      };

      const normalizedMonday = getMondayOfWeek(weekStartDate);
      const res = await confirmExcelImport(
        preview,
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
                notes: `Proposta dal foglio Guida (${preview.file_name})`,
              }
            : undefined,
          planName: `Piano da ${preview.file_name.replace(/\.xlsx$/i, '')}`,
          originalFile: selectedFile,
        },
        confirmMutationId,
      );

      showToast(
        `Import confermato: ${res.foods_count} alimenti, ${res.recipes_count} ricette, ${res.planned_meals_count} pasti previsti (0 consumati).`,
      );
      setPreview(null);
      setSelectedFile(null);
      navigate('/alimentazione');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore durante la conferma import.', 'error');
    } finally {
      setConfirming(false);
    }
  }

  async function handleCancelPreview() {
    if (!preview) return;
    try {
      await cancelExcelImport(preview);
      showToast('Anteprima annullata: nessun alimento, piano o target è stato modificato.');
    } finally {
      setPreview(null);
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  const x1Recipe = preview?.recipes.find((r) => r.is_manual_estimate);

  return (
    <div className="stack-md">
      <div className="stack-xs">
        <h1 className="page-title">Documenti e Import</h1>
        <p className="subtitle">
          Archivio privato persistente. I documenti sono letti solo come dati con anteprima, provenienza e conferma esplicita.
        </p>
      </div>

      {/* Upload Excel */}
      <section className="card stack-sm" aria-label="Carica file Excel">
        <div className="row-between">
          <div className="row" style={{ gap: 8 }}>
            <FileSpreadsheet size={20} color="var(--forest)" />
            <h2 className="card-title">Importa piano alimentare Excel (.xlsx)</h2>
          </div>
          <span className="badge badge-forest">Deterministico · Zero AI</span>
        </div>

        <p className="muted">
          Limite dichiarato: 15 MB per file, protezione anti-decompressione e nessuna esecuzione di formule o macro.
          Tutti i calcoli di macro e costi sono eseguiti in locale prima della conferma.
        </p>

        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="sr-only"
          id="excel-file-input"
          onChange={(e) => void handleFileSelection(e.target.files?.[0] ?? null)}
        />

        <div className="row-wrap">
          <label htmlFor="excel-file-input" className="btn btn-primary" style={{ cursor: 'pointer' }}>
            <Upload size={17} />
            <span>{parsing ? 'Lettura in corso...' : 'Scegli file Excel (.xlsx)'}</span>
          </label>
          <span className="muted" style={{ fontSize: '0.8rem' }}>
            Altri formati (PDF guida, CSV, DOCX, scontrini foto) saranno aggiunti in M4.
          </span>
        </div>

        {parseError && <div className="callout callout-danger">{parseError}</div>}
      </section>

      {/* Anteprima strutturata prima della conferma */}
      {preview && (
        <section className="card card-strong stack-md" aria-label="Anteprima importazione Excel">
          <div className="row-between" style={{ flexWrap: 'wrap' }}>
            <div>
              <span className="badge badge-forest">Anteprima da confermare</span>
              <h2 style={{ fontSize: '1.2rem', marginTop: 6 }}>{preview.file_name}</h2>
              <p className="muted tnum">
                {formatFileSize(preview.size_bytes)} · SHA-256 {preview.sha256_hex.slice(0, 12)}… ·{' '}
                {preview.sheets_found.length} fogli riconosciuti ({preview.sheets_found.join(', ')})
              </p>
            </div>
          </div>

          {existingDuplicateDoc && (
            <div className="callout callout-amber">
              <div className="row" style={{ gap: 8 }}>
                <AlertTriangle size={17} />
                <strong>Questo file è già stato importato</strong>
              </div>
              <p style={{ marginTop: 4 }}>
                Esiste già un import confermato con lo stesso contenuto ({existingDuplicateDoc.file_name} del{' '}
                {new Date(existingDuplicateDoc.created_at).toLocaleDateString('it-IT')}). Se confermi di nuovo, gli
                alimenti e le ricette con lo stesso codice verranno aggiornati senza creare duplicati silenziosi e senza
                modificare lo storico dei pasti già registrati.
              </p>
            </div>
          )}

          {/* Conteggi esatti (I02, I03, I08) */}
          <div className="kpi-grid kpi-grid-4">
            <div className="kpi-box">
              <span className="kpi-label">Alimenti</span>
              <span className="kpi-value">{preview.counts.foods}</span>
              <span className="muted" style={{ fontSize: '0.72rem' }}>
                Header R{preview.header_provenance['Alimenti'] ?? '?'}
              </span>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Ricette · Legami</span>
              <span className="kpi-value">
                {preview.counts.recipes} · {preview.counts.recipe_ingredient_links}
              </span>
              <span className="muted" style={{ fontSize: '0.72rem' }}>
                Pasti R{preview.header_provenance['Pasti'] ?? '?'} / Ing. R
                {preview.header_provenance['Ingredienti'] ?? '?'}
              </span>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Pasti previsti</span>
              <span className="kpi-value">{preview.counts.planned_meal_occurrences}</span>
              <span className="muted" style={{ fontSize: '0.72rem' }}>
                {preview.counts.template_days} giorni · 0 consumati creati
              </span>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Misure da Progressi</span>
              <span className="kpi-value">{preview.counts.body_measurements_from_empty_Progressi}</span>
              <span className="muted" style={{ fontSize: '0.72rem' }}>
                Date vuote ignorate
              </span>
            </div>
          </div>

          {/* Media giornaliera e 4 metriche di costo separate (I04, I05, I06) */}
          <div className="grid-2">
            <div className="card stack-xs">
              <h3 className="card-title">Media settimanale del piano</h3>
              <div className="tnum" style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--forest-ink)' }}>
                {formatNumber(preview.daily_average.kcal, 2)} kcal / giorno
              </div>
              <div className="tnum subtitle">
                Proteine {formatGrams(preview.daily_average.protein_g, 2)} · Carboidrati{' '}
                {formatGrams(preview.daily_average.carbohydrate_g, 2)} · Grassi{' '}
                {formatGrams(preview.daily_average.fat_g, 2)} · Fibre{' '}
                {formatGrams(preview.daily_average.fibre_g, 2)}
              </div>
              {x1Recipe && (
                <div className="callout callout-amber" style={{ marginTop: 6 }}>
                  <strong>{x1Recipe.external_source_id} ({x1Recipe.name})</strong>: voce manuale stimata (
                  {formatKcal(x1Recipe.computed_totals.kcal)}, P {formatNumber(x1Recipe.computed_totals.protein_g, 0)}
                  /C {formatNumber(x1Recipe.computed_totals.carbohydrate_g, 0)}/G{' '}
                  {formatNumber(x1Recipe.computed_totals.fat_g, 0)}, {formatEuro(x1Recipe.computed_totals.planned_cost_eur)}
                  ). Nessun ingrediente inventato.
                </div>
              )}
            </div>

            <div className="card stack-xs">
              <h3 className="card-title">Costi separati (dispensa vuota)</h3>
              <div className="data-table-wrap">
                <table className="data-table">
                  <tbody>
                    <tr>
                      <td>Costo porzioni ingredienti</td>
                      <td className="num-col">
                        <strong>{formatEuro(preview.costs_eur.planned_ingredient_portions)}</strong>
                      </td>
                    </tr>
                    <tr>
                      <td>Confezioni da acquistare (cassa)</td>
                      <td className="num-col">
                        <strong>{formatEuro(preview.costs_eur.initial_checkout_empty_pantry)}</strong>
                      </td>
                    </tr>
                    <tr>
                      <td>Cena fuori stimata (separata)</td>
                      <td className="num-col">{formatEuro(preview.costs_eur.separate_restaurant_estimate)}</td>
                    </tr>
                    <tr>
                      <td>Totale teorico piano (porzioni + cena)</td>
                      <td className="num-col">{formatEuro(preview.costs_eur.plan_portions_plus_restaurant)}</td>
                    </tr>
                    <tr>
                      <td>Speso reale (acquisti datati)</td>
                      <td className="num-col">
                        <strong>{formatEuro(preview.costs_eur.actual_purchases_created)}</strong>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Scelta settimana di inizio e destinazioni selettive */}
          <div className="card stack-sm">
            <h3 className="card-title">Scegli cosa importare e da quale lunedì</h3>

            <label className="row" style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={importCatalog}
                onChange={(e) => setImportCatalog(e.target.checked)}
              />
              <span>
                Importa catalogo: <strong>{preview.counts.foods} alimenti</strong> e{' '}
                <strong>{preview.counts.recipes} ricette</strong> ({preview.counts.recipe_ingredient_links} legami)
              </span>
            </label>

            <label className="row" style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={importPlan}
                onChange={(e) => setImportPlan(e.target.checked)}
              />
              <span>
                Importa piano settimanale ({preview.counts.planned_meal_occurrences} pasti previsti; non crea alcun
                pasto consumato)
              </span>
            </label>

            {importPlan && (
              <div className="field" style={{ maxWidth: 320, marginLeft: 24 }}>
                <label htmlFor="week-start-input">Settimana di inizio (lunedì)</label>
                <input
                  id="week-start-input"
                  className="input tnum"
                  type="date"
                  value={weekStartDate}
                  onChange={(e) => setWeekStartDate(getMondayOfWeek(e.target.value))}
                />
                <span className="muted" style={{ fontSize: '0.76rem' }}>
                  Il foglio contiene solo i nomi dei giorni (Lun–Dom): scegli tu il lunedì di attivazione.
                </span>
              </div>
            )}

            {/* Proposta foglio Guida (I09) separata da misure/scenari */}
            {preview.guide && (
              <div className="callout stack-sm" style={{ marginTop: 6 }}>
                <div className="row" style={{ gap: 6 }}>
                  <Info size={16} color="var(--forest)" />
                  <strong>Foglio Guida: proposta obiettivi (facoltativa, separata dalle misure)</strong>
                </div>
                <p className="muted">
                  I valori del referto ({preview.guide.reference_report_items.length} voci) e gli scenari ipotetici (
                  {preview.guide.hypothetical_scenarios.length} voci) sono informativi e{' '}
                  <strong>non vengono importati</strong> come misure corporee né come prescrizioni automatiche.
                </p>
                <label className="row" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={applyGuideTarget}
                    onChange={(e) => setApplyGuideTarget(e.target.checked)}
                  />
                  <span>
                    Applica obiettivi giornalieri proposti al mio profilo (provenienza:{' '}
                    {preview.guide.kcal_source_cell ?? 'media menu'})
                  </span>
                </label>

                {applyGuideTarget && (
                  <div className="form-grid-3" style={{ marginTop: 4 }}>
                    <div className="field">
                      <label htmlFor="gt-kcal">kcal/giorno</label>
                      <input
                        id="gt-kcal"
                        className="input tnum"
                        type="number"
                        value={targetKcal}
                        onChange={(e) => setTargetKcal(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="gt-p">Proteine g</label>
                      <input
                        id="gt-p"
                        className="input tnum"
                        type="number"
                        value={targetProtein}
                        onChange={(e) => setTargetProtein(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="gt-c">Carboidrati g</label>
                      <input
                        id="gt-c"
                        className="input tnum"
                        type="number"
                        value={targetCarbs}
                        onChange={(e) => setTargetCarbs(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="gt-g">Grassi g</label>
                      <input
                        id="gt-g"
                        className="input tnum"
                        type="number"
                        value={targetFat}
                        onChange={(e) => setTargetFat(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="gt-f">Fibre g</label>
                      <input
                        id="gt-f"
                        className="input tnum"
                        type="number"
                        value={targetFibre}
                        onChange={(e) => setTargetFibre(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="gt-date">Valido dal</label>
                      <input
                        id="gt-date"
                        className="input tnum"
                        type="date"
                        value={targetValidFrom}
                        onChange={(e) => setTargetValidFrom(e.target.value)}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {preview.warnings.length > 0 && (
            <div className="callout callout-amber stack-xs">
              <strong>Avvisi rilevati ({preview.warnings.length})</strong>
              {preview.warnings.map((w, idx) => (
                <p key={idx}>• {w}</p>
              ))}
            </div>
          )}

          <div className="row" style={{ justifyContent: 'flex-end', gap: 10 }}>
            <button
              type="button"
              className="btn"
              disabled={confirming}
              onClick={() => void handleCancelPreview()}
            >
              Annulla senza importare
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={confirming || (!importCatalog && !importPlan && !applyGuideTarget)}
              onClick={() => void handleConfirm()}
            >
              <CheckCircle2 size={17} />
              <span>{confirming ? 'Importazione...' : 'Conferma import'}</span>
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
            {documents.map((doc) => (
              <div
                key={doc.id}
                className="card card-strong row-between"
                style={{ padding: '12px 14px', borderRadius: 14 }}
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
                <div className="row" style={{ gap: 8 }}>
                  <span
                    className={`badge ${
                      doc.status === 'confirmed'
                        ? 'badge-forest'
                        : doc.status === 'cancelled'
                          ? 'badge-amber'
                          : ''
                    }`}
                  >
                    {doc.status === 'confirmed'
                      ? 'Confermato'
                      : doc.status === 'cancelled'
                        ? 'Annullato'
                        : doc.status}
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    aria-label={`Elimina ${doc.file_name}`}
                    onClick={() => {
                      void deleteDocument(doc.id).then(() => showToast('Documento eliminato.'));
                    }}
                    style={{ minWidth: 36, padding: '0 8px', color: 'var(--danger)' }}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
