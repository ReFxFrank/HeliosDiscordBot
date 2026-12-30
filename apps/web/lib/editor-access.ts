import type { Session } from 'next-auth';
import { isOwner } from './auth-guards';

/**
 * Who may open the video editor: people with Manage Server on this server who
 * are also an owner of this bot or in EDITOR_USER_IDS. Everybody else doesn't
 * see it in the menu, and its address is a 404.
 */

/** A person in EDITOR_USER_IDS (comma-separated Discord ids; empty: owners only). */
export function isEditorUserId(userId: string, raw = process.env.EDITOR_USER_IDS): boolean {
  return (raw ?? '').split(',').some((part) => part.trim() !== '' && part.trim() === userId);
}

/** For somebody already known to manage this server: whether the editor is for them. */
export const canOpenEditor = (session: Session): boolean =>
  isOwner(session) || isEditorUserId(session.user?.id ?? '');
