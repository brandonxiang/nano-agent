import { createHash } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import { isRecord } from '../lib/validation.js';
import { loadIfPresent, save } from './files.js';

/**
 * Persistent Bot state: the active session/Thread, the transport cursor, recent
 * deduplication digests, and per-receiver session history. Validation is strict
 * because a corrupted state file must fail closed rather than resume wrongly.
 */

/** @typedef {{ session: string, workspace?: string, name?: string }} Thread */
/** @typedef {Thread & { cursor: string, recent: string[], threads?: Thread[] }} BotState */

/** @param {string} root @param {string} accountID @param {string} ownerID */
export const accountDir = (root, accountID, ownerID) =>
  join(root, 'accounts', createHash('sha256').update(`${accountID}\0${ownerID}`).digest('hex'));

/** @param {string} path @param {import('./config.js').Receiver} receiver */
export async function loadReceiverState(path, receiver) {
  const raw = await loadIfPresent(path) ?? {};
  const receivers = raw.receivers ?? {};
  if (!isRecord(receivers)) throw new Error('本地后端状态无效');
  const selected = receiver === 'pi' ? raw : receivers[receiver] ?? {};
  if (!isRecord(selected)) throw new Error('本地后端会话无效');
  const state = validateState({ ...selected, cursor: raw.cursor, recent: raw.recent });
  return {
    state,
    /** @param {BotState} next */
    saveState(next) {
      // Transport deduplication is account-wide; only session history is receiver-specific.
      const { cursor, recent, ...history } = next;
      return save(path, receiver === 'pi'
        ? { ...history, cursor, recent, receivers }
        : { ...raw, cursor, recent, receivers: { ...receivers, [receiver]: history } });
    },
  };
}

/** @param {Record<string, unknown>} state @returns {BotState} */
export function validateState(state) {
  const { session, cursor, recent, workspace, threads } = state;
  if (session != null && session !== '' && !isSessionID(session)) throw new Error('本机会话 ID 无效');
  if (cursor != null && typeof cursor !== 'string') throw new Error('本地轮询游标无效');
  if (recent != null && (!Array.isArray(recent) || !recent.every(isMessageDigest))) {
    throw new Error('本地消息去重状态无效');
  }
  if (workspace != null && !isWorkspace(workspace)) throw new Error('本机会话工作区无效');
  const result = { cursor: cursor ?? '', session: session ?? '', recent: recent?.slice(-256) ?? [], ...(workspace == null ? {} : { workspace }) };
  if (threads === undefined) return result;
  if (!Array.isArray(threads) || !threads.every(isThread) ||
      new Set(threads.map(thread => thread.session.toLowerCase())).size !== threads.length ||
      !threads.some(thread => thread.session === session && thread.workspace === result.workspace)) {
    throw new Error('本地 Thread 记录无效');
  }
  return { ...result, threads };
}

/** @param {unknown} value @returns {value is string} */
export function isSessionID(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

/** @param {unknown} value @returns {value is string} */
function isWorkspace(value) {
  return typeof value === 'string' && isAbsolute(value) && !value.includes('\0');
}

export const THREAD_NAME_MAX_LENGTH = 60;

/** @param {unknown} value @returns {value is string} */
export function isThreadName(value) {
  return typeof value === 'string' && value.length > 0 && value === value.trim() &&
    !/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value) && Array.from(value).length <= THREAD_NAME_MAX_LENGTH;
}

/** @param {unknown} value @returns {value is Thread} */
function isThread(value) {
  return isRecord(value) && isSessionID(value.session) && (value.workspace === undefined || isWorkspace(value.workspace)) &&
    (value.name === undefined || isThreadName(value.name));
}

/** @param {unknown} value @returns {value is string} */
function isMessageDigest(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}
