#!/usr/bin/env node
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { NativeAgent } from './agents/native.js';
import { Pi } from './agents/pi.js';
import { Bot } from './bot/bot.js';
import { discoverProjects, loadProjects } from './bot/projects.js';
import { createFeishuClient, validateAppID, validateAppSecret, validateOpenID, verifyFeishuCredentials } from './channels/feishu.js';
import { showQR } from './channels/qr.js';
import { ILinkClient, login, validateAccount } from './channels/wechat.js';
import { errorMessage, hasErrorCode } from './lib/validation.js';
import { channelLabels, channelName, configPath, receiverLabels, receiverName, validateReceiverConfig } from './store/config.js';
import { loadIfPresent, lock, privateDir, save } from './store/files.js';
import { accountDir, loadReceiverState } from './store/state.js';

/** @import { Account } from './channels/wechat.js' */
/** @import { Transport } from './channels/transport.js' */
/** @import { Channel, ReceiverConfig } from './store/config.js' */

const usage = `用法：wechat-botagent [命令] [选项]
  (无命令) 或 start [--qr-link]   首次授权后自动启动；已有配置直接启动
  init [--qr-link] [--channel wechat|feishu]
       [--workspace PATH] [--receiver pi|claude|codex] [--model MODEL]
       [--pi PATH | --claude PATH | --codex PATH]
       [--app-id APP_ID --app-secret APP_SECRET [--owner OPEN_ID]]
                                 单独授权微信，或写入飞书应用凭据，不启动 Bot
  run                            只启动已授权的 Bot
  check-config                   只检查本地配置
  help                           显示帮助
飞书：init 时需 --channel feishu 和 App ID/App Secret；密钥也可用环境变量
      FEISHU_APP_SECRET 提供。未指定 --owner 时，首条私聊消息的发送者会被绑定。
配置：~/.wechat-botagent/config.json
--qr-link：只显示扫码链接，不渲染终端二维码（仅微信）`;

const qrLinkOption = /** @type {const} */ ({ type: 'boolean' });
const stringOption = /** @type {const} */ ({ type: 'string' });

/** @param {string} question @param {AbortSignal} [signal] */
async function prompt(question, signal) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question, { signal })).trim();
  } finally {
    rl.close();
  }
}

/**
 * Persist Feishu app credentials (and an optional owner) after verifying them.
 * @param {string} path @param {Record<string, unknown>} cfg
 * @param {{ channel?: string, 'app-id'?: string, 'app-secret'?: string, owner?: string }} values
 * @param {AbortSignal} signal
 */
async function initFeishu(path, cfg, values, signal) {
  const appID = validateAppID(values['app-id'] ?? cfg.feishu_app_id);
  /** @type {unknown} */
  let secret = values['app-secret'] ?? process.env.FEISHU_APP_SECRET ?? cfg.feishu_app_secret;
  if (secret === undefined) secret = await prompt('请输入飞书应用 App Secret（输入内容会显示在终端）：', signal);
  const appSecret = validateAppSecret(secret);
  const providedOwner = values.owner ?? cfg.feishu_owner_id;
  const ownerID = providedOwner === undefined || providedOwner === '' ? '' : validateOpenID(providedOwner);
  cfg.feishu_app_id = appID;
  cfg.feishu_app_secret = appSecret;
  if (ownerID) cfg.feishu_owner_id = ownerID;
  else delete cfg.feishu_owner_id;
  signal.throwIfAborted();
  const bot = await verifyFeishuCredentials(appID, appSecret);
  signal.throwIfAborted();
  await save(path, cfg);
  console.log(`飞书应用 ${appID} 验证通过（机器人「${bot.name}」），配置已保存至 ${path}。`);
  console.log(ownerID
    ? '再次运行 wechat-botagent 即可启动。'
    : '尚未绑定飞书用户：启动后用你的飞书账号私聊机器人，首条消息的发送者会被绑定为 owner。');
  return cfg;
}

/** @param {string} root @param {string[]} args @param {AbortSignal} signal */
async function init(root, args, signal) {
  const { values } = parseArgs({ args, options: {
    workspace: stringOption, receiver: stringOption, model: stringOption,
    pi: stringOption, claude: stringOption, codex: stringOption, 'qr-link': qrLinkOption,
    channel: stringOption, 'app-id': stringOption, 'app-secret': stringOption, owner: stringOption,
  } });
  const path = configPath(root);
  const cfg = await loadIfPresent(path) ?? {};
  const channel = channelName(values.channel ?? cfg.channel);
  cfg.channel = channel;
  const receiver = receiverName(values.receiver ?? cfg.receiver);
  if (values.receiver !== undefined) cfg.receiver = receiver;
  if ('workspace' in values) cfg.workspace = values.workspace;
  if ('model' in values) cfg[receiver === 'pi' ? 'model' : `${receiver}_model`] = values.model;
  for (const agent of /** @type {const} */ (['pi', 'claude', 'codex'])) {
    if (agent === receiver || values[agent] !== undefined) {
      const key = `${agent}_command`;
      const value = values[agent] ?? cfg[key] ?? agent;
      cfg[key] = typeof value === 'string' && value.includes(sep) ? resolve(value) : value;
    }
  }
  if (typeof cfg.workspace === 'string' && cfg.workspace) cfg.workspace = resolve(cfg.workspace);
  else if (!cfg.workspace) {
    const workspace = join(root, 'workspace');
    await privateDir(workspace);
    cfg.workspace = workspace;
  }
  cfg.read_tools ??= false;
  await validateReceiverConfig(cfg);
  if (channel === 'feishu') return initFeishu(path, cfg, values, signal);

  const deadline = AbortSignal.timeout(5 * 60_000);
  const loginSignal = AbortSignal.any([signal, deadline]);
  /** @type {ReturnType<typeof createInterface> | undefined} */
  let rl;
  try {
    cfg.account = await login({ display: content => showQR(content, { linkOnly: values['qr-link'] }), signal: loginSignal, verify: async s => {
      rl ??= createInterface({ input: process.stdin, output: process.stdout });
      return (await rl.question('请输入手机微信显示的验证码：', { signal: s })).trim();
    } });
  } catch (err) {
    if (deadline.aborted && !signal.aborted) throw new Error('登录超时，请重新运行 init');
    throw err;
  } finally {
    rl?.close();
  }
  signal.throwIfAborted();
  await save(path, cfg);
  console.log(`微信扫码登录成功，凭据已保存至 ${path}。`);
  return cfg;
}

/** @param {string} root @param {string} accountID @param {string} ownerID */
async function prepareAccountDir(root, accountID, ownerID) {
  await privateDir(join(root, 'accounts'));
  const dir = accountDir(root, accountID, ownerID);
  await privateDir(dir);
  return dir;
}

/**
 * Run the Bot on a connected transport with the shared session/Thread state.
 * @param {{ root: string, dir: string, config: ReceiverConfig, transport: Transport, ownerID: string,
 *   channel: Channel, signal: AbortSignal, hint: string }} options
 */
async function serve({ root, dir, config, transport, ownerID, channel, signal, hint }) {
  const { receiver, model } = config;
  const sessionDir = join(dir, `${receiver}-sessions`);
  await privateDir(sessionDir);
  const { state, saveState } = await loadReceiverState(join(dir, 'state.json'), receiver);
  const agent = receiver === 'pi' ? new Pi({ ...config, sessionDir }) : new NativeAgent({ ...config, receiver, sessionDir });
  const bot = new Bot({ ownerID, channel: channelLabels[channel], agentName: receiverLabels[receiver], model, transport, agent,
    projects: () => loadProjects(configPath(root)), save: saveState });
  console.log(hint);
  await bot.run(state, signal);
}

/** @param {string} root @param {Record<string, unknown>} cfg @param {ReceiverConfig} config @param {AbortSignal} signal */
async function runFeishu(root, cfg, config, signal) {
  const appID = validateAppID(cfg.feishu_app_id);
  const appSecret = validateAppSecret(cfg.feishu_app_secret);
  const client = await createFeishuClient({ appID, appSecret });
  try {
    await client.connect(signal);
    let ownerID = cfg.feishu_owner_id === undefined ? '' : validateOpenID(cfg.feishu_owner_id);
    if (ownerID) {
      console.log(`飞书长连接已建立，已绑定用户 ${ownerID}。`);
    } else {
      console.log('飞书长连接已建立。请用你的飞书账号私聊机器人，首条消息的发送者会被绑定为 owner。');
      ownerID = await client.waitForSender(signal);
      cfg.feishu_owner_id = ownerID;
      await save(configPath(root), cfg);
      console.log(`已绑定飞书用户 ${ownerID}。`);
    }
    const dir = await prepareAccountDir(root, appID, ownerID);
    await serve({ root, dir, config, transport: client, ownerID, channel: 'feishu',
      signal, hint: '开始接收飞书私聊；可在飞书发送 /status，按 Ctrl-C 停止。' });
  } finally {
    await client.close();
  }
}

/** @param {string} root @param {Record<string, unknown>} cfg @param {AbortSignal} signal */
async function run(root, cfg, signal) {
  const config = await validateReceiverConfig(cfg);
  if (channelName(cfg.channel) === 'feishu') return runFeishu(root, cfg, config, signal);
  const account = /** @type {Account} */ (cfg.account);
  const dir = await prepareAccountDir(root, account.bot_id, account.owner_id);
  await serve({ root, dir, config, transport: new ILinkClient(account), ownerID: account.owner_id, channel: 'wechat',
    signal, hint: '开始轮询微信私聊；可在微信发送 /status，按 Ctrl-C 停止。' });
}

/** @param {Record<string, unknown>} cfg @param {AbortSignal} signal */
async function checkConfig(cfg, signal) {
  await validateReceiverConfig(cfg);
  const channel = channelName(cfg.channel);
  if (channel === 'feishu') {
    const bot = await verifyFeishuCredentials(validateAppID(cfg.feishu_app_id), validateAppSecret(cfg.feishu_app_secret));
    signal.throwIfAborted();
    return `本地配置检查通过（飞书应用「${bot.name}」；未连接长连接或模型）。`;
  }
  validateAccount(cfg.account);
  return '本地配置检查通过（未连接微信或模型）。';
}

/** @param {string[]} args @param {AbortController} controller */
async function main(args, controller) {
  const [first, ...rest] = args;
  const help = ['help', '-h', '--help'];
  const command = first == null || first.startsWith('-') ? 'start' : first;
  const options = first?.startsWith('-') ? args : rest;
  if (help.includes(first) || (options.length === 1 && help.includes(options[0]))) {
    console.log(usage);
    return;
  }
  if (!['start', 'init', 'run', 'check-config'].includes(command)) throw new Error('未知命令；请使用 --help 查看命令');
  if (['run', 'check-config'].includes(command) && options.length) throw new Error('此命令不接受额外参数');
  if (command === 'start') parseArgs({ args: options, options: { 'qr-link': qrLinkOption } });
  const root = join(homedir(), '.wechat-botagent');
  const { signal } = controller;
  const release = command === 'check-config' ? undefined : await lock(root, controller);
  try {
    signal.throwIfAborted();
    if (command === 'init') {
      await init(root, options, signal);
      return;
    }
    let cfg = await loadIfPresent(configPath(root));
    if (!cfg && command === 'start') cfg = await init(root, options, signal);
    if (!cfg) throw new Error('尚未配置聊天账号，请直接运行 wechat-botagent 完成授权并启动');
    if (command === 'check-config') {
      await discoverProjects(configPath(root), cfg);
      console.log(await checkConfig(cfg, signal));
    } else await run(root, cfg, signal);
  } finally {
    try {
      await release?.();
    } catch (err) {
      if (!signal.aborted || !hasErrorCode(err, 'ERELEASED')) throw err;
    }
  }
}

const controller = new AbortController();
const stop = () => controller.abort();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
try {
  await main(process.argv.slice(2), controller);
} catch (err) {
  /** @type {unknown} */
  const reason = controller.signal.reason;
  if (!(reason instanceof Error && reason.name === 'AbortError')) {
    console.error('wechat-botagent:', errorMessage(reason ?? err));
    process.exitCode = 1;
  }
} finally {
  process.off('SIGINT', stop);
  process.off('SIGTERM', stop);
}
