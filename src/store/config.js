import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join, resolve, sep } from 'node:path';

/**
 * User configuration (`config.json`): which chat platform is active, which
 * local agent backs it, and where that agent may work. Every value is validated
 * before anything is spawned or dialled.
 */

/** @typedef {'pi' | 'claude' | 'codex'} Receiver */
/** @typedef {'wechat' | 'feishu'} Channel */
/** @typedef {{ workspace: string, command: string, model?: string, readTools?: boolean }} PiConfig */
/** @typedef {PiConfig & { receiver: Receiver }} ReceiverConfig */

export const receiverLabels = { pi: 'Pi', claude: 'Claude Code', codex: 'Codex' };
export const channelLabels = { wechat: '微信', feishu: '飞书' };

/** @param {unknown} value @returns {Channel} */
export function channelName(value) {
  if (value === undefined) return 'wechat';
  if (value !== 'wechat' && value !== 'feishu') throw new Error('channel 必须是 wechat 或 feishu');
  return value;
}

/** @param {unknown} value @returns {Receiver} */
export function receiverName(value) {
  if (value === undefined) return 'pi';
  if (value !== 'pi' && value !== 'claude' && value !== 'codex') throw new Error('receiver 必须是 pi、claude 或 codex');
  return value;
}

/** @param {string} root */
export const configPath = root => join(root, 'config.json');

/** @param {Record<string, unknown>} cfg @returns {Promise<ReceiverConfig>} */
export async function validateReceiverConfig(cfg) {
  const receiver = receiverName(cfg.receiver);
  const { workspace, read_tools: readTools } = cfg;
  const modelKey = receiver === 'pi' ? 'model' : `${receiver}_model`;
  const model = cfg[modelKey];
  const command = cfg[`${receiver}_command`] ?? receiver;
  if (typeof workspace !== 'string' || !isAbsolute(workspace)) throw new Error('workspace 必须为绝对路径');
  if (!(await stat(workspace).catch(() => null))?.isDirectory()) throw new Error('workspace 不是可用目录');
  if (model != null && typeof model !== 'string') throw new Error(`${modelKey} 必须为字符串`);
  if (readTools != null && typeof readTools !== 'boolean') throw new Error('read_tools 必须为布尔值');
  if (typeof command !== 'string' || !command) throw new Error(`${receiver}_command 不能为空`);
  const executable = await findCommand(command);
  if (!executable) throw new Error(`找不到 ${receiverLabels[receiver]} CLI，请安装 CLI 或配置 ${receiver}_command`);
  return { receiver, workspace, model: model ?? undefined, readTools: receiver === 'pi' && readTools === true, command: executable };
}

/** @param {string} command */
async function findCommand(command) {
  const candidates = command.includes(sep)
    ? [resolve(command)]
    : (process.env.PATH ?? '').split(delimiter).filter(isAbsolute).map(dir => join(dir, command));
  for (const path of candidates) {
    try {
      if (!(await stat(path)).isFile()) continue;
      await access(path, constants.X_OK);
      return path;
    } catch {
      // Try the next PATH entry.
    }
  }
}
