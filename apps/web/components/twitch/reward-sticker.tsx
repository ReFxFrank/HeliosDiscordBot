'use client';

import type { CSSProperties } from 'react';
import { rewardAlertCostLabel, rewardAlertInk } from '../../lib/reward-alerts';
import { streamAlertFontFamily } from '../../lib/stream-alert-fonts';
import { Art } from '../pond/art';
import { RewardPointsGlyph, type RewardAlertCardData } from './reward-alert-card';
import { STICKER } from './stream-alerts/stickers';

/**
 * A Rewards redeem on stream, as one of the pond's day stickers: a frog
 * looking over a cream card, the reward's picture on its own colour, who
 * redeemed what, what it cost and what they typed. It takes the same props as
 * RewardAlertCard and fits the same browser source (640 × 280, frog and hard
 * shadow included). Everything is plain text (React escapes it).
 */

const DISPLAY = streamAlertFontFamily('fredoka');
const BODY = streamAlertFontFamily('nunito');
const LINE = `5px solid ${STICKER.outline}`;

const clamp = (lines: number): CSSProperties => ({
  display: '-webkit-box',
  WebkitBoxOrient: 'vertical',
  WebkitLineClamp: lines,
  overflow: 'hidden',
  overflowWrap: 'anywhere',
});

/** The sticker's animations, once per page. Reduced motion keeps only the fades. */
export function RewardStickerStyles() {
  return (
    <style>
      {'@keyframes reward-sticker-in{0%{opacity:0;transform:translateY(70px) scale(.7) rotate(-3deg)}55%{opacity:1;transform:translateY(-6px) scale(1.03) rotate(1deg)}78%{transform:translateY(2px) scale(.99)}100%{opacity:1;transform:none}}' +
        '@keyframes reward-sticker-out{0%{opacity:1;transform:none}30%{transform:translateY(-6px) scale(1.02)}100%{opacity:0;transform:translateY(60px) scale(.8)}}' +
        '@keyframes reward-sticker-peek{0%{transform:translateY(100%)}60%{transform:translateY(-8%)}100%{transform:none}}' +
        '@keyframes reward-sticker-icon{0%{opacity:0;transform:translateY(-70px) rotate(-30deg)}50%{opacity:1;transform:translateY(0) scale(1.12,.86)}72%{transform:translateY(-9px) scale(.97,1.04) rotate(6deg)}100%{opacity:1;transform:none}}' +
        '@keyframes reward-sticker-timer{from{transform:scaleX(1)}to{transform:scaleX(0)}}' +
        // A source too short for the frog still shows the whole card.
        '@media (max-height:250px){.reward-sticker-frog{display:none}}' +
        '@media (prefers-reduced-motion: reduce){' +
        '@keyframes reward-sticker-in{from{opacity:0}to{opacity:1}}' +
        '@keyframes reward-sticker-out{from{opacity:1}to{opacity:0}}' +
        '@keyframes reward-sticker-peek{from,to{transform:none}}' +
        '@keyframes reward-sticker-icon{from,to{transform:none}}' +
        '@keyframes reward-sticker-timer{from,to{transform:none}}}'}
    </style>
  );
}

export function RewardSticker({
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
  const animation = leaving
    ? 'reward-sticker-out 380ms ease-in forwards'
    : still
      ? undefined
      : 'reward-sticker-in 620ms cubic-bezier(.3,.7,.4,1) both';
  return (
    <div
      role={still ? undefined : 'status'}
      style={{
        width: '100%',
        maxWidth: width,
        boxSizing: 'border-box',
        // The hard shadow is part of the sticker's height.
        paddingBottom: 9,
        color: STICKER.text,
        fontFamily: BODY,
        textAlign: 'left',
        transformOrigin: '50% 100%',
        animation,
      }}
    >
      <div
        className="reward-sticker-frog"
        aria-hidden
        style={{ overflow: 'hidden', width: 108, height: 57, marginLeft: 20, marginBottom: -3 }}
      >
        <div
          style={{
            animation: still
              ? undefined
              : 'reward-sticker-peek 460ms 420ms cubic-bezier(.3,.7,.4,1) both',
          }}
        >
          <Art n="peek" mood="happy" w={104} style={{ marginTop: -10 }} />
        </div>
      </div>
      <div
        style={{
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          gap: 16,
          boxSizing: 'border-box',
          padding: '12px 20px 14px 14px',
          borderRadius: 26,
          background: STICKER.cream,
          border: LINE,
          boxShadow: `0 9px 0 ${STICKER.outline}`,
        }}
      >
        <div
          style={{
            flex: '0 0 84px',
            height: 84,
            boxSizing: 'border-box',
            display: 'grid',
            placeItems: 'center',
            borderRadius: '50%',
            background: alert.color,
            border: LINE,
            boxShadow: `inset 0 0 0 5px ${STICKER.cream}`,
          }}
        >
          <div
            style={{
              animation: still ? undefined : 'reward-sticker-icon 700ms 260ms ease-out both',
            }}
          >
            {alert.icon ? (
              <img
                src={alert.icon}
                alt=""
                width={52}
                height={52}
                style={{ display: 'block', width: 52, height: 52, objectFit: 'contain' }}
              />
            ) : (
              <RewardPointsGlyph size={40} color={rewardAlertInk(alert.color)} />
            )}
          </div>
        </div>

        <div
          style={{
            flex: '1 1 auto',
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-start',
            gap: 7,
          }}
        >
          <p
            style={{
              margin: 0,
              fontFamily: DISPLAY,
              fontSize: 25,
              lineHeight: 1.16,
              fontWeight: 600,
              ...clamp(2),
            }}
          >
            <span style={{ fontWeight: 700, color: STICKER.sageInk }}>{alert.viewer}</span>
            {' redeemed '}
            <span style={{ fontWeight: 700, color: STICKER.berry }}>{alert.reward}</span>
          </p>
          <p
            style={{
              margin: 0,
              display: 'flex',
              alignItems: 'center',
              gap: 7,
              fontSize: 18,
              lineHeight: 1.2,
              fontWeight: 800,
            }}
          >
            {alert.cost > 0 && <Art n="ribbit" w={24} />}
            {rewardAlertCostLabel(alert.cost, alert.currency)}
          </p>
          {alert.input && (
            // The padding sits on this wrapper, not on the clamped text: a
            // line-clamped box with vertical padding shows the top of the
            // third line in its bottom padding.
            <div
              style={{
                alignSelf: 'stretch',
                padding: '5px 13px 6px',
                borderRadius: 14,
                background: '#F6ECD9',
              }}
            >
              <p
                style={{ margin: 0, fontSize: 18, lineHeight: 1.25, fontWeight: 600, ...clamp(2) }}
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
              left: 26,
              right: 26,
              bottom: 3,
              height: 4,
              borderRadius: 2,
              background: STICKER.sage,
              transformOrigin: 'left center',
              animation: `reward-sticker-timer ${seconds}s linear forwards`,
            }}
          />
        )}
      </div>
    </div>
  );
}
