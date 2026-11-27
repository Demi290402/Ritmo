import type {
  Food,
  Friendship,
  SharedItem,
  SharedRecipeIngredientSnapshot,
  SharedRecipeItem,
  SharingCategory,
  SharingPreferences,
  UserBlock,
} from './types';

export const SHARING_CATEGORIES_META: Array<{
  key: SharingCategory;
  prefField: keyof Pick<
    SharingPreferences,
    | 'share_workouts_pr'
    | 'share_recipes_photos'
    | 'share_consistency'
    | 'share_weight_trend'
    | 'share_weekly_plan'
  >;
  label: string;
  description: string;
}> = [
  {
    key: 'workouts_pr',
    prefField: 'share_workouts_pr',
    label: 'Allenamenti e record (PR)',
    description: 'Solo sessioni o record che scegli esplicitamente di condividere.',
  },
  {
    key: 'recipes_photos',
    prefField: 'share_recipes_photos',
    label: 'Ricette e foto consentite',
    description: 'Condivide la ricetta scelta con ingredienti e macro; gli amici possono copiarla nel loro catalogo.',
  },
  {
    key: 'consistency',
    prefField: 'share_consistency',
    label: 'Costanza',
    description: 'Riepilogo giorni/pasti registrati senza esporre il dettaglio del diario.',
  },
  {
    key: 'weight_trend',
    prefField: 'share_weight_trend',
    label: 'Andamento del peso',
    description: 'Solo la serie peso scelta: mai circonferenze dettagliate, foto corpo o note cliniche.',
  },
  {
    key: 'weekly_plan',
    prefField: 'share_weekly_plan',
    label: 'Piano settimanale',
    description: 'Snapshot del piano scelto senza esporre il diario reale né la spesa.',
  },
];

export const ALWAYS_PRIVATE_DATA_NOTE =
  'Diario dei pasti consumati, spesa, scontrini, documenti archiviati, foto corpo e circonferenze dettagliate restano sempre privati e non sono condivisibili.';

export const MAX_COMMENT_LENGTH = 280;

export function createDefaultSharingPreferences(userId: string): SharingPreferences {
  const now = new Date().toISOString();
  return {
    user_id: userId,
    share_workouts_pr: false,
    share_recipes_photos: false,
    share_consistency: false,
    share_weight_trend: false,
    share_weekly_plan: false,
    revision: 1,
    created_at: now,
    updated_at: now,
  };
}

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase().replace(/^@/, '').replace(/[^a-z0-9_]/g, '');
}

export function validateUsername(raw: string): { valid: boolean; normalized: string; error?: string } {
  const normalized = normalizeUsername(raw);
  if (normalized.length < 3 || normalized.length > 24) {
    return {
      valid: false,
      normalized,
      error: 'Lo username deve avere tra 3 e 24 caratteri (solo lettere minuscole, numeri e _).',
    };
  }
  return { valid: true, normalized };
}

/**
 * Genera un codice amico casuale non indovinabile (mai derivato da email, ID o segreti).
 */
export function generateFriendCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < bytes.length; i++) {
    code += alphabet[bytes[i] % alphabet.length];
    if (i === 3) code += '-';
  }
  return code; // es. "K7MP-49QX"
}

export function validateCommentBody(raw: string): { valid: boolean; text: string; error?: string } {
  const text = raw.trim();
  if (!text) {
    return { valid: false, text: '', error: 'Scrivi un commento prima di inviare.' };
  }
  if (text.length > MAX_COMMENT_LENGTH) {
    return {
      valid: false,
      text,
      error: `Il commento non può superare ${MAX_COMMENT_LENGTH} caratteri (attuali: ${text.length}).`,
    };
  }
  return { valid: true, text };
}

export function isCategoryEnabledInPrefs(
  prefs: SharingPreferences | null | undefined,
  category: SharingCategory,
): boolean {
  if (!prefs) return false;
  switch (category) {
    case 'workouts_pr':
      return prefs.share_workouts_pr;
    case 'recipes_photos':
      return prefs.share_recipes_photos;
    case 'consistency':
      return prefs.share_consistency;
    case 'weight_trend':
      return prefs.share_weight_trend;
    case 'weekly_plan':
      return prefs.share_weekly_plan;
  }
}

/**
 * Specchio deterministico esatto della funzione server PostgreSQL `public.ritmo_can_read_shared_item` (S03–S05).
 * Garantisce che sia il database cloud sia i test multi-utente locali applichino le stesse regole:
 * identità autenticata + amicizia accettata + nessun blocco in entrambe le direzioni +
 * contenuto non revocato + categoria attualmente attiva.
 */
export function canUserReadSharedItem(params: {
  viewerUserId: string | null;
  item: Pick<SharedItem, 'owner_id' | 'category' | 'revoked_at'>;
  ownerPrefs: SharingPreferences | null | undefined;
  friendships: Friendship[];
  blocks: UserBlock[];
}): boolean {
  const { viewerUserId, item, ownerPrefs, friendships, blocks } = params;
  if (!viewerUserId) return false;
  if (viewerUserId === item.owner_id) return true;
  if (item.revoked_at !== null) return false;

  const isBlocked = blocks.some(
    (b) =>
      (b.blocker_id === viewerUserId && b.blocked_id === item.owner_id) ||
      (b.blocker_id === item.owner_id && b.blocked_id === viewerUserId),
  );
  if (isBlocked) return false;

  const [low, high] =
    viewerUserId < item.owner_id ? [viewerUserId, item.owner_id] : [item.owner_id, viewerUserId];
  const areFriends = friendships.some((f) => f.user_low_id === low && f.user_high_id === high);
  if (!areFriends) return false;

  return isCategoryEnabledInPrefs(ownerPrefs, item.category);
}

/**
 * Piano deterministico di copia ricetta nel catalogo del destinatario (S06):
 * riutilizza alimenti già presenti per (nome normalizzato + unità) o crea nuovi alimenti
 * completamente indipendenti, con ZERO FK a righe private del creatore.
 */
export function buildSharedRecipeCopyPlan(
  snapshot: SharedRecipeItem,
  recipientFoods: Food[],
): {
  reusedFoods: Array<{ ingredient: SharedRecipeIngredientSnapshot; existingFood: Food }>;
  newFoodsToCreate: SharedRecipeIngredientSnapshot[];
} {
  const reusedFoods: Array<{ ingredient: SharedRecipeIngredientSnapshot; existingFood: Food }> = [];
  const newFoodsToCreate: SharedRecipeIngredientSnapshot[] = [];

  for (const ing of snapshot.ingredients_json) {
    const norm = ing.food_name.trim().toLowerCase();
    const match = recipientFoods.find(
      (f) => f.name.trim().toLowerCase() === norm && f.unit === ing.unit,
    );
    if (match) {
      reusedFoods.push({ ingredient: ing, existingFood: match });
    } else {
      newFoodsToCreate.push(ing);
    }
  }

  return { reusedFoods, newFoodsToCreate };
}
