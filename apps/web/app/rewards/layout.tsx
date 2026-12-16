import type { ReactNode } from 'react';
import { homepageChannel } from '../../lib/homepage-env';
import { ViewerSiteChannel } from '../c/[channel]/viewer-site-error';

/** Names the homepage channel for the error view (the address itself has no channel). */
export default function ShortRewardsLayout({ children }: { children: ReactNode }) {
  return <ViewerSiteChannel channel={homepageChannel()}>{children}</ViewerSiteChannel>;
}
