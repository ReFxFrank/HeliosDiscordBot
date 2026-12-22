import type { ReactNode } from 'react';
import { clsx } from 'clsx';
import { dayFonts } from '../day-fonts';
import { Pond } from '../pond';

/**
 * The day look around a TroubleScene where there is no channel to frame it
 * with (the app's error and not-found pages): the scene fills the screen.
 */
export function TroubleAlone({ children }: { children: ReactNode }) {
  return (
    <Pond className={clsx('day', dayFonts)}>
      <main id="main" className="pg-trouble tr-alone">
        {children}
      </main>
    </Pond>
  );
}
