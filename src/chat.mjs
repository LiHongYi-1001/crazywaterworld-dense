import { automationWireId, exactAutomationId } from './automation-policy.mjs';
import { iconEntry } from './art.mjs';
import { worldGuildNames } from './world-guild-names.mjs';
import { encodePublicChatChannel, publicChatType } from './chat-channel.mjs';

const LIMIT = 100;
const channels = new Set(['world', 'system', 'guild', 'private']);
const emojiGroups = [1, 2, 3, 4];
const rows = (config, table) => config?.tables?.[table]?.data ?? [];
const fieldText = value => typeof value === 'string' ? value : '';
const asList = value => Array.isArray(value) ? value : [];
const nonnegative = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const guildChannel = channel => channel === 2;
const category = (channel, content) => guildChannel(channel) ? 'guild' : content.systemMsgId ? 'system' : 'world';
const channelNames = channel => guildChannel(channel) ? ['guild'] : ['world', 'system'];

const noticeNames = new Map([
  ['集结', ['', 'city']], ['国战连杀', ['', 'city']],
  ['宣战成功', ['guild', 'rank', '', 'city']], ['取消宣战', ['guild', 'rank', '', 'city']],
  ['系统宣战', ['guild', 'city']], ['城池易帜', ['', 'guild', 'city']], ['职位变更', ['', 'rank']],
  ['橙宝藏易主', ['guild', 'ship']], ['盟友占领宝藏', ['', 'ship']], ['宝藏连杀', ['', 'ship']],
  ['工事损毁', ['city', 'fort']], ['工事发起建造', ['', 'city', 'fort']],
  ['工事完成建造', ['', 'city', 'fort']], ['工事拆除', ['', 'city', 'fort']],
  ['尾刀BOSS出现', ['boss']], ['尾刀BOSS击杀', ['', 'boss']], ['实物奖励', ['', 'prize']],
]);

function systemMessage(content, config, cityTable, protocol, guildName) {
  const { systemMsgId: id } = content;
  const params = asList(content.systemMsgParams).map(value => String(value ?? ''));
  const find = (table, field, value) => rows(config, table).find(row => String(row[field]) === String(value));
  const template = fieldText(find('SystemChatMsgCfg', 'id', id)?.notice);
  if (!template) return { text: fieldText(content.text) || [id, ...params].join(' · ') };
  const references = {
    city: value => find(cityTable, 'id', value)?.name,
    guild: value => Number(value) ? guildName(Number(value)).name : value === '0' ? 'NPC' : '',
    rank: value => find('GuildTitleCfg', 'title', protocol?.GuildMemberTitle?.[value] ?? value)?.name,
    fort: value => find('WorldFortCfg', 'fortId', value)?.name,
    ship: value => {
      const quality = params[id === '宝藏连杀' ? 1 : 2];
      const qualityName = /^\d+$/.test(quality) ? protocol?.Color?.[quality] : quality;
      const name = fieldText(find('TreasureLootCfg', 'quality', qualityName)?.name);
      return /^\d+$/.test(value) ? value + ' 号' + (name || '货轮') : name || value || '货轮';
    },
    boss: value => find('LimitedBossCfg', 'bossId', value)?.bossName,
    prize: value => find('ItemCfg', 'id', value)?.show_name,
  };
  // 易帜数据依次给出城市、玩家、联盟，公告模板按玩家、联盟、城市展示。
  let ordered = params;
  if (id === '城池易帜') ordered = [params[1], params[2], params[0]];
  // 连杀回包在货轮编号前给出品质，模板只需要名称、货轮和连胜数。
  if (id === '宝藏连杀') ordered = [params[0], params[2], params[3]];
  const names = noticeNames.get(id) ?? [];
  const values = ordered.map((value, index) => references[names[index]]?.(value) || value);

  // 只在游戏配置模板里识别样式，替换进去的名字一律作为文本。
  const parts = [];
  let cursor = 0, color = '', bold = false;
  const append = output => {
    if (output) parts.push({ text: output.replace(/\{(\d+)\}/g, (_, n) => values[Number(n) - 1] ?? '未知'), color, bold });
  };
  for (const match of template.matchAll(/\[(?:color=(#(?:[0-9a-f]{3}|[0-9a-f]{6}))|\/color|\/?b)\]/gi)) {
    append(template.slice(cursor, match.index));
    if (/^\[\/?b\]$/i.test(match[0])) bold = match[0].length === 3;
    else color = match[1] ?? '';
    cursor = match.index + match[0].length;
  }
  append(template.slice(cursor));
  return { text: parts.map(part => part.text).join(''), parts };
}

function latest(rows, limit = LIMIT) {
  return rows.sort((a, b) => a.time - b.time).slice(-limit);
}

// 历史和实时推送无消息编号，按出现次数合并；相同玩家同秒发出的两条消息仍可同时保留。
function mergeHistory(history, pushes, limit = LIMIT) {
  const tail = latest(history, limit);
  const unmatched = [...pushes];
  for (const archived of tail) {
    const offset = unmatched.findIndex(row => row.signature === archived.signature);
    if (offset >= 0) unmatched.splice(offset, 1);
  }
  return latest([...tail, ...unmatched], limit);
}

function loadFeed(feed, refresh, schedule, work) {
  if (!feed.ready && (!feed.loaded || feed.stale || refresh)) {
    feed.stale = false;
    feed.ready = Promise.resolve().then(() => schedule(work)).then(() => {
      feed.loaded = true;
    }).catch(error => {
      feed.stale = true;
      throw error;
    }).finally(() => { feed.ready = null; });
  }
  return feed.ready;
}

const visibleRow = ({ signature, ...row }) => row;

export function createGameChat(client, { player, config, changed = () => {} }) {
  const ownId = exactAutomationId(player?.playerId);
  const worldId = exactAutomationId(player?.worldId);
  const epoch = client.connectionEpoch;
  const cityTable = (player?.scenarioId || 1) + '_CityCfg';
  const feeds = new Map();
  const threads = new Map();
  const conversations = { rows: new Map() };
  const emojiRows = rows(config, 'EmojiCfg')
    .filter(row => Number.isSafeInteger(row.id) && row.id > 0 && emojiGroups.includes(row.groupId) && fieldText(row.name))
    .sort((a, b) => a.groupId - b.groupId || a.sortId - b.sortId || a.id - b.id);
  const emojiById = new Map(emojiRows.map(row => [row.id, row]));
  const unlockItemIds = new Set(emojiRows.map(row => row.actId).filter(Boolean));
  const cities = rows(config, cityTable);
  const transientSystem = new Set(rows(config, 'SystemChatMsgCfg').filter(row => row.needCache === '否').map(row => row.id));
  let resolveGuild = worldGuildNames(cities), blocked = null, sequence = 0, disposed = false;
  let guildEpoch = 0, unlocks = null, sending = false, missingChatAck = false;
  const active = () => !disposed && client.connected && client.connectionEpoch === epoch && ownId && worldId
    && exactAutomationId(player.playerId) === ownId && exactAutomationId(player.worldId) === worldId;
  const currentGuild = () => exactAutomationId(player.guildId);

  function check(current, feed, wire) {
    if (!active() || current?.() === false) throw Error('当前角色连接已变化，请重新打开聊天。');
    if (feed && (feeds.get(wire) !== feed || guildChannel(wire) && currentGuild() !== feed.guildId))
      throw Error('聊天频道已变化，请重新读取。');
    return true;
  }

  function avatarUrl(avatar) {
    const head = avatar?.image && rows(config, 'HeadImageCfg').find(row => String(row.id) === String(avatar.image));
    return iconEntry(head?.icon)?.thumb || '';
  }

  function messageContent(type, text, emoji) {
    if (type === 2) {
      const item = emojiById.get(emoji);
      return { text: item ? '［' + item.name + '］' : '［表情］', sticker: iconEntry(item?.icon)?.thumb || '' };
    }
    return { text: type === 3 ? '［语音］' : fieldText(text) || '［消息］' };
  }

  function messageRow(message) {
    const content = message?.content;
    if (!content) return null;
    const system = Boolean(content.systemMsgId), senderId = system ? null : exactAutomationId(message.sender?.playerId);
    const sender = system ? '系统' : fieldText(message.sender?.nickname) || '未知玩家';
    const time = nonnegative(message.timestamp);
    const rendered = system ? systemMessage(content, config, cityTable, client.protocol, resolveGuild)
      : messageContent(content.type, content.text, content.attachment?.emoji);
    const signature = JSON.stringify([senderId || sender, time, content.type, content.text, content.systemMsgId,
      content.systemMsgParams, content.attachment?.emoji]);
    return { id: ++sequence, time, sender, senderId, avatar: system ? '' : avatarUrl(message.sender?.avatar),
      system, own: senderId === ownId, ...rendered, signature };
  }

  function privatePeer(sender, known) {
    const id = exactAutomationId(sender?.playerId);
    if (!id || id === ownId) return null;
    return { id, nickname: fieldText(sender.nickname) || known?.nickname || '未知玩家',
      avatar: avatarUrl(sender.avatar) || known?.avatar || '' };
  }

  function knownPeer(id) {
    if (typeof id !== 'string' || exactAutomationId(id) !== id || id === ownId) return null;
    const known = threads.get(id)?.peer ?? conversations.rows.get(id)?.peer;
    if (known) return known;
    if (blocked?.has(id)) return null;
    for (const [wire, feed] of feeds) {
      if (!feed.loaded || guildChannel(wire) && currentGuild() !== feed.guildId) continue;
      const row = feed.rows[guildChannel(wire) ? 'guild' : 'world'].find(item => item.senderId === id);
      if (row) return { id, nickname: row.sender, avatar: row.avatar };
    }
    return null;
  }

  function privateRow(peer, record) {
    const own = record.side === 1, time = nonnegative(record.timestamp);
    return { id: ++sequence, time, sender: own ? '我' : peer.nickname, senderId: own ? ownId : peer.id,
      avatar: own ? '' : peer.avatar, own, ...messageContent(record.type, record.message, record.emoji),
      signature: JSON.stringify([record.side, time, record.type, record.message, record.emoji]) };
  }

  function rememberConversation(peer, preview, live = false) {
    const previous = conversations.rows.get(peer.id)?.preview;
    if (!previous || preview.time > previous.time || live && preview.time === previous.time)
      conversations.rows.set(peer.id, { peer, preview });
  }

  function updateUnlocks(items, full) {
    if (!unlockItemIds.size || !Array.isArray(items) || !full && !unlocks) return;
    const next = full ? new Set() : new Set(unlocks);
    for (const item of items) {
      if (!unlockItemIds.has(item?.itemId)) continue;
      if (exactAutomationId(item.num)) next.add(item.itemId);
      else next.delete(item.itemId);
    }
    const updated = unlocks && (next.size !== unlocks.size || [...next].some(id => !unlocks.has(id)));
    unlocks = next;
    if (updated) changed(['emojis']);
  }

  function updateBlocked(list) {
    if (!Array.isArray(list)) return;
    const next = new Set(list.map(row => exactAutomationId(row?.playerId)).filter(Boolean));
    const updated = blocked && (next.size !== blocked.size || [...next].some(id => !blocked.has(id)));
    blocked = next;
    if (updated) changed([...feeds.keys()].flatMap(channelNames));
  }

  function receive({ name, body }) {
    if (!active()) return;
    if (name === 'AllGuildAbstractionResponse') {
      resolveGuild = worldGuildNames(cities, body?.guilds);
      return;
    }
    if (name === 'BlackListResponse') {
      updateBlocked(body?.list);
      return;
    }
    if (name === 'SCJoinGuild' || name === 'SCLeaveGuild') {
      guildEpoch++;
      feeds.delete(2);
      changed(['guild']);
      return;
    }
    if (name === 'AllItemResponse' || name === 'SCUpdateItem') {
      updateUnlocks(body?.items, name === 'AllItemResponse');
      return;
    }
    if (name === 'SCPrivateChatMessage') {
      const sender = body?.record?.peer, record = body?.record?.record;
      const thread = threads.get(exactAutomationId(sender?.playerId));
      const peer = privatePeer(sender, thread?.peer);
      if (!peer || !record) return;
      const row = privateRow(peer, record);
      rememberConversation(peer, row, true);
      if (thread) {
        thread.peer = peer;
        thread.rows = latest([...thread.rows, row], thread.limit);
      }
      changed(['private']);
      return;
    }
    if (name !== 'SCChatReceive' && name !== 'SCBatchChatReceive') return;
    const updated = new Set();
    for (const event of name === 'SCChatReceive' ? [body] : asList(body?.messages)) {
      const wire = publicChatType(event?.channel), feed = feeds.get(wire), message = event?.message;
      if (!feed || !message?.content || guildChannel(wire) && currentGuild() !== feed.guildId
        || transientSystem.has(message.content.systemMsgId)) continue;
      const channel = category(wire, message.content);
      feed.rows[channel] = latest([...feed.rows[channel], messageRow(message)]);
      updated.add(channel);
    }
    if (updated.size) changed([...updated]);
  }

  function dispose() {
    disposed = true;
    feeds.clear();
    threads.clear();
    conversations.rows.clear();
    client.off('message', receive);
    client.off('close', dispose);
  }
  client.on('message', receive);
  client.once('close', dispose);

  let blocklistRead;
  async function loadHistory(feed, wire, current) {
    const beforeSend = () => check(current, feed, wire);
    beforeSend();
    if (!blocked) {
      // 同一连接的频道历史复用首次屏蔽名单请求。
      blocklistRead ??= client.request('BlackListRequest', {}, 'BlackListResponse', 8_000, {
        beforeSend: () => check(current),
      }).then(reply => {
        check(current);
        if (!blocked) updateBlocked(reply?.list);
        if (!blocked) throw Error('屏蔽名单未同步，请重新读取聊天。');
      }).finally(() => { blocklistRead = null; });
      await blocklistRead;
    }
    const channel = encodePublicChatChannel(client.protocol, wire);
    const reply = await client.request('ChatRecordRequest', { channel }, 'ChatRecordResponse', 8_000, { beforeSend });
    beforeSend();
    if (!Array.isArray(reply?.message)) throw Error('聊天记录未完整返回。');
    const history = Object.fromEntries(channelNames(wire).map(channel => [channel, []]));
    for (const message of reply.message) {
      if (message?.content && !transientSystem.has(message.content.systemMsgId))
        history[category(wire, message.content)].push(messageRow(message));
    }
    for (const channel of channelNames(wire)) feed.rows[channel] = mergeHistory(history[channel], feed.rows[channel]);
  }

  async function readPrivate(peerId, refresh, schedule, current) {
    if (peerId === null) {
      await loadFeed(conversations, refresh, schedule, async () => {
        const beforeSend = () => check(current);
        const reply = await client.request('PrivateChatListRequest', {}, 'PrivateChatListResponse', 8_000, { beforeSend });
        beforeSend();
        if (!Array.isArray(reply?.chats)) throw Error('私聊会话列表未完整返回。');
        for (const chat of reply.chats) {
          const peer = privatePeer(chat?.peer);
          if (peer && chat.record) rememberConversation(peer, privateRow(peer, chat.record));
        }
      });
      check(current);
      const rows = [...conversations.rows.values()].sort((a, b) => b.preview.time - a.preview.time || b.preview.id - a.preview.id)
        .map(({ peer, preview }) => ({ peer, text: preview.text, time: preview.time, own: preview.own }));
      return { rows, canSend: false, hint: rows.length ? '' : '暂无私聊，可从玩家资料打开会话。' };
    }
    const peer = knownPeer(peerId);
    if (!peer) throw Error('请从私聊会话列表或玩家资料选择对象。');
    let thread = threads.get(peerId);
    if (!thread) {
      if (threads.size >= 12) {
        const cached = [...threads].find(([, value]) => !value.ready);
        if (cached) threads.delete(cached[0]);
      }
      thread = { peer, rows: [], limit: LIMIT };
      threads.set(peerId, thread);
    }
    await loadFeed(thread, refresh, schedule, async () => {
      const beforeSend = () => check(current);
      const reply = await client.request('PrivateChatRecordRequest', { peerPlayerId: automationWireId(peerId) },
        'PrivateChatRecordResponse', 8_000, { beforeSend });
      beforeSend();
      if (reply?.peer && exactAutomationId(reply.peer.playerId) !== peerId) throw Error('返回的私聊历史与所选玩家不符。');
      if (!Array.isArray(reply?.records)) throw Error('私聊历史未完整返回。');
      if (reply.peer) thread.peer = privatePeer(reply.peer, thread.peer);
      const history = reply.records.filter(Boolean).map(record => privateRow(thread.peer, record));
      thread.limit = Math.max(LIMIT, history.length);
      thread.rows = mergeHistory(history, thread.rows, thread.limit);
      if (thread.rows.length) rememberConversation(thread.peer, thread.rows.at(-1));
    });
    check(current);
    return { rows: thread.rows.map(visibleRow), peer: thread.peer, canSend: !blocked?.has(peerId),
      hint: blocked?.has(peerId) ? '此玩家已被屏蔽。' : '' };
  }

  async function read(channel, schedule, current, { peer = null, refresh = false } = {}) {
    if (!channels.has(channel)) throw Error('聊天频道无效。');
    check(current);
    if (channel === 'private') return readPrivate(peer, refresh, schedule, current);
    if (peer !== null) throw Error('聊天对象与频道不匹配。');
    const wire = channel === 'guild' ? 2 : 1, guildId = guildChannel(wire) ? currentGuild() : null;
    if (guildChannel(wire) && !guildId) {
      feeds.delete(2);
      return { rows: [], canSend: false, hint: '加入联盟后可查看联盟聊天。' };
    }
    let feed = feeds.get(wire);
    if (!feed || feed.guildId !== guildId) {
      feed = { guildId, rows: Object.fromEntries(channelNames(wire).map(name => [name, []])) };
      feeds.set(wire, feed);
    }
    await loadFeed(feed, refresh, schedule, () => loadHistory(feed, wire, current));
    check(current, feed, wire);
    return {
      rows: feed.rows[channel].filter(row => !blocked?.has(row.senderId)).map(visibleRow),
      canSend: channel !== 'system',
      hint: '',
    };
  }

  async function profile(id, channel, schedule, current, peerId = null) {
    check(current);
    if (!channels.has(channel) || typeof id !== 'string' || exactAutomationId(id) !== id)
      throw Error('请选择当前频道中的玩家。');
    const wire = channel === 'guild' ? 2 : 1, feed = feeds.get(wire);
    const target = () => {
      if (channel === 'private') {
        check(current);
        const thread = threads.get(peerId);
        if (thread?.loaded && (id === peerId || id === ownId) && thread.rows.some(row => row.senderId === id))
          return id === peerId ? { sender: thread.peer.nickname, avatar: thread.peer.avatar } : { sender: '我', avatar: '' };
        throw Error('请选择当前私聊中的玩家。');
      }
      check(current, feed, wire);
      const row = feed?.rows[channel].find(row => row.senderId === id && !row.system);
      if (!feed?.loaded || !row || blocked?.has(id)) throw Error('请选择当前频道中的玩家。');
      return row;
    };
    target();
    return schedule(async () => {
      target();
      const info = await client.request('OtherPlayerInfoRequest', { playerId: id },
        'OtherPlayerInfoResponse', 8_000, { beforeSend: () => Boolean(target()) });
      const known = target();
      const configName = (table, key, value) => rows(config, table).find(row => row[key] === value)?.name;
      const sameWorld = exactAutomationId(info?.worldId) === worldId;
      const guild = sameWorld && info.guildIdx > 0 ? resolveGuild(info.guildIdx).name || '联盟 ' + info.guildIdx : '';
      return {
        id, own: id === ownId, canMessage: id !== ownId && !blocked?.has(id),
        nickname: fieldText(info?.nickname) || known.sender, avatar: avatarUrl(info?.avatar) || known.avatar,
        level: nonnegative(info?.playerLevel), power: exactAutomationId(info?.power) || '0', guild,
        title: info?.title > 3000 ? configName('TitleCfg', 'id', info.title) || '' : '',
        heroes: asList(info?.topHero).filter(hero => fieldText(hero?.heroId)).map(hero => ({
          id: hero.heroId, name: fieldText(hero.showName) || configName('HeroCfg', 'id', hero.heroId) || hero.heroId,
          level: nonnegative(hero.level), star: nonnegative(hero.star),
        })),
        pet: info?.pet?.petId ? {
          id: info.pet.petId,
          name: configName('PetBaseCfg', 'petId', info.pet.petId) || configName('PetSpeciesCfg', 'petId', info.pet.petId) || info.pet.petId,
          level: nonnegative(info.pet.level), star: nonnegative(info.pet.star),
        } : null,
      };
    });
  }

  async function loadUnlocks(current) {
    const beforeSend = () => check(current);
    beforeSend();
    if (!unlockItemIds.size || unlocks) return;
    const bag = await client.request('AllItemRequest', {}, 'AllItemResponse', 8_000, { beforeSend });
    beforeSend();
    // 正常回包在请求结束前已进入 receive，保留其后到达的物品变化。
    if (!unlocks) updateUnlocks(bag?.items, true);
    if (!unlocks) throw Error('活动表情解锁状态未返回。');
  }

  async function emojis(schedule, current) {
    check(current);
    let hint = emojiRows.length ? '' : '暂无表情配置。';
    if (unlockItemIds.size && !unlocks) {
      try { await schedule(() => loadUnlocks(current)); }
      catch { hint = '暂时读不到活动表情解锁状态。'; }
    }
    check(current);
    return { groups: emojiGroups, hint, items: emojiRows.filter(row => !row.actId || unlocks?.has(row.actId))
      .map(row => ({ id: row.id, group: row.groupId, name: row.name, sticker: iconEntry(row.icon)?.thumb || '' })) };
  }

  async function send({ channel, peer = null, text, emoji }, schedule, current) {
    if (channel === 'system') throw Error('系统频道只读。');
    if (!channels.has(channel)) throw Error('聊天频道无效。');
    const privateChat = channel === 'private', emojiOnly = emoji !== undefined;
    const item = emojiById.get(emoji);
    if (emojiOnly) {
      if (text !== undefined || !item) throw Error('请选择一个游戏表情单独发送。');
    } else if (typeof text !== 'string' || !text.trim() || text.length > 150) {
      throw Error('请输入 1 到 150 字的消息。');
    }
    if (privateChat ? !knownPeer(peer) : peer !== null) throw Error('聊天对象与频道不匹配。');

    const guildId = currentGuild(), membership = guildEpoch;
    function verifyTarget() {
      check(current);
      if (channel === 'guild' && (!guildId || guildId !== currentGuild() || membership !== guildEpoch))
        throw Error('联盟已变化或尚未加入，请重新打开联盟频道。');
      if (privateChat && (!knownPeer(peer) || blocked?.has(peer))) throw Error('当前私聊对象不可发送。');
    }
    verifyTarget();
    if (sending) throw Error('上一条消息正在发送，请稍等。');
    sending = true;
    try {
      return await schedule(async () => {
        verifyTarget();
        if (item?.actId) await loadUnlocks(current);
        const beforeSend = () => {
          verifyTarget();
          if (item?.actId && !unlocks?.has(item.actId)) throw Error('当前角色尚未解锁此表情。');
          return true;
        };
        beforeSend();

        const type = emojiOnly ? 2 : 1, wire = channel === 'guild' ? 2 : 1;
        const name = privateChat ? 'PrivateChatSendRequest' : 'SendChatRequest';
        const body = privateChat
          ? { peerPlayerId: automationWireId(peer), type, message: emojiOnly ? '' : text, ...(emojiOnly ? { emoji } : {}) }
          : { channel: encodePublicChatChannel(client.protocol, wire), content: emojiOnly ? { type, attachment: { emoji } } : { type, text } };
        let attempted = false, echoed = false;
        const observe = ({ name, body }) => {
          if (!attempted || !active()) return;
          if (privateChat && name === 'SCPrivateChatMessage') {
            const { peer: sender, record } = body?.record ?? {};
            if (exactAutomationId(sender?.playerId) === peer && record?.side === 1 && record.type === type
                && (emojiOnly ? record.emoji === emoji : record.message === text)) echoed = true;
          }
          if (!privateChat && (name === 'SCChatReceive' || name === 'SCBatchChatReceive')) {
            const messages = name === 'SCChatReceive' ? [body] : asList(body?.messages);
            if (channel === 'guild' && (currentGuild() !== guildId || guildEpoch !== membership)) return;
            if (messages.some(row => publicChatType(row?.channel) === wire && exactAutomationId(row.message?.sender?.playerId) === ownId
                && row.message?.content?.type === type && !row.message.content.systemMsgId
                && (emojiOnly ? row.message.content.attachment?.emoji === emoji : row.message.content.text === text))) echoed = true;
          }
        };
        function receipt(status) {
          if (!echoed && active()) {
            if (privateChat) conversations.stale = true;
            const feed = privateChat ? threads.get(peer) : feeds.get(wire);
            if (feed) feed.stale = true;
            changed([channel]);
          }
          return { status };
        }
        client.on('message', observe);
        try {
          await client.request(name, body, 'OkResponse', 5_000, { beforeSend, onSent: () => { attempted = true; } });
          return receipt(!missingChatAck || echoed ? 'sent' : 'unknown');
        } catch (error) {
          if (!attempted || error.notSent) {
            beforeSend();
            throw Error('消息未发送，请重新打开聊天后再试。');
          }
          if (error.prompt) {
            const { prompt } = error.prompt, codes = client.protocol?.Prompt;
            if (Number.isInteger(prompt) && prompt === codes?.CHAT_CD) throw Error('发言过于频繁，请稍后再发。');
            if (Number.isInteger(prompt) && prompt === codes?.NO_GUILD && channel === 'guild') throw Error('当前角色未加入联盟。');
            if (Number.isInteger(prompt) && prompt === codes?.CONTAINS_FORBIDDEN_WORDS)
              throw Error('消息含有游戏限制的词语，请修改后再发。');
            throw Error('游戏拒绝发送此消息。');
          }
          // 通用确认没有会话或消息编号。此连接上出现过迟到的可能时，仅相信匹配的本角色消息推送。
          missingChatAck = true;
          return receipt(echoed ? 'sent' : 'unknown');
        } finally {
          client.off('message', observe);
        }
      });
    } finally {
      sending = false;
    }
  }

  return { read, profile, emojis, send, dispose };
}
