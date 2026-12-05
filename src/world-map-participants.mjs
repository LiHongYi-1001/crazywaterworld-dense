import { exactAutomationId } from './automation-policy.mjs';
import { worldGuildNames } from './world-guild-names.mjs';
import { readGuildMembers } from './guild.mjs';
import { encodePublicChatChannel } from './chat-channel.mjs';

const queues = new WeakMap();
const natural = value => Number.isSafeInteger(value) && value >= 0;

export async function readWorldPlayerChoices(client, protocol, config, player, current, page = 1,
  { readMembers = () => readGuildMembers(client, config, player) } = {}) {
  const own = exactAutomationId(player.playerId);
  if (!own || !current()) throw Error('当前角色身份未同步');
  async function read(request, args, rows) {
    const response = request.replace(/Request$/, 'Response');
    if (!protocol?.[request] || !protocol?.[response]) throw Error('读取协议不可用');
    const data = await client.request(request, args, response, 8000, { beforeSend:current });
    const result = rows(data);
    if (!Array.isArray(result)) throw Error('玩家列表未同步');
    return result;
  }
  let rankPages = 0;
  const rankType = protocol.RankType?.PLAYER_POWER;
  const sources = [['战力榜', async () => {
    if (!Number.isSafeInteger(rankType)) throw Error('战力榜不可用');
    return read('RankRequest',{rankType,page},data=>{
      if (Array.isArray(data.rankData)) rankPages=Number.isSafeInteger(data.maxPage)?data.maxPage:page;
      return data.rankData;
    });
  }]];
  if (page === 1) sources.unshift(
    ['联盟成员',async () => {
      const roster = await readMembers();
      if (!roster || roster.state === 'unknown') throw Error('盟友名单未同步');
      return roster.members;
    }],
    ['世界舰队',()=>read('WorldInfoRequest',{screenCenter:{x:0,y:0}},data=>data.fleets?.map(fleet=>fleet.owner))],
    ['世界聊天',()=>read('ChatRecordRequest',{channel:encodePublicChatChannel(client.protocol ?? protocol, 1)},data=>data.message?.filter(row=>!row.content?.systemMsgId)
      .sort((a,b)=>b.timestamp-a.timestamp).map(row=>row.sender))],
    ['私聊联系人',()=>read('PrivateChatListRequest',{},data=>data.chats?.map(row=>row.peer))],
  );
  const results = await Promise.allSettled(sources.map(([,load])=>load()));
  if (!current()) throw Error('角色或连接已变化，请重新读取玩家名单');
  if (page>1 && results[0].status==='rejected') throw Error('战力榜第 '+page+' 页未同步，请重试');
  const members = new Map(), unavailable = [];
  for (const [i, result] of results.entries()) {
    const [source] = sources[i];
    if (result.status !== 'fulfilled') { unavailable.push(source); continue; }
    for (const row of result.value) {
      const id = exactAutomationId(row?.playerId ?? row?.id), name = (row?.nickname ?? row?.name)?.trim?.();
      if (!id || id === own || !name || name.length > 120) continue;
      const power = source === '联盟成员' ? amount(row.power)
        : source === '战力榜' && Object.hasOwn(row, 'rankValue') ? amount(row.rankValue) : null;
      const previous = members.get(id);
      if (!previous) members.set(id, { id, name, source, power });
      else if (previous.power === null && power !== null) previous.power = power;
    }
  }
  return { members:[...members.values()].sort((a,b) => a.name.localeCompare(b.name,'zh-CN') || a.id.localeCompare(b.id)),
    rankPage:rankPages>0?page:0,rankPages,
    reason:unavailable.length ? unavailable.join('、') + '未同步，可稍后刷新' : '' };
}
function amount(value) {
  if (natural(value)) return String(value);
  if (typeof value === 'string' && /^\d+$/.test(value)) return value;
  if (Number.isInteger(value?.low) && Number.isInteger(value.high)) {
    const n = (BigInt(value.high) << 32n) + BigInt(value.low >>> 0);
    if (n >= 0n) return String(n);
  }
  return null;
}

// 驻军回包不携带请求目标，按连接串行查询，避免快速切换点位时串配城池/货轮。
export async function readMapParticipants(client, protocol, config, player, { layer, key }) {
  const previous = queues.get(client) ?? Promise.resolve();
  const job = previous.catch(() => {}).then(async () => {
    const result = { defenders: null, ranking: null, notes: [] };
    const match = key.match(layer === 'cities' ? /^city-([1-9]\d*)$/ : /^treasure-([1-9]\d*)$/);
    const id = match ? Number(match[1]) : NaN;
    if (!Number.isSafeInteger(id) || id > 2147483647) throw Error('地图目标标识无效');
    const cities = config?.tables?.[(player.scenarioId || 1) + '_CityCfg']?.data ?? [];
    if (layer === 'cities' && !cities.some(city => city.id === id)) throw Error('城市不在当前场景中');
    const get = async (name, body = {}) => {
      const response = name.replace(/Request$/, 'Response');
      if (!protocol?.[name] || !protocol?.[response]) throw Error('缺少只读协议 ' + name);
      return client.request(name, body, response, 8000);
    };
    let summary;
    try {
      summary = await get('AllGuildAbstractionRequest');
    } catch { result.notes.push('联盟名称未完整同步，缺少名称时显示阵营编号'); }
    const resolveGuildName = worldGuildNames(cities, summary?.guilds);
    const guild = index => resolveGuildName(index).name || (natural(index) && index > 0 ? '阵营 ' + index : '未同步');
    if (layer === 'treasure') {
      try {
        const list = await get('TreasureLootListRequest');
        if (!Array.isArray(list.treasure)) throw Error('货轮列表未同步');
        if (!list.treasure.some(row => Number(row.uid) === id)) { result.notes.push('这艘货轮已离开或未在当前列表中'); return result; }
      } catch { result.notes.push('货轮列表未同步，暂不显示旧目标的参与者'); return result; }
    }
    try {
      const reply = await get(layer === 'cities' ? 'CityDefenceRequest' : 'TreasureLootDefenceRequest', layer === 'cities' ? { cityId: id } : { uid: id });
      if (!Array.isArray(reply.fleets)) throw Error('缺少驻军列表');
      result.defenders = reply.fleets.map(row => ({ name: row.name || '名称未同步', guild: guild(row.guildIdx),
        isNpc: row.isNpc === true, power: Object.hasOwn(row, 'power') ? amount(row.power) : null }));
    } catch { result.notes.push(layer === 'cities' ? '玩家驻军明细未同步' : '货轮驻场舰队未同步'); }
    if (layer === 'treasure') {
      try {
        const reply = await get('TreasureLootRankRequest', { uid: id });
        if (!Array.isArray(reply.items)) throw Error('缺少排名列表');
        result.ranking = reply.items.map(row => ({ playerId: exactAutomationId(row.playerId), name: row.nickname || '名称未同步',
          guild: guild(row.guildIdx), power: Object.hasOwn(row, 'power') ? amount(row.power) : null,
          rank: Object.hasOwn(row, 'rank') && natural(row.rank) ? row.rank : null,
          progress: Object.hasOwn(row, 'progress') && natural(row.progress) ? row.progress : null,
          estimatedProgress: Object.hasOwn(row, 'estProgress') && natural(row.estProgress) ? row.estProgress : null,
          rewardTimes: Object.hasOwn(row, 'rewardTimes') && natural(row.rewardTimes) ? row.rewardTimes : null,
        })).sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
      } catch { result.notes.push('货轮排名未同步'); }
    }
    return result;
  });
  queues.set(client, job);
  try { return await job; } finally { if (queues.get(client) === job) queues.delete(client); }
}
