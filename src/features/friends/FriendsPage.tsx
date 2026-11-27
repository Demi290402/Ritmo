import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Award,
  Ban,
  Check,
  Copy,
  Edit3,
  HeartHandshake,
  Lock,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  Share2,
  ShieldCheck,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { BottomSheet } from '../../components/BottomSheet';
import { formatItalianShortDate } from '../../domain/dates';
import { formatGrams, formatKcal, formatNumber } from '../../domain/format';
import { computeRecipeTotals } from '../../domain/nutrition';
import {
  ALWAYS_PRIVATE_DATA_NOTE,
  buildSharedRecipeCopyPlan,
  isCategoryEnabledInPrefs,
  MAX_COMMENT_LENGTH,
  SHARING_CATEGORIES_META,
} from '../../domain/social';
import { computePersonalRecords, computeSessionSummary } from '../../domain/workouts';
import type {
  SharedItem,
  SharedRecipeItem,
  SharingCategory,
  SocialSearchResult,
} from '../../domain/types';

type FriendsTab = 'feed' | 'connections' | 'privacy';

export function FriendsPage() {
  const {
    user,
    dataset,
    foodsById,
    ingredientsByRecipeId,
    upsertSocialProfile,
    rotateFriendCode,
    updateSharingPreferences,
    searchSocialProfiles,
    sendFriendRequestByUserId,
    sendFriendRequestByCode,
    respondFriendRequest,
    removeFriendship,
    blockUser,
    unblockUser,
    publishSharedItem,
    revokeSharedItem,
    toggleReaction,
    addComment,
    updateComment,
    deleteComment,
    copySharedRecipe,
    showToast,
  } = useApp();

  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<FriendsTab>('feed');

  // Profilo sociale minimo
  const socialProfile = dataset?.socialProfile ?? null;
  const prefs = dataset?.sharingPreferences;
  const [usernameInput, setUsernameInput] = useState('');
  const [displayInput, setDisplayInput] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Ricerca e codice amico
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SocialSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [codeInput, setCodeInput] = useState('');

  // Pubblicazione esplicita contenuto
  const [publishOpen, setPublishOpen] = useState(false);
  const [pubCategory, setPubCategory] = useState<SharingCategory>('recipes_photos');
  const [pubRecipeId, setPubRecipeId] = useState('');
  const [pubSessionId, setPubSessionId] = useState('');
  const [pubIncludePrBadge, setPubIncludePrBadge] = useState(true);
  const [pubNote, setPubNote] = useState('');
  const [publishing, setPublishing] = useState(false);

  // Copia ricetta con anteprima (S06)
  const [copyPreview, setCopyPreview] = useState<{
    item: SharedItem;
    snapshot: SharedRecipeItem;
  } | null>(null);
  const [copying, setCopying] = useState(false);

  // Commenti per post
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentText, setEditingCommentText] = useState('');

  useEffect(() => {
    if (socialProfile) {
      setUsernameInput(socialProfile.username);
      setDisplayInput(socialProfile.display_name);
    } else if (dataset?.profile.display_name) {
      setDisplayInput(dataset.profile.display_name);
    }
  }, [socialProfile, dataset?.profile.display_name]);

  // Gestisce link invito ?code=XXXX-YYYY senza mai concedere accesso automatico (S02)
  useEffect(() => {
    const inviteCode = searchParams.get('code');
    if (inviteCode) {
      setCodeInput(inviteCode.toUpperCase());
      setActiveTab('connections');
      searchParams.delete('code');
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const friendRequests = dataset?.friendRequests ?? [];
  const friendships = dataset?.friendships ?? [];
  const blocks = dataset?.blocks ?? [];
  const sharedItems = dataset?.sharedItems ?? [];
  const sharedRecipeItems = dataset?.sharedRecipeItems ?? [];
  const reactions = dataset?.reactions ?? [];
  const comments = dataset?.comments ?? [];

  const incomingRequests = useMemo(
    () => friendRequests.filter((r) => r.status === 'pending' && r.recipient_id === user?.id),
    [friendRequests, user?.id],
  );
  const outgoingRequests = useMemo(
    () => friendRequests.filter((r) => r.status === 'pending' && r.requester_id === user?.id),
    [friendRequests, user?.id],
  );

  const recipeSnapByItemId = useMemo(
    () => new Map(sharedRecipeItems.map((s) => [s.shared_item_id, s])),
    [sharedRecipeItems],
  );

  const enabledCategories = useMemo(
    () => SHARING_CATEGORIES_META.filter((c) => isCategoryEnabledInPrefs(prefs, c.key)),
    [prefs],
  );

  const inviteLink = socialProfile
    ? `${typeof window !== 'undefined' ? window.location.origin : ''}/amici?code=${encodeURIComponent(socialProfile.friend_code)}`
    : '';

  async function handleSaveSocialProfile(e: FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await upsertSocialProfile({
        username: usernameInput,
        display_name: displayInput,
      });
      showToast('Profilo sociale minimo salvato (nessun dato sensibile esposto).');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore profilo sociale.', 'error');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleSearch(e: FormEvent) {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    try {
      const res = await searchSocialProfiles(searchQuery);
      setSearchResults(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore ricerca utenti.', 'error');
    } finally {
      setSearching(false);
    }
  }

  async function handleSendByCode(e: FormEvent) {
    e.preventDefault();
    if (!codeInput.trim()) return;
    try {
      await sendFriendRequestByCode(codeInput.trim());
      setCodeInput('');
      showToast('Richiesta di amicizia inviata: nessun dato verrà condiviso finché non viene accettata (S02).');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore invio richiesta.', 'error');
    }
  }

  async function handlePublish(e: FormEvent) {
    e.preventDefault();
    if (!dataset || publishing) return;
    setPublishing(true);
    try {
      if (pubCategory === 'recipes_photos') {
        const rec = dataset.recipes.find((r) => r.id === pubRecipeId) ?? dataset.recipes[0];
        if (!rec) {
          showToast('Nessuna ricetta presente nel catalogo da condividere.', 'error');
          return;
        }
        const ings = ingredientsByRecipeId.get(rec.id) ?? [];
        const totals = computeRecipeTotals(rec, ings, foodsById, 1);
        const ingredientsSnap = ings
          .map((ing) => {
            const f = foodsById.get(ing.food_id);
            if (!f) return null;
            return {
              food_name: f.name,
              quantity: ing.quantity,
              unit: ing.unit,
              prep_state: ing.prep_state,
              category: f.category,
              kcal_per_100: f.kcal_per_100,
              protein_g_per_100: f.protein_g_per_100,
              carbohydrate_g_per_100: f.carbohydrate_g_per_100,
              fat_g_per_100: f.fat_g_per_100,
              fibre_g_per_100: f.fibre_g_per_100,
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);

        await publishSharedItem({
          category: 'recipes_photos',
          title: rec.name,
          summary_text:
            pubNote.trim() ||
            `${formatKcal(totals.kcal)} · P ${formatGrams(totals.protein_g)} · C ${formatGrams(totals.carbohydrate_g)} · G ${formatGrams(totals.fat_g)}`,
          payload_json: {
            recipe_title: rec.name,
            kcal: Math.round(totals.kcal),
            protein_g: Math.round(totals.protein_g),
            ingredients_count: ingredientsSnap.length,
          },
          recipe_snapshot: {
            recipe_title: rec.name,
            recipe_category: rec.category,
            servings: rec.servings,
            prep_minutes: rec.prep_minutes,
            logistics_label: rec.logistics_label,
            requires_fridge: rec.requires_fridge,
            requires_microwave: rec.requires_microwave,
            preparation_notes: rec.preparation_notes,
            totals_json: {
              kcal: totals.kcal,
              protein_g: totals.protein_g,
              carbohydrate_g: totals.carbohydrate_g,
              fat_g: totals.fat_g,
              fibre_g: totals.fibre_g,
              planned_cost_eur: totals.planned_cost_eur,
            },
            ingredients_json: ingredientsSnap,
          },
        });
      } else if (pubCategory === 'workouts_pr') {
        const sess =
          dataset.workoutSessions.find((s) => s.id === pubSessionId) ??
          dataset.workoutSessions.find((s) => s.status === 'completed');
        if (!sess) {
          showToast('Nessuna sessione completata da condividere.', 'error');
          return;
        }
        const sum = computeSessionSummary(sess, dataset.workoutSets);
        const { prSetIds } = computePersonalRecords(dataset.workoutSessions, dataset.workoutSets);
        const hasPr =
          pubIncludePrBadge &&
          dataset.workoutSets.some((s) => s.session_id === sess.id && s.confirmed && prSetIds.has(s.id));
        await publishSharedItem({
          category: 'workouts_pr',
          title: sess.template_name_snapshot,
          summary_text:
            pubNote.trim() ||
            `${sum.confirmedSetsCount} serie confermate · Volume esterno ${formatNumber(sum.externalVolumeKg, 0)} kg${hasPr ? ' · Nuovo PR' : ''}`,
          payload_json: {
            session_date: sess.session_date,
            confirmed_sets: sum.confirmedSetsCount,
            external_volume_kg: sum.externalVolumeKg,
            pr_badge: hasPr,
          },
        });
      } else if (pubCategory === 'weight_trend') {
        const weights = dataset.bodyMeasurements
          .filter((m) => m.weight_kg !== null)
          .sort((a, b) => a.measure_date.localeCompare(b.measure_date))
          .slice(-7)
          .map((m) => ({ date: m.measure_date, weight_kg: m.weight_kg }));
        if (weights.length === 0) {
          showToast('Nessuna pesata registrata da condividere.', 'error');
          return;
        }
        // Payload rigorosamente limitato alla serie peso (mai circonferenze, note cliniche o foto corpo! S04)
        await publishSharedItem({
          category: 'weight_trend',
          title: 'Andamento del peso (solo serie peso)',
          summary_text:
            pubNote.trim() ||
            `Ultimi ${weights.length} rilevamenti: ultimo ${formatNumber(weights[weights.length - 1].weight_kg!, 1)} kg`,
          payload_json: {
            points: weights,
          },
        });
      } else if (pubCategory === 'consistency') {
        const loggedDays = new Set(
          dataset.mealLogs.filter((l) => l.status === 'consumed').map((l) => l.log_date),
        ).size;
        await publishSharedItem({
          category: 'consistency',
          title: 'Costanza registrazioni',
          summary_text:
            pubNote.trim() || `${loggedDays} giorni con pasti registrati (senza dettagli del diario)`,
          payload_json: { logged_days: loggedDays },
        });
      } else {
        const plan = dataset.mealPlans.find((p) => p.is_active) ?? dataset.mealPlans[0];
        if (!plan) {
          showToast('Nessun piano settimanale attivo da condividere.', 'error');
          return;
        }
        const slotsCount = dataset.plannedMeals.filter((pm) => pm.meal_plan_id === plan.id).length;
        await publishSharedItem({
          category: 'weekly_plan',
          title: `Piano settimanale: ${plan.name}`,
          summary_text: pubNote.trim() || `${slotsCount} pasti pianificati (diario reale e spesa restano privati)`,
          payload_json: { plan_name: plan.name, slots_count: slotsCount },
        });
      }

      setPubNote('');
      setPublishOpen(false);
      showToast('Contenuto condiviso con gli amici autorizzati.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore pubblicazione.', 'error');
    } finally {
      setPublishing(false);
    }
  }

  async function handleConfirmCopyRecipe() {
    if (!copyPreview || copying) return;
    setCopying(true);
    try {
      const res = await copySharedRecipe(copyPreview.item.id);
      showToast(
        `Ricetta copiata nel tuo catalogo (${res.ingredients_copied} ingredienti, ${res.new_foods_created} nuovi alimenti indipendenti).`,
      );
      setCopyPreview(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore copia ricetta.', 'error');
    } finally {
      setCopying(false);
    }
  }

  const copyPlan = useMemo(() => {
    if (!copyPreview) return null;
    return buildSharedRecipeCopyPlan(copyPreview.snapshot, dataset?.foods ?? []);
  }, [copyPreview, dataset?.foods]);

  return (
    <div className="stack-md">
      <div className="row-between" style={{ flexWrap: 'wrap' }}>
        <div>
          <h1 className="page-title">Amici</h1>
          <p className="subtitle">
            Profilo sociale minimo, inviti con consenso e condivisione selettiva controllata sul server.
          </p>
        </div>
        {socialProfile && enabledCategories.length > 0 && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              setPubCategory(enabledCategories[0].key);
              setPubRecipeId(dataset?.recipes[0]?.id ?? '');
              setPubSessionId(
                dataset?.workoutSessions.find((s) => s.status === 'completed')?.id ?? '',
              );
              setPublishOpen(true);
            }}
          >
            <Share2 size={15} /> Condividi un contenuto
          </button>
        )}
      </div>

      {/* Configurazione profilo sociale minimo (S01) */}
      {!socialProfile && (
        <form onSubmit={handleSaveSocialProfile} className="card card-accent stack-sm">
          <div className="row" style={{ gap: 8 }}>
            <ShieldCheck size={20} color="var(--forest)" />
            <h2 className="card-title">Attiva il tuo profilo sociale minimo (facoltativo)</h2>
          </div>
          <p className="subtitle">
            Lo username è separato dal tuo profilo personale: non espone mai email, anno di nascita,
            peso o note cliniche. Tutti e 5 gli interruttori di condivisione partono <strong>spenti</strong>.
          </p>
          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="sp-user">Username univoco *</label>
              <input
                id="sp-user"
                className="input"
                placeholder="es. marco_ritmo"
                value={usernameInput}
                onChange={(e) => setUsernameInput(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="sp-disp">Nome visibile agli amici *</label>
              <input
                id="sp-disp"
                className="input"
                placeholder="es. Marco"
                value={displayInput}
                onChange={(e) => setDisplayInput(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="submit" className="btn btn-primary btn-sm" disabled={savingProfile}>
              {savingProfile ? 'Creazione...' : 'Crea profilo sociale minimo'}
            </button>
          </div>
        </form>
      )}

      {/* Tab interni Amici */}
      <div className="tabs-bar" role="tablist">
        {(
          [
            ['feed', `Feed (${sharedItems.filter((i) => !i.revoked_at).length})`],
            [
              'connections',
              `Amici (${friendships.length})${incomingRequests.length > 0 ? ` · ${incomingRequests.length} ric.` : ''}`,
            ],
            ['privacy', `Privacy & Codice`],
          ] as Array<[FriendsTab, string]>
        ).map(([k, lbl]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={activeTab === k}
            className={`tab-btn${activeTab === k ? ' active' : ''}`}
            onClick={() => setActiveTab(k)}
          >
            {lbl}
          </button>
        ))}
      </div>

      {/* ====================================================================
          TAB 1: FEED CONDIVISO (APPLAUSI, COMMENTI BREVI, COPIA RICETTA)
         ==================================================================== */}
      {activeTab === 'feed' && (
        <div className="stack-md">
          {sharedItems.length === 0 ? (
            <div className="card empty-state">
              <Users size={28} color="var(--forest)" />
              <h2 className="card-title">Nessun contenuto condiviso visibile</h2>
              <p className="subtitle">
                I contenuti compaiono solo dopo amicizia accettata, interruttore categoria attivo e pubblicazione
                esplicita. Diario pasti, spesa, documenti e misure dettagliate restano sempre privati.
              </p>
            </div>
          ) : (
            sharedItems.map((item) => {
              const isMine = item.owner_id === user?.id;
              const catMeta = SHARING_CATEGORIES_META.find((c) => c.key === item.category);
              const itemReactions = reactions.filter((r) => r.shared_item_id === item.id);
              const iApplauded = itemReactions.some((r) => r.user_id === user?.id);
              const itemComments = comments.filter((c) => c.shared_item_id === item.id);
              const recipeSnap = recipeSnapByItemId.get(item.id) ?? null;
              const draftText = commentDrafts[item.id] ?? '';

              return (
                <article
                  key={item.id}
                  className="card stack-sm"
                  style={{ opacity: item.revoked_at ? 0.65 : 1 }}
                >
                  <div className="row-between" style={{ flexWrap: 'wrap' }}>
                    <div>
                      <div className="row-wrap" style={{ gap: 6 }}>
                        <strong>{item.owner_display_name || item.owner_username || 'Utente'}</strong>
                        {item.owner_username && (
                          <span className="muted">@{item.owner_username}</span>
                        )}
                        <span className="badge badge-forest">{catMeta?.label ?? item.category}</span>
                        {item.revoked_at && <span className="badge badge-danger">Revocato</span>}
                      </div>
                      <span className="muted tnum" style={{ fontSize: '0.76rem' }}>
                        {formatItalianShortDate(item.created_at.slice(0, 10))}
                      </span>
                    </div>

                    {isMine && !item.revoked_at && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ color: 'var(--danger)' }}
                        onClick={() =>
                          void revokeSharedItem(item.id).then(() =>
                            showToast('Condivisione revocata: gli amici non possono più leggerla.'),
                          )
                        }
                      >
                        <X size={14} /> Revoca
                      </button>
                    )}
                  </div>

                  <div>
                    <h3 style={{ fontSize: '1.05rem', fontWeight: 700 }}>{item.title}</h3>
                    {item.summary_text && <p className="subtitle" style={{ marginTop: 3 }}>{item.summary_text}</p>}
                  </div>

                  {/* Dettaglio PR workout */}
                  {item.category === 'workouts_pr' && Boolean(item.payload_json?.pr_badge) && (
                    <div>
                      <span className="badge badge-terracotta">
                        <Award size={12} /> Record personale condiviso
                      </span>
                    </div>
                  )}

                  {/* Dettaglio serie peso (SOLO peso, nessuna circonferenza o foto corpo! S04) */}
                  {item.category === 'weight_trend' &&
                    Array.isArray(item.payload_json?.points) && (
                      <div className="row-wrap tnum" style={{ gap: 6 }}>
                        {(
                          item.payload_json.points as Array<{ date: string; weight_kg: number }>
                        ).map((pt, idx) => (
                          <span key={idx} className="badge">
                            {formatItalianShortDate(pt.date)}: {formatNumber(pt.weight_kg, 1)} kg
                          </span>
                        ))}
                      </div>
                    )}

                  {/* Dettaglio ricetta condivisa + Copia nel catalogo (S06) */}
                  {recipeSnap && (
                    <div className="card card-strong stack-xs" style={{ padding: 12, borderRadius: 12 }}>
                      <div className="row-between" style={{ flexWrap: 'wrap' }}>
                        <span className="tnum" style={{ fontSize: '0.84rem' }}>
                          <strong>{formatKcal(recipeSnap.totals_json.kcal)}</strong> · P{' '}
                          {formatGrams(recipeSnap.totals_json.protein_g)} · C{' '}
                          {formatGrams(recipeSnap.totals_json.carbohydrate_g)} · G{' '}
                          {formatGrams(recipeSnap.totals_json.fat_g)} ·{' '}
                          {recipeSnap.ingredients_json.length} ingredienti
                        </span>
                        {!isMine && !item.revoked_at && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => setCopyPreview({ item, snapshot: recipeSnap })}
                          >
                            <Copy size={14} /> Copia ricetta
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Applauso unico + conteggio commenti (S07) */}
                  {!item.revoked_at && (
                    <div className="row-wrap" style={{ gap: 8, paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                      <button
                        type="button"
                        className={`btn btn-sm ${iApplauded ? 'btn-soft' : ''}`}
                        aria-pressed={iApplauded}
                        onClick={() =>
                          void toggleReaction(item.id).catch((err) =>
                            showToast(err instanceof Error ? err.message : 'Errore applauso.', 'error'),
                          )
                        }
                      >
                        <HeartHandshake size={15} />
                        <span>Applauso ({itemReactions.length})</span>
                      </button>
                      <span className="muted row" style={{ gap: 4, fontSize: '0.82rem' }}>
                        <MessageSquare size={14} /> {itemComments.length} commenti
                      </span>
                    </div>
                  )}

                  {/* Commenti brevi (solo testo, max 280 caratteri, zero HTML eseguibile, S07) */}
                  {itemComments.length > 0 && (
                    <div className="stack-xs">
                      {itemComments.map((c) => {
                        const isMyComment = c.author_id === user?.id;
                        return (
                          <div
                            key={c.id}
                            className="card card-strong stack-xs"
                            style={{ padding: '8px 10px', borderRadius: 10, fontSize: '0.84rem' }}
                          >
                            <div className="row-between">
                              <strong>
                                {c.author_display_name || c.author_username || 'Utente'}
                              </strong>
                              {(isMyComment || isMine) && (
                                <div className="row" style={{ gap: 2 }}>
                                  {isMyComment && (
                                    <button
                                      type="button"
                                      className="btn btn-ghost btn-sm"
                                      aria-label="Modifica commento"
                                      style={{ minHeight: 28, minWidth: 28, padding: 0 }}
                                      onClick={() => {
                                        setEditingCommentId(c.id);
                                        setEditingCommentText(c.body);
                                      }}
                                    >
                                      <Edit3 size={13} />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-sm"
                                    aria-label="Elimina commento"
                                    style={{ minHeight: 28, minWidth: 28, padding: 0, color: 'var(--danger)' }}
                                    onClick={() => void deleteComment(c.id)}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              )}
                            </div>
                            {editingCommentId === c.id ? (
                              <div className="row" style={{ gap: 6 }}>
                                <input
                                  className="input"
                                  maxLength={MAX_COMMENT_LENGTH}
                                  value={editingCommentText}
                                  onChange={(e) => setEditingCommentText(e.target.value)}
                                />
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  onClick={() => {
                                    void updateComment(c.id, editingCommentText).then(() => {
                                      setEditingCommentId(null);
                                      showToast('Commento aggiornato.');
                                    });
                                  }}
                                >
                                  Salva
                                </button>
                              </div>
                            ) : (
                              /* Renderizzato rigorosamente come nodo testo React (mai innerHTML! S07) */
                              <p style={{ wordBreak: 'break-word' }}>{c.body}</p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {!item.revoked_at && (
                    <form
                      className="row"
                      style={{ gap: 6 }}
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!draftText.trim()) return;
                        void addComment(item.id, draftText)
                          .then(() => {
                            setCommentDrafts((p) => ({ ...p, [item.id]: '' }));
                          })
                          .catch((err) =>
                            showToast(
                              err instanceof Error ? err.message : 'Errore invio commento.',
                              'error',
                            ),
                          );
                      }}
                    >
                      <input
                        className="input"
                        maxLength={MAX_COMMENT_LENGTH}
                        placeholder={`Scrivi un commento breve (max ${MAX_COMMENT_LENGTH} caratteri)...`}
                        value={draftText}
                        onChange={(e) =>
                          setCommentDrafts((p) => ({ ...p, [item.id]: e.target.value }))
                        }
                      />
                      <button
                        type="submit"
                        className="btn btn-soft btn-sm"
                        aria-label="Invia commento"
                      >
                        <Send size={15} />
                      </button>
                    </form>
                  )}
                </article>
              );
            })
          )}
        </div>
      )}

      {/* ====================================================================
          TAB 2: RICERCA, CODICE AMICO, RICHIESTE, AMICI E BLOCCHI
         ==================================================================== */}
      {activeTab === 'connections' && (
        <div className="stack-md">
          {/* Inserisci codice amico (S02) */}
          <form onSubmit={handleSendByCode} className="card stack-sm">
            <h2 className="card-title">Aggiungi tramite codice amico</h2>
            <p className="muted">
              Inserire un codice invia una richiesta di amicizia: nessuno vede i tuoi contenuti finché non
              accetti e non attivi esplicitamente una categoria.
            </p>
            <div className="row" style={{ gap: 8 }}>
              <input
                className="input tnum"
                placeholder="Es. K7MP-49QX"
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
              />
              <button type="submit" className="btn btn-primary btn-sm">
                <UserPlus size={15} /> Invia richiesta
              </button>
            </div>
          </form>

          {/* Ricerca username/nome (risultati minimi, S01) */}
          <form onSubmit={handleSearch} className="card stack-sm">
            <h2 className="card-title">Cerca per username o nome</h2>
            <div className="row" style={{ gap: 8 }}>
              <input
                className="input"
                placeholder="Cerca @username..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              <button type="submit" className="btn btn-soft btn-sm" disabled={searching}>
                <Search size={15} /> Cerca
              </button>
            </div>
            {searchResults.length > 0 && (
              <div className="stack-xs">
                {searchResults.map((res) => (
                  <div
                    key={res.user_id}
                    className="card card-strong row-between"
                    style={{ padding: '10px 12px', borderRadius: 12 }}
                  >
                    <div>
                      <strong>{res.display_name}</strong>{' '}
                      <span className="muted">@{res.username}</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-soft btn-sm"
                      onClick={() =>
                        void sendFriendRequestByUserId(res.user_id)
                          .then(() => showToast(`Richiesta inviata a @${res.username}.`))
                          .catch((err) =>
                            showToast(err instanceof Error ? err.message : 'Errore richiesta.', 'error'),
                          )
                      }
                    >
                      <UserPlus size={14} /> Richiedi
                    </button>
                  </div>
                ))}
              </div>
            )}
          </form>

          {/* Richieste ricevute e inviate */}
          {(incomingRequests.length > 0 || outgoingRequests.length > 0) && (
            <section className="card stack-sm">
              <h2 className="card-title">Richieste in sospeso</h2>
              {incomingRequests.map((req) => (
                <div
                  key={req.id}
                  className="card card-strong row-between"
                  style={{ padding: '10px 12px', borderRadius: 12, flexWrap: 'wrap' }}
                >
                  <div>
                    <strong>{req.other_display_name || req.other_username || 'Utente'}</strong>
                    {req.other_username && <span className="muted"> @{req.other_username}</span>}
                    <div className="muted" style={{ fontSize: '0.76rem' }}>
                      Richiesta ricevuta
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() =>
                        void respondFriendRequest(req.id, 'accept').then(() =>
                          showToast('Amicizia accettata.'),
                        )
                      }
                    >
                      <Check size={14} /> Accetta
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() =>
                        void respondFriendRequest(req.id, 'reject').then(() =>
                          showToast('Richiesta rifiutata.'),
                        )
                      }
                    >
                      Rifiuta
                    </button>
                  </div>
                </div>
              ))}
              {outgoingRequests.map((req) => (
                <div
                  key={req.id}
                  className="card card-strong row-between"
                  style={{ padding: '10px 12px', borderRadius: 12 }}
                >
                  <div>
                    <strong>{req.other_display_name || req.other_username || 'Utente'}</strong>
                    <div className="muted" style={{ fontSize: '0.76rem' }}>
                      In attesa di accettazione
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() =>
                      void respondFriendRequest(req.id, 'cancel').then(() =>
                        showToast('Richiesta annullata.'),
                      )
                    }
                  >
                    Annulla
                  </button>
                </div>
              ))}
            </section>
          )}

          {/* Lista amici accettati */}
          <section className="card stack-sm">
            <h2 className="card-title">I tuoi amici ({friendships.length})</h2>
            {friendships.length === 0 ? (
              <p className="muted">Nessun amico collegato.</p>
            ) : (
              friendships.map((fr) => (
                <div
                  key={fr.id}
                  className="card card-strong row-between"
                  style={{ padding: '10px 12px', borderRadius: 12, flexWrap: 'wrap' }}
                >
                  <div>
                    <strong>{fr.friend_display_name || fr.friend_username || 'Amico'}</strong>
                    {fr.friend_username && <span className="muted"> @{fr.friend_username}</span>}
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        if (fr.friend_user_id) {
                          void removeFriendship(fr.friend_user_id).then(() =>
                            showToast('Amicizia rimossa: nuove letture revocate sul server (S05).'),
                          );
                        }
                      }}
                    >
                      <UserMinus size={14} /> Rimuovi
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => {
                        if (fr.friend_user_id) {
                          void blockUser(fr.friend_user_id).then(() =>
                            showToast('Utente bloccato: accesso e commenti negati sul server (S05).'),
                          );
                        }
                      }}
                    >
                      <Ban size={14} /> Blocca
                    </button>
                  </div>
                </div>
              ))
            )}
          </section>

          {/* Utenti bloccati */}
          {blocks.length > 0 && (
            <section className="card stack-sm">
              <h2 className="card-title">Utenti bloccati ({blocks.length})</h2>
              {blocks.map((b) => (
                <div
                  key={b.id}
                  className="card card-strong row-between"
                  style={{ padding: '10px 12px', borderRadius: 12 }}
                >
                  <span>
                    {b.blocked_display_name || b.blocked_username || b.blocked_id}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      void unblockUser(b.blocked_id).then(() => showToast('Utente sbloccato.'))
                    }
                  >
                    Sblocca
                  </button>
                </div>
              ))}
            </section>
          )}
        </div>
      )}

      {/* ====================================================================
          TAB 3: PRIVACY (5 INTERRUTTORI SERVER-SIDE) + CODICE/LINK INVITO
         ==================================================================== */}
      {activeTab === 'privacy' && (
        <div className="stack-md">
          {socialProfile && (
            <section className="card stack-sm">
              <div className="row-between" style={{ flexWrap: 'wrap' }}>
                <div>
                  <h2 className="card-title">Il tuo codice amico e link invito</h2>
                  <p className="muted">
                    @{socialProfile.username} · {socialProfile.display_name}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-soft btn-sm"
                  onClick={() =>
                    void rotateFriendCode().then(() =>
                      showToast('Nuovo codice amico generato (il precedente non è più valido).'),
                    )
                  }
                >
                  <RefreshCw size={14} /> Rigenera codice
                </button>
              </div>

              <div className="callout callout-forest row-between" style={{ flexWrap: 'wrap' }}>
                <div>
                  <div className="muted" style={{ fontSize: '0.74rem' }}>Codice amico casuale</div>
                  <strong className="tnum" style={{ fontSize: '1.2rem', letterSpacing: '0.06em' }}>
                    {socialProfile.friend_code}
                  </strong>
                </div>
                <div className="row-wrap" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      void navigator.clipboard?.writeText(socialProfile.friend_code);
                      showToast('Codice amico copiato.');
                    }}
                  >
                    <Copy size={14} /> Copia codice
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      void navigator.clipboard?.writeText(inviteLink);
                      showToast('Link invito copiato (richiede comunque accettazione amicizia).');
                    }}
                  >
                    Copia link invito
                  </button>
                </div>
              </div>
            </section>
          )}

          <section className="card stack-sm">
            <div className="row" style={{ gap: 8 }}>
              <Lock size={18} color="var(--forest)" />
              <h2 className="card-title">5 categorie di condivisione selettiva</h2>
            </div>
            <p className="muted">
              Tutti gli interruttori partono <strong>spenti</strong> e sono verificati sul server tramite
              RLS: spegnere una categoria revoca immediatamente nuove letture degli amici.
            </p>

            <div className="stack-xs">
              {SHARING_CATEGORIES_META.map((cat) => {
                const active = Boolean(prefs?.[cat.prefField]);
                return (
                  <div
                    key={cat.key}
                    className="card card-strong row-between"
                    style={{ padding: '12px 14px', borderRadius: 12, gap: 12 }}
                  >
                    <div>
                      <strong>{cat.label}</strong>
                      <p className="muted" style={{ fontSize: '0.78rem', marginTop: 2 }}>
                        {cat.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={active}
                      className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                      onClick={() =>
                        void updateSharingPreferences({ [cat.prefField]: !active }).then(() =>
                          showToast(
                            !active
                              ? `"${cat.label}" attivata. Puoi ora condividere singoli contenuti scelti.`
                              : `"${cat.label}" disattivata: nuove letture revocate (S05).`,
                          ),
                        )
                      }
                    >
                      {active ? 'Attivo' : 'Spento'}
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="callout">
              <strong>Sempre privati:</strong> {ALWAYS_PRIVATE_DATA_NOTE}
            </div>
          </section>
        </div>
      )}

      {/* Bottom sheet pubblicazione esplicita singolo contenuto */}
      <BottomSheet
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        title="Condividi un contenuto con gli amici"
        subtitle="Pubblica solo il singolo elemento scelto. Nessuno storico viene mai condiviso in automatico."
      >
        <form onSubmit={handlePublish} className="stack-sm">
          <div className="field">
            <label htmlFor="pub-cat">Categoria autorizzata</label>
            <select
              id="pub-cat"
              className="select"
              value={pubCategory}
              onChange={(e) => setPubCategory(e.target.value as SharingCategory)}
            >
              {enabledCategories.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          {pubCategory === 'recipes_photos' && (
            <>
              <div className="field">
                <label htmlFor="pub-rec">Scegli ricetta da condividere</label>
                <select
                  id="pub-rec"
                  className="select"
                  value={pubRecipeId}
                  onChange={(e) => setPubRecipeId(e.target.value)}
                >
                  {(dataset?.recipes ?? []).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.external_source_id ? `${r.external_source_id} — ` : ''}
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="callout">
                Nota trasparenza: gli amici che copiano la ricetta otterranno una copia indipendente nel
                proprio catalogo; una successiva revoca impedisce nuove letture ma non cancella copie già
                legittimamente effettuate.
              </div>
            </>
          )}

          {pubCategory === 'workouts_pr' && (
            <>
              <div className="field">
                <label htmlFor="pub-ws">Scegli sessione completata</label>
                <select
                  id="pub-ws"
                  className="select"
                  value={pubSessionId}
                  onChange={(e) => setPubSessionId(e.target.value)}
                >
                  {(dataset?.workoutSessions ?? [])
                    .filter((s) => s.status === 'completed')
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {formatItalianShortDate(s.session_date)} — {s.template_name_snapshot}
                      </option>
                    ))}
                </select>
              </div>
              <label className="row" style={{ cursor: 'pointer', fontSize: '0.84rem' }}>
                <input
                  type="checkbox"
                  checked={pubIncludePrBadge}
                  onChange={(e) => setPubIncludePrBadge(e.target.checked)}
                />
                <span>Includi badge PR se presente nella sessione</span>
              </label>
            </>
          )}

          {pubCategory === 'weight_trend' && (
            <div className="callout callout-forest">
              Verrà condivisa <strong>soltanto la serie di date e peso (kg)</strong>: nessuna circonferenza,
              nessuna foto corpo e nessuna nota clinica verrà inclusa (S04).
            </div>
          )}

          <div className="field">
            <label htmlFor="pub-note">Nota breve facoltativa</label>
            <input
              id="pub-note"
              className="input"
              placeholder="Es. Ottima per l'ufficio senza microonde"
              value={pubNote}
              onChange={(e) => setPubNote(e.target.value)}
            />
          </div>

          <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-ghost" onClick={() => setPublishOpen(false)}>
              Annulla
            </button>
            <button type="submit" className="btn btn-primary" disabled={publishing}>
              {publishing ? 'Pubblicazione...' : 'Condividi ora'}
            </button>
          </div>
        </form>
      </BottomSheet>

      {/* Bottom sheet anteprima e copia indipendente ricetta condivisa (S06) */}
      <BottomSheet
        open={Boolean(copyPreview)}
        onClose={() => setCopyPreview(null)}
        title={`Copia ricetta · ${copyPreview?.snapshot.recipe_title ?? ''}`}
        subtitle="Crea una nuova ricetta completamente indipendente nel tuo catalogo senza legami ai dati privati dell'amico."
      >
        {copyPreview && copyPlan && (
          <div className="stack-sm">
            <div className="callout callout-forest tnum">
              <strong>{formatKcal(copyPreview.snapshot.totals_json.kcal)}</strong> · P{' '}
              {formatGrams(copyPreview.snapshot.totals_json.protein_g)} · C{' '}
              {formatGrams(copyPreview.snapshot.totals_json.carbohydrate_g)} · G{' '}
              {formatGrams(copyPreview.snapshot.totals_json.fat_g)}
            </div>

            <div className="stack-xs">
              <strong style={{ fontSize: '0.88rem' }}>
                Ingredienti ({copyPreview.snapshot.ingredients_json.length})
              </strong>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.84rem' }}>
                {copyPreview.snapshot.ingredients_json.map((ing, i) => (
                  <li key={i} className="tnum">
                    <strong>{ing.food_name}</strong>: {ing.quantity} {ing.unit} ({ing.prep_state})
                  </li>
                ))}
              </ul>
            </div>

            <div className="callout">
              Alimenti già presenti nel tuo catalogo riutilizzati:{' '}
              <strong>{copyPlan.reusedFoods.length}</strong> · Nuovi alimenti indipendenti che verranno
              aggiunti al tuo catalogo: <strong>{copyPlan.newFoodsToCreate.length}</strong>.
            </div>

            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn btn-ghost" onClick={() => setCopyPreview(null)}>
                Annulla
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={copying}
                onClick={() => void handleConfirmCopyRecipe()}
              >
                <Copy size={15} /> {copying ? 'Copia...' : 'Copia nel mio catalogo'}
              </button>
            </div>
          </div>
        )}
      </BottomSheet>
    </div>
  );
}
