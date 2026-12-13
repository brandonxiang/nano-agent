import test from 'node:test';
import assert from 'node:assert/strict';
import { FeishuClient, toMessage, validateAppID, validateAppSecret, validateOpenID } from '../../src/channels/feishu.js';

const signal = () => new AbortController().signal;
const openID = 'ou_a5a530c2afb3824ced12bb271b1b6332';
const event = (text = '你好', overrides = {}) => ({
  sender: { sender_id: { open_id: openID }, sender_type: 'user' },
  message: {
    chat_id: 'oc_chat', chat_type: 'p2p', message_id: 'om_1', message_type: 'text',
    content: JSON.stringify({ text }), ...overrides,
  },
});
const message = (id, text = 'hi') => ({ id: `message:${id}`, senderID: openID, text, raw: { message_id: id } });

test('keeps plain-text p2p messages sent by a user and drops everything else', () => {
  const normalized = toMessage(event());
  assert.equal(normalized?.id, 'message:om_1');
  assert.equal(normalized?.senderID, openID);
  assert.equal(normalized?.text, '你好');
  assert.deepEqual(normalized?.raw, { message_id: 'om_1' });
  assert.equal(toMessage(event('你好', { chat_type: 'group' })), undefined);
  assert.equal(toMessage(event('   ')), undefined);
  assert.equal(toMessage(event('你好', { content: '{"image_key":"img"}' })), undefined);
  assert.equal(toMessage(event('你好', { message_type: 'image' })), undefined);
  assert.equal(toMessage(event('你好', { content: 'not-json' })), undefined);
  assert.equal(toMessage(event('你好', { message_id: '' })), undefined);
  assert.equal(toMessage({ ...event(), sender: { sender_type: 'app', sender_id: { open_id: openID } } }), undefined);
  assert.equal(toMessage(undefined), undefined);
});

test('drains long-connection events on poll and replies through the message ID', async () => {
  const replies = [];
  /** @type {((next: object) => void) | undefined} */
  let deliver;
  const client = new FeishuClient({
    api: { reply: async (id, text) => { replies.push([id, text]); } },
    startStream: async onMessage => { deliver = onMessage; return { async close() {} }; },
  });
  await client.connect(signal());
  assert.equal(client.firstSenderID, undefined);

  const first = message('om_1');
  deliver?.(first);
  assert.deepEqual(await client.poll('', 1000, signal()), { messages: [first] });
  assert.equal(client.firstSenderID, openID);

  const pending = client.poll('', 1000, signal());
  const second = message('om_2', '第二条');
  deliver?.(second);
  assert.deepEqual(await pending, { messages: [second] });

  await client.reply(second, '回复', signal());
  assert.deepEqual(replies, [['om_2', '回复']]);
  await assert.rejects(client.reply({ ...second, raw: {} }, '回复', signal()), /缺少飞书私聊回复所需字段/);
  await client.close();
  assert.equal(client.stream, undefined);
});

test('poll waits for the timeout and stops waiting when aborted', async () => {
  const client = new FeishuClient({
    api: { reply: async () => {} },
    startStream: async () => ({ async close() {} }),
  });
  await client.connect(signal());
  assert.deepEqual(await client.poll('', 10, signal()), { messages: [] });
  assert.equal(client.queue.length, 0);

  const stopped = new AbortController();
  const pending = client.poll('', 60_000, stopped.signal);
  stopped.abort(new Error('已停止'));
  await assert.rejects(pending, /已停止/);
  await assert.rejects(client.poll('', 60_000, AbortSignal.abort(new Error('不再等待'))), /不再等待/);
});

test('binds the first p2p sender as owner, including a message queued before waiting', async () => {
  /** @type {((next: object) => void) | undefined} */
  let deliver;
  const client = new FeishuClient({
    api: { reply: async () => {} },
    startStream: async onMessage => { deliver = onMessage; return { async close() {} }; },
  });
  await client.connect(signal());
  deliver?.(message('om_1'));
  assert.equal(await client.waitForSender(signal()), openID);
  assert.equal(await client.waitForSender(AbortSignal.timeout(1000)), openID);

  /** @type {((next: object) => void) | undefined} */
  let later;
  const unbound = new FeishuClient({
    api: { reply: async () => {} },
    startStream: async onMessage => { later = onMessage; return { async close() {} }; },
  });
  await unbound.connect(signal());
  const stopped = new AbortController();
  const waiting = unbound.waitForSender(stopped.signal);
  stopped.abort(new Error('取消等待'));
  await assert.rejects(waiting, /取消等待/);
  const resolves = unbound.waitForSender(AbortSignal.timeout(1000));
  later?.(message('om_2'));
  assert.equal(await resolves, openID);
});

test('rejects malformed app credentials and user IDs', () => {
  assert.equal(validateAppID('cli_a1b2c3d4e5f6g7h8'), 'cli_a1b2c3d4e5f6g7h8');
  for (const value of ['', 'a1b2c3', 'cli_../../etc', 'cli_A1B2C3D4']) assert.throws(() => validateAppID(value), /App ID/);
  assert.equal(validateAppSecret('abcdefgh12345678abcdefgh12345678'), 'abcdefgh12345678abcdefgh12345678');
  for (const value of ['short', 'has space', 'line\nbreak', '']) assert.throws(() => validateAppSecret(value), /App Secret/);
  assert.equal(validateOpenID(openID), openID);
  for (const value of ['', 'owner', 'ou_', 'oc_a5a530c2afb3824ced12bb271b1b6332']) assert.throws(() => validateOpenID(value), /用户 ID/);
});
