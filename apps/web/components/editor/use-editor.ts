import { createContext, useContext, useSyncExternalStore } from 'react';
import type { Session, State } from '../../lib/editor/session';

export const EditorContext = createContext<Session | null>(null);

/** The open editor: what is going on, and what can be done. */
export function useEditor(): { session: Session; state: State } {
  const session = useContext(EditorContext);
  if (!session) throw new Error('useEditor needs an open editor around it.');
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  return { session, state };
}
