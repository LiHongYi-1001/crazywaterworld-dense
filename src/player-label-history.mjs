import { createHash } from 'node:crypto';
import path from 'node:path';
import { dataDirectory } from './automation-settings.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { atomicJson,readJson,withFileLock } from './json-store.mjs';

export function updateSelectedPlayerLabels(account,player,settings,data) {
  const world=exactAutomationId(player.worldId),role=exactAutomationId(player.playerId);
  const selected=new Set([
    ...(settings?.treasure?.avoidPlayerIds??[]),...(settings?.treasure?.followPlayerIds??[]),
    ...(settings?.chipMine?.attackPlayerIds??[]),...(settings?.chipMine?.chasePlayerIds??[]),
    ...(settings?.chipMine?.protectedPlayerIds??[]),
  ].filter(id=>exactAutomationId(id)===id));
  if(!world||!role||!selected.size)return data;
  const key=createHash('sha256').update(JSON.stringify([account,world,role])).digest('hex');
  const file=path.join(dataDirectory(),'selected-player-labels',key+'.json');
  return withFileLock(file,()=>{
    const previous=readJson(file,{}), next={}, seen=new Set();
    for(const row of data.members) {
      if(!selected.has(row.id))continue;
      seen.add(row.id);
      const old=previous[row.id], aliases=[...new Set([old?.name,...(old?.aliases??[])])]
        .filter(name=>typeof name==='string'&&name!==row.name).slice(0,6);
      next[row.id]={name:row.name,aliases};
      if(aliases.length)row.aliases=aliases;
    }
    for(const id of selected)if(!seen.has(id)&&previous[id]?.name){
      next[id]=previous[id];
      if(data.rankPage<=1)data.members.push({id,name:previous[id].name,aliases:previous[id].aliases,source:'上次记录'});
    }
    if(JSON.stringify(previous)!==JSON.stringify(next))atomicJson(file,next);
    return data;
  });
}
