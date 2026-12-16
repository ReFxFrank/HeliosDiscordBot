/** Where a social alert posts and who it pings or gives a role to. */
export interface AlertTargets {
  channelId: string;
  mentionRoleId: string | null;
  liveRoleId: string | null;
}

/**
 * Which of an alert's targets need checking against the server: all of them
 * for a new alert, only the ones that changed from `saved` for an edit. That
 * keeps an existing alert editable (its message, say) even if its channel or a
 * role was since deleted or given staff permissions; the bot still resolves
 * channels and roles inside the server and refuses staff roles when it posts.
 */
export function targetsToCheck(
  input: AlertTargets,
  saved: AlertTargets | null,
): { channel: boolean; mentionRole: boolean; liveRole: boolean } {
  return {
    channel: !saved || input.channelId !== saved.channelId,
    mentionRole: Boolean(input.mentionRoleId) && input.mentionRoleId !== saved?.mentionRoleId,
    liveRole: Boolean(input.liveRoleId) && input.liveRoleId !== saved?.liveRoleId,
  };
}
