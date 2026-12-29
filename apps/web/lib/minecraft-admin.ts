import type { Session } from 'next-auth';
import { isOwner } from './auth-guards';

/**
 * Who may do what with the game server. Managers have Manage Server on the
 * homepage's Discord server. Admins are managers who are also an owner of this
 * bot or in MC_ADMIN_IDS: they own the game server in all but name, because
 * the console runs whatever they type.
 */

/** A person in MC_ADMIN_IDS (comma-separated Discord ids; empty: owners only). */
export function isMinecraftAdminId(userId: string, raw = process.env.MC_ADMIN_IDS): boolean {
  return (raw ?? '').split(',').some((part) => part.trim() !== '' && part.trim() === userId);
}

/** For somebody already known to be a manager: whether they're an admin too. */
export const isMinecraftAdmin = (session: Session): boolean =>
  isOwner(session) || isMinecraftAdminId(session.user?.id ?? '');
