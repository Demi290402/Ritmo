import { useEffect, useMemo, useState } from 'react';
import { SlidersHorizontal, Table2 } from 'lucide-react';
import type {
  ManualExcelMappingConfig,
  RawSheetPreview,
} from '../../import/excelPlanParser';

interface ExcelColumnMapperCardProps {
  sheets: RawSheetPreview[];
  onApplyMapping: (config: ManualExcelMappingConfig) => Promise<void>;
  busy?: boolean;
}

function colLetter(idx: number): string {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function ExcelColumnMapperCard({
  sheets,
  onApplyMapping,
  busy = false,
}: ExcelColumnMapperCardProps) {
  const [sheetName, setSheetName] = useState(sheets[0]?.sheetName ?? '');
  const [mode, setMode] = useState<'weekly_plan' | 'foods_catalog'>('weekly_plan');
  const [headerRowNumber, setHeaderRowNumber] = useState<number>(1);

  // Colonne selezionate (-1 = non mappata)
  const [dayCol, setDayCol] = useState<number>(0);
  const [slotCol, setSlotCol] = useState<number>(1);
  const [titleCol, setTitleCol] = useState<number>(2);
  const [quantityCol, setQuantityCol] = useState<number>(-1);
  const [foodNameCol, setFoodNameCol] = useState<number>(0);
  const [unitCol, setUnitCol] = useState<number>(-1);
  const [kcalCol, setKcalCol] = useState<number>(-1);
  const [proteinCol, setProteinCol] = useState<number>(-1);
  const [carbsCol, setCarbsCol] = useState<number>(-1);
  const [fatCol, setFatCol] = useState<number>(-1);
  const [fibreCol, setFibreCol] = useState<number>(-1);
  const [notesCol, setNotesCol] = useState<number>(-1);

  const selectedSheet = useMemo(
    () => sheets.find((s) => s.sheetName === sheetName) ?? sheets[0] ?? null,
    [sheets, sheetName],
  );

  useEffect(() => {
    if (!selectedSheet) return;
    const firstRow = selectedSheet.rows[0]?.rowNumber ?? 1;
    setHeaderRowNumber(firstRow);
    setDayCol(selectedSheet.maxCols >= 3 ? 0 : -1);
    setSlotCol(selectedSheet.maxCols >= 2 ? (selectedSheet.maxCols >= 3 ? 1 : 0) : -1);
    setTitleCol(selectedSheet.maxCols >= 3 ? 2 : selectedSheet.maxCols >= 2 ? 1 : 0);
    setFoodNameCol(0);
    setKcalCol(selectedSheet.maxCols >= 2 ? 1 : -1);
  }, [selectedSheet?.sheetName]);

  const columnOptions = useMemo(() => {
    if (!selectedSheet) return [];
    const headerRowObj =
      selectedSheet.rows.find((r) => r.rowNumber === headerRowNumber) ?? selectedSheet.rows[0];
    const count = Math.max(selectedSheet.maxCols, headerRowObj?.cells.length ?? 0);
    return Array.from({ length: count }, (_, idx) => {
      const sample = headerRowObj?.cells[idx]?.trim() || '';
      const shortSample = sample.length > 28 ? `${sample.slice(0, 26)}…` : sample;
      return {
        idx,
        label: shortSample ? `Col ${colLetter(idx)} — ${shortSample}` : `Col ${colLetter(idx)}`,
      };
    });
  }, [selectedSheet, headerRowNumber]);

  if (!selectedSheet) return null;

  const optOrNull = (n: number) => (n >= 0 ? n : null);

  async function handleSubmit() {
    await onApplyMapping({
      sheetName: selectedSheet!.sheetName,
      mode,
      headerRowNumber,
      dayCol: optOrNull(dayCol),
      slotCol: optOrNull(slotCol),
      titleCol: optOrNull(titleCol),
      quantityCol: optOrNull(quantityCol),
      foodNameCol: optOrNull(foodNameCol),
      unitCol: optOrNull(unitCol),
      kcalCol: optOrNull(kcalCol),
      proteinCol: optOrNull(proteinCol),
      carbsCol: optOrNull(carbsCol),
      fatCol: optOrNull(fatCol),
      fibreCol: optOrNull(fibreCol),
      notesCol: optOrNull(notesCol),
    });
  }

  return (
    <div className="card stack-sm" style={{ background: 'var(--surface-soft)' }}>
      <div className="row" style={{ gap: 8 }}>
        <SlidersHorizontal size={17} color="var(--forest)" />
        <h3 className="card-title">Scelta foglio e mappatura colonne Excel</h3>
      </div>

      <p className="muted" style={{ fontSize: '0.82rem' }}>
        Puoi importare qualsiasi foglio Excel scegliendo quali colonne contengono i pasti o gli
        alimenti, senza dover rinominare i fogli del file originale.
      </p>

      <div className="form-grid-3">
        <div className="field">
          <label htmlFor="map-sheet">Foglio Excel</label>
          <select
            id="map-sheet"
            className="select"
            value={selectedSheet.sheetName}
            onChange={(e) => setSheetName(e.target.value)}
          >
            {sheets.map((s) => (
              <option key={s.sheetName} value={s.sheetName}>
                {s.sheetName} ({s.totalRows} righe)
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="map-mode">Tipo di import</label>
          <select
            id="map-mode"
            className="select"
            value={mode}
            onChange={(e) => setMode(e.target.value as 'weekly_plan' | 'foods_catalog')}
          >
            <option value="weekly_plan">Piano alimentare (pasti/giorni)</option>
            <option value="foods_catalog">Catalogo alimenti (valori per 100)</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="map-header-row">Riga intestazione</label>
          <select
            id="map-header-row"
            className="select tnum"
            value={headerRowNumber}
            onChange={(e) => setHeaderRowNumber(Number(e.target.value))}
          >
            <option value={0}>Nessuna intestazione (inizia da riga 1)</option>
            {selectedSheet.rows.slice(0, 12).map((r) => (
              <option key={r.rowNumber} value={r.rowNumber}>
                Riga {r.rowNumber} ({r.cells.filter(Boolean).slice(0, 3).join(' · ').slice(0, 35)})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Anteprima prime 6 righe reali del foglio selezionato */}
      {selectedSheet.rows.length > 0 && (
        <div className="stack-xs">
          <div className="row" style={{ gap: 6, fontSize: '0.78rem', color: 'var(--text-muted)' }}>
            <Table2 size={14} />
            <span>Anteprima prime righe di «{selectedSheet.sheetName}»</span>
          </div>
          <div className="data-table-wrap">
            <table className="data-table" style={{ fontSize: '0.78rem' }}>
              <thead>
                <tr>
                  <th>Riga</th>
                  {columnOptions.slice(0, 8).map((c) => (
                    <th key={c.idx}>Col {colLetter(c.idx)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {selectedSheet.rows.slice(0, 6).map((r) => (
                  <tr
                    key={r.rowNumber}
                    style={
                      r.rowNumber === headerRowNumber
                        ? { background: 'var(--forest-soft)', fontWeight: 700 }
                        : undefined
                    }
                  >
                    <td className="tnum">R{r.rowNumber}</td>
                    {columnOptions.slice(0, 8).map((c) => (
                      <td key={c.idx}>{(r.cells[c.idx] ?? '').slice(0, 42) || '—'}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Selettori colonne */}
      {mode === 'weekly_plan' ? (
        <div className="form-grid-3">
          <div className="field">
            <label htmlFor="map-day">Giorno (facoltativo)</label>
            <select id="map-day" className="select" value={dayCol} onChange={(e) => setDayCol(Number(e.target.value))}>
              <option value={-1}>Non presente (giornata tipo)</option>
              {columnOptions.map((c) => (
                <option key={c.idx} value={c.idx}>{c.label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="map-slot">Pasto / Slot (es. Colazione)</label>
            <select id="map-slot" className="select" value={slotCol} onChange={(e) => setSlotCol(Number(e.target.value))}>
              <option value={-1}>Non presente (usa Pranzo)</option>
              {columnOptions.map((c) => (
                <option key={c.idx} value={c.idx}>{c.label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="map-title">Descrizione / Piatto *</label>
            <select id="map-title" className="select" value={titleCol} onChange={(e) => setTitleCol(Number(e.target.value))}>
              {columnOptions.map((c) => (
                <option key={c.idx} value={c.idx}>{c.label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="map-qty">Quantità (facoltativa)</label>
            <select id="map-qty" className="select" value={quantityCol} onChange={(e) => setQuantityCol(Number(e.target.value))}>
              <option value={-1}>—</option>
              {columnOptions.map((c) => (
                <option key={c.idx} value={c.idx}>{c.label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="map-kcal">kcal (facoltativa)</label>
            <select id="map-kcal" className="select" value={kcalCol} onChange={(e) => setKcalCol(Number(e.target.value))}>
              <option value={-1}>— (non inventare)</option>
              {columnOptions.map((c) => (
                <option key={c.idx} value={c.idx}>{c.label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="map-notes">Note (facoltativa)</label>
            <select id="map-notes" className="select" value={notesCol} onChange={(e) => setNotesCol(Number(e.target.value))}>
              <option value={-1}>—</option>
              {columnOptions.map((c) => (
                <option key={c.idx} value={c.idx}>{c.label}</option>
              ))}
            </select>
          </div>
        </div>
      ) : (
        <div className="form-grid-3">
          <div className="field">
            <label htmlFor="map-fname">Nome alimento *</label>
            <select id="map-fname" className="select" value={foodNameCol} onChange={(e) => setFoodNameCol(Number(e.target.value))}>
              {columnOptions.map((c) => (
                <option key={c.idx} value={c.idx}>{c.label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="map-fkcal">kcal / 100 *</label>
            <select id="map-fkcal" className="select" value={kcalCol} onChange={(e) => setKcalCol(Number(e.target.value))}>
              <option value={-1}>Seleziona colonna</option>
              {columnOptions.map((c) => (
                <option key={c.idx} value={c.idx}>{c.label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="map-funit">Unità (g/ml/pz)</label>
            <select id="map-funit" className="select" value={unitCol} onChange={(e) => setUnitCol(Number(e.target.value))}>
              <option value={-1}>Default: g</option>
              {columnOptions.map((c) => (
                <option key={c.idx} value={c.idx}>{c.label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="map-fp">Proteine / 100</label>
            <select id="map-fp" className="select" value={proteinCol} onChange={(e) => setProteinCol(Number(e.target.value))}>
              <option value={-1}>—</option>
              {columnOptions.map((c) => (
                <option key={c.idx} value={c.idx}>{c.label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="map-fc">Carboidrati / 100</label>
            <select id="map-fc" className="select" value={carbsCol} onChange={(e) => setCarbsCol(Number(e.target.value))}>
              <option value={-1}>—</option>
              {columnOptions.map((c) => (
                <option key={c.idx} value={c.idx}>{c.label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="map-fg">Grassi / 100</label>
            <select id="map-fg" className="select" value={fatCol} onChange={(e) => setFatCol(Number(e.target.value))}>
              <option value={-1}>—</option>
              {columnOptions.map((c) => (
                <option key={c.idx} value={c.idx}>{c.label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="map-ff">Fibre / 100</label>
            <select id="map-ff" className="select" value={fibreCol} onChange={(e) => setFibreCol(Number(e.target.value))}>
              <option value={-1}>—</option>
              {columnOptions.map((c) => (
                <option key={c.idx} value={c.idx}>{c.label}</option>
              ))}
            </select>
          </div>
        </div>
      )}

      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button
          type="button"
          className="btn btn-soft btn-sm"
          disabled={busy || (mode === 'foods_catalog' && kcalCol < 0)}
          onClick={() => void handleSubmit()}
        >
          Applica mappatura e aggiorna anteprima
        </button>
      </div>
    </div>
  );
}
