import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { AlertTriangle, Camera, CheckCircle2, Plus, Sparkles, Trash2 } from 'lucide-react';
import { BottomSheet } from '../../components/BottomSheet';
import { useApp } from '../../app/AppContext';
import { formatEuro } from '../../domain/format';
import {
  computeReceiptSummary,
  deriveReceiptMutationUuid,
  matchReceiptDescriptionToFood,
  type ReceiptDraft,
  type ReceiptLineDraft,
} from '../../domain/receipts';
import { computeSha256Hex, DOCUMENT_MAX_PROCESS_BYTES } from '../../import/documentParser';
import type { DocumentRecord, PurchaseItemCategory, Unit } from '../../domain/types';

interface ReceiptVerifySheetProps {
  open: boolean;
  initialFile?: File | null;
  initialDocument?: DocumentRecord | null;
  planWeekStart?: string;
  onClose: () => void;
}

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function createEmptyLine(idx: number): ReceiptLineDraft {
  return {
    id: `rline-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    original_description: '',
    suggested_food_id: null,
    food_name: '',
    item_category: 'extra',
    quantity: null,
    unit: 'g',
    unit_price_eur: null,
    line_total_eur: 0,
    is_discount_or_refund: false,
    selected: true,
    ambiguous_fields: [],
  };
}

export function ReceiptVerifySheet({
  open,
  initialFile = null,
  initialDocument = null,
  planWeekStart,
  onClose,
}: ReceiptVerifySheetProps) {
  const {
    user,
    dataset,
    todayIso,
    archiveDocument,
    updateDocumentMetadata,
    getDocumentDownloadUrl,
    requestAiReceiptExtraction,
    recordPurchase,
    showToast,
  } = useApp();

  const foods = dataset?.foods ?? [];
  const stores = dataset?.stores ?? [];

  const [draft, setDraft] = useState<ReceiptDraft | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [aiStatusMsg, setAiStatusMsg] = useState<string | null>(null);
  const [runningAi, setRunningAi] = useState(false);
  const [confirming, setConfirming] = useState(false);

  // Inizializza quando si apre con un file o un documento archiviato esistente
  useEffect(() => {
    if (!open) return;
    setAiStatusMsg(null);
    let active = true;

    async function bootstrap() {
      if (initialDocument) {
        const meta = (initialDocument.metadata_json ?? {}) as Record<string, unknown>;
        const savedDraft = meta.receipt_draft as ReceiptDraft | undefined;
        if (savedDraft) {
          setDraft({ ...savedDraft, document_id: initialDocument.id });
        } else {
          setDraft({
            document_id: initialDocument.id,
            file_name: initialDocument.file_name,
            file_sha256: initialDocument.sha256_hex,
            store_name: '',
            purchase_date: todayIso,
            date_ambiguous: false,
            document_total_eur: null,
            unattributed_only: false,
            unattributed_total_eur: null,
            lines: [createEmptyLine(0)],
            extraction_source: 'manual',
          });
        }
        if (initialDocument.storage_path) {
          const url = await getDocumentDownloadUrl(initialDocument.storage_path);
          if (active) setPreviewUrl(url);
        }
      } else if (initialFile) {
        await handleReceiptFile(initialFile);
      } else {
        setDraft(null);
        setPreviewUrl(null);
      }
    }

    void bootstrap();
    return () => {
      active = false;
    };
  }, [open, initialFile, initialDocument]);

  async function handleReceiptFile(file: File) {
    if (file.name.toLowerCase().endsWith('.heic') || file.name.toLowerCase().endsWith('.heif')) {
      showToast(
        'Formato HEIC non decodificabile direttamente: convertilo in JPG, PNG o WebP prima di caricare lo scontrino (F03).',
        'error',
      );
      return;
    }
    if (!ALLOWED_IMAGE_MIMES.has(file.type)) {
      showToast('Carica una foto scontrino in formato JPG, PNG o WebP (max 15 MB).', 'error');
      return;
    }
    if (file.size > DOCUMENT_MAX_PROCESS_BYTES) {
      showToast('La foto supera il limite dichiarato di 15 MB.', 'error');
      return;
    }

    setLoadingFile(true);
    setAiStatusMsg(null);
    try {
      const buf = await file.arrayBuffer();
      const sha256 = await computeSha256Hex(buf);

      // Deduplica se lo stesso scontrino è già stato archiviato da questo utente (F07)
      const existingDoc = (dataset?.documents ?? []).find(
        (d) => d.sha256_hex === sha256 && d.destination === 'receipt',
      );

      let docRecord = existingDoc ?? null;
      if (!docRecord) {
        docRecord = await archiveDocument({
          file_name: file.name,
          mime_type: file.type,
          size_bytes: file.size,
          sha256_hex: sha256,
          status: 'to_verify',
          destination: 'receipt',
          parser_version: 'ritmo-receipt-v1',
          metadata_json: {
            kind: 'receipt_image',
            confirmed_batches: [],
          },
          file_blob: file,
        });
      }

      const objUrl = URL.createObjectURL(file);
      setPreviewUrl(objUrl);

      const savedMeta = (docRecord.metadata_json ?? {}) as Record<string, unknown>;
      const prevDraft = savedMeta.receipt_draft as ReceiptDraft | undefined;
      if (prevDraft) {
        setDraft({ ...prevDraft, document_id: docRecord.id });
        showToast('Scontrino già archiviato: ripreso lo stato precedente senza duplicare spese (F07).');
      } else {
        setDraft({
          document_id: docRecord.id,
          file_name: file.name,
          file_sha256: sha256,
          store_name: '',
          purchase_date: todayIso,
          date_ambiguous: false,
          document_total_eur: null,
          unattributed_only: false,
          unattributed_total_eur: null,
          lines: [createEmptyLine(0)],
          extraction_source: 'manual',
        });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore caricamento foto scontrino.', 'error');
    } finally {
      setLoadingFile(false);
    }
  }

  function handleFileInput(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) void handleReceiptFile(f);
  }

  async function handleRequestAiExtraction() {
    if (!draft?.document_id || runningAi) return;
    setRunningAi(true);
    setAiStatusMsg(null);
    try {
      const res = await requestAiReceiptExtraction(draft.document_id);
      if (!res.ai_enabled || !res.extraction) {
        setAiStatusMsg(
          res.error ??
            'AI backend disattivata o non configurata: puoi verificare e inserire manualmente le righe dello scontrino (F02).',
        );
        return;
      }

      const ext = res.extraction;
      const mappedLines: ReceiptLineDraft[] = ext.lines.map((ln, idx) => {
        const match = matchReceiptDescriptionToFood(ln.original_description, foods);
        const ambiguous = [...ln.ambiguous_fields];
        if (!match.confident && !ambiguous.includes('food_match')) {
          ambiguous.push('food_match');
        }
        return {
          id: `ai-${idx}-${Date.now()}`,
          original_description: ln.original_description,
          suggested_food_id: match.food?.id ?? null,
          food_name: match.food?.name ?? ln.original_description,
          item_category: match.food ? 'planned' : 'extra',
          quantity: ln.quantity,
          unit: ln.unit ?? match.food?.unit ?? null,
          unit_price_eur: ln.unit_price_eur,
          line_total_eur: ln.line_total_eur,
          is_discount_or_refund: ln.is_discount_or_refund,
          selected: true,
          ambiguous_fields: ambiguous,
        };
      });

      setDraft((prev) =>
        prev
          ? {
              ...prev,
              store_name: ext.store_name ?? prev.store_name,
              purchase_date: ext.purchase_date ?? prev.purchase_date,
              date_ambiguous: ext.ambiguous_fields.includes('purchase_date') || !ext.purchase_date,
              document_total_eur: ext.document_total_eur,
              lines: mappedLines.length > 0 ? mappedLines : prev.lines,
              extraction_source: 'ai_backend',
              model_used: res.model_used ?? null,
            }
          : prev,
      );
      setAiStatusMsg(
        res.cached
          ? `Estrazione recuperata dalla cache privata (${res.model_used ?? 'AI'}): nessuna nuova chiamata API (F07). Verifica ogni riga prima di confermare.`
          : `Estrazione completata (${res.model_used ?? 'AI'}). Controlla i campi evidenziati come ambigui prima di confermare.`,
      );
    } finally {
      setRunningAi(false);
    }
  }

  const summary = useMemo(() => (draft ? computeReceiptSummary(draft) : null), [draft]);

  function updateLine(id: string, patch: Partial<ReceiptLineDraft>) {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            lines: prev.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)),
          }
        : prev,
    );
  }

  async function handleConfirmReceipt(e: FormEvent) {
    e.preventDefault();
    if (!draft || !summary || !user || confirming) return;

    if (!draft.unattributed_only && summary.selectedLinesCount === 0) {
      showToast('Seleziona almeno una riga dello scontrino oppure attiva "Solo totale non attribuito".', 'error');
      return;
    }

    setConfirming(true);
    try {
      // Chiave deterministica per lotto selezionato (F07: retry/riapertura non duplica mai la spesa!)
      const selectedKey = draft.unattributed_only
        ? `unattributed:${summary.selectedTotalEur}:${draft.purchase_date}`
        : draft.lines
            .filter((l) => l.selected)
            .map((l) => `${l.original_description || l.food_name}|${l.line_total_eur}`)
            .sort()
            .join(';');

      const mutationId = await deriveReceiptMutationUuid(user.id, draft.file_sha256, selectedKey);

      const itemsToSave = draft.unattributed_only
        ? [
            {
              food_id: null,
              food_name_snapshot: `Scontrino non attribuito (${draft.store_name || draft.file_name})`,
              item_category: 'unattributed' as PurchaseItemCategory,
              quantity: null,
              unit: null,
              unit_price_eur: null,
              line_total_eur: summary.selectedTotalEur,
              is_promo: false,
              add_to_pantry: false,
              notes: 'Solo totale scontrino senza attribuzione ingredienti',
            },
          ]
        : draft.lines
            .filter((l) => l.selected)
            .map((l) => {
              const signedTotal = l.is_discount_or_refund
                ? -Math.abs(l.line_total_eur)
                : l.line_total_eur;
              return {
                food_id: l.suggested_food_id,
                food_name_snapshot:
                  l.food_name.trim() || l.original_description.trim() || 'Voce scontrino',
                item_category: l.item_category,
                quantity: l.quantity,
                unit: l.unit,
                unit_price_eur: l.unit_price_eur,
                line_total_eur: signedTotal,
                is_promo: l.is_discount_or_refund,
                linked_plan_week_start: l.item_category === 'planned' ? (planWeekStart ?? null) : null,
                add_to_pantry: Boolean(l.suggested_food_id && l.quantity && l.quantity > 0 && !l.is_discount_or_refund),
                notes: l.original_description ? `Scontrino: ${l.original_description}` : null,
              };
            });

      const { deduplicated } = await recordPurchase(
        {
          purchase_date: draft.purchase_date,
          store_name: draft.store_name.trim() || 'Scontrino',
          purchase_kind: 'grocery',
          total_eur: summary.selectedTotalEur,
          source_document_id: draft.document_id,
          notes:
            summary.excludedLinesCount > 0 && !draft.unattributed_only
              ? `Conferma parziale scontrino (${summary.selectedLinesCount}/${summary.totalLinesCount} righe; ${summary.excludedLinesCount} escluse)`
              : `Da scontrino ${draft.file_name}`,
          items: itemsToSave,
        },
        mutationId,
      );

      // Conserva lo stato delle righe non selezionate sul documento per conferme parziali (SPEC §6)
      if (draft.document_id) {
        const remainingLines = draft.unattributed_only
          ? []
          : draft.lines.filter((l) => !l.selected);
        await updateDocumentMetadata(draft.document_id, {
          status: remainingLines.length === 0 ? 'confirmed' : 'to_verify',
          metadata_json: {
            kind: 'receipt_image',
            last_confirmed_total_eur: summary.selectedTotalEur,
            last_confirmed_lines_count: summary.selectedLinesCount,
            receipt_draft: {
              ...draft,
              lines: remainingLines.length > 0 ? remainingLines : draft.lines,
            },
          },
        });
      }

      showToast(
        deduplicated
          ? 'Questo scontrino era già stato confermato: nessun doppio acquisto creato (F07).'
          : `Scontrino registrato: ${summary.selectedLinesCount} righe confermate per ${formatEuro(summary.selectedTotalEur)}.`,
      );
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore conferma scontrino.', 'error');
    } finally {
      setConfirming(false);
    }
  }

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Verifica lo scontrino"
      subtitle="Carica la foto privata, verifica ogni riga o registra il solo totale. La conferma è transazionale e idempotente."
    >
      <div className="stack-md">
        {/* Upload foto scontrino se non ancora caricata */}
        {!draft && (
          <div className="card card-strong stack-sm" style={{ textAlign: 'center' }}>
            <Camera size={28} color="var(--forest)" style={{ margin: '0 auto' }} />
            <p className="subtitle">
              Seleziona o scatta una foto dello scontrino (JPG, PNG o WebP, max 15 MB).
              Resta archiviata nel tuo spazio privato.
            </p>
            <input
              id="receipt-photo-upload"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={handleFileInput}
            />
            <label htmlFor="receipt-photo-upload" className="btn btn-primary" style={{ cursor: 'pointer', margin: '0 auto' }}>
              <Camera size={16} /> {loadingFile ? 'Archiviazione...' : 'Carica foto scontrino'}
            </label>
          </div>
        )}

        {draft && summary && (
          <form onSubmit={handleConfirmReceipt} className="stack-sm">
            {/* Anteprima foto scontrino + bottone AI opzionale trasparente */}
            <div className="card card-strong stack-xs" style={{ padding: 12 }}>
              <div className="row-between" style={{ flexWrap: 'wrap' }}>
                <div>
                  <strong style={{ fontSize: '0.88rem' }}>{draft.file_name}</strong>
                  <div className="muted tnum" style={{ fontSize: '0.74rem' }}>
                    SHA-256 {draft.file_sha256.slice(0, 12)}… · Origine:{' '}
                    {draft.extraction_source === 'ai_backend' ? `AI (${draft.model_used})` : 'Verifica manuale'}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-soft btn-sm"
                  disabled={runningAi}
                  onClick={() => void handleRequestAiExtraction()}
                >
                  <Sparkles size={14} />{' '}
                  {runningAi ? 'Estrazione...' : 'Estrai con AI (opzionale)'}
                </button>
              </div>

              {previewUrl && (
                <img
                  src={previewUrl}
                  alt={`Anteprima scontrino ${draft.file_name}`}
                  style={{
                    width: '100%',
                    maxHeight: 200,
                    objectFit: 'contain',
                    borderRadius: 10,
                    background: 'var(--bg)',
                    border: '1px solid var(--border)',
                  }}
                />
              )}

              {aiStatusMsg && <div className="callout callout-amber">{aiStatusMsg}</div>}
            </div>

            {/* Testata scontrino: negozio, data e totale documento */}
            <datalist id="ritmo-receipt-stores">
              {stores.map((s) => (
                <option key={s.id} value={s.name} />
              ))}
            </datalist>

            <div className="form-grid-3">
              <div className="field">
                <label htmlFor="rcp-store">Negozio</label>
                <input
                  id="rcp-store"
                  list="ritmo-receipt-stores"
                  className="input"
                  placeholder="Es. Esselunga, Lidl"
                  value={draft.store_name}
                  onChange={(e) => setDraft({ ...draft, store_name: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="rcp-date">
                  Data scontrino {draft.date_ambiguous && <span className="badge badge-amber">Da verificare</span>}
                </label>
                <input
                  id="rcp-date"
                  className="input tnum"
                  type="date"
                  value={draft.purchase_date}
                  onChange={(e) =>
                    setDraft({ ...draft, purchase_date: e.target.value, date_ambiguous: false })
                  }
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="rcp-doc-tot">Totale scontrino €</label>
                <input
                  id="rcp-doc-tot"
                  className="input tnum"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Es. 18,93"
                  value={draft.document_total_eur ?? ''}
                  onChange={(e) => {
                    const v = e.target.value.trim().replace(',', '.');
                    const n = Number(v);
                    setDraft({
                      ...draft,
                      document_total_eur: v === '' ? null : Number.isFinite(n) ? n : draft.document_total_eur,
                    });
                  }}
                />
              </div>
            </div>

            {/* Opzione Solo totale non attribuito (non inventa ingredienti, escluso da confronto prezzi prodotto) */}
            <label className="row" style={{ cursor: 'pointer', fontSize: '0.84rem' }}>
              <input
                type="checkbox"
                checked={draft.unattributed_only}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    unattributed_only: e.target.checked,
                    unattributed_total_eur: draft.unattributed_total_eur ?? draft.document_total_eur,
                  })
                }
              />
              <span>
                Registra <strong>solo totale non attribuito</strong> (non crea ingredienti e non altera il confronto prezzi per prodotto)
              </span>
            </label>

            {draft.unattributed_only ? (
              <div className="field">
                <label htmlFor="rcp-unattr-tot">Importo totale pagato (€) *</label>
                <input
                  id="rcp-unattr-tot"
                  className="input tnum"
                  type="number"
                  step="0.01"
                  min="0"
                  value={draft.unattributed_total_eur ?? ''}
                  onChange={(e) => {
                    const n = Number(e.target.value.replace(',', '.'));
                    setDraft({ ...draft, unattributed_total_eur: Number.isFinite(n) ? n : 0 });
                  }}
                  required
                />
              </div>
            ) : (
              <div className="stack-xs">
                <div className="row-between">
                  <strong style={{ fontSize: '0.9rem' }}>
                    Righe scontrino ({summary.selectedLinesCount}/{summary.totalLinesCount} selezionate)
                  </strong>
                  <button
                    type="button"
                    className="btn btn-soft btn-sm"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        lines: [...draft.lines, createEmptyLine(draft.lines.length)],
                      })
                    }
                  >
                    <Plus size={14} /> Aggiungi riga
                  </button>
                </div>

                {draft.lines.map((ln, idx) => (
                  <div
                    key={ln.id}
                    className="card card-strong stack-xs"
                    style={{
                      padding: 10,
                      borderRadius: 12,
                      opacity: ln.selected ? 1 : 0.55,
                      borderColor:
                        ln.selected && ln.ambiguous_fields.length > 0
                          ? 'var(--amber)'
                          : ln.selected
                            ? 'var(--forest-soft-border)'
                            : 'var(--border)',
                    }}
                  >
                    <div className="row-between">
                      <label className="row" style={{ cursor: 'pointer', gap: 8 }}>
                        <input
                          type="checkbox"
                          checked={ln.selected}
                          onChange={(e) => updateLine(ln.id, { selected: e.target.checked })}
                        />
                        <strong style={{ fontSize: '0.84rem' }}>Riga #{idx + 1}</strong>
                        {ln.ambiguous_fields.length > 0 && (
                          <span className="badge badge-amber">
                            <AlertTriangle size={11} /> Da verificare
                          </span>
                        )}
                      </label>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-label={`Rimuovi riga ${idx + 1}`}
                        style={{ color: 'var(--danger)', minWidth: 32, padding: '0 6px' }}
                        onClick={() =>
                          setDraft({
                            ...draft,
                            lines: draft.lines.filter((x) => x.id !== ln.id),
                          })
                        }
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>

                    <div className="form-grid-2">
                      <div className="field">
                        <label>Descrizione originale / voce</label>
                        <input
                          className="input"
                          placeholder="Es. PETTO POLLO 500G"
                          value={ln.original_description}
                          onChange={(e) => {
                            const desc = e.target.value;
                            const match = matchReceiptDescriptionToFood(desc, foods);
                            updateLine(ln.id, {
                              original_description: desc,
                              food_name: ln.food_name || desc,
                              suggested_food_id: match.confident ? match.food?.id ?? ln.suggested_food_id : ln.suggested_food_id,
                            });
                          }}
                        />
                      </div>
                      <div className="field">
                        <label>Alimento catalogo (opz.)</label>
                        <select
                          className="select"
                          value={ln.suggested_food_id ?? ''}
                          onChange={(e) => {
                            const fid = e.target.value || null;
                            const f = fid ? foods.find((x) => x.id === fid) : null;
                            updateLine(ln.id, {
                              suggested_food_id: fid,
                              food_name: f ? f.name : ln.original_description,
                              unit: f ? f.unit : ln.unit,
                              item_category: fid ? 'planned' : 'extra',
                              ambiguous_fields: ln.ambiguous_fields.filter((k) => k !== 'food_match'),
                            });
                          }}
                        >
                          <option value="">Voce libera / fuori catalogo</option>
                          {foods.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name} ({f.unit})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="form-grid-3">
                      <div className="field">
                        <label>Quantità</label>
                        <input
                          className="input tnum"
                          type="number"
                          step="any"
                          min="0"
                          placeholder="Opz."
                          value={ln.quantity ?? ''}
                          onChange={(e) => {
                            const v = e.target.value.trim().replace(',', '.');
                            const n = Number(v);
                            updateLine(ln.id, {
                              quantity: v === '' ? null : Number.isFinite(n) && n > 0 ? n : ln.quantity,
                            });
                          }}
                        />
                      </div>
                      <div className="field">
                        <label>Unità</label>
                        <select
                          className="select"
                          value={ln.unit ?? 'g'}
                          onChange={(e) => updateLine(ln.id, { unit: e.target.value as Unit })}
                        >
                          <option value="g">g</option>
                          <option value="ml">ml</option>
                          <option value="pz">pz</option>
                          <option value="porzione">porzione</option>
                        </select>
                      </div>
                      <div className="field">
                        <label>Totale riga € *</label>
                        <input
                          className="input tnum"
                          type="number"
                          step="0.01"
                          min="0"
                          value={ln.line_total_eur}
                          onChange={(e) => {
                            const n = Number(e.target.value.replace(',', '.'));
                            updateLine(ln.id, {
                              line_total_eur: Number.isFinite(n) ? n : 0,
                              ambiguous_fields: ln.ambiguous_fields.filter((k) => k !== 'price'),
                            });
                          }}
                          required={ln.selected}
                        />
                      </div>
                    </div>

                    <label className="row" style={{ cursor: 'pointer', fontSize: '0.78rem' }}>
                      <input
                        type="checkbox"
                        checked={ln.is_discount_or_refund}
                        onChange={(e) =>
                          updateLine(ln.id, { is_discount_or_refund: e.target.checked })
                        }
                      />
                      <span>Sconto / reso (sottratto dal totale scontrino)</span>
                    </label>
                  </div>
                ))}
              </div>
            )}

            {/* Riepilogo deterministico totale selezionato vs totale scontrino (F05, F06) */}
            <div className="callout callout-forest stack-xs tnum">
              <div className="row-between">
                <span>
                  Totale selezionato ({summary.selectedLinesCount}{' '}
                  {summary.selectedLinesCount === 1 ? 'voce' : 'voci'}):
                </span>
                <strong style={{ fontSize: '1.08rem' }}>{formatEuro(summary.selectedTotalEur)}</strong>
              </div>
              {summary.documentTotalEur !== null && (
                <div className="row-between" style={{ fontSize: '0.82rem' }}>
                  <span>Totale documento scontrino:</span>
                  <span>{formatEuro(summary.documentTotalEur)}</span>
                </div>
              )}
              {summary.differenceFromDocumentEur !== null &&
                Math.abs(summary.differenceFromDocumentEur) >= 0.01 && (
                  <div className="muted" style={{ fontSize: '0.78rem' }}>
                    Differenza rispetto allo scontrino:{' '}
                    <strong>{formatEuro(summary.differenceFromDocumentEur)}</strong>
                    {summary.excludedLinesCount > 0
                      ? ` (${summary.excludedLinesCount} righe deselezionate rimarranno verificabili nel documento)`
                      : ' (controlla eventuali sconti o righe mancanti)'}
                  </div>
                )}
            </div>

            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                Annulla
              </button>
              <button type="submit" className="btn btn-primary" disabled={confirming}>
                <CheckCircle2 size={16} />
                {confirming
                  ? 'Registrazione...'
                  : `Conferma ${summary.selectedLinesCount} ${summary.selectedLinesCount === 1 ? 'voce' : 'voci'} (${formatEuro(summary.selectedTotalEur)})`}
              </button>
            </div>
          </form>
        )}
      </div>
    </BottomSheet>
  );
}
