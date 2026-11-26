export function publicChatType(channel) {
  return typeof channel === 'number' ? channel : channel?.type;
}

// The channel number is also the feed key. Only the request's wire shape varies.
export function encodePublicChatChannel(protocol, type) {
  return typeof protocol?.ChatChannel?.encode === 'function' ? { type } : type;
}
