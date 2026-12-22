import type { ReactNode } from 'react';
import { Art } from '../pond/art';
import './trouble.css';

/** Something went wrong or is reloading: the words, then Hopps waiting on the water. */
export function Trouble({
  title,
  children,
  actions,
}: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="pg-trouble">
      <div className="words" role="status">
        <h2>{title}</h2>
        <p>{children}</p>
        {actions && <div className="acts">{actions}</div>}
      </div>
      <div className="pool" aria-hidden="true">
        <span className="ring" />
        <span className="ring late" />
        <span className="sitter">
          <Art n="frog" w={130} />
          <Art n="pad" tone="dark" w={220} />
        </span>
      </div>
    </div>
  );
}
