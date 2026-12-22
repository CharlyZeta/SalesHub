import type { AppUser } from '../types';

export type UserAvatarIconName =
  | 'briefcase'
  | 'store'
  | 'sparkles'
  | 'shield'
  | 'compass'
  | 'crown'
  | 'flame'
  | 'zap'
  | 'star'
  | 'award'
  | 'gem'
  | 'coffee';

export interface UserAvatarPreset {
  id: string;
  label: string;
  icon: UserAvatarIconName;
  bgClass: string;
  textClass: string;
  ringClass: string;
  badgeClass: string;
}

/**
 * Catálogo offline de 12 avatares identificadores precargados (FEAT-AUTH-003 BR-002).
 * Sin URLs externas; usa íconos Lucide + paleta accesible para tema claro y oscuro.
 */
export const USER_AVATAR_PRESETS: readonly UserAvatarPreset[] = [
  {
    id: 'indigo-shield',
    label: 'Escudo Índigo',
    icon: 'shield',
    bgClass: 'bg-indigo-100 dark:bg-indigo-950/70',
    textClass: 'text-indigo-700 dark:text-indigo-300',
    ringClass: 'ring-indigo-500/70 dark:ring-indigo-400/70',
    badgeClass: 'bg-indigo-600 text-white dark:bg-indigo-500',
  },
  {
    id: 'emerald-store',
    label: 'Local Esmeralda',
    icon: 'store',
    bgClass: 'bg-emerald-100 dark:bg-emerald-950/70',
    textClass: 'text-emerald-700 dark:text-emerald-300',
    ringClass: 'ring-emerald-500/70 dark:ring-emerald-400/70',
    badgeClass: 'bg-emerald-600 text-white dark:bg-emerald-500',
  },
  {
    id: 'amber-crown',
    label: 'Corona Ámbar',
    icon: 'crown',
    bgClass: 'bg-amber-100 dark:bg-amber-950/70',
    textClass: 'text-amber-700 dark:text-amber-300',
    ringClass: 'ring-amber-500/70 dark:ring-amber-400/70',
    badgeClass: 'bg-amber-600 text-white dark:bg-amber-500',
  },
  {
    id: 'sky-compass',
    label: 'Brújula Celeste',
    icon: 'compass',
    bgClass: 'bg-sky-100 dark:bg-sky-950/70',
    textClass: 'text-sky-700 dark:text-sky-300',
    ringClass: 'ring-sky-500/70 dark:ring-sky-400/70',
    badgeClass: 'bg-sky-600 text-white dark:bg-sky-500',
  },
  {
    id: 'rose-sparkles',
    label: 'Destello Rosa',
    icon: 'sparkles',
    bgClass: 'bg-rose-100 dark:bg-rose-950/70',
    textClass: 'text-rose-700 dark:text-rose-300',
    ringClass: 'ring-rose-500/70 dark:ring-rose-400/70',
    badgeClass: 'bg-rose-600 text-white dark:bg-rose-500',
  },
  {
    id: 'violet-gem',
    label: 'Gema Violeta',
    icon: 'gem',
    bgClass: 'bg-violet-100 dark:bg-violet-950/70',
    textClass: 'text-violet-700 dark:text-violet-300',
    ringClass: 'ring-violet-500/70 dark:ring-violet-400/70',
    badgeClass: 'bg-violet-600 text-white dark:bg-violet-500',
  },
  {
    id: 'teal-briefcase',
    label: 'Maletín Turquesa',
    icon: 'briefcase',
    bgClass: 'bg-teal-100 dark:bg-teal-950/70',
    textClass: 'text-teal-700 dark:text-teal-300',
    ringClass: 'ring-teal-500/70 dark:ring-teal-400/70',
    badgeClass: 'bg-teal-600 text-white dark:bg-teal-500',
  },
  {
    id: 'orange-flame',
    label: 'Llama Naranja',
    icon: 'flame',
    bgClass: 'bg-orange-100 dark:bg-orange-950/70',
    textClass: 'text-orange-700 dark:text-orange-300',
    ringClass: 'ring-orange-500/70 dark:ring-orange-400/70',
    badgeClass: 'bg-orange-600 text-white dark:bg-orange-500',
  },
  {
    id: 'cyan-zap',
    label: 'Rayo Cian',
    icon: 'zap',
    bgClass: 'bg-cyan-100 dark:bg-cyan-950/70',
    textClass: 'text-cyan-700 dark:text-cyan-300',
    ringClass: 'ring-cyan-500/70 dark:ring-cyan-400/70',
    badgeClass: 'bg-cyan-600 text-white dark:bg-cyan-500',
  },
  {
    id: 'yellow-star',
    label: 'Estrella Dorada',
    icon: 'star',
    bgClass: 'bg-yellow-100 dark:bg-yellow-950/70',
    textClass: 'text-yellow-700 dark:text-yellow-300',
    ringClass: 'ring-yellow-500/70 dark:ring-yellow-400/70',
    badgeClass: 'bg-yellow-600 text-white dark:bg-yellow-500',
  },
  {
    id: 'fuchsia-award',
    label: 'Insignia Fucsia',
    icon: 'award',
    bgClass: 'bg-fuchsia-100 dark:bg-fuchsia-950/70',
    textClass: 'text-fuchsia-700 dark:text-fuchsia-300',
    ringClass: 'ring-fuchsia-500/70 dark:ring-fuchsia-400/70',
    badgeClass: 'bg-fuchsia-600 text-white dark:bg-fuchsia-500',
  },
  {
    id: 'slate-coffee',
    label: 'Café Pizarra',
    icon: 'coffee',
    bgClass: 'bg-slate-200 dark:bg-slate-800',
    textClass: 'text-slate-700 dark:text-slate-200',
    ringClass: 'ring-slate-500/70 dark:ring-slate-400/70',
    badgeClass: 'bg-slate-700 text-white dark:bg-slate-600',
  },
];

const PRESET_BY_ID = new Map<string, UserAvatarPreset>(USER_AVATAR_PRESETS.map((preset) => [preset.id, preset]));

/**
 * Obtiene iniciales legibles (1-2 caracteres en mayúscula) desde el nombre completo o username.
 */
export function getUserInitials(nombre: string, username?: string): string {
  const cleanName = typeof nombre === 'string' ? nombre.trim() : '';
  if (cleanName) {
    const words = cleanName.split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      return `${words[0][0]}${words[1][0]}`.toUpperCase();
    }
    return words[0].slice(0, 2).toUpperCase();
  }
  const cleanUser = typeof username === 'string' ? username.trim() : '';
  if (cleanUser) {
    return cleanUser.slice(0, 2).toUpperCase();
  }
  return 'US';
}

/**
 * Asigna un ID de avatar determinista a partir de una semilla (username o id).
 */
export function getDefaultAvatarIdForUser(seed: string): string {
  const normalized = typeof seed === 'string' ? seed.trim().toLowerCase() : '';
  if (!normalized) return USER_AVATAR_PRESETS[0].id;
  let hash = 5381;
  for (let i = 0; i < normalized.length; i++) {
    hash = ((hash << 5) + hash + normalized.charCodeAt(i)) >>> 0;
  }
  return USER_AVATAR_PRESETS[hash % USER_AVATAR_PRESETS.length].id;
}

/**
 * Busca un preset por su ID en el catálogo offline.
 */
export function getUserAvatarPresetById(avatarId?: string): UserAvatarPreset | undefined {
  if (typeof avatarId !== 'string') return undefined;
  return PRESET_BY_ID.get(avatarId.trim());
}

/**
 * Resuelve el preset de avatar efectivo para un usuario (respetando `avatarId` si es válido,
 * o asignando uno determinista por username/nombre si falta).
 */
export function resolveUserAvatar(user: Pick<AppUser, 'username' | 'nombre' | 'avatarId'>): UserAvatarPreset {
  const explicit = getUserAvatarPresetById(user.avatarId);
  if (explicit) return explicit;
  const fallbackId = getDefaultAvatarIdForUser(user.username || user.nombre || 'user');
  return PRESET_BY_ID.get(fallbackId) ?? USER_AVATAR_PRESETS[0];
}

/**
 * Sugiere el primer avatar del catálogo que aún no esté usado por otros usuarios existentes.
 */
export function suggestUnusedAvatarId(existingUsers: Pick<AppUser, 'avatarId' | 'username'>[]): string {
  const used = new Set<string>();
  for (const user of existingUsers) {
    const resolved = getUserAvatarPresetById(user.avatarId)?.id ?? getDefaultAvatarIdForUser(user.username);
    used.add(resolved);
  }
  const available = USER_AVATAR_PRESETS.find((preset) => !used.has(preset.id));
  if (available) return available.id;
  return USER_AVATAR_PRESETS[existingUsers.length % USER_AVATAR_PRESETS.length].id;
}
