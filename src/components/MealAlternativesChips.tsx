import { Check, RefreshCw } from 'lucide-react';
import {
  buildSelectedOptionsTitle,
  decodePlannedMealAlternatives,
  encodePlannedMealAlternatives,
  type MealChoiceGroup,
} from '../domain/mealAlternatives';
import { formatNumber } from '../domain/format';
import type { PlannedMeal } from '../domain/types';

interface MealAlternativesChipsProps {
  plannedMeal: PlannedMeal;
  baseTitle: string;
  onChangeSelection: (patch: { notes: string | null; custom_title: string }, chosenLabel: string) => void;
  compact?: boolean;
}

/**
 * Mostra le alternative/opzioni del pasto pianificato (es. "Un filetto di salmone" oppure "Un filetto di merluzzo")
 * e consente all'utente di scegliere rapidamente cosa consumare oggi o nella settimana.
 */
export function MealAlternativesChips({
  plannedMeal,
  baseTitle,
  onChangeSelection,
  compact = false,
}: MealAlternativesChipsProps) {
  const { plainNotes, choiceGroups } = decodePlannedMealAlternatives(plannedMeal.notes);

  if (choiceGroups.length === 0) {
    if (!plainNotes) return null;
    return (
      <p className="muted" style={{ fontSize: '0.8rem', marginTop: 2 }}>
        {plainNotes}
      </p>
    );
  }

  function handlePick(groupId: string, optionId: string, optionLabel: string) {
    const nextGroups: MealChoiceGroup[] = choiceGroups.map((g) =>
      g.id === groupId ? { ...g, selected_option_id: optionId } : g,
    );
    const nextNotes = encodePlannedMealAlternatives(plainNotes, nextGroups);
    const nextTitle = buildSelectedOptionsTitle(baseTitle, nextGroups);
    onChangeSelection({ notes: nextNotes, custom_title: nextTitle }, optionLabel);
  }

  return (
    <div
      className="callout callout-forest stack-xs"
      style={{ padding: compact ? '8px 10px' : '10px 12px', marginTop: 4 }}
      aria-label="Opzioni alternative del pasto"
    >
      <div className="row" style={{ gap: 6, fontSize: '0.78rem', fontWeight: 700, color: 'var(--forest-ink)' }}>
        <RefreshCw size={13} />
        <span>Scegli l’opzione del piano</span>
      </div>

      {choiceGroups.map((group) => (
        <div key={group.id} className="stack-xs" style={{ gap: 4 }}>
          {choiceGroups.length > 1 && (
            <span className="muted" style={{ fontSize: '0.74rem', fontWeight: 600 }}>
              {group.group_label}
            </span>
          )}
          <div className="row-wrap" style={{ gap: 6 }}>
            {group.options.map((opt) => {
              const selected = (group.selected_option_id ?? group.options[0]?.id) === opt.id;
              const qtyLabel =
                opt.quantity !== null && opt.unit
                  ? ` · ${formatNumber(opt.quantity, 0)} ${opt.unit}`
                  : '';
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={selected}
                  className={`chip${selected ? ' active' : ''}`}
                  style={{
                    fontSize: '0.78rem',
                    padding: '4px 10px',
                    minHeight: 30,
                  }}
                  onClick={() => handlePick(group.id, opt.id, `${opt.label}${qtyLabel}`)}
                >
                  {selected && <Check size={13} />}
                  <span>
                    {opt.label}
                    {qtyLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ))}

      {plainNotes && (
        <p className="muted" style={{ fontSize: '0.76rem', marginTop: 2 }}>
          {plainNotes}
        </p>
      )}
    </div>
  );
}
