import Link from 'next/link';
import { ArrowRight, LayoutDashboard, LayoutGrid, Mic } from 'lucide-react';
import { BrandIcon } from '../../../../components/pond/brand-icon';
import {
  MOD_TOOL_TEXT,
  ttsWaitingLabel,
  type ModTool,
  type ModsHubView,
} from '../../../../lib/mods-hub';
import { TtsQueueRefresher } from '../tts/queue/tts-queue-refresher';
import { SignOutButton } from '../sign-out-button';

const TOOL_ICONS = { deck: LayoutGrid, ttsqueue: Mic } as const;

/**
 * What the mods' hub shows under the hero (see modsHubView): who is signed
 * in and the Twitch sign-in, the mod tools that are switched on as big
 * cards, or why someone isn't let in; then, for everyone, the streamer's
 * dashboard card (it signs in with Discord on its own). Plain props, so the
 * dev preview renders it with made-up states (`demo`: no self-recheck, and
 * sign-out does nothing that matters there).
 */
export function ModsHubBody({
  channel,
  view,
  viewer,
  notice,
  loginHref,
  toolHrefs,
  waiting,
  dashboardHref,
  demo = false,
}: {
  channel: string;
  view: ModsHubView;
  viewer: { name: string; login: string } | null;
  /** A note from the sign-in callback (?signin=expired…), or null. */
  notice: string | null;
  loginHref: string;
  toolHrefs: Readonly<Record<ModTool, string>>;
  /** TTS messages waiting for a mod, when known (only counted for the broadcaster and mods). */
  waiting: number | null;
  dashboardHref: string;
  demo?: boolean;
}) {
  const role = view.kind === 'tools' || view.kind === 'no-tools' ? view.role : null;

  return (
    <>
      <section className="tlb-panel trw-viewer trw-mods-account" aria-label="Your account">
        {notice && (
          <p className="trw-notice" role="status">
            {notice}
          </p>
        )}
        {viewer && view.kind !== 'signin' ? (
          <div className="trw-viewer-row">
            <div className="trw-viewer-who">
              <p className="trw-mods-hi">Hi {viewer.name}!</p>
              <span className="trw-viewer-name">
                Signed in with Twitch as <strong>@{viewer.login}</strong>
                {role === 'broadcaster' ? ', the streamer' : role === 'moderator' ? ', a mod here' : ''}
              </span>
            </div>
            <div className="trw-viewer-links">
              <SignOutButton />
            </div>
          </div>
        ) : (
          <div className="trw-viewer-row trw-mods-signin-row">
            <p className="trw-viewer-pitch">
              Mod for twitch.tv/{channel}? Sign in with your Twitch account to open your mod tools.
            </p>
            <a className="trw-btn trw-btn-twitch trw-mods-signin" href={loginHref}>
              <BrandIcon n="twitch" className="trw-icon" />
              Mods: sign in with Twitch
            </a>
          </div>
        )}
      </section>

      {view.kind === 'tools' && (
        <ul className="trw-grid trw-mods-tools" aria-label="Your mod tools">
          {view.tools.map((tool) => {
            const Icon = TOOL_ICONS[tool];
            const text = MOD_TOOL_TEXT[tool];
            return (
              <li key={tool}>
                <Link href={toolHrefs[tool]} prefetch={false} className="tlb-panel trw-card trw-mods-tool">
                  <span className="trw-card-head">
                    <span className="trw-mods-tool-icon" aria-hidden>
                      <Icon />
                    </span>
                    {tool === 'ttsqueue' && waiting !== null && (
                      <span className="trw-pill" data-tone={waiting > 0 ? 'warning' : undefined}>
                        {ttsWaitingLabel(waiting)}
                      </span>
                    )}
                  </span>
                  <h2 className="trw-card-title">{text.title}</h2>
                  <span className="trw-desc">{text.description}</span>
                  {/* Looks like a button; the whole card is the link. */}
                  <span className="trw-btn trw-btn-primary trw-mods-tool-go" aria-hidden>
                    Open
                    <ArrowRight className="trw-icon" />
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {view.kind === 'no-tools' && (
        <section className="tlb-panel trw-history" aria-labelledby="trw-mods-none-title">
          <h2 id="trw-mods-none-title" className="trw-section-title">
            No mod tools yet
          </h2>
          <p className="trw-empty">
            {role === 'broadcaster'
              ? 'Switch on the Frog Deck for mods or TTS approval on your dashboard, and they’ll show up here for your mods.'
              : 'The streamer hasn’t switched any mod tools on yet. When they do, they’ll show up right here.'}
          </p>
        </section>
      )}

      {view.kind === 'not-in' && (
        <section className="tlb-panel trw-history" aria-labelledby="trw-mods-note-title">
          <h2 id="trw-mods-note-title" className="trw-section-title">
            {view.title}
          </h2>
          <p className="trw-empty">{view.body}</p>
          {/* Signed in but not let in this time: keep checking, so a new mod is never stuck here. */}
          {!demo && view.recheckMs !== null && <TtsQueueRefresher intervalMs={view.recheckMs} />}
        </section>
      )}

      <section className="tlb-panel trw-card trw-mods-dash" aria-labelledby="trw-mods-dash-title">
        <div className="trw-card-head">
          <h2 id="trw-mods-dash-title" className="trw-card-title">
            Streamer? Open your dashboard
          </h2>
          <span className="trw-mods-tool-icon" aria-hidden>
            <LayoutDashboard />
          </span>
        </div>
        <p className="trw-desc">
          Settings, alerts, the Frog Deck’s buttons and everything else. You sign in there with Discord.
        </p>
        <div className="trw-card-foot">
          <a className="trw-btn" href={dashboardHref} rel="nofollow">
            Open the dashboard
            <ArrowRight aria-hidden className="trw-icon" />
          </a>
        </div>
      </section>
    </>
  );
}
