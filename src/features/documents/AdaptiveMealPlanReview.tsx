import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { getMondayOfWeek, SLOT_LABELS_IT, WEEKDAY_NAMES_IT, WEEKDAY_SHORT_IT } from '../../domain/dates';
import type {
  AdaptiveMealPlanDraft,
  AdaptiveMealSlotDraft,
  MealChoiceGroup,
  MealOptionItem,
} from '../../domain/mealAlternatives';
import type { MealSlot, Unit } from '../../domain/types';

interface AdaptiveMealPlanReviewProps {
  draft: AdaptiveMealPlanDraft;
  initialWeekStart: string;
  confirming: boolean;
  onConfirm: (
    cleanedDraft: AdaptiveMealPlanDraft,
    weekStartMonday: string,
    applyProposedTarget: boolean,
  ) => void;
  onCancel: () => void;
}

const SLOTS: MealSlot[] = ['colazione', 'spuntino', 'pranzo', 'merenda', 'cena'];
const UNITS: Array<Unit | ''> = ['', 'g', 'ml', 'pz', 'porzione'];

/**
 * Fase di revisione, chiarimento e pulizia dati del piano alimentare adattivo (AI o locale).
 * Permette di:
 * - risolvere grammature ambigue o diciture vaghe ("un filetto di salmone o un filetto di merluzzo")
 * - gestire pasti diversi giorno per giorno (Lun–Dom) e più alimenti nello stesso pasto
 * - modificare, aggiungere o rimuovere opzioni alternative prima di confermare nel piano.
 */
export function AdaptiveMealPlanReview({
  draft,
  initialWeekStart,
  confirming,
  onConfirm,
  onCancel,
}: AdaptiveMealPlanReviewProps) {
  const [planTitle, setPlanTitle] = useState(draft.plan_title);
  const [meals, setMeals] = useState<AdaptiveMealSlotDraft[]>(() => draft.meals);
  const [selectedDayFilter, setSelectedDayFilter] = useState<number | 'all'>('all');
  const [weekStart, setWeekStart] = useState(() => getMondayOfWeek(initialWeekStart));
  const [applyTarget, setApplyTarget] = useState(false);

  const stats = useMemo(() => {
    const included = meals.filter((m) => m.included && m.title.trim().length > 0);
    const daysSet = new Set(included.map((m) => m.weekday_index));
    const withAlternatives = included.filter((m) => m.choice_groups.length > 0).length;
    const pendingClarifications = included.filter((m) => m.needs_clarification);
    return {
      includedCount: included.length,
      daysCount: daysSet.size,
      withAlternatives,
      pendingClarifications,
    };
  }, [meals]);

  const visibleMeals = useMemo(() => {
    const list =
      selectedDayFilter === 'all'
        ? meals
        : meals.filter((m) => m.weekday_index === selectedDayFilter);
    return [...list].sort(
      (a, b) => a.weekday_index - b.weekday_index || SLOTS.indexOf(a.slot_type) - SLOTS.indexOf(b.slot_type),
    );
  }, [meals, selectedDayFilter]);

  function updateMeal(mealId: string, updater: (m: AdaptiveMealSlotDraft) => AdaptiveMealSlotDraft) {
    setMeals((prev) => prev.map((m) => (m.id === mealId ? updater(m) : m)));
  }

  function updateOption(
    mealId: string,
    groupId: string,
    optionId: string,
    patch: Partial<MealOptionItem>,
  ) {
    updateMeal(mealId, (m) => ({
      ...m,
      choice_groups: m.choice_groups.map((g) =>
        g.id !== groupId
          ? g
          : {
              ...g,
              options: g.options.map((o) => (o.id === optionId ? { ...o, ...patch } : o)),
            },
      ),
    }));
  }

  function addOptionToGroup(mealId: string, groupId: string) {
    updateMeal(mealId, (m) => ({
      ...m,
      choice_groups: m.choice_groups.map((g) => {
        if (g.id !== groupId) return g;
        const newOpt: MealOptionItem = {
          id: `opt-${Date.now()}-${g.options.length}`,
          label: 'Nuova alternativa',
          quantity: null,
          unit: 'g',
          kcal: null,
          protein_g: null,
          carbohydrate_g: null,
          fat_g: null,
          fibre_g: null,
        };
        return { ...g, options: [...g.options, newOpt] };
      }),
    }));
  }

  function removeOptionFromGroup(mealId: string, groupId: string, optionId: string) {
    updateMeal(mealId, (m) => ({
      ...m,
      choice_groups: m.choice_groups
        .map((g) => {
          if (g.id !== groupId) return g;
          const remaining = g.options.filter((o) => o.id !== optionId);
          return {
            ...g,
            options: remaining,
            selected_option_id:
              g.selected_option_id === optionId ? remaining[0]?.id : g.selected_option_id,
          };
        })
        .filter((g) => g.options.length > 0),
    }));
  }

  function addChoiceGroupToMeal(mealId: string) {
    const baseId = `grp-${Date.now()}`;
    const opt1: MealOptionItem = {
      id: `${baseId}-0`,
      label: 'Opzione A',
      quantity: 150,
      unit: 'g',
      kcal: null,
      protein_g: null,
      carbohydrate_g: null,
      fat_g: null,
      fibre_g: null,
    };
    const opt2: MealOptionItem = {
      id: `${baseId}-1`,
      label: 'Opzione B',
      quantity: 150,
      unit: 'g',
      kcal: null,
      protein_g: null,
      carbohydrate_g: null,
      fat_g: null,
      fibre_g: null,
    };
    const group: MealChoiceGroup = {
      id: baseId,
      group_label: 'Scelta alternativa',
      selected_option_id: opt1.id,
      options: [opt1, opt2],
    };
    updateMeal(mealId, (m) => ({
      ...m,
      choice_groups: [...m.choice_groups, group],
    }));
  }

  function handleAddEmptyMeal() {
    const wd = selectedDayFilter === 'all' ? 0 : selectedDayFilter;
    const newMeal: AdaptiveMealSlotDraft = {
      id: `manual-meal-${Date.now()}`,
      weekday_index: wd,
      slot_type: 'pranzo',
      title: 'Nuovo pasto',
      fixed_items: [],
      choice_groups: [],
      explicit_kcal: null,
      explicit_protein_g: null,
      explicit_carbohydrate_g: null,
      explicit_fat_g: null,
      explicit_fibre_g: null,
      notes: null,
      needs_clarification: false,
      clarification_question: null,
      source_ref: 'Aggiunto manualmente',
      included: true,
    };
    setMeals((prev) => [...prev, newMeal]);
  }

  function handleSubmit() {
    const cleanedDraft: AdaptiveMealPlanDraft = {
      ...draft,
      plan_title: planTitle.trim() || draft.plan_title,
      meals,
      clarifications: meals
        .filter((m) => m.included && m.needs_clarification && m.clarification_question)
        .map((m) => ({
          id: `clarif-${m.id}`,
          day_index: m.weekday_index,
          meal_id: m.id,
          question: m.clarification_question ?? '',
          raw_text: m.title,
          resolved: false,
        })),
    };
    onConfirm(cleanedDraft, getMondayOfWeek(weekStart), applyTarget);
  }

  return (
    <section
      className="card card-strong stack-md"
      aria-label="Revisione e chiarimenti piano alimentare adattivo"
    >
      {/* Header stato e provenienza */}
      <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div className="stack-xs" style={{ gap: 4 }}>
          <div className="row-wrap" style={{ gap: 6 }}>
            <span className={`badge ${draft.powered_by === 'gemini_ai' ? 'badge-forest' : ''}`}>
              <Sparkles size={13} />{' '}
              {draft.powered_by === 'gemini_ai'
                ? `Compreso con AI (${draft.model_used ?? 'Gemini'}${draft.cached ? ' · cache' : ''})`
                : 'Anteprima adattiva locale (modificabile)'}
            </span>
            {stats.pendingClarifications.length > 0 ? (
              <span className="badge badge-amber">
                <HelpCircle size={13} /> {stats.pendingClarifications.length} chiariment
                {stats.pendingClarifications.length === 1 ? 'o' : 'i'} da verificare
              </span>
            ) : (
              <span className="badge badge-forest">
                <CheckCircle2 size={13} /> Dati puliti e pronti
              </span>
            )}
          </div>
          <h2 style={{ fontSize: '1.18rem' }}>Chiarimento e anteprima piano alimentare</h2>
          <p className="muted" style={{ fontSize: '0.82rem' }}>
            Fonte: <strong>{draft.source_file_name}</strong> · Controlla, chiarisci grammature o
            alternative (es. «salmone o merluzzo») e modifica qualsiasi pasto prima di attivare la settimana.
          </p>
        </div>

        <button type="button" className="btn btn-sm" onClick={onCancel} disabled={confirming}>
          Chiudi anteprima
        </button>
      </div>

      {/* KPI compatti */}
      <div className="kpi-grid kpi-grid-4">
        <div className="kpi-box">
          <span className="kpi-label">Giorni coperti</span>
          <span className="kpi-value">{stats.daysCount}/7</span>
        </div>
        <div className="kpi-box">
          <span className="kpi-label">Pasti inclusi</span>
          <span className="kpi-value">{stats.includedCount}</span>
        </div>
        <div className="kpi-box">
          <span className="kpi-label">Con alternative</span>
          <span className="kpi-value">{stats.withAlternatives}</span>
        </div>
        <div className="kpi-box">
          <span className="kpi-label">Chiarimenti aperti</span>
          <span className="kpi-value">{stats.pendingClarifications.length}</span>
        </div>
      </div>

      {draft.warnings.length > 0 && (
        <div className="callout callout-amber stack-xs">
          {draft.warnings.map((w, i) => (
            <div key={i} style={{ fontSize: '0.82rem' }}>
              • {w}
            </div>
          ))}
        </div>
      )}

      {/* PANNELLO DEDICATO CHIARIMENTI */}
      {stats.pendingClarifications.length > 0 && (
        <div className="callout callout-amber stack-sm" role="region" aria-label="Chiarimenti richiesti">
          <div className="row" style={{ gap: 8 }}>
            <AlertTriangle size={18} style={{ flexShrink: 0 }} />
            <strong>
              Chiarimenti consigliati ({stats.pendingClarifications.length}) — pulisci questi dettagli
            </strong>
          </div>
          <p style={{ fontSize: '0.82rem' }}>
            Alcuni pasti indicano porzioni generiche (es. «un filetto», «q.b.») o diciture da chiarire.
            Puoi specificare grammi/unità qui sotto oppure confermare così com’è.
          </p>
          <div className="stack-xs">
            {stats.pendingClarifications.map((m) => (
              <div
                key={m.id}
                className="card stack-xs"
                style={{ padding: '10px 12px', background: 'var(--surface)' }}
              >
                <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <div style={{ fontSize: '0.85rem' }}>
                    <strong>
                      {WEEKDAY_NAMES_IT[m.weekday_index]} · {SLOT_LABELS_IT[m.slot_type]}
                    </strong>
                    : {m.title}
                  </div>
                  <button
                    type="button"
                    className="btn btn-soft btn-sm"
                    onClick={() =>
                      updateMeal(m.id, (prev) => ({
                        ...prev,
                        needs_clarification: false,
                        clarification_question: null,
                      }))
                    }
                  >
                    <CheckCircle2 size={14} /> Segna chiarito
                  </button>
                </div>
                {m.clarification_question && (
                  <p className="muted" style={{ fontSize: '0.8rem' }}>
                    {m.clarification_question}
                  </p>
                )}
                {m.choice_groups.length > 0 && (
                  <div className="stack-xs">
                    {m.choice_groups.map((grp) =>
                      grp.options.map((opt) => (
                        <div
                          key={opt.id}
                          className="row-wrap"
                          style={{ gap: 6, alignItems: 'center' }}
                        >
                          <input
                            className="input"
                            style={{ flex: '1 1 180px', minHeight: 36 }}
                            value={opt.label}
                            aria-label={`Alternativa ${opt.label}`}
                            onChange={(e) =>
                              updateOption(m.id, grp.id, opt.id, { label: e.target.value })
                            }
                          />
                          <input
                            className="input tnum"
                            type="number"
                            min={0}
                            placeholder="Grammi"
                            style={{ width: 92, minHeight: 36 }}
                            value={opt.quantity ?? ''}
                            onChange={(e) => {
                              const n = Number(e.target.value);
                              updateOption(m.id, grp.id, opt.id, {
                                quantity:
                                  e.target.value.trim() === '' || !Number.isFinite(n) ? null : n,
                                ambiguous_quantity: false,
                              });
                            }}
                          />
                          <select
                            className="select"
                            style={{ width: 92, minHeight: 36 }}
                            value={opt.unit ?? ''}
                            onChange={(e) =>
                              updateOption(m.id, grp.id, opt.id, {
                                unit: (e.target.value || null) as Unit | null,
                              })
                            }
                          >
                            {UNITS.map((u) => (
                              <option key={u || 'none'} value={u}>
                                {u || 'unità'}
                              </option>
                            ))}
                          </select>
                        </div>
                      )),
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Titolo piano e filtro giorno */}
      <div className="form-grid-2">
        <div className="field">
          <label htmlFor="adaptive-plan-title">Nome del piano settimanale</label>
          <input
            id="adaptive-plan-title"
            className="input"
            value={planTitle}
            onChange={(e) => setPlanTitle(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="adaptive-week-start">Settimana di inizio (lunedì)</label>
          <input
            id="adaptive-week-start"
            type="date"
            className="input tnum"
            value={weekStart}
            onChange={(e) => setWeekStart(getMondayOfWeek(e.target.value))}
          />
        </div>
      </div>

      {/* Filtro giorno Lun–Dom */}
      <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div className="chip-row" role="tablist" aria-label="Filtra pasti per giorno">
          <button
            type="button"
            className={`chip${selectedDayFilter === 'all' ? ' active' : ''}`}
            onClick={() => setSelectedDayFilter('all')}
          >
            Tutti ({meals.length})
          </button>
          {WEEKDAY_SHORT_IT.map((label, idx) => {
            const count = meals.filter((m) => m.weekday_index === idx && m.included).length;
            return (
              <button
                key={label}
                type="button"
                className={`chip${selectedDayFilter === idx ? ' active' : ''}`}
                onClick={() => setSelectedDayFilter(idx)}
              >
                {label} ({count})
              </button>
            );
          })}
        </div>
        <button type="button" className="btn btn-soft btn-sm" onClick={handleAddEmptyMeal}>
          <Plus size={15} /> Aggiungi pasto
        </button>
      </div>

      {/* Lista pasti modificabili */}
      <div className="stack-sm">
        {visibleMeals.length === 0 ? (
          <div className="callout">
            Nessun pasto in questo giorno. Premi <strong>+ Aggiungi pasto</strong> per compilarne uno.
          </div>
        ) : (
          visibleMeals.map((m) => (
            <article
              key={m.id}
              className="card stack-xs"
              style={{
                padding: 12,
                opacity: m.included ? 1 : 0.55,
                borderColor: m.needs_clarification ? 'var(--amber)' : undefined,
              }}
            >
              <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <div className="row-wrap" style={{ gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={m.included}
                    aria-label={`Includi ${m.title}`}
                    onChange={(e) =>
                      updateMeal(m.id, (prev) => ({ ...prev, included: e.target.checked }))
                    }
                  />
                  <select
                    className="select"
                    style={{ width: 112, minHeight: 34, padding: '2px 8px', fontSize: '0.82rem' }}
                    value={m.weekday_index}
                    aria-label="Giorno della settimana"
                    onChange={(e) =>
                      updateMeal(m.id, (prev) => ({
                        ...prev,
                        weekday_index: Number(e.target.value),
                      }))
                    }
                  >
                    {WEEKDAY_NAMES_IT.map((name, idx) => (
                      <option key={name} value={idx}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <select
                    className="select"
                    style={{ width: 112, minHeight: 34, padding: '2px 8px', fontSize: '0.82rem' }}
                    value={m.slot_type}
                    aria-label="Fascia pasto"
                    onChange={(e) =>
                      updateMeal(m.id, (prev) => ({
                        ...prev,
                        slot_type: e.target.value as MealSlot,
                      }))
                    }
                  >
                    {SLOTS.map((s) => (
                      <option key={s} value={s}>
                        {SLOT_LABELS_IT[s]}
                      </option>
                    ))}
                  </select>
                  {m.choice_groups.length > 0 && (
                    <span className="badge badge-forest">
                      <RefreshCw size={12} />{' '}
                      {m.choice_groups.reduce((sum, g) => sum + g.options.length, 0)} opzioni
                    </span>
                  )}
                  {m.needs_clarification && (
                    <span className="badge badge-amber">Da chiarire</span>
                  )}
                </div>

                <div className="row" style={{ gap: 4 }}>
                  <button
                    type="button"
                    className="btn btn-soft btn-sm"
                    style={{ fontSize: '0.76rem', minHeight: 30, padding: '0 8px' }}
                    onClick={() => addChoiceGroupToMeal(m.id)}
                  >
                    + Alternativa (A o B)
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    aria-label="Elimina pasto dalla bozza"
                    style={{ minWidth: 32, padding: '0 6px', color: 'var(--danger)' }}
                    onClick={() => setMeals((prev) => prev.filter((item) => item.id !== m.id))}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>

              <div className="form-grid-2" style={{ gap: 8 }}>
                <div className="field">
                  <label style={{ fontSize: '0.75rem' }}>Titolo / alimenti del pasto</label>
                  <input
                    className="input"
                    value={m.title}
                    onChange={(e) =>
                      updateMeal(m.id, (prev) => ({ ...prev, title: e.target.value }))
                    }
                  />
                </div>
                <div className="field">
                  <label style={{ fontSize: '0.75rem' }}>
                    kcal esplicite (lascia vuoto se non indicate nel piano)
                  </label>
                  <input
                    className="input tnum"
                    type="number"
                    min={0}
                    placeholder="Nessun dato inventato"
                    value={m.explicit_kcal ?? ''}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      updateMeal(m.id, (prev) => ({
                        ...prev,
                        explicit_kcal:
                          e.target.value.trim() === '' || !Number.isFinite(n) ? null : n,
                      }));
                    }}
                  />
                </div>
              </div>

              {/* Alimenti fissi nello stesso pasto */}
              {m.fixed_items.length > 0 && (
                <div className="field">
                  <label style={{ fontSize: '0.75rem' }}>
                    Alimenti fissi nel pasto (uno per riga)
                  </label>
                  <textarea
                    className="textarea"
                    rows={Math.min(4, Math.max(2, m.fixed_items.length))}
                    value={m.fixed_items.join('\n')}
                    onChange={(e) =>
                      updateMeal(m.id, (prev) => ({
                        ...prev,
                        fixed_items: e.target.value
                          .split('\n')
                          .map((l) => l.trim())
                          .filter(Boolean),
                      }))
                    }
                  />
                </div>
              )}

              {/* Gruppi di alternative/opzioni */}
              {m.choice_groups.map((grp) => (
                <div
                  key={grp.id}
                  className="callout callout-forest stack-xs"
                  style={{ padding: '8px 10px' }}
                >
                  <div className="row-between" style={{ gap: 6 }}>
                    <strong style={{ fontSize: '0.8rem' }}>{grp.group_label} (scegli 1 opzione)</strong>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ minHeight: 26, fontSize: '0.75rem', padding: '0 6px' }}
                      onClick={() => addOptionToGroup(m.id, grp.id)}
                    >
                      <Plus size={13} /> Opzione
                    </button>
                  </div>
                  {grp.options.map((opt) => (
                    <div key={opt.id} className="row-wrap" style={{ gap: 6, alignItems: 'center' }}>
                      <input
                        className="input"
                        style={{ flex: '1 1 170px', minHeight: 34 }}
                        value={opt.label}
                        onChange={(e) =>
                          updateOption(m.id, grp.id, opt.id, { label: e.target.value })
                        }
                      />
                      <input
                        className="input tnum"
                        type="number"
                        min={0}
                        placeholder="Qtà"
                        style={{ width: 80, minHeight: 34 }}
                        value={opt.quantity ?? ''}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          updateOption(m.id, grp.id, opt.id, {
                            quantity:
                              e.target.value.trim() === '' || !Number.isFinite(n) ? null : n,
                          });
                        }}
                      />
                      <select
                        className="select"
                        style={{ width: 88, minHeight: 34 }}
                        value={opt.unit ?? ''}
                        onChange={(e) =>
                          updateOption(m.id, grp.id, opt.id, {
                            unit: (e.target.value || null) as Unit | null,
                          })
                        }
                      >
                        {UNITS.map((u) => (
                          <option key={u || 'none'} value={u}>
                            {u || 'unità'}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-label="Rimuovi opzione"
                        style={{ minWidth: 30, padding: '0 4px', color: 'var(--danger)' }}
                        onClick={() => removeOptionFromGroup(m.id, grp.id, opt.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              ))}
            </article>
          ))
        )}
      </div>

      {/* Proposta obiettivi opzionale */}
      {draft.proposed_targets &&
        (draft.proposed_targets.kcal !== null || draft.proposed_targets.protein_g !== null) && (
          <label className="callout row" style={{ cursor: 'pointer', gap: 8 }}>
            <input
              type="checkbox"
              checked={applyTarget}
              onChange={(e) => setApplyTarget(e.target.checked)}
            />
            <span style={{ fontSize: '0.84rem' }}>
              Applica anche gli obiettivi indicati dal piano nel profilo (
              {draft.proposed_targets.kcal !== null ? `${draft.proposed_targets.kcal} kcal` : '—'}
              {draft.proposed_targets.protein_g !== null
                ? ` · P ${draft.proposed_targets.protein_g}g`
                : ''}
              ) — facoltativo, mai applicato in automatico.
            </span>
          </label>
        )}

      <div className="row-wrap" style={{ justifyContent: 'flex-end', gap: 10 }}>
        <button type="button" className="btn" disabled={confirming} onClick={onCancel}>
          Annulla
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={confirming || stats.includedCount === 0}
          onClick={handleSubmit}
        >
          <CheckCircle2 size={17} />
          <span>
            {confirming
              ? 'Salvataggio piano...'
              : `Conferma ${stats.includedCount} pasti nel piano (0 consumati)`}
          </span>
        </button>
      </div>
    </section>
  );
}
