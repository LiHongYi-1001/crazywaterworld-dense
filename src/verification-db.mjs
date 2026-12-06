import { randomUUID } from 'node:crypto';
import { usageSQLiteTransaction } from './usage-ledger-sqlite.mjs';

export const verificationKinds = Object.freeze({
  declareWar:['core','宣战'], giveUpField:['core','放弃资源田'], nativeFactoryTarget:['core','切换原生生产目标'],
  buildingFinish:['core','建筑竣工'],
  manualAppointment:['core','英雄一键委任'], fleetFormation:['core','舰队阵型'], freeTrialSweep:['core','免费试炼扫荡'],
  petRoomAssignment:['core','战备室海兽上阵'],
  mail:['rewards','邮件附件'], orderReward:['rewards','居民订单档位领奖'],
  mainline:['challenge','主线挑战'], heroRaid:['challenge','限时英雄副本'], trialChallenge:['challenge','试炼推关'],
  snowball:['challenge','雪球出招'], worldBossPetRestore:['challenge','世界 Boss 海兽养成恢复'],
});

const open = ['prepared','sent','unknown'];
const terminal = ['confirmed','rejected','canceled'];
const hours48 = 48 * 60 * 60 * 1000;
export const historyCutoff = now => now - hours48;

export function initialiseVerification(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS verification_operation (
      id TEXT PRIMARY KEY, account TEXT NOT NULL, world TEXT NOT NULL, player TEXT NOT NULL,
      kind TEXT NOT NULL, scope TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL, closed_at INTEGER, guard_key TEXT, guard_until INTEGER, payload TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS verification_unresolved
      ON verification_operation(account,world,player,kind,scope) WHERE closed_at IS NULL;
    CREATE INDEX IF NOT EXISTS verification_closed ON verification_operation(closed_at);
    CREATE INDEX IF NOT EXISTS verification_recent ON verification_operation(account,updated_at DESC);
    CREATE INDEX IF NOT EXISTS verification_guard ON verification_operation(account,world,player,kind,guard_key,guard_until);
    CREATE TABLE IF NOT EXISTS verification_event (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, operation TEXT NOT NULL
        REFERENCES verification_operation(id) ON DELETE CASCADE,
      phase TEXT NOT NULL, at INTEGER NOT NULL, evidence TEXT,
      UNIQUE(operation,phase)
    );
    CREATE TABLE IF NOT EXISTS verification_dedup (
      account TEXT NOT NULL, world TEXT NOT NULL, player TEXT NOT NULL, kind TEXT NOT NULL,
      guard_key TEXT NOT NULL, until_at INTEGER NOT NULL, PRIMARY KEY(account,world,player,kind,guard_key)
    );
    CREATE INDEX IF NOT EXISTS verification_dedup_expiry ON verification_dedup(until_at);
  `);
}

export function hasVerificationTable(db) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='verification_operation' AND type='table'").get();
}

export function usesVerificationGuard(db, {account,world,player,kind,guardKey,at}) {
  return !!db.prepare(`SELECT 1 FROM verification_dedup
    WHERE account=? AND world=? AND player=? AND kind=? AND guard_key=? AND until_at>?`)
    .get(account,world,player,kind,guardKey,at);
}

export function readVerificationGuardKeys(db, {account,world,player,kind,keys,at}) {
  if (!keys.length || !hasVerificationTable(db)) return [];
  return db.prepare(`SELECT guard_key FROM verification_dedup
    WHERE account=? AND world=? AND player=? AND kind=? AND until_at>?
      AND guard_key IN (${keys.map(() => '?').join(',')})`)
    .all(account,world,player,kind,at,...keys).map(row => row.guard_key);
}

export function assertVerificationRollbackReady(db, now) {
  if (!hasVerificationTable(db)) return;
  if (db.prepare('SELECT 1 FROM verification_operation WHERE closed_at IS NULL LIMIT 1').get() ||
      db.prepare('SELECT 1 FROM verification_dedup WHERE until_at>? LIMIT 1').get(now))
    throw Error('仍有异步核验待确认或防重凭据有效，暂不能回退到 JSON');
}

function unpack(row) {
  return row && { id:row.id, status:row.status, scope:row.scope, at:row.created_at,
    ...JSON.parse(row.payload), sentEvidence:row.sent_evidence ? JSON.parse(row.sent_evidence) : null, closedAt:row.closed_at };
}

export function readUnresolvedVerification(db, { account, world, player, kind, scope }) {
  if (!hasVerificationTable(db)) return [];
  const sql = `SELECT id,scope,status,created_at,closed_at,payload,
    (SELECT evidence FROM verification_event WHERE operation=verification_operation.id AND phase='sent') sent_evidence
    FROM verification_operation WHERE account=? AND world=? AND player=? AND kind=? AND closed_at IS NULL`;
  return (scope === undefined ? db.prepare(sql + ' ORDER BY created_at').all(account,world,player,kind)
    : db.prepare(sql + ' AND scope=?').all(account,world,player,kind,scope)).map(unpack);
}

export function readVerificationOperation(db, { account, world, player, kind, scope, id }) {
  if (!hasVerificationTable(db)) return null;
  return unpack(db.prepare(
    'SELECT id,scope,status,created_at,closed_at,payload FROM verification_operation WHERE id=? AND account=? AND world=? AND player=? AND kind=? AND scope=?'
  ).get(id,account,world,player,kind,scope)) ?? null;
}

export function writeVerification(db, command, input) {
  return usageSQLiteTransaction(db,true,() => {
    if (command !== 'mail-batch') return writeOperation(db,command,input);
    const {account,world,player,kind,at,source,entries}=input;
    if(kind!=='mail'||!Array.isArray(entries))throw Error('邮件核验数据无效');
    const owner={account,world,player,kind,at};
    const legacy=entries.some(e=>e.command==='prepare')
      ? readUnresolvedVerification(db,{...owner,scope:'mailbox'}) : [];
    const oldIds=new Set(legacy.flatMap(r=>r.targets.map(t=>t.id)));
    return entries.map(entry=>{
      if(entry.command==='transition')return writeOperation(db,'transition',{...owner,id:entry.id,status:entry.status,evidence:entry.evidence});
      const target=entry.facts?.targets?.[0];
      if(entry.command!=='prepare'||!target||entry.facts.targets.length!==1||!/^\d+$/.test(target.id))throw Error('邮件核验缺少编号');
      if(oldIds.has(target.id))return null;
      try {
        return writeOperation(db,'prepare',{...owner,scope:'mail:'+target.id,guardKey:target.id+(target.attachment?':attachment':':read'),
          guardUntil:at+hours48,facts:{...entry.facts,source}});
      }catch(error){
        if(['VERIFICATION_PENDING','VERIFICATION_DUPLICATE'].includes(error.code))return null;
        throw error;
      }
    });
  });
}

function writeOperation(db, command, input) {
    const { account, world, player, kind, scope, at } = input;
    const owner = [account,world,player,kind];
    if (command === 'prepare') {
      if (!Object.hasOwn(verificationKinds,kind) || owner.some(value=>typeof value!=='string'||!value)
        || typeof scope!=='string' || !Number.isSafeInteger(at) || !input.facts) throw Error('核验来源不完整');
      if (readUnresolvedVerification(db,input).length) {
        throw Object.assign(Error('前次结果待确认，未重复发送'),{code:'VERIFICATION_PENDING',notSent:true});
      }
      if (input.guardKey && usesVerificationGuard(db,input))
        throw Object.assign(Error('相同操作已处理，等待当前业务周期更新'),{code:'VERIFICATION_DUPLICATE',notSent:true});
      const id = randomUUID();
      db.prepare('INSERT INTO verification_operation(id,account,world,player,kind,scope,status,created_at,updated_at,guard_key,guard_until,payload) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id,...owner,scope,'prepared',at,at,input.guardKey??null,input.guardUntil??null,JSON.stringify(input.facts));
      db.prepare('INSERT INTO verification_event(operation,phase,at) VALUES (?,?,?)').run(id,'prepared',at);
      return { id };
    }
    if (command !== 'transition' || ![...open.slice(1),...terminal].includes(input.status)) throw Error('未知核验状态');
    const row = db.prepare('SELECT status,closed_at,guard_key,guard_until FROM verification_operation WHERE id=? AND account=? AND world=? AND player=? AND kind=?')
      .get(input.id,...owner);
    if (!row) throw Error('核验记录不属于当前角色');
    if (row.closed_at !== null || row.status === input.status ||
        row.status === 'unknown' && input.status === 'sent') return { status:row.status };
    const isClosed = terminal.includes(input.status), closedAt = isClosed ? at : null;
    const evidence = input.evidence ? JSON.stringify(input.evidence) : null;
    db.prepare('UPDATE verification_operation SET status=?,updated_at=?,closed_at=? WHERE id=?')
      .run(input.status,at,closedAt,input.id);
    db.prepare('INSERT OR IGNORE INTO verification_event(operation,phase,at,evidence) VALUES (?,?,?,?)')
      .run(input.id,input.status,at,evidence);
    if (input.status === 'confirmed' && input.evidence?.guard!==false && row.guard_key && row.guard_until > at) {
      db.prepare('INSERT INTO verification_dedup(account,world,player,kind,guard_key,until_at) VALUES (?,?,?,?,?,?) ON CONFLICT(account,world,player,kind,guard_key) DO UPDATE SET until_at=MAX(excluded.until_at,until_at)')
        .run(...owner,row.guard_key,row.guard_until);
    }
    return { status:input.status };
}

function eventView(row) {
      const facts = JSON.parse(row.payload);
      const tag = verificationKinds[row.kind]?.[1] ?? row.kind;
      const evidence = row.evidence && JSON.parse(row.evidence);
      return { seq:row.seq,account:row.account,operationId:row.id,phase:row.phase,observedAt:row.at,worldId:row.world,playerId:row.player,
        business:{ scope:'verification',action:tag,source:facts.source,request:facts.request,label:facts.label,target:facts.target,
          originId:facts.originId, fromCityId:facts.fromCityId, cityId:facts.cityId,
          evidence:evidence?.source,result:evidence?.result }, closedAt:row.closed_at };
}

const eventColumns = 'v.seq,o.account,o.id,o.kind,o.world,o.player,o.status,o.closed_at,o.payload,v.phase,v.at,v.evidence';

export function verificationHistoryRows(db, after, limit, account) {
  const accountFilter = account === undefined ? '' : ' AND o.account=?';
  return db.prepare(`SELECT ${eventColumns}
    FROM verification_event v JOIN verification_operation o ON o.id=v.operation WHERE v.seq>?${accountFilter} ORDER BY v.seq LIMIT ?`)
    .all(after,...(account === undefined ? [] : [account]),limit)
    .map(eventView);
}

export function recentVerificationRows(db,account,{limit,now}) {
  if (!hasVerificationTable(db)) return [];
  return db.prepare(`WITH recent AS (
    SELECT * FROM verification_operation WHERE account=? AND (closed_at IS NULL OR closed_at>?) ORDER BY updated_at DESC LIMIT ?
  ) SELECT ${eventColumns} FROM recent o JOIN verification_event v ON v.operation=o.id
    ORDER BY o.updated_at DESC,v.seq DESC`).all(account,historyCutoff(now),limit).map(eventView);
}

function trimQueries(account) {
  return {
    eligible:`SELECT o.id FROM verification_operation o
      WHERE ${account === undefined ? '' : 'o.account=? AND '}o.closed_at<=?
      AND NOT EXISTS (SELECT 1 FROM verification_event e WHERE e.operation=o.id AND e.seq>?)
      ORDER BY o.closed_at LIMIT ?`,
    expiredGuards:`SELECT rowid FROM verification_dedup WHERE ${account === undefined ? '' : 'account=? AND '}
      until_at<=? ORDER BY until_at LIMIT ?`,
    args:account === undefined ? [] : [account],
  };
}

export function verificationTrimReady(db,{ now, through, account }) {
  if (!hasVerificationTable(db)) return false;
  const { eligible, expiredGuards, args } = trimQueries(account);
  return Boolean(db.prepare(eligible).get(...args,historyCutoff(now),through,1) || db.prepare(expiredGuards).get(...args,now,1));
}

export function trimVerification(db,{ now, through, account, limit = 200 }) {
  if (!verificationTrimReady(db,{now,through,account})) return 0;
  const { eligible, expiredGuards, args } = trimQueries(account);
  return usageSQLiteTransaction(db,true,() => {
    const count = db.prepare(`DELETE FROM verification_operation WHERE id IN (${eligible})`).run(...args,historyCutoff(now),through,limit).changes;
    db.prepare(`DELETE FROM verification_dedup WHERE rowid IN (${expiredGuards})`).run(...args,now,limit);
    return count;
  });
}
