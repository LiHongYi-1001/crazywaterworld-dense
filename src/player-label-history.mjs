import { createHash } from 'node:crypto';
import path from 'node:path';
import { dataDirectory } from './automation-settings.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { writeLedgerJson, readLedgerJson, scopedBusinessFile, withLedgerLock } from './business-ledger-store.mjs';

export function updateSelectedPlayerLabels(account,player,settings,data) {
  const world=exactAutomationId(player.worldId),role=exactAutomationId(player.playerId);
  const selected=new Set([
    ...(settings?.treasure?.avoidPlayerIds??[]),...(settings?.treasure?.followPlayerIds??[]),settings?.cityWar?.followPlayerId,
    ...(settings?.chipMine?.attackPlayerIds??[]),...(settings?.chipMine?.chasePlayerIds??[]),
    ...(settings?.chipMine?.protectedPlayerIds??[]),settings?.guildMutualOnce?.memberId,
    ...(settings?.guildMutual?.memberIds??[]),...(settings?.guildMutual?.blockedMemberIds??[]),
  ].filter(id=>exactAutomationId(id)===id));
  data.selectedLabels=[];
  if(!world||!role||!selected.size)return data;
  const key=createHash('sha256').update(JSON.stringify([account,world,role])).digest('hex');
  const file=scopedBusinessFile(path.join(dataDirectory(),'selected-player-labels',key+'.json'),{account});
  return withLedgerLock(file,()=>{
    const previous=readLedgerJson(file,{}), next={}, seen=new Set();
    for(const row of data.members) {
      if(!selected.has(row.id))continue;
      seen.add(row.id);
      const old=previous[row.id], aliases=[...new Set([old?.name,...(old?.aliases??[])])]
        .filter(name=>typeof name==='string'&&name!==row.name).slice(0,6);
      const power=row.power??old?.power??null;
      next[row.id]={name:row.name,aliases,...(typeof power==='string'&&/^\d+$/.test(power)?{power}:{})};
      if(aliases.length)row.aliases=aliases;
    }
    for(const id of selected)if(!seen.has(id)&&previous[id]?.name){
      next[id]=previous[id];
      const {name,aliases,power}=previous[id];
      data.selectedLabels.push({id,name,aliases,power:typeof power==='string'&&/^\d+$/.test(power)?power:null,source:'上次记录'});
    }
    if(JSON.stringify(previous)!==JSON.stringify(next))writeLedgerJson(file,next);
    return data;
  });
}
