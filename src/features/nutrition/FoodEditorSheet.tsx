import { useEffect, useState, type FormEvent } from 'react';
import { BottomSheet } from '../../components/BottomSheet';
import { useApp } from '../../app/AppContext';
import type { Food, Unit } from '../../domain/types';

interface FoodEditorSheetProps {
  open: boolean;
  editingFood: Food | null;
  onClose: () => void;
}

const FOOD_CATEGORIES = [
  'Latticini',
  'Cereali',
  'Carne e pesce',
  'Uova',
  'Legumi',
  'Ortofrutta',
  'Dispensa',
  'Facoltativi',
  'Altro',
];

export function FoodEditorSheet({ open, editingFood, onClose }: FoodEditorSheetProps) {
  const { upsertFood, showToast } = useApp();

  const [name, setName] = useState('');
  const [extCode, setExtCode] = useState('');
  const [unit, setUnit] = useState<Unit>('g');
  const [category, setCategory] = useState('Altro');
  const [kcal, setKcal] = useState('');
  const [protein, setProtein] = useState('');
  const [carbs, setCarbs] = useState('');
  const [fat, setFat] = useState('');
  const [fibre, setFibre] = useState('0');
  const [packPrice, setPackPrice] = useState('');
  const [packQty, setPackQty] = useState('');
  const [density, setDensity] = useState('');
  const [gramsPerPiece, setGramsPerPiece] = useState('');
  const [storeName, setStoreName] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingFood) {
      setName(editingFood.name);
      setExtCode(editingFood.external_source_id ?? '');
      setUnit(editingFood.unit);
      setCategory(editingFood.category || 'Altro');
      setKcal(String(editingFood.kcal_per_100));
      setProtein(String(editingFood.protein_g_per_100));
      setCarbs(String(editingFood.carbohydrate_g_per_100));
      setFat(String(editingFood.fat_g_per_100));
      setFibre(String(editingFood.fibre_g_per_100));
      setPackPrice(editingFood.package_price_eur !== null ? String(editingFood.package_price_eur) : '');
      setPackQty(
        editingFood.package_usable_quantity !== null ? String(editingFood.package_usable_quantity) : '',
      );
      setDensity(editingFood.density_g_per_ml !== null ? String(editingFood.density_g_per_ml) : '');
      setGramsPerPiece(
        editingFood.grams_per_piece !== null ? String(editingFood.grams_per_piece) : '',
      );
      setStoreName(editingFood.store_name ?? '');
      setNotes(editingFood.notes ?? '');
    } else {
      setName('');
      setExtCode('');
      setUnit('g');
      setCategory('Altro');
      setKcal('');
      setProtein('');
      setCarbs('');
      setFat('');
      setFibre('0');
      setPackPrice('');
      setPackQty('');
      setDensity('');
      setGramsPerPiece('');
      setStoreName('');
      setNotes('');
    }
  }, [open, editingFood]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const parseReq = (s: string) => {
      const n = Number(s.replace(',', '.'));
      return Number.isFinite(n) && n >= 0 ? n : 0;
    };
    const parseOpt = (s: string) => {
      if (s.trim() === '') return null;
      const n = Number(s.replace(',', '.'));
      return Number.isFinite(n) && n >= 0 ? n : null;
    };
    const parsePosOpt = (s: string) => {
      const n = parseOpt(s);
      return n !== null && n > 0 ? n : null;
    };

    if (!name.trim()) return;
    setSaving(true);
    try {
      await upsertFood({
        id: editingFood?.id,
        external_source_id: extCode.trim() || null,
        name: name.trim(),
        unit,
        category,
        kcal_per_100: parseReq(kcal),
        protein_g_per_100: parseReq(protein),
        carbohydrate_g_per_100: parseReq(carbs),
        fat_g_per_100: parseReq(fat),
        fibre_g_per_100: parseReq(fibre),
        package_price_eur: parseOpt(packPrice), // 0 valido come gratuito; vuoto -> null (sconosciuto)
        package_usable_quantity: parsePosOpt(packQty),
        density_g_per_ml: parsePosOpt(density),
        grams_per_piece: parsePosOpt(gramsPerPiece),
        store_name: storeName.trim() || null,
        notes: notes.trim() || null,
      });
      showToast(
        editingFood
          ? 'Alimento aggiornato (solo stime future, storico invariato).'
          : 'Alimento aggiunto al catalogo.',
      );
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore salvataggio alimento.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={editingFood ? 'Modifica alimento' : 'Nuovo alimento'}
      subtitle="Valori nutrizionali per 100 g o 100 ml. Le modifiche aggiornano solo le stime future, mai lo storico."
    >
      <form onSubmit={handleSubmit} className="stack-sm">
        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="fd-name">Nome alimento *</label>
            <input
              id="fd-name"
              className="input"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="fd-code">Codice (facoltativo)</label>
            <input
              id="fd-code"
              className="input"
              type="text"
              placeholder="Es. YOG, POL..."
              value={extCode}
              onChange={(e) => setExtCode(e.target.value)}
            />
          </div>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="fd-unit">Unità base</label>
            <select
              id="fd-unit"
              className="select"
              value={unit}
              onChange={(e) => setUnit(e.target.value as Unit)}
            >
              <option value="g">g (per 100 g)</option>
              <option value="ml">ml (per 100 ml)</option>
              <option value="pz">pz (per 100 pz)</option>
              <option value="porzione">porzione</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="fd-cat">Categoria</label>
            <select
              id="fd-cat"
              className="select"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {FOOD_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="form-grid-3">
          <div className="field">
            <label htmlFor="fd-kcal">kcal / 100 *</label>
            <input
              id="fd-kcal"
              className="input tnum"
              type="number"
              step="any"
              min="0"
              value={kcal}
              onChange={(e) => setKcal(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="fd-p">Proteine g</label>
            <input
              id="fd-p"
              className="input tnum"
              type="number"
              step="any"
              min="0"
              value={protein}
              onChange={(e) => setProtein(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="fd-c">Carboidrati g</label>
            <input
              id="fd-c"
              className="input tnum"
              type="number"
              step="any"
              min="0"
              value={carbs}
              onChange={(e) => setCarbs(e.target.value)}
              required
            />
          </div>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="fd-g">Grassi g</label>
            <input
              id="fd-g"
              className="input tnum"
              type="number"
              step="any"
              min="0"
              value={fat}
              onChange={(e) => setFat(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="fd-f">Fibre g</label>
            <input
              id="fd-f"
              className="input tnum"
              type="number"
              step="any"
              min="0"
              value={fibre}
              onChange={(e) => setFibre(e.target.value)}
            />
          </div>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="fd-price">Prezzo rif. confezione € (vuoto = sconosciuto, 0 = gratis)</label>
            <input
              id="fd-price"
              className="input tnum"
              type="number"
              step="0.01"
              min="0"
              placeholder="Es. 1,99"
              value={packPrice}
              onChange={(e) => setPackPrice(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="fd-pqty">Quantità utilizzabile confezione ({unit})</label>
            <input
              id="fd-pqty"
              className="input tnum"
              type="number"
              step="any"
              min="1"
              placeholder="Es. 500"
              value={packQty}
              onChange={(e) => setPackQty(e.target.value)}
            />
          </div>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="fd-dens">Densità g/ml (facoltativa)</label>
            <input
              id="fd-dens"
              className="input tnum"
              type="number"
              step="0.01"
              min="0.01"
              placeholder="Es. 0,91 per olio"
              value={density}
              onChange={(e) => setDensity(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="fd-gpp">Grammi per pezzo (facoltativo)</label>
            <input
              id="fd-gpp"
              className="input tnum"
              type="number"
              step="1"
              min="1"
              placeholder="Es. 50 per uovo"
              value={gramsPerPiece}
              onChange={(e) => setGramsPerPiece(e.target.value)}
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor="fd-store">Negozio di riferimento (facoltativo)</label>
          <input
            id="fd-store"
            className="input"
            type="text"
            value={storeName}
            onChange={(e) => setStoreName(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="fd-notes">Note pesatura / etichetta</label>
          <textarea
            id="fd-notes"
            className="textarea"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Annulla
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Salvataggio...' : 'Salva alimento'}
          </button>
        </div>
      </form>
    </BottomSheet>
  );
}
