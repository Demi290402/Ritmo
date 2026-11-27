import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle } from 'lucide-react';
import { BottomSheet } from '../../components/BottomSheet';
import { useApp } from '../../app/AppContext';
import {
  BODY_SOURCE_LABELS_IT,
  checkMeasurementPlausibility,
  computeBodyCompositionDerived,
} from '../../domain/body';
import { formatNumber } from '../../domain/format';
import type { BodyMeasurement, BodyMeasurementSource } from '../../domain/types';

interface MeasurementSheetProps {
  open: boolean;
  editing: BodyMeasurement | null;
  latestMeasurement: BodyMeasurement | null;
  onClose: () => void;
}

function parseOptNum(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function MeasurementSheet({
  open,
  editing,
  latestMeasurement,
  onClose,
}: MeasurementSheetProps) {
  const { todayIso, logBodyMeasurement, updateBodyMeasurement, showToast } = useApp();

  const [measureDate, setMeasureDate] = useState(todayIso);
  const [sourceKind, setSourceKind] = useState<BodyMeasurementSource>('manual');
  const [deviceName, setDeviceName] = useState('');
  const [conditionsNote, setConditionsNote] = useState('');

  // Peso e composizione
  const [weightKg, setWeightKg] = useState('');
  const [bodyFatPct, setBodyFatPct] = useState('');
  const [smmKg, setSmmKg] = useState('');
  const [measuredFmKg, setMeasuredFmKg] = useState('');
  const [measuredFfmKg, setMeasuredFfmKg] = useState('');
  const [bmrKcal, setBmrKcal] = useState('');
  const [visceralLevel, setVisceralLevel] = useState('');

  // Circonferenze
  const [showCircumferences, setShowCircumferences] = useState(false);
  const [waistCm, setWaistCm] = useState('');
  const [waistSite, setWaistSite] = useState('');
  const [neckCm, setNeckCm] = useState('');
  const [chestCm, setChestCm] = useState('');
  const [hipsCm, setHipsCm] = useState('');
  const [armLRel, setArmLRel] = useState('');
  const [armRRel, setArmRRel] = useState('');
  const [armLFlex, setArmLFlex] = useState('');
  const [armRFlex, setArmRFlex] = useState('');
  const [thighL, setThighL] = useState('');
  const [thighR, setThighR] = useState('');
  const [calfL, setCalfL] = useState('');
  const [calfR, setCalfR] = useState('');

  const [notes, setNotes] = useState('');
  const [confirmedPlausibility, setConfirmedPlausibility] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setConfirmedPlausibility(false);
    if (editing) {
      setMeasureDate(editing.measure_date);
      setSourceKind(editing.source_kind);
      setDeviceName(editing.device_name ?? '');
      setConditionsNote(editing.conditions_note ?? '');
      setWeightKg(editing.weight_kg !== null ? String(editing.weight_kg) : '');
      setBodyFatPct(editing.body_fat_pct !== null ? String(editing.body_fat_pct) : '');
      setSmmKg(editing.skeletal_muscle_mass_kg !== null ? String(editing.skeletal_muscle_mass_kg) : '');
      setMeasuredFmKg(editing.measured_fat_mass_kg !== null ? String(editing.measured_fat_mass_kg) : '');
      setMeasuredFfmKg(
        editing.measured_fat_free_mass_kg !== null ? String(editing.measured_fat_free_mass_kg) : '',
      );
      setBmrKcal(editing.bmr_kcal !== null ? String(editing.bmr_kcal) : '');
      setVisceralLevel(editing.visceral_level !== null ? String(editing.visceral_level) : '');

      const hasCirc = [
        editing.waist_cm,
        editing.neck_cm,
        editing.chest_cm,
        editing.hips_cm,
        editing.arm_left_relaxed_cm,
        editing.arm_right_relaxed_cm,
        editing.arm_left_flexed_cm,
        editing.arm_right_flexed_cm,
        editing.thigh_left_cm,
        editing.thigh_right_cm,
        editing.calf_left_cm,
        editing.calf_right_cm,
      ].some((v) => v !== null);
      setShowCircumferences(hasCirc);
      setWaistCm(editing.waist_cm !== null ? String(editing.waist_cm) : '');
      setWaistSite(editing.waist_site ?? '');
      setNeckCm(editing.neck_cm !== null ? String(editing.neck_cm) : '');
      setChestCm(editing.chest_cm !== null ? String(editing.chest_cm) : '');
      setHipsCm(editing.hips_cm !== null ? String(editing.hips_cm) : '');
      setArmLRel(editing.arm_left_relaxed_cm !== null ? String(editing.arm_left_relaxed_cm) : '');
      setArmRRel(editing.arm_right_relaxed_cm !== null ? String(editing.arm_right_relaxed_cm) : '');
      setArmLFlex(editing.arm_left_flexed_cm !== null ? String(editing.arm_left_flexed_cm) : '');
      setArmRFlex(editing.arm_right_flexed_cm !== null ? String(editing.arm_right_flexed_cm) : '');
      setThighL(editing.thigh_left_cm !== null ? String(editing.thigh_left_cm) : '');
      setThighR(editing.thigh_right_cm !== null ? String(editing.thigh_right_cm) : '');
      setCalfL(editing.calf_left_cm !== null ? String(editing.calf_left_cm) : '');
      setCalfR(editing.calf_right_cm !== null ? String(editing.calf_right_cm) : '');
      setNotes(editing.notes ?? '');
    } else {
      setMeasureDate(todayIso);
      setSourceKind('manual');
      setDeviceName('');
      setConditionsNote('');
      setWeightKg('');
      setBodyFatPct('');
      setSmmKg('');
      setMeasuredFmKg('');
      setMeasuredFfmKg('');
      setBmrKcal('');
      setVisceralLevel('');
      setShowCircumferences(false);
      setWaistCm('');
      setWaistSite('');
      setNeckCm('');
      setChestCm('');
      setHipsCm('');
      setArmLRel('');
      setArmRRel('');
      setArmLFlex('');
      setArmRFlex('');
      setThighL('');
      setThighR('');
      setCalfL('');
      setCalfR('');
      setNotes('');
    }
  }, [open, editing, todayIso]);

  const draftPayload = useMemo(
    () => ({
      measure_date: measureDate,
      source_kind: sourceKind,
      device_name: deviceName.trim() || null,
      conditions_note: conditionsNote.trim() || null,
      weight_kg: parseOptNum(weightKg),
      body_fat_pct: parseOptNum(bodyFatPct),
      measured_fat_mass_kg: parseOptNum(measuredFmKg),
      measured_fat_free_mass_kg: parseOptNum(measuredFfmKg),
      skeletal_muscle_mass_kg: parseOptNum(smmKg),
      bmr_kcal: parseOptNum(bmrKcal) !== null ? Math.round(parseOptNum(bmrKcal)!) : null,
      visceral_level: parseOptNum(visceralLevel),
      waist_cm: parseOptNum(waistCm),
      waist_site: waistSite.trim() || null,
      neck_cm: parseOptNum(neckCm),
      chest_cm: parseOptNum(chestCm),
      hips_cm: parseOptNum(hipsCm),
      arm_left_relaxed_cm: parseOptNum(armLRel),
      arm_right_relaxed_cm: parseOptNum(armRRel),
      arm_left_flexed_cm: parseOptNum(armLFlex),
      arm_right_flexed_cm: parseOptNum(armRFlex),
      thigh_left_cm: parseOptNum(thighL),
      thigh_right_cm: parseOptNum(thighR),
      calf_left_cm: parseOptNum(calfL),
      calf_right_cm: parseOptNum(calfR),
      notes: notes.trim() || null,
    }),
    [
      measureDate,
      sourceKind,
      deviceName,
      conditionsNote,
      weightKg,
      bodyFatPct,
      measuredFmKg,
      measuredFfmKg,
      smmKg,
      bmrKcal,
      visceralLevel,
      waistCm,
      waistSite,
      neckCm,
      chestCm,
      hipsCm,
      armLRel,
      armRRel,
      armLFlex,
      armRFlex,
      thighL,
      thighR,
      calfL,
      calfR,
      notes,
    ],
  );

  const derived = useMemo(() => computeBodyCompositionDerived(draftPayload), [draftPayload]);
  const plausibilityWarnings = useMemo(
    () =>
      checkMeasurementPlausibility(
        draftPayload,
        editing && latestMeasurement?.id === editing.id ? null : latestMeasurement,
      ),
    [draftPayload, editing, latestMeasurement],
  );

  const hasAnyValue = [
    draftPayload.weight_kg,
    draftPayload.body_fat_pct,
    draftPayload.measured_fat_mass_kg,
    draftPayload.measured_fat_free_mass_kg,
    draftPayload.skeletal_muscle_mass_kg,
    draftPayload.bmr_kcal,
    draftPayload.visceral_level,
    draftPayload.waist_cm,
    draftPayload.neck_cm,
    draftPayload.chest_cm,
    draftPayload.hips_cm,
    draftPayload.arm_left_relaxed_cm,
    draftPayload.arm_right_relaxed_cm,
    draftPayload.arm_left_flexed_cm,
    draftPayload.arm_right_flexed_cm,
    draftPayload.thigh_left_cm,
    draftPayload.thigh_right_cm,
    draftPayload.calf_left_cm,
    draftPayload.calf_right_cm,
  ].some((v) => v !== null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!hasAnyValue) {
      showToast('Inserisci almeno un valore (peso, composizione o circonferenza).', 'error');
      return;
    }
    if (plausibilityWarnings.length > 0 && !confirmedPlausibility) {
      showToast('Controlla gli avvisi di plausibilità e spunta la conferma se i dati sono corretti.', 'error');
      return;
    }

    setSaving(true);
    try {
      if (editing) {
        await updateBodyMeasurement(editing.id, draftPayload);
        showToast('Misurazione aggiornata (i target nutrizionali non vengono modificati).');
      } else {
        await logBodyMeasurement(draftPayload);
        showToast('Misurazione registrata (i target nutrizionali restano invariati).');
      }
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore salvataggio misurazione.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={editing ? 'Modifica misurazione' : 'Registra misurazione corporea'}
      subtitle="I campi vuoti restano assenti (mai 0). Queste misure non riducono né modificano mai le calorie del tuo profilo."
    >
      <form onSubmit={handleSubmit} className="stack-sm">
        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="bm-date">Data misurazione *</label>
            <input
              id="bm-date"
              className="input tnum"
              type="date"
              value={measureDate}
              onChange={(e) => setMeasureDate(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="bm-source">Fonte / metodo</label>
            <select
              id="bm-source"
              className="select"
              value={sourceKind}
              onChange={(e) => setSourceKind(e.target.value as BodyMeasurementSource)}
            >
              {(Object.entries(BODY_SOURCE_LABELS_IT) as Array<[BodyMeasurementSource, string]>).map(
                ([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ),
              )}
            </select>
          </div>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="bm-device">Dispositivo (opz.)</label>
            <input
              id="bm-device"
              className="input"
              placeholder="Es. Bilancia casa / InBody 270"
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="bm-cond">Condizioni (opz.)</label>
            <input
              id="bm-cond"
              className="input"
              placeholder="Es. Mattina a digiuno"
              value={conditionsNote}
              onChange={(e) => setConditionsNote(e.target.value)}
            />
          </div>
        </div>

        {/* Peso e composizione principale */}
        <div className="form-grid-3">
          <div className="field">
            <label htmlFor="bm-weight">Peso (kg)</label>
            <input
              id="bm-weight"
              className="input tnum"
              type="number"
              step="0.1"
              min="0"
              placeholder="Es. 95,2"
              value={weightKg}
              onChange={(e) => {
                setWeightKg(e.target.value);
                setConfirmedPlausibility(false);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="bm-bf">Massa grassa (%)</label>
            <input
              id="bm-bf"
              className="input tnum"
              type="number"
              step="0.1"
              min="0"
              max="100"
              placeholder="Es. 18"
              value={bodyFatPct}
              onChange={(e) => {
                setBodyFatPct(e.target.value);
                setConfirmedPlausibility(false);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="bm-smm">SMM (kg)</label>
            <input
              id="bm-smm"
              className="input tnum"
              type="number"
              step="0.1"
              min="0"
              placeholder="Es. 45,1"
              value={smmKg}
              onChange={(e) => {
                setSmmKg(e.target.value);
                setConfirmedPlausibility(false);
              }}
            />
          </div>
        </div>

        {/* Anteprima valori derivati chiaramente etichettati come calcolati (B01) */}
        {derived.derivedFatMassKg !== null && derived.derivedFatFreeMassKg !== null && (
          <div className="callout callout-forest stack-xs tnum">
            <strong>Valori derivati (calcolati da peso × BF%):</strong>
            <div>
              Massa grassa (FM calcolata):{' '}
              <strong>{formatNumber(derived.derivedFatMassKg, 3)} kg</strong> · Massa priva di grasso
              (FFM calcolata): <strong>{formatNumber(derived.derivedFatFreeMassKg, 3)} kg</strong>
            </div>
            {derived.skeletalMuscleMassKg !== null && (
              <div className="muted" style={{ fontSize: '0.78rem' }}>
                Massa muscolare scheletrica (SMM):{' '}
                <strong>{formatNumber(derived.skeletalMuscleMassKg, 1)} kg</strong> — misura distinta dalla FFM.
              </div>
            )}
          </div>
        )}

        {/* Campi composizione avanzata (solo se riportati dal dispositivo) */}
        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="bm-bmr">BMR stimato (kcal, non dispendio totale)</label>
            <input
              id="bm-bmr"
              className="input tnum"
              type="number"
              min="0"
              placeholder="Solo se riportato"
              value={bmrKcal}
              onChange={(e) => setBmrKcal(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="bm-visc">Indice viscerale (scala dispositivo)</label>
            <input
              id="bm-visc"
              className="input tnum"
              type="number"
              step="0.1"
              min="0"
              placeholder="Solo se riportato"
              value={visceralLevel}
              onChange={(e) => setVisceralLevel(e.target.value)}
            />
          </div>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="bm-mfm">FM riportata dal dispositivo (kg, opz.)</label>
            <input
              id="bm-mfm"
              className="input tnum"
              type="number"
              step="0.01"
              min="0"
              placeholder="Distinta da FM calcolata"
              value={measuredFmKg}
              onChange={(e) => setMeasuredFmKg(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="bm-mffm">FFM riportata dal dispositivo (kg, opz.)</label>
            <input
              id="bm-mffm"
              className="input tnum"
              type="number"
              step="0.01"
              min="0"
              placeholder="Distinta da FFM calcolata"
              value={measuredFfmKg}
              onChange={(e) => setMeasuredFfmKg(e.target.value)}
            />
          </div>
        </div>

        {/* Circonferenze espandibili */}
        <div>
          <button
            type="button"
            className="btn btn-soft btn-sm"
            onClick={() => setShowCircumferences((v) => !v)}
          >
            {showCircumferences ? 'Nascondi circonferenze' : '+ Aggiungi circonferenze (cm)'}
          </button>
        </div>

        {showCircumferences && (
          <div className="card card-strong stack-sm" style={{ padding: 12, borderRadius: 14 }}>
            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="bm-waist">Vita (cm)</label>
                <input
                  id="bm-waist"
                  className="input tnum"
                  type="number"
                  step="0.1"
                  min="0"
                  value={waistCm}
                  onChange={(e) => {
                    setWaistCm(e.target.value);
                    setConfirmedPlausibility(false);
                  }}
                />
              </div>
              <div className="field">
                <label htmlFor="bm-waist-site">Punto misura vita</label>
                <input
                  id="bm-waist-site"
                  className="input"
                  placeholder="Es. Ombelico / punto minimo"
                  value={waistSite}
                  onChange={(e) => setWaistSite(e.target.value)}
                />
              </div>
            </div>

            <div className="form-grid-3">
              <div className="field">
                <label htmlFor="bm-neck">Collo (cm)</label>
                <input id="bm-neck" className="input tnum" type="number" step="0.1" min="0" value={neckCm} onChange={(e) => setNeckCm(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="bm-chest">Torace (cm)</label>
                <input id="bm-chest" className="input tnum" type="number" step="0.1" min="0" value={chestCm} onChange={(e) => setChestCm(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="bm-hips">Fianchi (cm)</label>
                <input id="bm-hips" className="input tnum" type="number" step="0.1" min="0" value={hipsCm} onChange={(e) => setHipsCm(e.target.value)} />
              </div>
            </div>

            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="bm-alr">Braccio Sx rilassato (cm)</label>
                <input id="bm-alr" className="input tnum" type="number" step="0.1" min="0" value={armLRel} onChange={(e) => setArmLRel(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="bm-arr">Braccio Dx rilassato (cm)</label>
                <input id="bm-arr" className="input tnum" type="number" step="0.1" min="0" value={armRRel} onChange={(e) => setArmRRel(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="bm-alf">Braccio Sx contratto (cm)</label>
                <input id="bm-alf" className="input tnum" type="number" step="0.1" min="0" value={armLFlex} onChange={(e) => setArmLFlex(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="bm-arf">Braccio Dx contratto (cm)</label>
                <input id="bm-arf" className="input tnum" type="number" step="0.1" min="0" value={armRFlex} onChange={(e) => setArmRFlex(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="bm-tl">Coscia Sx (cm)</label>
                <input id="bm-tl" className="input tnum" type="number" step="0.1" min="0" value={thighL} onChange={(e) => setThighL(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="bm-tr">Coscia Dx (cm)</label>
                <input id="bm-tr" className="input tnum" type="number" step="0.1" min="0" value={thighR} onChange={(e) => setThighR(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="bm-cl">Polpaccio Sx (cm)</label>
                <input id="bm-cl" className="input tnum" type="number" step="0.1" min="0" value={calfL} onChange={(e) => setCalfL(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="bm-cr">Polpaccio Dx (cm)</label>
                <input id="bm-cr" className="input tnum" type="number" step="0.1" min="0" value={calfR} onChange={(e) => setCalfR(e.target.value)} />
              </div>
            </div>
          </div>
        )}

        <div className="field">
          <label htmlFor="bm-notes">Note facoltative</label>
          <input
            id="bm-notes"
            className="input"
            placeholder="Es. Giorno dopo allenamento gambe / idratazione"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        {/* Avvisi plausibilità senza modifica automatica */}
        {plausibilityWarnings.length > 0 && (
          <div className="callout callout-amber stack-xs">
            <div className="row" style={{ gap: 6 }}>
              <AlertTriangle size={16} />
              <strong>Controllo plausibilità (nessuna correzione automatica):</strong>
            </div>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {plausibilityWarnings.map((w, idx) => (
                <li key={idx}>{w.message}</li>
              ))}
            </ul>
            <label className="row" style={{ cursor: 'pointer', marginTop: 4 }}>
              <input
                type="checkbox"
                checked={confirmedPlausibility}
                onChange={(e) => setConfirmedPlausibility(e.target.checked)}
              />
              <span>Confermo che i valori inseriti sono corretti così come sono</span>
            </label>
          </div>
        )}

        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Annulla
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Salvataggio...' : editing ? 'Salva modifiche' : 'Registra misurazione'}
          </button>
        </div>
      </form>
    </BottomSheet>
  );
}
