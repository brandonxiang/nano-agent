import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import lockfile from 'proper-lockfile';
import { hasErrorCode, isRecord } from '../lib/validation.js';

/**
 * Private on-disk storage: every directory is 0700, every file 0600, and reads
 * refuse symlinks so the Bot never follows a planted link out of its own tree.
 */

/** @param {string} path */
export async function privateDir(path) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const info = await lstat(path);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0) throw new Error(`需要非符号链接的私有目录：${path}`);
}

/** @param {string} root @param {AbortController} controller */
export async function lock(root, controller) {
  await privateDir(root);
  try {
    return await lockfile.lock(root, {
      realpath: false,
      lockfilePath: join(root, 'node.lock'),
      stale: 15_000,
      onCompromised: () => controller.abort(new Error('本机运行锁已失效，请重新启动')),
    });
  } catch (err) {
    if (hasErrorCode(err, 'ELOCKED')) throw new Error('已有 wechat-botagent init/run 在使用此配置目录；上次异常退出后请稍等再试');
    throw err;
  }
}

/** @param {string} path */
export async function load(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || (info.mode & 0o077) !== 0 || info.size > 16 * 1024 * 1024) {
      throw new Error(`不是可用的私有文件：${path}`);
    }
    try {
      /** @type {unknown} */
      const data = JSON.parse(await file.readFile({ encoding: 'utf8' }));
      if (!isRecord(data)) throw new Error('expected object');
      return data;
    } catch {
      throw new Error(`JSON 无效：${path}`);
    }
  } finally {
    await file.close();
  }
}

/** @param {string} path */
export async function loadIfPresent(path) {
  try {
    return await load(path);
  } catch (err) {
    if (!hasErrorCode(err, 'ENOENT')) throw err;
    return undefined;
  }
}

/** @param {string} path @param {object} data */
export async function save(path, data) {
  const tmp = join(dirname(path), `.state-${randomUUID()}`);
  const file = await open(tmp, 'wx', 0o600);
  try {
    try {
      await file.writeFile(`${JSON.stringify(data, null, 2)}\n`);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(tmp, path);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}
