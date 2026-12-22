import type { ReactNode } from 'react';
import { nightFonts } from '../pond/night-fonts';
import { Pond } from '../pond/pond';
import { cn } from '../../lib/utils';

/** A signed-in page without the sidebar (your servers, your account, the owner's page). */
export function NightPage({ children, narrow = false }: { children: ReactNode; narrow?: boolean }) {
  return (
    <Pond className={`night ${nightFonts}`}>
      <main className={cn('n-page n-old min-h-screen', narrow && 'max-w-[560px]')}>{children}</main>
    </Pond>
  );
}
