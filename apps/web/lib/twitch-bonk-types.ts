import type {
  DeckObsStatus,
  TwitchBonkCalibrationStep,
  TwitchBonkEvent,
  TwitchBonkModelHotkey,
  TwitchBonkSoundRef,
  TwitchBonkThrow,
  TwitchBonkVtsState,
} from '@refx/shared';

/**
 * The Bonk overlay's API (POST /api/bonk/<key>): what the OBS browser source
 * sends and gets back. Shared by the route and the overlay page.
 */

/**
 * Where a model's head is, measured by calibration: the model's position minus
 * its head's, in VTube Studio coordinates (-1..1 across the window, +Y up), at
 * the smallest (size -100) and biggest (size 100) model sizes.
 */
export interface BonkCalibrationData {
  min: { x: number; y: number };
  max: { x: number; y: number };
}

/** What the overlay reports on every poll. */
export interface BonkOverlayReport {
  vts: TwitchBonkVtsState;
  model: { id: string; name: string } | null;
  calibrated: boolean;
  /** `rev` goes up whenever the overlay handles a calibration step. */
  calibration: { step: TwitchBonkCalibrationStep; message: string | null; rev?: number };
  /** A random id per page load, so two open copies don't fight over the heartbeat. */
  instance?: string;
  /** The loaded model's hotkeys (for the Model page), once the overlay has read them. */
  hotkeys?: TwitchBonkModelHotkey[];
  /** Set when `hotkeys` is only part of the model's list (so a missing one isn't really missing). */
  hotkeysTruncated?: boolean;
  /** Model actions waiting their turn, so the bot can refuse a paid one while the queue is full. */
  queued?: number;
  /** OBS for the Frog Deck (state "off" when the link has no OBS part). */
  obs?: DeckObsStatus;
}

export type BonkOverlayRequest =
  | { action: 'poll'; after: number | null; status: BonkOverlayReport }
  | { action: 'settings' }
  | { action: 'calibration'; modelId: string; modelName: string; data: BonkCalibrationData }
  /** Claim a Frog Deck press before carrying it out (only one open copy may). */
  | { action: 'deck-claim'; id: string };

/** The answer to a deck-claim: true for the one copy that gets to carry the press out. */
export interface BonkDeckClaimResponse {
  claimed: boolean;
}

/** A throw as the overlay gets it: raids come with the raider's emote images. */
export type BonkDeliveredThrow = TwitchBonkThrow & { images?: string[] };
export type BonkDeliveredEvent =
  Exclude<TwitchBonkEvent, { type: 'bonk' }> | (BonkDeliveredThrow & { seq: number; at: number });

export interface BonkPollResponse {
  /** The Twitch Chat module and Bonk are both on. */
  on: boolean;
  /** The channel's latest event number (ask for events after it next time). */
  seq: number;
  events: BonkDeliveredEvent[];
  /** Changes whenever the settings or calibrations do: fetch them again. */
  settingsVersion: string;
  /**
   * This copy's report is the stored heartbeat (the one the deck reads), so
   * it claims Frog Deck presses first: its answers are the ones the deck sees.
   */
  holder?: boolean;
}

export interface BonkOverlayItem {
  id: string;
  name: string;
  /** Same-origin image path (/bonk/<id>.svg or /media/<id>.<ext>). */
  url: string;
  weight: number;
  scale: number;
  /** As configured; "default" and "random" are resolved by the overlay per hit. */
  sound: TwitchBonkSoundRef;
}

/** An uploaded hit sound. */
export interface BonkOverlaySound {
  id: string;
  /** Same-origin path (/media/<id>.mp3|ogg|wav). */
  url: string;
  /** 0–100, on top of the overlay volume. */
  volume: number;
}

export interface BonkOverlaySettings {
  version: string;
  on: boolean;
  vtsPort: number;
  /** 0–100. */
  volume: number;
  /** Item size in px on a 1080-pixel-tall overlay. */
  itemSize: number;
  throwMs: number;
  /** 0–100. */
  arc: number;
  side: 'both' | 'left' | 'right';
  barrageGapMs: number;
  maxOnScreen: number;
  /** 0–100. */
  flinch: number;
  recoverMs: number;
  closeEyes: boolean;
  /** Fallback aim as fractions of the screen (0–1) from the top left. */
  aim: { x: number; y: number };
  items: BonkOverlayItem[];
  /** Uploaded hit sounds (only ones with a valid upload address). */
  sounds: BonkOverlaySound[];
  /** For items set to "default", emotes and bit gems (never "default" itself). */
  defaultSound: Exclude<TwitchBonkSoundRef, 'default'>;
  /** Play each hit slightly higher or lower. */
  varyPitch: boolean;
  /** The channel's emote image URLs to mix in, or null when that's off. */
  emotes: { urls: string[]; weight: number } | null;
  /** By VTube Studio model id. */
  calibrations: Record<string, BonkCalibrationData>;
}
