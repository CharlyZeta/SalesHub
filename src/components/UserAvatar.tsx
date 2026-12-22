import React from 'react';
import { Award, Briefcase, Coffee, Compass, Crown, Flame, Gem, Shield, Sparkles, Star, Store, Zap } from 'lucide-react';
import type { AppUser } from '../types';
import {
  USER_AVATAR_PRESETS,
  getUserAvatarPresetById,
  getUserInitials,
  resolveUserAvatar,
  type UserAvatarIconName,
} from '../utils/userAvatars';

export type UserAvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

export interface UserAvatarProps {
  user?: Pick<AppUser, 'username' | 'nombre' | 'avatarId'> | null;
  presetId?: string;
  size?: UserAvatarSize;
  showInitialsBadge?: boolean;
  className?: string;
}

const ICON_COMPONENTS: Record<
  UserAvatarIconName,
  React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
> = {
  briefcase: Briefcase,
  store: Store,
  sparkles: Sparkles,
  shield: Shield,
  compass: Compass,
  crown: Crown,
  flame: Flame,
  zap: Zap,
  star: Star,
  award: Award,
  gem: Gem,
  coffee: Coffee,
};

const SIZE_CLASSES: Record<UserAvatarSize, { container: string; icon: string; badge: string }> = {
  xs: {
    container: 'w-6 h-6 rounded-full',
    icon: 'w-3.5 h-3.5',
    badge: 'text-[8px] px-1 py-px -bottom-0.5 -right-0.5',
  },
  sm: {
    container: 'w-8 h-8 rounded-full',
    icon: 'w-4 h-4',
    badge: 'text-[9px] px-1 py-px -bottom-0.5 -right-1',
  },
  md: {
    container: 'w-11 h-11 rounded-2xl',
    icon: 'w-5 h-5',
    badge: 'text-[10px] px-1.5 py-0.5 -bottom-1 -right-1',
  },
  lg: {
    container: 'w-14 h-14 rounded-2xl',
    icon: 'w-7 h-7',
    badge: 'text-[11px] px-1.5 py-0.5 -bottom-1 -right-1',
  },
  xl: {
    container: 'w-16 h-16 rounded-2xl',
    icon: 'w-8 h-8',
    badge: 'text-xs px-2 py-0.5 -bottom-1.5 -right-1.5',
  },
};

/**
 * Avatar identificador precargado (offline) basado en ícono Lucide + color + iniciales opcionales
 * (FEAT-AUTH-003 BR-002 / AC-006).
 */
export const UserAvatar: React.FC<UserAvatarProps> = ({
  user,
  presetId,
  size = 'md',
  showInitialsBadge = false,
  className = '',
}) => {
  const preset =
    (presetId ? getUserAvatarPresetById(presetId) : undefined) ??
    (user ? resolveUserAvatar(user) : USER_AVATAR_PRESETS[0]);

  const Icon = ICON_COMPONENTS[preset.icon] ?? Shield;
  const sizing = SIZE_CLASSES[size];
  const initials = user ? getUserInitials(user.nombre, user.username) : '';

  return (
    <span
      data-avatar-id={preset.id}
      aria-hidden="true"
      className={`relative inline-flex items-center justify-center shrink-0 select-none ring-1 ${preset.bgClass} ${preset.textClass} ${preset.ringClass} ${sizing.container} ${className}`.trim()}
    >
      <Icon className={sizing.icon} aria-hidden={true} />
      {showInitialsBadge && initials && (
        <span
          className={`absolute font-bold leading-none rounded-full shadow-xs ring-2 ring-white dark:ring-slate-900 ${preset.badgeClass} ${sizing.badge}`}
        >
          {initials}
        </span>
      )}
    </span>
  );
};

export default UserAvatar;
