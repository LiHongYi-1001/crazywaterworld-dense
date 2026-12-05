import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { atomicJson,readJson,withFileLock } from './json-store.mjs';
import { tenantLayout,tenantDirectory } from './tenant-data.mjs';
import { transferTenantVerification } from './tenant-verification.mjs';
import { moveAccountBusiness } from './business-ledger-tenants.mjs';
import { settingsHistoryFile } from './settings-history.mjs';

function lockedPair(from,to,work) {
  const [first,second]=[from,to].sort();
  return withFileLock(first,()=>first===second ? work() : withFileLock(second,work));
}

function moveSettings(from,to,name,ids) {
  const oldFile=path.join(from,name), newFile=path.join(to,name);
  lockedPair(oldFile,newFile,()=>{
    const old=readJson(oldFile,null);
    if (!old) return;
    function validate(store) {
      if (!Number.isSafeInteger(store.version) || store.version<1 || !store.accounts || typeof store.accounts!=='object' || Array.isArray(store.accounts))
        throw Error('交接配置文件格式无效');
    }
    validate(old);
    const selected=ids.filter(id=>Object.hasOwn(old.accounts,id));
    if (!selected.length) return;
    const next=readJson(newFile,{...old,accounts:{}});validate(next);
    for (const id of selected) {
      let value=old.accounts[id];
      if (name==='automation-settings.json' && old.version>next.version)
        value={...value,settingsVersion:Math.max(old.version,value.settingsVersion ?? 1)};
      if (Object.hasOwn(next.accounts,id) && !isDeepStrictEqual(next.accounts[id],value)) throw Error('接收方已有不同的角色配置');
      next.accounts[id]=value;delete old.accounts[id];
    }
    // 先发布目标再清理原件。中断后同值可重放，其他账号的修改保留。
    atomicJson(newFile,next);atomicJson(oldFile,old);
  });
}

function moveGiftFlags(from,to,plan) {
  const file=path.join(from,'gift-code-auto.json'), destination=path.join(to,'gift-code-auto.json');
  lockedPair(file,destination,()=>{
    const original=readJson(file,[]), flags=new Set(original);
    const added=[];
    for (const id of plan.ids) {
      if (flags.delete(JSON.stringify([plan.source,id])) && plan.target) added.push(JSON.stringify([plan.target,id]));
    }
    if (flags.size===original.length) return;
    if (file===destination) {atomicJson(file,[...new Set([...flags,...added])]);return;}
    const next=new Set(readJson(destination,[]));
    for (const entry of added) next.add(entry);
    if (added.length) atomicJson(destination,[...next]);
    atomicJson(file,[...flags]);
  });
}

function moveHistory(directory,source,target,id) {
  const from=settingsHistoryFile(directory,source,id), to=settingsHistoryFile(directory,target,id);
  if (!fs.existsSync(from)) return;
  lockedPair(from,to,()=>{
    const previous=readJson(from,null);
    if (!previous) return;
    if (!fs.existsSync(to)) {fs.renameSync(from,to);return;}
    if (!isDeepStrictEqual(readJson(to,null),previous)) throw Error('接收方已有不同的角色配置快照');
    fs.unlinkSync(from);
  });
}

export function settleUserGameStorage(directory,plan,rows) {
  if (!plan.ids.length) return;
  const split=Boolean(tenantLayout(directory));
  const from=split ? tenantDirectory(directory,plan.source) : directory;
  const to=split && plan.target ? tenantDirectory(directory,plan.target) : from;
  if (plan.target) {
    if (split) {
      for (const name of ['automation-settings.json','automation-settings.json.saved.json']) moveSettings(from,to,name,plan.ids);
      for (const row of rows) {
        transferTenantVerification(directory,plan.source,plan.target,row.id);
        moveAccountBusiness(from,to,row);
      }
    }
    for (const id of plan.ids) moveHistory(directory,plan.source,plan.target,id);
  }
  moveGiftFlags(from,to,plan);
  // 用量分库以稳定的游戏账号键定位。渠道设备、系统会话和私人礼包库属于系统用户。
}
