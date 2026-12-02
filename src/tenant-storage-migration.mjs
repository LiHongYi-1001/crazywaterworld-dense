import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { profileWorld } from './accounts.mjs';
import { GUEST_OWNER } from './account-ownership.mjs';
import { businessLedgerDatabase, businessLedgerMarker, checkedBusinessState } from './business-ledger-store.mjs';
import { stageTenantBusiness } from './business-ledger-tenants.mjs';
import { readJson, atomicJson, withFileLock } from './json-store.mjs';
import { claimDatabaseWriter } from './sqlite-writer-owner.mjs';
import { stageTenantDeviceProfiles } from './tenant-device-migration.mjs';
import { resolveTenantVerification, stageTenantVerification, verifyTenantVerificationFile } from './tenant-verification.mjs';
import { connectUsageSQLite } from './usage-ledger-sqlite.mjs';
import { claimTenantStorage, tenantAccounts, tenantDirectory, tenantKey, tenantLayout, tenantOwner,
  tenantOwners, tenantSharedDirectory, tenantStorageDirectory, tenantStorageMarker } from './tenant-data.mjs';

const jsonFiles = ['automation-settings.json','automation-settings.json.saved.json','gift-code-auto.json'];
const databases = ['automation-usage.json.sqlite','business-ledgers.sqlite','reward-verification.sqlite',
  'challenge-verification.sqlite','verification-history.sqlite'];
const object = row => row && typeof row==='object' && !Array.isArray(row);

function offline(directory, work) {
  const guards = [];
  try {
    guards.push(claimTenantStorage(directory));
    for (const file of databases) guards.push(claimDatabaseWriter(path.join(directory,file)));
    return withFileLock(tenantStorageMarker(directory), work);
  } finally {
    for (const guard of guards.reverse()) guard.release();
  }
}

function stageSettings(directory, staging, owners, ownerOf) {
  const result = { settings:0,saved:0,giftAuto:0,unassigned:0 };
  for (const [i,name] of jsonFiles.entries()) {
    const input = readJson(path.join(directory,name),i===2 ? [] : {version:1,accounts:{}});
    const groups = new Map(owners.map(owner=>[owner,[]]));
    if (i===2) {
      if (!Array.isArray(input)) throw Error('礼包自动兑换设置格式异常');
      for (const key of input) {
        const pair = typeof key==='string' && JSON.parse(key);
        if (!Array.isArray(pair) || pair.length!==2 || !pair.every(id=>typeof id==='string' && id))
          throw Error('礼包自动兑换设置格式异常');
        const [owner,account] = pair;
        if (groups.has(owner) && ownerOf(account)===owner) groups.get(owner).push(key);
        else result.unassigned++;
      }
    } else {
      if (!object(input) || !object(input.accounts) || !Number.isSafeInteger(input.version) || input.version<1 ||
        i===1 && input.version!==1) throw Error('自动化设置存储格式异常');
      for (const [account,row] of Object.entries(input.accounts)) {
        const owner = ownerOf(account);
        if (groups.has(owner)) groups.get(owner).push([account,row]);
        else result.unassigned++;
      }
    }
    for (const [owner,rows] of groups) {
      const document = i===2 ? rows : {...input,accounts:Object.fromEntries(rows)};
      atomicJson(path.join(tenantDirectory(staging,owner),name),document);
      result[['settings','saved','giftAuto'][i]] += rows.length;
    }
  }
  return result;
}

function resolveDeviceOwner(directory, subject, owners, accounts) {
  const users = readJson(path.join(directory,'system-auth.json'),{users:[]}).users;
  if (subject !== undefined) {
    const owner = users.find(user=>user.username===subject)?.id;
    if (!owner || !owners.includes(owner)) throw Error('旧设备档案指定的系统用户不存在');
    return owner;
  }
  const seen = new Set(accounts.map(row=>row.owner));
  const possible = owners.filter(owner=>owner!==GUEST_OWNER || seen.has(owner));
  if (possible.length===1) return possible[0];
  return possible.length===0 ? GUEST_OWNER : null;
}

function storageDigest(directory) {
  const hash = createHash('sha256');
  function hashFiles(folder, prefix) {
    for (const entry of fs.readdirSync(folder,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'))) {
      const file = path.join(folder,entry.name);
      if (entry.name.endsWith('.lock') || entry.name.endsWith('.writer') ||
          entry.name.endsWith('-shm')) continue;
      if (entry.isDirectory()) {
        hashFiles(file,prefix+entry.name+'/');
      } else {
        if (!entry.isFile()) throw Error('系统用户存储含非普通文件');
        const bytes = fs.readFileSync(file);
        if (entry.name.endsWith('-wal') && !bytes.length) continue;
        hash.update(JSON.stringify([prefix+entry.name,createHash('sha256').update(bytes).digest('hex')]));
      }
    }
  }
  hashFiles(tenantStorageDirectory(directory),'');
  return hash.digest('hex');
}

function sourceDigest(directory) {
  const hash = createHash('sha256');
  const sources = [
    ...jsonFiles, 'account-ownership.json','ewan-device.json','wechat-device.json','business-ledgers.active',
    ...databases.slice(1).flatMap(name=>[name,name+'-wal']),
  ];
  for (const name of sources) {
    const file = path.join(directory,name);
    if (!fs.existsSync(file)) continue;
    const bytes = fs.readFileSync(file);
    if (name.endsWith('-wal') && !bytes.length) continue;
    hash.update(JSON.stringify([name,createHash('sha256').update(bytes).digest('hex')]));
  }
  return hash.digest('hex');
}

export function migrateTenantStorage(directory,{deviceUser}={}) {
  directory = fs.realpathSync(directory);
  return offline(directory,()=>{
    if (tenantLayout(directory)) throw Error('系统用户存储已启用');
    const target = tenantStorageDirectory(directory);
    if (fs.existsSync(target)) throw Error('存在未启用的系统用户目录，请先核对上次迁移结果');
    const migrationId = randomUUID();
    const owners = tenantOwners(directory);
    const ownerOf = account=>tenantOwner(directory,account);
    const raw = readJson(path.join(directory,'accounts.json'),{accounts:[]});
    if (!Array.isArray(raw.accounts)) throw Error('游戏账号清单无法读取');
    const saved = new Map(raw.accounts.map(row=>[row.id,row]));
    const accounts = tenantAccounts(directory).map(row=>{
      const account = saved.get(row.account);
      const world = account?.lastSeen?.worldId ?? profileWorld(account);
      return {...row, roleId:row.roleId ?? account?.roleId,
        ...(world ? {currentWorldId:String(world)} : {}) };
    });
    const { publishing = {} } = readJson(path.join(directory,'account-ownership.json'),{});
    if (Object.keys(publishing).length)
      throw Error('存在进行中的角色提交，请先完成账号核对');
    const staging = fs.mkdtempSync(path.join(directory,'.tenant-storage-'));
    const settings = stageSettings(directory,staging,owners,ownerOf);
    const deviceOwner = resolveDeviceOwner(directory,deviceUser,owners,accounts);
    const devices = stageTenantDeviceProfiles(directory,staging,deviceOwner);
    const business = stageTenantBusiness(directory,staging,{ownerOf,accounts,owners,migrationId,sourceLocked:true});
    const verification = stageTenantVerification(directory,staging,{ownerOf});
    const manifest = {version:1,backend:'tenant-storage',migrationId,ownerHashes:owners.map(tenantKey),
      initialDigest:storageDigest(staging),sourceDigest:sourceDigest(directory),settings,devices,business,verification};
    const tree = tenantStorageDirectory(staging);
    fs.renameSync(tree,target);
    try { atomicJson(tenantStorageMarker(directory),manifest); }
    catch (error) {
      if (!tenantLayout(directory)) fs.renameSync(target,tree);
      throw error;
    }
    fs.rmdirSync(staging);
    return {migrationId,settings,devices,business,verification,legacyDevicesKept:deviceOwner===null};
  });
}

function verifyDatabase(file, work) {
  const db = connectUsageSQLite(file,{readOnly:true});
  try {
    const integrity = db.prepare('PRAGMA integrity_check(1)').get();
    if (integrity?.integrity_check!=='ok' || db.prepare('PRAGMA foreign_key_check').get())
      throw Error('系统用户存储校验失败');
    work?.(db);
  } finally { db.close(); }
}

export function verifyTenantStorage(directory) {
  const layout = tenantLayout(directory);
  if (!layout) throw Error('系统用户存储尚未启用');
  const known = tenantOwners(directory);
  const locations = [tenantSharedDirectory(directory),...known.map(owner=>tenantDirectory(directory,owner))];
  for (const location of locations) {
    const key = path.basename(location);
    const required = key==='shared' || layout.ownerHashes.includes(key) ||
      fs.existsSync(path.join(tenantSharedDirectory(directory),'business-provisioned',key+'.json'));
    const file = businessLedgerDatabase(location), pointer = readJson(businessLedgerMarker(location),null);
    if (!required && !pointer && !fs.existsSync(file)) continue;
    if (pointer?.version!==1 || !fs.existsSync(file)) throw Error('业务分库或其启用标记缺失');
    verifyDatabase(file,db=>{
      const state = checkedBusinessState(db);
      if (state.id!==pointer.id || state.phase!=='active' || state.partition?.key!==key ||
          state.partition?.migrationId!==layout.migrationId) throw Error('业务分库与系统用户归属不一致');
    });
  }
  let verificationAccounts = 0;
  for (const {account,owner} of tenantAccounts(directory)) {
    const files = resolveTenantVerification(directory,owner,account);
    if (!files) continue;
    for (const file of Object.values(files)) {
      if (typeof file==='string') verifyDatabase(file,db=>verifyTenantVerificationFile(file,db));
    }
    verificationAccounts++;
  }
  return {migrationId:layout.migrationId,verificationAccounts,unchanged:storageDigest(directory)===layout.initialDigest};
}

export function rollbackTenantStorage(directory) {
  directory = fs.realpathSync(directory);
  return offline(directory,()=>{
    const layout = tenantLayout(directory);
    if (!layout) throw Error('系统用户存储尚未启用');
    if (storageDigest(directory)!==layout.initialDigest)
      throw Error('分区已发生写入或清理，不能直接回退到旧共享文件');
    if (sourceDigest(directory)!==layout.sourceDigest)
      throw Error('旧共享文件或账号归属已变化，请先核对后再回退');
    const archive = path.join(directory,'.tenant-storage-before-rollback-'+layout.migrationId);
    fs.mkdirSync(archive,{mode:0o700});
    const marker = tenantStorageMarker(directory);
    const saved = path.join(archive,path.basename(marker));
    fs.renameSync(marker,saved);
    try { fs.renameSync(tenantStorageDirectory(directory),path.join(archive,'system-users')); }
    catch (error) { fs.renameSync(saved,marker); throw error; }
    return {migrationId:layout.migrationId,archive};
  });
}
