import { errorMessage, isRecord } from '../lib/validation.js';
import { SessionExpired } from './transport.js';

/** @import { Message } from './transport.js' */
/** @import * as Lark from '@larksuiteoapi/node-sdk' */

/**
 * Feishu (Lark) transport: an event long connection receives messages, REST
 * replies to them. Credentials are an app ID plus app secret of a self-built
 * app with the bot capability and `im.message.receive_v1` enabled.
 */

/** @typedef {{ reply: (messageID: string, text: string, signal?: AbortSignal) => Promise<void> }} FeishuAPI */
/** @typedef {{ close: () => Promise<void> }} FeishuStream */

const appIDPattern = /^cli_[0-9a-z]{8,32}$/u;
const openIDPattern = /^ou_[0-9a-zA-Z_-]{8,64}$/u;
const appSecretPattern = /^[\x21-\x7e]{8,256}$/u;
const maxQueue = 100;
/** The SDK logs credentials-adjacent failures itself; the Bot reports them instead. */
const noop = () => undefined;
const quietLogger = { error: noop, warn: noop, info: noop, debug: noop, trace: noop };

/** @returns {Promise<typeof Lark>} */
const sdk = () => import('@larksuiteoapi/node-sdk');

/** @param {unknown} value @returns {string} */
export function validateAppID(value) {
  if (typeof value !== 'string' || !appIDPattern.test(value)) throw new Error('飞书 App ID 无效；请填写开放平台应用凭证中的 App ID');
  return value;
}

/** @param {unknown} value @returns {string} */
export function validateAppSecret(value) {
  if (typeof value !== 'string' || !appSecretPattern.test(value)) throw new Error('飞书 App Secret 无效；请填写开放平台应用凭证中的 App Secret');
  return value;
}

/** @param {unknown} value @returns {string} */
export function validateOpenID(value) {
  if (typeof value !== 'string' || !openIDPattern.test(value)) throw new Error('飞书用户 ID 无效；应以 ou_ 开头');
  return value;
}

/**
 * Normalize a `im.message.receive_v1` event into the transport contract,
 * keeping only plain-text p2p messages sent by a user.
 * @param {unknown} event @returns {Message | undefined}
 */
export function toMessage(event) {
  if (!isRecord(event)) return undefined;
  const { message, sender } = event;
  if (!isRecord(message) || !isRecord(sender)) return undefined;
  if (message.chat_type !== 'p2p' || message.message_type !== 'text') return undefined;
  if (sender.sender_type === 'app' || !isRecord(sender.sender_id)) return undefined;
  const { open_id: senderID } = sender.sender_id;
  const { message_id: messageID } = message;
  if (typeof senderID !== 'string' || !senderID || typeof messageID !== 'string' || !messageID) return undefined;
  const text = textContent(message.content);
  if (!text) return undefined;
  return { id: `message:${messageID}`, senderID, text, raw: { message_id: messageID } };
}

/** @param {unknown} content @returns {string} */
function textContent(content) {
  if (typeof content !== 'string') return '';
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    return '';
  }
  return isRecord(parsed) && typeof parsed.text === 'string' ? parsed.text.trim() : '';
}

/**
 * Verify app credentials and return the bot identity they belong to.
 * @param {string} appID @param {string} appSecret
 * @returns {Promise<{ name: string, openID: string }>}
 */
export async function verifyFeishuCredentials(appID, appSecret) {
  const Lark = await sdk();
  const client = new Lark.Client({ appId: appID, appSecret, loggerLevel: Lark.LoggerLevel.fatal, logger: quietLogger });
  /** @type {unknown} */
  let response;
  try {
    response = await client.request({ method: 'GET', url: '/open-apis/bot/v3/info' });
  } catch (err) {
    throw new Error(`飞书应用凭据验证失败：${errorMessage(err)}`);
  }
  if (!isRecord(response) || response.code !== 0 || !isRecord(response.bot)) {
    const code = isRecord(response) ? response.code : undefined;
    if (code === 11205) {
      throw new Error('飞书应用尚未启用机器人能力（code 11205）；请在开放平台「添加应用能力」中启用机器人后重试');
    }
    throw new Error(`飞书应用凭据验证失败（code ${String(code ?? 'unknown')}）；请确认 App ID 与 App Secret 属于同一个应用`);
  }
  const { app_name: name, open_id: openID } = response.bot;
  return {
    name: typeof name === 'string' ? name : '未命名机器人',
    openID: typeof openID === 'string' ? openID : '',
  };
}

/**
 * @param {string} appID @param {string} appSecret @returns {Promise<FeishuAPI>}
 */
async function createAPI(appID, appSecret) {
  const Lark = await sdk();
  const client = new Lark.Client({ appId: appID, appSecret, loggerLevel: Lark.LoggerLevel.fatal, logger: quietLogger });
  return {
    async reply(messageID, text, signal) {
      signal?.throwIfAborted();
      const response = await client.im.message.reply({
        path: { message_id: messageID },
        data: { msg_type: 'text', content: JSON.stringify({ text }) },
      });
      if (response.code !== 0) throw new Error(`飞书发送失败（code ${response.code}）`);
    },
  };
}

/**
 * @param {{ appID: string, appSecret: string, onMessage: (message: Message) => void, log: (text: string) => void }} options
 * @returns {Promise<FeishuStream>}
 */
async function startStream({ appID, appSecret, onMessage, log }) {
  const Lark = await sdk();
  const eventDispatcher = new Lark.EventDispatcher({ loggerLevel: Lark.LoggerLevel.fatal, logger: quietLogger }).register({
    'im.message.receive_v1': async event => {
      const message = toMessage(event);
      if (message) onMessage(message);
    },
  });
  /** @type {() => void} */
  let settleReady = () => {};
  /** @type {(error: Error) => void} */
  let settleFail = () => {};
  // A handshake can fail after start() resolves, so wait for the connection.
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('飞书长连接在 20 秒内未建立，请检查 App ID/App Secret、网络和长连接事件订阅')), 20_000);
    settleReady = () => { clearTimeout(timer); resolve(undefined); };
    settleFail = error => { clearTimeout(timer); reject(error); };
  });
  const ws = new Lark.WSClient({
    appId: appID, appSecret, loggerLevel: Lark.LoggerLevel.fatal, logger: quietLogger,
    autoReconnect: true, handshakeTimeoutMs: 15_000,
    onReady: () => settleReady(),
    onError: error => {
      const failure = new Error(`飞书长连接失败：${errorMessage(error)}`);
      log(failure.message);
      settleFail(failure);
    },
    onReconnecting: () => log('飞书长连接断开，正在重连'),
    onReconnected: () => log('飞书长连接已恢复'),
  });
  ws.start({ eventDispatcher }).catch(error => settleFail(new Error(`飞书长连接启动失败：${errorMessage(error)}`)));
  try {
    await ready;
  } catch (err) {
    ws.close();
    throw err;
  }
  return {
    async close() {
      ws.close();
    },
  };
}

/**
 * Feishu implementation of the transport contract: the event long connection
 * pushes messages into a queue that `poll` drains, and replies go out over REST.
 */
export class FeishuClient {
  /**
   * @param {object} options
   * @param {FeishuAPI} options.api
   * @param {(onMessage: (message: Message) => void) => Promise<FeishuStream>} options.startStream
   * @param {(text: string) => void} [options.log]
   */
  constructor({ api, startStream, log = console.error }) {
    this.api = api;
    this.startStream = startStream;
    this.log = log;
    /** @type {Message[]} */
    this.queue = [];
    /** @type {Set<{ deliver: (messages: Message[]) => void }>} */
    this.waiters = new Set();
    /** @type {Set<(senderID: string) => void>} */
    this.senderWaiters = new Set();
    /** @type {string | undefined} */
    this.firstSenderID = undefined;
    /** @type {FeishuStream | undefined} */
    this.stream = undefined;
  }

  /** @param {AbortSignal} [signal] */
  async connect(signal) {
    signal?.throwIfAborted();
    const stream = await this.startStream(message => this.push(message));
    if (signal?.aborted) {
      await stream.close().catch(() => {});
      throw signal.reason;
    }
    this.stream = stream;
  }

  async close() {
    const stream = this.stream;
    this.stream = undefined;
    await stream?.close().catch(() => {});
  }

  /** @param {Message} message */
  push(message) {
    const waiter = this.waiters.values().next().value;
    if (waiter) {
      waiter.deliver([message]);
    } else {
      if (this.queue.length >= maxQueue) {
        this.queue.shift();
        this.log('飞书待处理消息过多，已丢弃最早的一条');
      }
      this.queue.push(message);
    }
    if (this.firstSenderID === undefined) {
      this.firstSenderID = message.senderID;
      for (const resolve of this.senderWaiters) resolve(message.senderID);
      this.senderWaiters.clear();
    }
  }

  /** @param {AbortSignal} signal @returns {Promise<string>} */
  async waitForSender(signal) {
    if (this.firstSenderID !== undefined) return this.firstSenderID;
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      /** @param {string} senderID */
      const settle = senderID => {
        this.senderWaiters.delete(settle);
        signal.removeEventListener('abort', onAbort);
        resolve(senderID);
      };
      const onAbort = () => {
        this.senderWaiters.delete(settle);
        reject(signal.reason);
      };
      this.senderWaiters.add(settle);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** @param {string} _cursor @param {number} timeout @param {AbortSignal} [signal] */
  async poll(_cursor, timeout, signal) {
    if (this.queue.length) return { messages: this.queue.splice(0, this.queue.length) };
    signal?.throwIfAborted();
    return { messages: await this.#next(timeout, signal) };
  }

  /**
   * Wait for the next inbound message, the timeout, or an abort.
   * @param {number} timeout @param {AbortSignal | undefined} signal @returns {Promise<Message[]>}
   */
  #next(timeout, signal) {
    return new Promise((resolve, reject) => {
      /** @type {NodeJS.Timeout | undefined} */
      let timer;
      /** @type {{ deliver: (messages: Message[]) => void }} */
      const waiter = {
        deliver(messages) {
          settle();
          resolve(messages);
        },
      };
      const settle = () => {
        clearTimeout(timer);
        this.waiters.delete(waiter);
        signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        settle();
        reject(signal?.reason ?? new SessionExpired('飞书连接已停止'));
      };
      this.waiters.add(waiter);
      signal?.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => {
        settle();
        resolve([]);
      }, timeout);
    });
  }

  /** @param {Message} message @param {string} text @param {AbortSignal} [signal] */
  async reply(message, text, signal) {
    signal?.throwIfAborted();
    const raw = message.raw;
    if (!isRecord(raw) || typeof raw.message_id !== 'string' || !raw.message_id || !text) {
      throw new Error('缺少飞书私聊回复所需字段');
    }
    await this.api.reply(raw.message_id, text, signal);
  }
}

/**
 * @param {{ appID: string, appSecret: string, log?: (text: string) => void }} options
 * @returns {Promise<FeishuClient>}
 */
export async function createFeishuClient({ appID, appSecret, log = console.error }) {
  const api = await createAPI(appID, appSecret);
  return new FeishuClient({
    api,
    startStream: options => startStream({ appID, appSecret, onMessage: options, log }),
    log,
  });
}
