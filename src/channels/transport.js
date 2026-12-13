/**
 * Contract shared by the Bot and every chat platform.
 *
 * A transport owns everything platform-specific: authentication, message
 * normalization (chat type, message type, plain text extraction) and the
 * stable deduplication ID. The Bot only sees `Message` objects and never
 * imports a platform module.
 */

/**
 * @typedef {object} Message
 * @property {string} id Stable platform message ID for deduplication; empty when unavailable.
 * @property {string} senderID Platform user ID of the sender.
 * @property {string} text Plain text content (already trimmed, non-empty).
 * @property {unknown} raw Platform payload needed to reply.
 */

/**
 * @typedef {object} Updates
 * @property {Message[]} [messages] Inbound messages since the last poll.
 * @property {string} [cursor] Opaque cursor to persist for the next poll.
 * @property {number} [timeout_ms] Hint for the next long-poll timeout.
 */

/**
 * @typedef {object} Transport
 * @property {(cursor: string, timeout: number, signal?: AbortSignal) => Promise<Updates>} poll
 * @property {(message: Message, text: string, signal?: AbortSignal) => Promise<void>} reply
 */

/**
 * Fatal transport error: the platform revoked access, so polling must stop and
 * the user has to authorize again.
 */
export class SessionExpired extends Error {
  /** @param {string} [message] */
  constructor(message = '登录已失效，请重新运行 init') {
    super(message);
    this.name = 'SessionExpired';
  }
}
