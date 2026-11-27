import { useEffect, useState, type FormEvent } from 'react';
import { BottomSheet } from '../../components/BottomSheet';
import { useApp } from '../../app/AppContext';
import { formatEuro, formatNumber } from '../../domain/format';
import type { ShoppingPreviewRow } from '../../domain/nutrition';
import type {
  Purchase,
  PurchaseItem,
  PurchaseItemCategory,
  PurchaseKind,
  Unit,
} from '../../domain/types';

export type PurchaseSheetMode =
  | { kind: 'from_plan_row'; row: ShoppingPreviewRow; planWeekStart: string }
  | { kind: 'new_extra'; planWeekStart: string }
  | { kind: 'edit_purchase'; purchase: Purchase; items: PurchaseItem[] };

interface PurchaseSheetProps {
  mode: PurchaseSheetMode | null;
  onClose: () => void;
}

type ExtraUiType = 'extra' | 'substitute' | 'restaurant' | 'refund' | 'unattributed';

export function PurchaseSheet({ mode, onClose }: PurchaseSheetProps) {
  const {
    dataset,
    foodsById,
    todayIso,
    recordPurchase,
    updatePurchase,
    applySubstituteToFutureMeals,
    showToast,
  } = useApp();

  const foods = dataset?.foods ?? [];
  const stores = dataset?.stores ?? [];

  const [uiType, setUiType] = useState<ExtraUiType>('extra');
  const [purchaseDate, setPurchaseDate] = useState(todayIso);
  const [storeName, setStoreName] = useState('');
  const [foodId, setFoodId] = useState<string>('');
  const [customFoodName, setCustomFoodName] = useState('');
  const [substitutedFoodId, setSubstitutedFoodId] = useState<string>('');
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState<Unit>('g');
  const [packageCount, setPackageCount] = useState('1');
  const [packageSize, setPackageSize] = useState('');
  const [totalEur, setTotalEur] = useState('');
  const [isPromo, setIsPromo] = useState(false);
  const [addToPantry, setAddToPantry] = useState(true);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Fase post-salvataggio per chiedere esplicitamente se applicare il sostituto ai pasti futuri (D07)
  const [pendingSubConfirm, setPendingSubConfirm] = useState<{
    originalFoodId: string;
    substituteFoodId: string;
    originalName: string;
    substituteName: string;
  } | null>(null);

  useEffect(() => {
    if (!mode) return;
    setPendingSubConfirm(null);

    if (mode.kind === 'from_plan_row') {
      const r = mode.row;
      setUiType('extra');
      setPurchaseDate(todayIso);
      setStoreName(r.food.store_name ?? '');
      setFoodId(r.food.id);
      setCustomFoodName(r.food.name);
      setSubstitutedFoodId('');
      const pkgCnt = r.packages_to_buy > 0 ? r.packages_to_buy : 1;
      const pkgSz = r.package_usable_qty ?? r.to_buy_qty;
      const totalQty = r.purchased_qty > 0 ? r.purchased_qty : r.needed_qty;
      setPackageCount(String(pkgCnt));
      setPackageSize(pkgSz > 0 ? String(pkgSz) : '');
      setQuantity(totalQty > 0 ? String(totalQty) : '');
      setUnit(r.food.unit);
      setTotalEur(
        r.checkout_estimate_eur !== null ? String(Number(r.checkout_estimate_eur.toFixed(2))) : '',
      );
      setIsPromo(false);
      setAddToPantry(true);
      setNotes('');
    } else if (mode.kind === 'edit_purchase') {
      const p = mode.purchase;
      const first = mode.items[0];
      if (p.purchase_kind === 'restaurant') setUiType('restaurant');
      else if (p.purchase_kind === 'refund' || p.purchase_kind === 'adjustment') setUiType('refund');
      else if (first?.item_category === 'substitute') setUiType('substitute');
      else if (first?.item_category === 'unattributed') setUiType('unattributed');
      else setUiType('extra');

      setPurchaseDate(p.purchase_date);
      setStoreName(p.store_name_snapshot);
      setFoodId(first?.food_id ?? '');
      setCustomFoodName(first?.food_name_snapshot ?? '');
      setSubstitutedFoodId(first?.substituted_food_id ?? '');
      setQuantity(first?.quantity !== null && first?.quantity !== undefined ? String(first.quantity) : '');
      setUnit(first?.unit ?? 'g');
      setPackageCount(
        first?.package_count !== null && first?.package_count !== undefined
          ? String(first.package_count)
          : '',
      );
      setPackageSize(
        first?.package_size !== null && first?.package_size !== undefined
          ? String(first.package_size)
          : '',
      );
      setTotalEur(String(Math.abs(p.total_eur)));
      setIsPromo(Boolean(first?.is_promo));
      setAddToPantry(p.purchase_kind === 'grocery');
      setNotes(p.notes ?? '');
    } else {
      setUiType('extra');
      setPurchaseDate(todayIso);
      setStoreName('');
      setFoodId('');
      setCustomFoodName('');
      setSubstitutedFoodId(foods[0]?.id ?? '');
      setQuantity('');
      setUnit('g');
      setPackageCount('1');
      setPackageSize('');
      setTotalEur('');
      setIsPromo(false);
      setAddToPantry(true);
      setNotes('');
    }
  }, [mode, todayIso, foods]);

  if (!mode) return null;

  const isFromPlan = mode.kind === 'from_plan_row';
  const isEdit = mode.kind === 'edit_purchase';

  const sheetTitle = isEdit
    ? 'Modifica acquisto storico'
    : isFromPlan
      ? `Conferma acquisto: ${mode.row.food.name}`
      : 'Registra acquisto non previsto';

  function handleSelectFood(nextFoodId: string) {
    setFoodId(nextFoodId);
    const f = foodsById.get(nextFoodId);
    if (f) {
      setCustomFoodName(f.name);
      setUnit(f.unit);
      if (f.package_usable_quantity) {
        setPackageSize(String(f.package_usable_quantity));
        const cnt = Math.max(1, Number(packageCount) || 1);
        setQuantity(String(f.package_usable_quantity * cnt));
      }
      if (f.package_price_eur !== null) {
        const cnt = Math.max(1, Number(packageCount) || 1);
        setTotalEur(String(Number((f.package_price_eur * cnt).toFixed(2))));
      }
    }
  }

  function handlePackageCountChange(val: string) {
    setPackageCount(val);
    const cnt = Number(val);
    const sz = Number(packageSize.replace(',', '.'));
    if (Number.isFinite(cnt) && cnt > 0 && Number.isFinite(sz) && sz > 0) {
      setQuantity(String(cnt * sz));
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!mode || saving) return;

    const parsedTotal = Number(totalEur.replace(',', '.'));
    if (totalEur.trim() === '' || !Number.isFinite(parsedTotal) || parsedTotal < 0) {
      showToast('Inserisci un importo valido (0 € è consentito per un prodotto gratuito).', 'error');
      return;
    }

    const parsedQty = quantity.trim() === '' ? null : Number(quantity.replace(',', '.'));
    const parsedPkgCnt = packageCount.trim() === '' ? null : Math.round(Number(packageCount));
    const parsedPkgSz = packageSize.trim() === '' ? null : Number(packageSize.replace(',', '.'));

    let purchaseKind: PurchaseKind = 'grocery';
    let itemCategory: PurchaseItemCategory = isFromPlan ? 'planned' : 'extra';
    let signedTotal = parsedTotal;

    if (!isFromPlan) {
      if (uiType === 'restaurant') {
        purchaseKind = 'restaurant';
        itemCategory = 'extra';
      } else if (uiType === 'refund') {
        purchaseKind = 'refund';
        itemCategory = 'unattributed';
        signedTotal = -Math.abs(parsedTotal);
      } else if (uiType === 'unattributed') {
        purchaseKind = 'grocery';
        itemCategory = 'unattributed';
      } else if (uiType === 'substitute') {
        purchaseKind = 'grocery';
        itemCategory = 'substitute';
      }
    }

    const effectiveCategory =
      mode.kind === 'edit_purchase' && mode.items[0]?.item_category === 'planned' && uiType === 'extra'
        ? 'planned'
        : itemCategory;

    const selectedFood = foodId ? foodsById.get(foodId) : undefined;
    const itemName =
      effectiveCategory === 'unattributed'
        ? customFoodName.trim() ||
          (purchaseKind === 'refund' ? 'Reso / Rimborso spesa' : 'Totale spesa non attribuito')
        : customFoodName.trim() || selectedFood?.name || 'Voce acquisto';

    const unitPriceEur =
      parsedPkgCnt && parsedPkgCnt > 0 ? Math.abs(signedTotal) / parsedPkgCnt : Math.abs(signedTotal);

    const itemPayload = {
      food_id:
        purchaseKind === 'grocery' && effectiveCategory !== 'unattributed'
          ? foodId || null
          : null,
      food_name_snapshot: itemName,
      item_category: effectiveCategory,
      substituted_food_id: effectiveCategory === 'substitute' ? substitutedFoodId || null : null,
      quantity:
        purchaseKind === 'grocery' && effectiveCategory !== 'unattributed' && parsedQty && parsedQty > 0
          ? parsedQty
          : null,
      unit:
        purchaseKind === 'grocery' && effectiveCategory !== 'unattributed' && parsedQty && parsedQty > 0
          ? unit
          : null,
      package_count: parsedPkgCnt && parsedPkgCnt >= 0 ? parsedPkgCnt : null,
      package_size: parsedPkgSz && parsedPkgSz > 0 ? parsedPkgSz : null,
      unit_price_eur: purchaseKind === 'refund' ? null : unitPriceEur,
      line_total_eur: signedTotal,
      is_promo: isPromo,
      linked_plan_week_start:
        mode.kind === 'from_plan_row' || mode.kind === 'new_extra'
          ? mode.planWeekStart
          : mode.items[0]?.linked_plan_week_start ?? null,
      notes: notes.trim() || null,
      add_to_pantry: purchaseKind === 'grocery' && addToPantry && effectiveCategory !== 'unattributed',
    };

    setSaving(true);
    try {
      if (isEdit) {
        await updatePurchase(mode.purchase.id, {
          purchase_date: purchaseDate,
          store_name: storeName.trim(),
          purchase_kind: purchaseKind,
          total_eur: signedTotal,
          notes: notes.trim() || null,
          items: [itemPayload],
        });
        showToast('Acquisto aggiornato (altri acquisti storici invariati).');
        onClose();
        return;
      }

      await recordPurchase({
        purchase_date: purchaseDate,
        store_name: storeName.trim(),
        purchase_kind: purchaseKind,
        total_eur: signedTotal,
        notes: notes.trim() || null,
        items: [itemPayload],
      });

      // D07: se è un sostituto di un alimento del piano e ha un food_id del catalogo,
      // chiedi esplicitamente se applicare la sostituzione ai pasti futuri (MAI automatico!)
      if (
        effectiveCategory === 'substitute' &&
        foodId &&
        substitutedFoodId &&
        foodId !== substitutedFoodId
      ) {
        const orig = foodsById.get(substitutedFoodId);
        const sub = foodsById.get(foodId);
        if (orig && sub) {
          setPendingSubConfirm({
            originalFoodId: orig.id,
            substituteFoodId: sub.id,
            originalName: orig.name,
            substituteName: sub.name,
          });
          showToast('Sostituto registrato negli acquisti.');
          return;
        }
      }

      showToast(
        purchaseKind === 'refund'
          ? 'Reso registrato nella spesa del periodo.'
          : purchaseKind === 'restaurant'
            ? 'Spesa ristorazione registrata nel sottototale separato.'
            : 'Acquisto datato confermato.',
      );
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore nel salvataggio acquisto.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleApplySubstituteToPlan() {
    if (!pendingSubConfirm) return;
    setSaving(true);
    try {
      const { updatedMealsCount } = await applySubstituteToFutureMeals(
        todayIso,
        pendingSubConfirm.originalFoodId,
        pendingSubConfirm.substituteFoodId,
      );
      showToast(
        updatedMealsCount > 0
          ? `Sostituzione applicata a ${updatedMealsCount} pasti futuri del piano (passato invariato).`
          : 'Nessun pasto futuro conteneva questo alimento.',
      );
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore nella sostituzione.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <BottomSheet
      open={Boolean(mode)}
      onClose={onClose}
      title={pendingSubConfirm ? 'Applicare il sostituto al piano?' : sheetTitle}
      subtitle={
        pendingSubConfirm
          ? 'Un acquisto sostitutivo non modifica automaticamente i pasti: scegli tu.'
          : 'Transazione datata con prezzo effettivo. Modificare il catalogo in futuro non riscriverà questo acquisto.'
      }
    >
      {pendingSubConfirm ? (
        <div className="stack-md">
          <div className="callout callout-forest">
            Hai acquistato <strong>{pendingSubConfirm.substituteName}</strong> come sostituto di{' '}
            <strong>{pendingSubConfirm.originalName}</strong>.
          </div>
          <p className="subtitle">
            Vuoi applicare questa sostituzione alle occorrenze future del piano a partire da oggi, oppure conservarla
            soltanto nello storico acquisti?
          </p>
          <div className="stack-sm">
            <button
              type="button"
              className="btn btn-primary btn-block"
              disabled={saving}
              onClick={() => void handleApplySubstituteToPlan()}
            >
              Sostituisci nei pasti futuri del piano
            </button>
            <button
              type="button"
              className="btn btn-soft btn-block"
              disabled={saving}
              onClick={onClose}
            >
              Conserva solo negli acquisti (lascia il piano invariato)
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="stack-sm">
          {!isFromPlan && (
            <div className="tabs-bar" role="tablist">
              {(
                [
                  ['extra', 'Extra'],
                  ['substitute', 'Sostituto'],
                  ['restaurant', 'Ristorazione'],
                  ['unattributed', 'Solo totale'],
                  ['refund', 'Reso'],
                ] as Array<[ExtraUiType, string]>
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={uiType === k}
                  className={`tab-btn${uiType === k ? ' active' : ''}`}
                  onClick={() => setUiType(k)}
                >
                  {lbl}
                </button>
              ))}
            </div>
          )}

          {isFromPlan && (
            <div className="callout callout-forest tnum">
              Fabbisogno residuo: <strong>{formatNumber(mode.row.to_buy_qty, 0)} {mode.row.food.unit}</strong> ·
              Suggerimento cassa:{' '}
              <strong>
                {mode.row.packages_to_buy} conf. ({formatEuro(mode.row.checkout_estimate_eur)})
              </strong>
              . Modifica liberamente il prezzo pagato realmente.
            </div>
          )}

          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="pu-date">Data effettiva *</label>
              <input
                id="pu-date"
                className="input tnum"
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="pu-store">Negozio / ristorante</label>
              <input
                id="pu-store"
                className="input"
                list="ritmo-stores-list"
                placeholder="Es. Carrefour, Eurospin, Lidl..."
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
              />
              <datalist id="ritmo-stores-list">
                {stores.map((s) => (
                  <option key={s.id} value={s.name} />
                ))}
              </datalist>
            </div>
          </div>

          {!isFromPlan && uiType === 'substitute' && (
            <div className="field">
              <label htmlFor="pu-sub-orig">Alimento del piano sostituito</label>
              <select
                id="pu-sub-orig"
                className="select"
                value={substitutedFoodId}
                onChange={(e) => setSubstitutedFoodId(e.target.value)}
              >
                <option value="">— Seleziona alimento sostituito —</option>
                {foods.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {!isFromPlan && (uiType === 'extra' || uiType === 'substitute') && (
            <div className="field">
              <label htmlFor="pu-food">Collega ad alimento del catalogo (facoltativo)</label>
              <select
                id="pu-food"
                className="select"
                value={foodId}
                onChange={(e) => handleSelectFood(e.target.value)}
              >
                <option value="">— Prodotto fuori catalogo / libero —</option>
                {foods.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({f.unit})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="field">
            <label htmlFor="pu-name">Descrizione prodotto / voce *</label>
            <input
              id="pu-name"
              className="input"
              placeholder={
                uiType === 'restaurant'
                  ? 'Es. Cena pizzeria con amici'
                  : uiType === 'unattributed'
                    ? 'Es. Spesa generica senza dettaglio righe'
                    : 'Es. Fragole, Petto di tacchino, Pane...'
              }
              value={customFoodName}
              onChange={(e) => setCustomFoodName(e.target.value)}
              required={uiType !== 'unattributed' && uiType !== 'refund'}
            />
          </div>

          {(isFromPlan || uiType === 'extra' || uiType === 'substitute') && (
            <div className="form-grid-3">
              <div className="field">
                <label htmlFor="pu-pkg-cnt">Confezioni</label>
                <input
                  id="pu-pkg-cnt"
                  className="input tnum"
                  type="number"
                  min="0"
                  step="1"
                  value={packageCount}
                  onChange={(e) => handlePackageCountChange(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="pu-qty">Quantità totale</label>
                <input
                  id="pu-qty"
                  className="input tnum"
                  type="number"
                  min="0.1"
                  step="any"
                  placeholder="Es. 500"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="pu-unit">Unità</label>
                <select
                  id="pu-unit"
                  className="select"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value as Unit)}
                >
                  <option value="g">g</option>
                  <option value="ml">ml</option>
                  <option value="pz">pz</option>
                  <option value="porzione">porzione</option>
                </select>
              </div>
            </div>
          )}

          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="pu-total">
                {uiType === 'refund' ? 'Importo rimborsato € *' : 'Prezzo effettivo pagato € *'}
              </label>
              <input
                id="pu-total"
                className="input tnum"
                type="number"
                min="0"
                step="0.01"
                placeholder="Es. 3,50 (0 = gratuito)"
                value={totalEur}
                onChange={(e) => setTotalEur(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="pu-notes">Note facoltative</label>
              <input
                id="pu-notes"
                className="input"
                placeholder="Es. Formato scorta, marca..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>

          {(isFromPlan || uiType === 'extra' || uiType === 'substitute') && (
            <div className="row-wrap">
              <label className="row" style={{ cursor: 'pointer', fontSize: '0.84rem' }}>
                <input
                  type="checkbox"
                  checked={isPromo}
                  onChange={(e) => setIsPromo(e.target.checked)}
                />
                <span>Prezzo in offerta / promo</span>
              </label>
              {foodId && (
                <label className="row" style={{ cursor: 'pointer', fontSize: '0.84rem' }}>
                  <input
                    type="checkbox"
                    checked={addToPantry}
                    onChange={(e) => setAddToPantry(e.target.checked)}
                  />
                  <span>Carica quantità in dispensa</span>
                </label>
              )}
            </div>
          )}

          {uiType === 'unattributed' && (
            <div className="callout">
              Il totale non attribuito entra nella spesa reale del periodo senza inventare ingredienti e non altera il
              confronto prezzi per singolo prodotto.
            </div>
          )}

          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Annulla
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Salvataggio...' : isEdit ? 'Aggiorna acquisto' : 'Conferma acquisto'}
            </button>
          </div>
        </form>
      )}
    </BottomSheet>
  );
}
