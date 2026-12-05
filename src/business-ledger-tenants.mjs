import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { businessLedgerDatabase, businessLedgerMarker, businessLedgerNames, initialiseScopedBusinessLedger,
  merchantLedgerName, transferBusinessAccount } from './business-ledger-store.mjs';
import { readBusinessLedgerSnapshot } from './business-ledger-migration.mjs';
import { claimDatabaseWriter } from './sqlite-writer-owner.mjs';
import { tenantDirectory, tenantKey, tenantSharedDirectory } from './tenant-data.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const scope = (...values) => digest(JSON.stringify(values));
const positiveId = value => /^[1-9]\d{0,18}$/.test(String(value)) ? String(value) : null;
const joinName = (folder,hash) => folder + '/' + hash + '.json';

function documentOwners(accounts, owners) {
  const names = new Map(), resourceOwners = new Map();
  const add = (index,key,owner) => {
    if (!index.has(key)) index.set(key,owner);
    else if (index.get(key) !== owner) index.set(key,null);
  };
  for (const owner of owners) names.set('gift-code-manual-' + digest(owner) + '.json',owner);
  for (const {account,owner,roleId,bornWorldId,currentWorldId} of accounts) {
    add(resourceOwners,digest(account),owner);
    const role = positiveId(roleId);
    for (const world of new Set([bornWorldId,currentWorldId].map(positiveId).filter(Boolean))) {
      add(names,joinName('activity-history',scope(account,world)),owner);
      if (!role) continue;
      add(names,joinName('selected-player-labels',scope(account,world,role)),owner);
      add(names,joinName('gear-first-seen',digest(JSON.stringify(world + ':' + role)).slice(0,32)),owner);
    }
  }
  return { names,resourceOwners };
}

function resultAccount(key) {
  const parts = JSON.parse(key);
  if (!Array.isArray(parts) || parts.length !== 3 || typeof parts[0] !== 'string' ||
      !positiveId(parts[1]) || !positiveId(parts[2])) throw Error('单次联盟互助记录键无效');
  return parts[0];
}

export function moveAccountBusiness(from, to, row) {
  const scope={account:row.id,owner:'source',roleId:row.roleId ?? row.lastSeen?.roleId,
    bornWorldId:row.bornWorldId ?? row.login?.worldId,currentWorldId:row.lastSeen?.worldId ?? row.login?.worldId};
  const {names}=documentOwners([scope,{...scope,currentWorldId:row.login?.worldId}],[]);
  names.set('gift-codes-'+encodeURIComponent(row.id)+'.json',scope.owner);
  transferBusinessAccount(from,to,row.id,digest(row.id),[...names.keys()]);
}

export function stageTenantBusiness(directory, stageDirectory, { ownerOf, accounts, owners, migrationId, sourceLocked = false }) {
  const source = businessLedgerDatabase(directory);
  const enabled = fs.existsSync(businessLedgerMarker(directory)) || fs.existsSync(source);
  if (!enabled && businessLedgerNames(directory).length) throw Error('请先将旧业务 JSON 迁移到 SQLite');
  const lease = enabled && !sourceLocked ? claimDatabaseWriter(source) : null;
  try {
    const snapshot = enabled ? readBusinessLedgerSnapshot(directory) : {phase:'active',documents:{},journalMode:'wal'};
    if (snapshot.phase !== 'active') throw Error('业务账本须在已启用状态才能拆分');
    const shared = Object.create(null), byOwner = new Map(owners.map(owner=>[owner,Object.create(null)]));
    const { names,resourceOwners } = documentOwners(accounts,owners);
    let retainedLegacyDocuments = 0, retainedLegacyRows = 0, movedRows = 0;

    function ownerDocument(owner, name, value) {
      const target = byOwner.get(owner);
      if (!target) return false;
      Object.defineProperty(target,name,{value,enumerable:true,writable:true,configurable:true});
      return true;
    }

    function split(name, value, group, resolveOwner, { required = false } = {}) {
      const groups = new Map(), { [group]: records, ...header } = value;
      for (const [id,row] of Object.entries(records)) {
        const owner = resolveOwner(id);
        if (!byOwner.has(owner)) {
          if (required) throw Error('待续接或防重的业务记录缺少系统用户归属');
          retainedLegacyRows++;
          continue;
        }
        if (!groups.has(owner)) groups.set(owner,[]);
        groups.get(owner).push([id,row]);
        movedRows++;
      }
      for (const [owner,rows] of groups) ownerDocument(owner,name,{...header,[group]:Object.fromEntries(rows)});
    }

    for (const [name,value] of Object.entries(snapshot.documents)) {
      if (name === 'gift-code-library.json') shared[name] = value;
      else if (name === merchantLedgerName || name === 'lineup-runtime.json' || name === 'guild-mutual-history.json')
        split(name,value,'accounts',ownerOf,{required:name!== 'guild-mutual-history.json'});
      else if (name === 'guild-mutual-results.json') split(name,value,'results',key=>ownerOf(resultAccount(key)));
      else if (name === 'daily-resource-stats.json') split(name,value,'roles',key=>resourceOwners.get(key.split(':')[0]));
      else {
        const redemption = /^gift-codes-(.+)\.json$/.exec(name);
        const owner = redemption ? ownerOf(decodeURIComponent(redemption[1])) : names.get(name);
        if (!ownerDocument(owner,name,value)) {
          if (redemption && value.length) throw Error('礼包兑换记录缺少系统用户归属');
          retainedLegacyDocuments++;
        }
      }
    }

    const journalMode = snapshot.journalMode;
    initialiseScopedBusinessLedger(tenantSharedDirectory(stageDirectory),
      { key:'shared',migrationId,documents:shared,journalMode });
    for (const [owner,documents] of byOwner) {
      initialiseScopedBusinessLedger(tenantDirectory(stageDirectory,owner),
        { key:tenantKey(owner),migrationId,documents,journalMode });
    }
    return { sharedDocuments:Object.keys(shared).length, userDatabases:byOwner.size,
      userDocuments:[...byOwner.values()].reduce((total,docs)=>total+Object.keys(docs).length,0),
      movedRows, retainedLegacyDocuments, retainedLegacyRows };
  } finally { lease?.release(); }
}
