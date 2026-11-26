import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { exactAutomationId } from '../src/automation-policy.mjs';
import { createGameChat } from '../src/chat.mjs';
import { loadProtocol } from '../src/proto.mjs';
import { encodePublicChatChannel, publicChatType } from '../src/chat-channel.mjs';
import { GameClient } from '../src/client.mjs';
import { collectState, ENTRY_QUERIES } from '../src/game.mjs';

const protocol = loadProtocol();
const encode = (name, value) => protocol[name].decode(protocol[name].encode(value).finish());
const playerId = '9007199254740992', senderId = '9007199254740993', guildSenderId = '9007199254740995';
const worldId = '2002001001';
const time = 1730000000;
const message = (text, timestamp = time, id = senderId) => ({
  sender: { playerId: id, nickname: id === playerId ? '船长' : '南风' }, timestamp, content: { type: 1, text },
});
const systemNotice = {
  timestamp: time, content: { systemMsgId: '集结', systemMsgParams: ['[b]南风[/b]', '22'] },
};
const config = { tables: {
  SystemChatMsgCfg: { data: [
    { id: '集结', notice: '[color=#fdb405][b]{1}[/b][/color]已在{2}集结', needCache: '是' },
    { id: '临时通知', notice: '临时通知', needCache: '否' },
    { id: '盟友占领宝藏', notice: '{1}正在抢占[color=#fdb405]{2}[/color]，快来帮我一起占领！' },
    { id: '橙宝藏易主', notice: '联盟{1}正在抢占{2}' },
    { id: '宝藏连杀', notice: '{1}在{2}中斩获{3}连胜' },
  ] },
  '1_CityCfg': { data: [{ id: 22, guildIndex: 1, name: '要塞 D4' }] },
  TreasureLootCfg: { data: [
    { quality: 'PURPLE', name: '中型货轮' },
    { quality: 'ORANGE', name: '万吨货轮' },
  ] },
  EmojiCfg: { data: [
    { id: 21, groupId: 1, name: '活动表情', actId: '模拟解锁道具', icon: 'missing_test_sticker', sortId: 2 },
    ...[1, 2, 3, 4].map(groupId => ({ id: groupId, groupId, name: '表情' + groupId, sortId: 1 })),
  ] },
} };
const privateSender = { playerId: senderId, nickname: '南风' };
const privateRecord = (message, timestamp = time, side = 2) => ({ message, timestamp, side, type: 1 });
const privatePush = (client, peer, record) => client.emit('message', {
  name: 'SCPrivateChatMessage', body: encode('SCPrivateChatMessage', { record: { peer, record } }),
});

function fixture(contents = {}) {
  const client = Object.assign(new EventEmitter(), { connected: true, connectionEpoch: 1, protocol });
  const player = { playerId: contents.role ?? playerId, worldId, guildId: '2001' };
  const calls = [], events = [], started = new EventEmitter();
  const schedule = work => work();
  const current = () => client.connected;
  client.request = async (name, body, reply, _, options) => {
    assert.equal(options.beforeSend(), true);
    const sending = name === 'SendChatRequest' || name === 'PrivateChatSendRequest';
    assert.equal(reply, sending ? 'OkResponse' : name.replace(/Request$/, 'Response'));
    const decodedRequest = encode(name, body);
    calls.push([name, decodedRequest]);
    started.emit(name);
    let value;
    if (name === 'BlackListRequest') value = { list: [{ playerId: 19 }] };
    else if (name === 'ChatRecordRequest') {
      assert.equal(publicChatType(decodedRequest.channel), publicChatType(body.channel));
      value = { message: await contents.history?.(publicChatType(body.channel), client) ?? [message('样本会话')] };
    } else if (name === 'OtherPlayerInfoRequest') {
      assert.equal(exactAutomationId(body.playerId), contents.profileId ?? senderId);
      value = await contents.profile?.() ?? {
        nickname: '南风', playerLevel: 38, worldId, guildIdx: 1, power: '9007199254740999',
        topHero: [{ heroId: 'pilot', level: 30, star: 4 }],
      };
    } else if (name === 'PrivateChatListRequest') value = { chats: contents.chats ?? [] };
    else if (name === 'PrivateChatRecordRequest') {
      assert.equal(exactAutomationId(decodedRequest.peerPlayerId), contents.recordPeer ?? senderId);
      value = await contents.privateHistory?.(client) ?? { peer: privateSender, records: [] };
    } else if (name === 'AllItemRequest') value = { items: contents.items ?? [] };
    else if (sending) {
      assert(contents.send, '只读操作不得发送聊天');
      assert.equal(options.beforeSend(), true);
      options.onSent();
      value = await contents.send(name, decodedRequest, client);
    } else throw Error('聊天有未声明的请求 ' + name);
    const decoded = encode(reply, value);
    client.emit('message', { name: reply, body: decoded });
    return decoded;
  };
  const reader = createGameChat(client, { player, config, changed: channels => events.push(...channels) });
  return {
    client, calls, events, started, player, reader, schedule, current,
    read: (channel, guard = current, options) => reader.read(channel, schedule, guard, options),
    profile: (id, channel) => reader.profile(id, channel, schedule, current),
    emojis: () => reader.emojis(schedule, current),
    send: payload => reader.send(payload, schedule, current),
    push(wire, pushed) {
      client.emit('message', { name: 'SCChatReceive', body: encode('SCChatReceive', { channel: encodePublicChatChannel(protocol,wire), message: pushed }) });
    },
  };
}

const first = message('同秒同文');
const chats = fixture({
  history(wire, client) {
    if (wire === 2) return [message('盟友来信', time, guildSenderId)];
    client.emit('message', { name: 'SCBatchChatReceive', body: encode('SCBatchChatReceive', {
      messages: [first, first, message('读取时的新消息', time + 1)].map(message => ({ channel: encodePublicChatChannel(protocol,1), message })),
    }) });
    return [first, systemNotice, message('屏蔽消息', time, '19'), message('自己的消息', time + 2, playerId)];
  },
});
const [world, system] = await Promise.all([chats.read('world'), chats.read('system')]);
assert.deepEqual(world.rows.map(row => row.text), ['同秒同文', '同秒同文', '读取时的新消息', '自己的消息']);
assert.equal(world.rows[0].senderId, senderId);
assert.equal(world.rows.at(-1).own, true);
assert.deepEqual(chats.calls.map(([name]) => name), ['BlackListRequest', 'ChatRecordRequest']);
assert.equal(system.rows[0].system, true);
assert.equal(system.rows[0].text, '[b]南风[/b]已在要塞 D4集结');
assert.deepEqual(system.rows[0].parts[0], { text: '[b]南风[/b]', color: '#fdb405', bold: true });
chats.push(1, { timestamp: time + 2, content: { systemMsgId: '临时通知' } });
chats.push(1, message('回包后的消息', time + 3));
assert.equal((await chats.read('world')).rows.at(-1).text, '回包后的消息');
assert.equal((await chats.read('system')).rows.length, 1);
assert(chats.events.includes('world'));
await assert.rejects(chats.read('invalid'), /频道无效/);
await assert.rejects(chats.profile(senderId, 'system'), /当前频道/);
await assert.rejects(chats.profile('19', 'world'), /当前频道/);
const profile = await chats.profile(senderId, 'world');
assert.equal(profile.power, '9007199254740999');
assert.equal(profile.guild, '要塞 D4');
assert.equal(profile.heroes[0].level, 30);
assert.equal(profile.canMessage, true);
assert.equal(chats.calls.filter(([name]) => name === 'OtherPlayerInfoRequest').length, 1);

const treasureNotice = (systemMsgId, ...systemMsgParams) => ({ timestamp: time, content: { systemMsgId, systemMsgParams } });
const treasureChat = fixture({ history: () => [
  treasureNotice('盟友占领宝藏', '南风', '12', 'ORANGE'),
  treasureNotice('盟友占领宝藏', '北岸', '1'),
  treasureNotice('橙宝藏易主', '1', '3', 'ORANGE'),
  treasureNotice('宝藏连杀', '南风', String(protocol.Color.PURPLE), '9', '2'),
] });
const treasureRows = (await treasureChat.read('guild')).rows;
assert.deepEqual(treasureRows.map(row => row.text), [
  '南风正在抢占12 号万吨货轮，快来帮我一起占领！',
  '北岸正在抢占1 号货轮，快来帮我一起占领！',
  '联盟要塞 D4正在抢占3 号万吨货轮',
  '南风在9 号中型货轮中斩获2连胜',
]);
assert(treasureRows[0].parts.some(part => part.text === '12 号万吨货轮' && part.color === '#fdb405'));
treasureChat.reader.dispose();

const other = fixture({ history: () => [message('另一个角色的历史', time, guildSenderId)] });
assert.deepEqual((await other.read('world')).rows.map(row => row.text), ['另一个角色的历史']);
await assert.rejects(other.profile(senderId, 'world'), /当前频道/);
other.client.connectionEpoch++;
await assert.rejects(other.read('world'), /连接已变化/);
other.client.emit('close');
assert.equal(other.client.listenerCount('message'), 0);

let resolveGuild;
const guildHistory = new Promise(resolve => { resolveGuild = resolve; });
let guildSnapshot = guildHistory;
const guild = fixture({ history: wire => wire === 2 ? guildSnapshot : [] });
const listening = once(guild.started, 'ChatRecordRequest');
const oldRead = guild.read('guild');
await listening;
guild.player.guildId = 0;
guild.client.emit('message', { name: 'SCLeaveGuild', body: {} });
resolveGuild([message('旧联盟的消息')]);
await assert.rejects(oldRead, /频道已变化/);
assert.match((await guild.read('guild')).hint, /加入联盟/);
guild.player.guildId = '3001';
guild.client.emit('message', { name: 'SCJoinGuild', body: {} });
guildSnapshot = [message('新联盟的消息', time, guildSenderId)];
assert.deepEqual((await guild.read('guild')).rows.map(row => row.text), ['新联盟的消息']);
await assert.rejects(guild.profile(senderId, 'guild'), /当前频道/);
await assert.rejects(guild.read('guild', () => false), /连接已变化/);

for (let index = 0; index < 105; index++) chats.push(1, message('连续样本 ' + index, time + 10 + index));
const tail = await chats.read('world');
assert.equal(tail.rows.length, 100);
assert.equal(tail.rows[0].text, '连续样本 5');
assert.equal(tail.rows.at(-1).text, '连续样本 104');

const lockedItem = { itemId: '模拟解锁道具', num: 1 };
const incoming = privateRecord('第一条私聊');
const outgoing = privateRecord('之前的回复', time + 1, 1);
let acknowledgedPrivate;
const privateMock = fixture({
  chats: [{ peer: privateSender, record: incoming }],
  items: [lockedItem],
  privateHistory(client) {
    privatePush(client, privateSender, outgoing);
    return { peer: privateSender, records: [incoming, outgoing, acknowledgedPrivate].filter(Boolean) };
  },
  send(name, body, client) {
    if (name === 'PrivateChatSendRequest' && body.type === 2) {
      privatePush(client, privateSender, { side: 1, type: 2, timestamp: time + 4, emoji: body.emoji });
      throw Error('模拟确认超时');
    }
    if (body.content?.text === '模拟没有回包') throw Error('模拟确认超时');
    if (body.content?.text === '模拟禁词')
      throw Object.assign(Error('模拟正文不可记录'), { prompt: { prompt: protocol.Prompt.CONTAINS_FORBIDDEN_WORDS } });
    if (name === 'PrivateChatSendRequest') acknowledgedPrivate = privateRecord(body.message, time + 3, 1);
    return {};
  },
});
await assert.rejects(privateMock.read('private', undefined, { peer: senderId }), /选择对象/);
const list = await privateMock.read('private');
assert.deepEqual(list.rows.map(row => [row.peer.id, row.peer.nickname, row.text]), [[senderId, '南风', '第一条私聊']]);
const thread = await privateMock.read('private', undefined, { peer: senderId });
assert.deepEqual(thread.rows.map(row => [row.text, row.sender, row.own]), [
  ['第一条私聊', '南风', false], ['之前的回复', '我', true],
]);
assert.equal((await privateMock.read('private')).rows[0].text, '之前的回复');
assert.equal((await privateMock.reader.profile(senderId, 'private', privateMock.schedule, privateMock.current, senderId)).nickname, '南风');
await assert.rejects(privateMock.reader.profile(senderId, 'private', privateMock.schedule, privateMock.current, guildSenderId), /当前私聊/);
await privateMock.read('private', undefined, { peer: senderId, refresh: true });
assert.equal(privateMock.calls.filter(([name]) => name === 'PrivateChatRecordRequest').length, 2);

const secondRole = fixture({ role: guildSenderId, privateHistory: () => ({ peer: privateSender, records: [] }) });
assert.deepEqual((await secondRole.read('private')).rows, []);
await assert.rejects(secondRole.read('private', undefined, { peer: senderId }), /选择对象/);
await secondRole.read('world');
assert.equal((await secondRole.read('private', undefined, { peer: senderId })).rows.length, 0);
const mismatched = fixture({
  chats: [{ peer: privateSender, record: incoming }],
  privateHistory: () => ({ peer: { ...privateSender, playerId: guildSenderId }, records: [outgoing] }),
});
await mismatched.read('private');
await assert.rejects(mismatched.read('private', undefined, { peer: senderId }), /所选玩家不符/);

const catalog = await privateMock.emojis();
assert.deepEqual(catalog.groups, [1, 2, 3, 4]);
assert.deepEqual(catalog.items.find(item => item.id === 21), { id: 21, group: 1, name: '活动表情', sticker: '' });
assert.equal((await secondRole.emojis()).items.some(item => item.id === 21), false);
await assert.rejects(secondRole.send({ channel: 'world', emoji: 21 }), /尚未解锁/);
await assert.rejects(privateMock.send({ channel: 'system', text: '无效' }), /只读/);
await assert.rejects(privateMock.send({ channel: 'world', text: '🙂'.repeat(76) }), /150/);
await assert.rejects(privateMock.send({ channel: 'guild', text: '   ' }), /150/);
await assert.rejects(privateMock.send({ channel: 'private', peer: guildSenderId, text: '无效' }), /不匹配/);

for (const [channel, text] of [['world', '模拟世界消息'], ['guild', '模拟联盟消息'], ['private', '模拟私聊消息']]) {
  const peer = channel === 'private' ? senderId : null;
  assert.equal((await privateMock.send({ channel, peer, text })).status, 'sent');
  const [name, payload] = privateMock.calls.at(-1);
  if (peer) {
    assert.equal(name, 'PrivateChatSendRequest');
    assert.equal(exactAutomationId(payload.peerPlayerId), peer);
    assert.equal(payload.message, text);
  } else {
    assert.equal(name, 'SendChatRequest');
    assert.equal(publicChatType(payload.channel), channel === 'guild' ? 2 : 1);
    assert.equal(payload.content.text, text);
  }
}
assert.equal((await privateMock.read('private', undefined, { peer: senderId })).rows.at(-1).text, '模拟私聊消息');
await assert.rejects(privateMock.send({ channel: 'world', text: '模拟禁词' }), /限制的词语/);
assert.equal((await privateMock.send({ channel: 'private', peer: senderId, emoji: 21 })).status, 'sent');
assert.equal((await privateMock.read('private', undefined, { peer: senderId })).rows.at(-1).text, '［活动表情］');
assert.equal((await privateMock.send({ channel: 'world', text: '模拟没有回包' })).status, 'unknown');
assert.equal(privateMock.calls.filter(([, body]) => body.content?.text === '模拟没有回包').length, 1);

privateMock.client.emit('message', { name: 'SCUpdateItem', body: encode('SCUpdateItem', { items: [{ ...lockedItem, num: 0 }] }) });
assert(privateMock.events.includes('emojis'));
assert.equal((await privateMock.emojis()).items.some(item => item.id === 21), false);
await assert.rejects(privateMock.send({ channel: 'private', peer: senderId, emoji: 21 }), /尚未解锁/);

let releaseSend;
const queuedSend = privateMock.reader.send({ channel: 'guild', text: '旧联盟' }, work => new Promise(resolve => {
  releaseSend = () => resolve(Promise.resolve().then(work));
}), privateMock.current);
await assert.rejects(privateMock.send({ channel: 'world', text: '重复点击' }), /正在发送/);
privateMock.client.emit('message', { name: 'SCLeaveGuild', body: {} });
privateMock.client.emit('message', { name: 'SCJoinGuild', body: {} });
releaseSend();
await assert.rejects(queuedSend, /联盟已变化/);
[privateMock, secondRole, mismatched].forEach(mock => mock.reader.dispose());
chats.reader.dispose();
guild.reader.dispose();
assert.equal(encodePublicChatChannel({}, 2), 2);
const entry = ENTRY_QUERIES.find(query=>query.name==='ChatRecordRequest');
await collectState({ protocol, async request(name,body) {
  assert.equal(publicChatType(encode(name,body).channel),1);
  return {message:[]};
} }, protocol, {queries:[entry],signals:[]}).then(result=>assert.deepEqual(result.failed,{}));
assert.equal(entry.body.channel,1);
for (const type of [2,{type:2}]) {
  const client = new GameClient({protocol});
  client.send = () => {};
  const world = client.request('SendChatRequest',{channel:1},'OkResponse');
  const guild = client.request('SendChatRequest',{channel:type},'OkResponse');
  const rejected = assert.rejects(guild,error=>error.request==='SendChatRequest' && error.prompt.prompt===protocol.Prompt.NO_GUILD);
  client.attributePrompt({prompt:protocol.Prompt.NO_GUILD});
  await rejected;
  const [pending] = client.pending.splice(0);
  clearTimeout(pending.timer);
  pending.resolve({});
  await world;
}
console.log('模拟聊天通过：公开频道、私聊历史、手动发送、活动表情、角色隔离、确认异常与连接关闭清理。');
