import type { CSSProperties } from 'react';
import type { TwitchRewardAlertBody } from '@refx/shared';
import { rewardAlertCostLabel, rewardAlertInk } from '../../lib/reward-alerts';

/**
 * The on-screen reward alert, made to look like Twitch's own channel points
 * redemptions: the reward's colour behind its icon, "<viewer> redeemed
 * <reward>", what it cost, and what they typed underneath. Used by the OBS
 * overlay, the Rewards page's preview and the dev preview, so all three show
 * exactly the same card. Everything is plain text (React escapes it); the
 * lengths were already cut by buildRewardAlert and are clamped again here.
 */

export type RewardAlertCardData = Pick<
  TwitchRewardAlertBody,
  'viewer' | 'reward' | 'cost' | 'currency' | 'input' | 'color' | 'icon'
>;

const FONT = '"Inter", "Geist", "Roobert", "Segoe UI", system-ui, -apple-system, sans-serif';

/** Twitch's channel points glyph, more or less: a ring with an arc inside. */
export function RewardPointsGlyph({ size, color }: { size: number; color: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden focusable="false">
      <circle cx="10" cy="10" r="8" fill="none" stroke={color} strokeWidth="2" />
      <path
        d="M10 5.5a4.5 4.5 0 0 1 4.5 4.5"
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

const clamp = (lines: number): CSSProperties => ({
  display: '-webkit-box',
  WebkitBoxOrient: 'vertical',
  WebkitLineClamp: lines,
  overflow: 'hidden',
  overflowWrap: 'anywhere',
});

/** The card's animations, once per page. Reduced motion keeps only the fades. */
export function RewardAlertStyles() {
  return (
    <style>
      {'@keyframes reward-alert-in{0%{opacity:0;transform:translateY(22px) scale(.92)}' +
        '60%{opacity:1;transform:translateY(-3px) scale(1.015)}100%{opacity:1;transform:none}}' +
        '@keyframes reward-alert-out{from{opacity:1;transform:none}to{opacity:0;transform:translateY(-10px) scale(.97)}}' +
        '@keyframes reward-alert-icon{0%{transform:scale(.3) rotate(-25deg)}65%{transform:scale(1.12) rotate(5deg)}100%{transform:none}}' +
        '@keyframes reward-alert-shine{from{transform:translateX(-120%) skewX(-20deg)}to{transform:translateX(320%) skewX(-20deg)}}' +
        '@keyframes reward-alert-timer{from{transform:scaleX(1)}to{transform:scaleX(0)}}' +
        '@media (prefers-reduced-motion: reduce){' +
        '@keyframes reward-alert-in{from{opacity:0}to{opacity:1}}' +
        '@keyframes reward-alert-out{from{opacity:1}to{opacity:0}}' +
        '@keyframes reward-alert-icon{from,to{transform:none}}' +
        '@keyframes reward-alert-shine{from,to{opacity:0}}' +
        '@keyframes reward-alert-timer{from,to{transform:none}}}'}
    </style>
  );
}

export function RewardAlertCard({
  alert,
  leaving = false,
  seconds,
  still = false,
  width = 560,
}: {
  alert: RewardAlertCardData;
  /** Playing its way out. */
  leaving?: boolean;
  /** Shows the countdown bar along the bottom for this long. */
  seconds?: number;
  /** No entrance animation (a static preview). */
  still?: boolean;
  /** Widest it gets, in pixels (it shrinks to fit narrower sources). */
  width?: number;
}) {
  const ink = rewardAlertInk(alert.color);
  const animation = leaving
    ? 'reward-alert-out 380ms ease-in forwards'
    : still
      ? undefined
      : 'reward-alert-in 520ms cubic-bezier(.2,.9,.3,1.2) both';
  return (
    <div
      role={still ? undefined : 'status'}
      style={{
        position: 'relative',
        display: 'flex',
        alignItems: 'stretch',
        width: '100%',
        maxWidth: width,
        boxSizing: 'border-box',
        borderRadius: 14,
        overflow: 'hidden',
        background: '#18181B',
        color: '#EFEFF1',
        border: '1px solid rgba(255, 255, 255, 0.1)',
        boxShadow: '0 14px 34px rgba(0, 0, 0, 0.5), 0 3px 8px rgba(0, 0, 0, 0.35)',
        fontFamily: FONT,
        textAlign: 'left',
        animation,
      }}
    >
      <div
        style={{
          position: 'relative',
          flex: '0 0 96px',
          display: 'grid',
          placeItems: 'center',
          overflow: 'hidden',
          background: alert.color,
          minHeight: 96,
        }}
      >
        <div
          style={{
            display: 'grid',
            placeItems: 'center',
            animation: still
              ? undefined
              : 'reward-alert-icon 620ms 120ms cubic-bezier(.2,.9,.3,1.3) both',
          }}
        >
          {alert.icon ? (
            <img
              src={alert.icon}
              alt=""
              width={60}
              height={60}
              style={{
                width: 60,
                height: 60,
                objectFit: 'contain',
                filter: 'drop-shadow(0 2px 4px rgba(0,0,0,.35))',
              }}
            />
          ) : (
            <RewardPointsGlyph size={50} color={ink} />
          )}
        </div>
        {!still && (
          <span
            aria-hidden
            style={{
              position: 'absolute',
              inset: '-20% auto -20% 0',
              width: '40%',
              background: 'linear-gradient(90deg, transparent, rgba(255,255,255,.45), transparent)',
              animation: 'reward-alert-shine 900ms 350ms ease-out both',
            }}
          />
        )}
      </div>

      <div
        style={{
          flex: '1 1 auto',
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: 6,
          padding: '14px 18px 16px',
        }}
      >
        <p style={{ margin: 0, fontSize: 22, lineHeight: 1.25, fontWeight: 500, ...clamp(2) }}>
          <strong style={{ fontWeight: 800 }}>{alert.viewer}</strong>
          <span style={{ color: '#ADADB8' }}> redeemed </span>
          <strong style={{ fontWeight: 800 }}>{alert.reward}</strong>
        </p>
        <p
          style={{
            margin: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 17,
            lineHeight: 1.2,
            fontWeight: 700,
            color: '#ADADB8',
          }}
        >
          <RewardPointsGlyph size={16} color={alert.cost > 0 ? '#BF94FF' : '#ADADB8'} />
          <span style={{ color: alert.cost > 0 ? '#EFEFF1' : '#ADADB8' }}>
            {rewardAlertCostLabel(alert.cost, alert.currency)}
          </span>
        </p>
        {alert.input && (
          // The padding sits on this wrapper, not on the clamped text: a
          // line-clamped box with vertical padding shows the top of the
          // third line in its bottom padding.
          <div
            style={{
              margin: '2px 0 0',
              padding: '6px 10px',
              borderLeft: `3px solid ${alert.color}`,
              borderRadius: 6,
              background: 'rgba(255, 255, 255, 0.07)',
            }}
          >
            <p
              style={{
                margin: 0,
                fontSize: 18,
                lineHeight: 1.3,
                fontWeight: 500,
                color: '#EFEFF1',
                ...clamp(2),
              }}
            >
              {alert.input}
            </p>
          </div>
        )}
      </div>

      {seconds !== undefined && !leaving && (
        <span
          aria-hidden
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: 3,
            background: alert.color,
            opacity: 0.9,
            transformOrigin: 'left center',
            animation: `reward-alert-timer ${seconds}s linear forwards`,
          }}
        />
      )}
    </div>
  );
}
