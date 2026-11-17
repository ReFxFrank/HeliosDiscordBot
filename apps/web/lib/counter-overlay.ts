/** Shared by the counter overlay page, its API and the Counters page. */

/** Same normalising the bot uses for counter names (counterName in twitchChatData). */
export function overlayCounterName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9:_-]/g, '')
    .slice(0, 60);
}

/** "deaths" → "Deaths:", the default label in front of the number. */
export function defaultCounterLabel(name: string): string {
  const words = name.replace(/[_-]+/g, ' ').trim();
  return words ? `${words[0]!.toUpperCase()}${words.slice(1)}:` : '';
}

/** How often the overlay asks for the latest value. */
export const COUNTER_OVERLAY_POLL_MS = 2000;
