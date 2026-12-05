let worldMapAutoRefresh=true;
let worldMapRefreshRequested=false;
let worldMapOwner=null,worldMapData=null,worldMapFrame=null,worldMapSerial=0,worldMapLoading=false,worldMapPainted=null,worldMapSelected=null,worldMapDetailRequest=null;
let worldMapView={x:0,y:0,zoom:1},worldMapDrag=null,worldMapDraggedAt=0,worldMapAllNames=false;
const worldMapPointers=new Map(),worldMapDetailPages=new Map(),worldMapDetailOpen=new Set();
const worldCityActionNames={defence:'防守',attack:'攻击',declare:'宣战',move:'派遣'};
let worldCityContext=null;
const worldCityJobs=new Set();
let worldMapPinch=null;
let worldMapReceivedAt=0,worldMapLastAttempt=0,worldMapRefreshEvery=10,worldMapMovingNodes=[],worldMapJourneyNodes=[],worldMapDrawnPoints=[];
const worldLayerNames={regions:'领地',cities:'城池',cityWar:'城战',fleets:'我的舰队',traffic:'已同步行军',fields:'资源田',treasure:'货轮',pirates:'海盗',radar:'情报',boss:'Boss',chipMine:'硅矿'};
const worldLayerColors={regions:'#69b3a5',cities:'#526f7a',cityWar:'#b5483e',fleets:'#2866cc',traffic:'#8653a0',fields:'#4b91b7',treasure:'#c18a12',pirates:'#bc4747',radar:'#b7672d',boss:'#8653a0',chipMine:'#087787'};
const worldLayers=new Set(['regions','cities','cityWar','fleets','traffic','treasure','radar','boss','chipMine']);
const worldMarkerOrder={chipMine:1,cities:2};
const mapNode=(tag,attrs={})=>{const node=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const[k,v]of Object.entries(attrs))node.setAttribute(k,String(v));return node;};
function resetWorldMap(){
 cancelMapGesture();worldMapDetailPages.clear();worldMapDetailOpen.clear();
 worldMapOwner=null;worldMapData=null;worldMapFrame=null;worldMapPainted=null;worldMapSelected=null;worldMapDetailRequest=null;worldMapSerial++;worldMapLoading=false;
 worldCityContext=null;dismissFeedback('world-city');
 worldMapReceivedAt=0;worldMapLastAttempt=0;worldMapMovingNodes=[];worldMapJourneyNodes=[];worldMapDrawnPoints=[];
 worldMapRefreshRequested=false;
 $('world-map-refresh').disabled=false;for(const id of ['world-map','world-map-fleets','world-map-wars','world-map-treasures','world-map-resources','world-map-layers','world-map-legend','world-map-state-legend','world-map-notes'])clear($(id));
 $('world-map-time').textContent='尚未读取';$('world-map-detail').hidden=true;worldMapView={x:0,y:0,zoom:1};$('world-map-zoom').value='1';
}
const mapNumber=value=>Number.isSafeInteger(value)&&value>=0?fmt(value):'未同步';
const mapElapsed=()=>worldMapReceivedAt?(Date.now()-worldMapReceivedAt)/1000:0;
const mapStale=()=>mapElapsed()>Math.max(30,worldMapRefreshEvery*3);
const mapServerNow=()=>worldMapData?worldMapData.checkedAt+Math.min(mapElapsed(),Math.max(30,worldMapRefreshEvery*3)):Date.now()/1000;
function mapDuration(seconds){if(!Number.isFinite(seconds))return '时间未同步';seconds=Math.max(0,Math.ceil(seconds));const minutes=Math.floor(seconds/60);return minutes?minutes+'分'+seconds%60+'秒':seconds+'秒';}
function mapJourney(journey){if(!journey)return '—';const remaining=Math.max(0,Math.ceil(journey.endAt-mapServerNow()));return journey.from+' → '+journey.to+'（'+(mapStale()?'待同步':remaining?'剩余'+mapDuration(remaining):'到达待同步')+'）';}
function mapTimedText(cls,format){const node=el('span',cls,format());worldMapJourneyNodes.push({node,format});return node;}
function journeyNode(journey){if(!journey)return el('span','world-journey','—');const node=mapTimedText('world-journey',()=>mapJourney(journey));node.title='全程 '+mapDuration(journey.endAt-journey.startAt);return node;}
function fleetStateNode(fleet){
 if(!Number.isSafeInteger(fleet.stateEndAt)||fleet.stateEndAt<=0){
  if(!fleet.dispatchNote)return fleet.state;
  const status=el('div','',fleet.state);status.append(el('div','dim',fleet.dispatchNote));return status;
 }
 const node=mapTimedText('world-fleet-state',()=>{
  const left=fleet.stateEndAt-mapServerNow();
  return fleet.state+' · '+(mapStale()||left<=0?'时间待同步':'剩余 '+mapDuration(left));
 });
 node.title='预计结束 '+new Date(fleet.stateEndAt*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'});
 return node;
}
function locateOwnFleet(fleet){const point=worldMapData?.points.find(p=>p.key==='fleet-'+fleet.id);if(!point)return;const position=mapMotionPosition(point,mapServerNow());worldMapView={x:position.x,y:position.y,zoom:4};$('world-map-zoom').value='4';void showWorldMapTarget(point);}
function mapFacts(panel,entries){const list=el('dl','world-city-facts');for(const [label,value]of entries){list.append(el('dt','',label),el('dd','',value));}panel.append(list);}
function paintWorldFuel(data){
 const box=clear($('world-map-resources')),usage=data.fuelUsage,stock=usage?.stock??data.resources?.find(r=>r.id==='汽油')?.value??null,summary=el('div','world-fuel-summary');
 for(const [label,value]of [['库存',stock],['今日耗油',usage?.confirmed],['待确认',usage?.pending]]){const item=el('span','',label);item.append(el('strong','',mapNumber(value)));summary.append(item);}box.append(summary);
 if(usage?.activities)box.append(table(['活动','今日已确认','待确认'],usage.activities.map(r=>[r.name,mapNumber(r.confirmed),mapNumber(r.pending)])));
 box.append(el('p','dim','仅统计本工具自动任务；万吨用量已含维修，不重复相加。'));
}
function mapViewBox(){
 const box=$('world-map-scroll'),data=worldMapData,ratio=Math.max(.1,box.clientWidth/Math.max(1,box.clientHeight));
 const width=Math.max(data.width,data.height*ratio)/worldMapView.zoom,height=width/ratio;
 worldMapView.x=width>=data.width?data.width/2:Math.max(width/2,Math.min(data.width-width/2,worldMapView.x));
 worldMapView.y=height>=data.height?data.height/2:Math.max(height/2,Math.min(data.height-height/2,worldMapView.y));
 return {x:worldMapView.x-width/2,y:worldMapView.y-height/2,width,height};
}
function applyMapView(){if(!worldMapData)return;const v=mapViewBox();$('world-map').setAttribute('viewBox',[v.x,v.y,v.width,v.height].join(' '));}
function mapZoom(value,anchor){
 if(!worldMapData)return;const before=mapViewBox();worldMapView.zoom=Math.max(1,Math.min(8,value));$('world-map-zoom').value=String(worldMapView.zoom);
 if(anchor){const after=mapViewBox();worldMapView.x=before.x+before.width*anchor.x+(0.5-anchor.x)*after.width;worldMapView.y=before.y+before.height*anchor.y+(0.5-anchor.y)*after.height;}
 drawWorldMap();
}
function mapFullView(){if(!worldMapData)return;cancelMapGesture();worldMapSelected=null;$('world-map-detail').hidden=true;worldMapView={x:worldMapData.width/2,y:worldMapData.height/2,zoom:1};$('world-map-zoom').value='1';drawWorldMap();}
function mapParticipantTable(root,title,headers,rows,key){
 root.append(el('h4','',title+' · '+rows.length+' 条'));
 if(!rows.length){root.append(el('p','dim','本次未返回条目'));return;}
 const content=el('div','world-detail-table'),pager=el('div','bar'),pageSize=20;
 let page=Math.min(worldMapDetailPages.get(key)||1,Math.max(1,Math.ceil(rows.length/pageSize)));
 const paint=()=>{clear(content);clear(pager);content.append(table(headers,rows.slice((page-1)*pageSize,page*pageSize)));if(rows.length<=pageSize)return;const prev=smallButton('上一页'),next=smallButton('下一页');prev.disabled=page===1;next.disabled=page*pageSize>=rows.length;prev.onclick=()=>{page--;worldMapDetailPages.set(key,page);paint();};next.onclick=()=>{page++;worldMapDetailPages.set(key,page);paint();};pager.append(prev,el('span','dim','第 '+page+' / '+Math.ceil(rows.length/pageSize)+' 页'),next);};
 root.append(content,pager);paint();
}
function paintMapParticipants(root,info,point){
 const number=value=>value===null||value===undefined?'未同步':String(value).replace(/\B(?=(\d{3})+(?!\d))/g,','),percent=value=>value===null?'未同步':value+'%';
 for(const note of info.notes??[])root.append(el('p','dim',note));
 if(info.defenders!==null){
  const players=info.defenders.filter(row=>!row.isNpc),npcs=info.defenders.filter(row=>row.isNpc);
  const rows=values=>values.map(row=>[row.name,row.guild,number(row.power)]);
  mapParticipantTable(root,point.layer==='cities'?'玩家驻军':'玩家驻场舰队',['玩家','联盟','战力'],rows(players),point.key+':players');
  if(npcs.length){const details=el('details'),key=point.key+':npc';details.dataset.npc='true';details.open=worldMapDetailOpen.has(key);details.ontoggle=()=>{if(details.isConnected){if(details.open)worldMapDetailOpen.add(key);else worldMapDetailOpen.delete(key);}};details.append(el('summary','','NPC 驻军 · '+npcs.length+' 条'));mapParticipantTable(details,'NPC 队伍',['名称','所属','战力'],rows(npcs),key);root.append(details);}
 }
 if(point.layer==='treasure'&&info.ranking!==null){
  mapParticipantTable(root,'货轮排名',['名次','玩家','联盟','战力','已占领进度','预计进度','领奖次数'],info.ranking.map(row=>[number(row.rank),row.name,row.guild,number(row.power),percent(row.progress),percent(row.estimatedProgress),number(row.rewardTimes)]),point.key+':ranking');
  root.append(el('p','dim','预计进度不是已完成进度；排名及驻场名单以本次同步为准。'));
 }
}
function worldCityHeader(point){
 const heading=el('div','world-city-heading'),buttons=el('div','world-city-actions');
 for(const [action,name] of Object.entries(worldCityActionNames)){
  const button=smallButton(name);
  button.dataset.cityAction=action;button.disabled=true;button.title='正在核对操作条件';
  button.onclick=()=>openWorldCityAction(point.key,action);
  buttons.append(button);
 }
 heading.append(el('strong','',point.name),buttons);
 return heading;
}
function paintWorldCityCommands(panel,point,view){
 worldCityContext={account:current,key:point.key,view};
 const heading=panel.querySelector('.world-city-heading');
 const reasons=el('ul');
 for(const button of heading.querySelectorAll('[data-city-action]')){
  const action=button.dataset.cityAction;
  const reason=view?.commands?.[action]?.reason??'操作条件未同步';
  button.disabled=!!reason||worldCityJobs.has(current);
  button.title=reason;
  if(reason)reasons.append(el('li','',worldCityActionNames[action]+' · '+reason));
 }
 if(reasons.childElementCount){
  const conditions=el('details','world-city-conditions');
  conditions.dataset.cityConditions='';conditions.append(el('summary','','操作条件'),reasons);
  heading.after(conditions);
 }
}
function showWorldCityFeedback(context,text,kind='info'){
 if(context.account!==current||context.key!==worldMapSelected)return;
 showFeedback('world-city',text,kind);
}
function cityWarEndText(endTime){
 return new Date(endTime*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
}
function cityWarAssignmentText(order){
 return '仅'+(order.direction==='attack'?'进攻':'防守')+' '+order.cityName;
}
async function submitWorldCityAction(context,action,fleetIds,petrol){
 const account=context.account;
 if(current!==account||worldMapSelected!==context.key||worldCityJobs.has(account))return;
 const sync=action==='attack'||action==='defence';
 worldCityJobs.add(account);
 for(const button of $('world-map-detail').querySelectorAll('[data-city-action]'))button.disabled=true;
 showWorldCityFeedback(context,sync?'正在保存本场设定…':'正在'+worldCityActionNames[action]+'…');
 try{
  const city=context.view.city;
  const result=await call('/api/world/cities/action?account='+encodeURIComponent(account),{
   method:'POST',body:JSON.stringify({confirm:true,action,cityId:city.id,cityKey:city.key,fleetIds,
    ...(sync?{warStartTime:context.view.commands[action].startTime}:{maxPetrol:petrol})}),
  });
  if(account!==current)return;
  const saved=Number.isSafeInteger(result.settingsRevision);
  if(saved){
   if(!configIsDirty())configEditor.owner=null;
   ++loopVersion;loopSettingsRevision=result.settingsRevision;
  }
  const ends=result.cityWarAssignmentEndTime?' · '+cityWarEndText(result.cityWarAssignmentEndTime)+' 恢复原设置':'';
  showWorldCityFeedback(context,result.label+ends,result.status==='confirmed'?'success':'warning');
 }catch(error){showWorldCityFeedback(context,error.message,'error');}
 finally{
  worldCityJobs.delete(account);
  if(account===current){
   const point=worldMapData?.points.find(row=>row.key===worldMapSelected);
   if(point?.cityInfo)void showWorldMapTarget(point,true);
   worldMapRefreshRequested=true;void refreshWorldMap();
   if(sync)void refreshLoop();
  }
 }
}
function openWorldCityAction(key,action){
 const context=worldCityContext;
 if(!context||context.account!==current||context.key!==key||worldCityJobs.has(current))return;
 const {city,commands,fleets}=context.view??{};
 const command=commands?.[action];
 if(!city||!command||command.reason)return;
 const assignment=action==='attack'||action==='defence';
 const direction=action==='attack'?'进攻':'防守';
 const title=(assignment?'临时'+direction:worldCityActionNames[action])+' '+city.name;
 if(action==='declare'){
  openConfirm(title,[el('p','','宣战后，联盟成员可在城战时段进攻此城。')],()=>submitWorldCityAction(context,action,[],0));
  return;
 }
 const picker=el('fieldset','world-city-fleet-picker');
 picker.append(el('legend','','选择舰队'));
 const total=el('p','dim');
 for(const fleet of assignment?command.fleets:fleets){
  const power=fleet.power==null?'未同步':BigInt(fleet.power).toLocaleString('zh-CN');
  const row=el('label'),check=el('input'),name=el('span','',fleet.name+' · 战力 '+power+(fleet.durability==null?'':' · 耐久 '+mapNumber(fleet.durability)+'/'+mapNumber(fleet.maxDura)));
  check.type='checkbox';check.value=fleet.id;check.disabled=!!fleet.reason;
  if(fleet.reason||fleet.state)name.append(el('span','dim',fleet.reason||fleet.state));
  if(assignment&&fleet.assignment)name.append(el('span','dim','本场 · '+cityWarAssignmentText(fleet.assignment)));
  row.append(check,name);picker.append(row);
 }
 const chosen=()=>[...picker.querySelectorAll('input:checked')].map(input=>input.value);
 const update=()=>{
  const count=chosen().length;
  $('m-ok').disabled=count===0||count>command.maxFleets;
  total.textContent='已选 '+count+' / '+command.maxFleets+' 队'+(assignment?'':' · 汽油 '+mapNumber(count*command.petrolPerFleet))
   +(count>command.maxFleets?' · 请减少所选舰队':'');
 };
 const notes=assignment?[el('p','','指定'+direction+'此城，所选舰队设为仅'+direction+'。'+cityWarEndText(command.endTime)+' 城战结束后恢复。')]:[];
 openConfirm(title,[...notes,picker,total],()=>{const ids=chosen();return submitWorldCityAction(context,action,ids,assignment?0:ids.length*command.petrolPerFleet);},assignment?'保存本场设定':'确认');
 picker.onchange=update;update();
}
async function showWorldMapTarget(point,refresh=false){
 if(!refresh&&Date.now()-worldMapDraggedAt<180)return;
 if(refresh&&worldMapDetailRequest?.owner===current&&worldMapDetailRequest.key===point.key)return;
 const request={owner:current,key:point.key};worldMapDetailRequest=request;
 if(worldMapSelected!==point.key){worldCityContext=null;dismissFeedback('world-city');}
 worldMapSelected=point.key;if(!refresh)drawWorldMap();
 const visible=$('world-map-detail'),keep=refresh&&!visible.hidden,panel=keep?el('div'):clear(visible);
 const active=()=>worldMapDetailRequest===request&&request.owner===current&&worldMapSelected===point.key;
 const finish=()=>{
  if(!keep||!active())return;
  let focus=null;
  for(const selector of ['[data-nearby]','[data-npc]','[data-city-conditions]']){
   const old=visible.querySelector(selector),next=panel.querySelector(selector);if(!old||!next)continue;
   next.open=old.open;
   if(old.querySelector('summary')===document.activeElement)focus=next.querySelector('summary');
  }
  if(visible.innerHTML===panel.innerHTML)return;
  if (visible.contains(document.activeElement) && document.activeElement.dataset.cityAction) {
   focus=panel.querySelector('[data-city-action="'+document.activeElement.dataset.cityAction+'"]:enabled');
  }
  visible.replaceChildren(...panel.childNodes);focus?.focus({preventScroll:true});
 };
 visible.hidden=false;
 try{
 panel.append(point.cityInfo?worldCityHeader(point):el('strong','',point.name));
 if(point.cityInfo){const c=point.cityInfo,entries=[['所属',c.owner],['城战',c.status]];
  if(c.declared.length)entries.push(['本盟路途（已同步）',mapNumber(c.alliedRoad)+' 队']);
  if(c.assemble)entries.push(['集结','本盟集结城市']);
  if(c.declared.length)entries.push(['宣战',c.declared.map(d=>d.attack+' → '+d.defence).join('；')]);
  if(c.declared.length||c.fighters.length||c.attack>0||c.priorityAttack>0)entries.push(['进攻','优先 '+mapNumber(c.priorityAttack)+' + 排队 '+mapNumber(c.attack)]);
  entries.push(['驻防','优先 '+mapNumber(c.priorityDefence)+' + 普通 '+mapNumber(c.defence)]);mapFacts(panel,entries);
  if(c.fighters.length)panel.append(table(['交战位','进攻方','防守方'],c.fighters.map((f,i)=>[String(i+1),f.attack,f.defence])));
  const unit=mapViewBox().width/Math.max(1,$('world-map-scroll').clientWidth),nearby=worldMapData.points.filter(p=>['fleets','traffic'].includes(p.layer)&&Math.hypot(mapMotionPosition(p,mapServerNow()).x-point.x,mapMotionPosition(p,mapServerNow()).y-point.y)<12*unit);
  if(nearby.length){const details=el('details'),buttons=el('div','bar world-nearby-list');details.dataset.nearby='true';details.append(el('summary','','附近舰队 · '+nearby.length));for(const p of nearby){const button=smallButton(p.name);button.onclick=()=>showWorldMapTarget(p);buttons.append(button);}details.append(buttons);panel.append(details);}if(await appendWorldMapTarget(point,panel,active))finish();return;
 }
 if(point.cluster?.length>1){const actions=el('div','bar');for(const fleet of point.cluster)actions.append(smallButton(fleet.name));[...actions.children].forEach((b,i)=>b.onclick=()=>showWorldMapTarget(point.cluster[i]));panel.append(actions);}
 if(point.fleetInfo){const f=point.fleetInfo;const facts=[['状态',f.state],['耐久',mapNumber(f.durability)+'/'+mapNumber(f.maxDura)],['任务',f.task]];if(f.dispatchNote)facts.push(['派遣限制',f.dispatchNote]);mapFacts(panel,facts);if(f.journey)panel.append(journeyNode(f.journey));finish();return;}
 if(point.layer==='traffic'){panel.append(journeyNode(point.motion),el('p','dim',point.motion?'箭头位置按行军时间推算。':'时间未同步，仅显示已知起点。'));finish();return;}
 if(point.layer==='radar'){
  const brief=el('div','world-radar-brief');brief.dataset.radarBrief='';
  mapRadarFacts(brief,point.radarInfo);
  panel.append(brief);
 }else panel.append(el('p','',point.detail));
 if(point.layer==='chipMine'){
  const actions=el('div','bar'),details=smallButton('查看矿位');
  details.onclick=()=>($('chip-mine-grid-'+point.grid)??$('chip-overview-body')).scrollIntoView({block:'start'});
  actions.append(details);
  for(const fleet of worldMapData.points.filter(row=>row.layer==='fleets'&&!row.motion&&row.grid===point.grid)){
   const button=smallButton(fleet.name);button.onclick=()=>showWorldMapTarget(fleet);actions.append(button);
  }
  panel.append(actions);finish();return;
 }
 if(['treasure','radar','pirates'].includes(point.layer)){const link=el('a','','查看参数与独立预览');link.href='#config-group-'+({treasure:'treasure',radar:'radar',pirates:'pirate-hunt'})[point.layer];panel.append(link);}
 if(await appendWorldMapTarget(point,panel,active))finish();
 }finally{if(worldMapDetailRequest===request)worldMapDetailRequest=null;}
}
function mapRadarFacts(brief,info){
 clear(brief);
 const rewards=info?.rewards;
 mapFacts(brief,[['状态',info?.status ?? '状态未同步'],
  [info?.rewardsFromConfig ? '配置奖励' : '奖励',
   rewards ? rewards.map(row=>row.name+' ×'+fmt(row.count)).join('、') || '暂无奖励' : '奖励未同步']]);
}

async function appendWorldMapTarget(point,panel,active){
 const detail=el('div','world-target-detail','正在读取目标详情…');panel.append(detail);
 if(!point.cityInfo)panel.append(el('p','dim','地图只读，不会派遣舰队。'));
 try{
  const info=await call('/api/world/target?layer='+encodeURIComponent(point.layer)+'&key='+encodeURIComponent(point.key));if(!active())return false;clear(detail);
  if(point.cityInfo)paintWorldCityCommands(panel,point,info.cityActions);
  if(point.layer==='radar' && info.radarInfo){
   const title=panel.firstElementChild,brief=panel.querySelector('[data-radar-brief]');
   if(title)title.textContent=info.radarInfo.name;
   if(brief)mapRadarFacts(brief,info.radarInfo);
  }
  if(info.participants)paintMapParticipants(detail,info.participants,point);
  if(info.fuel!==null&&info.fuel!==undefined)detail.append(el('p','','汽油库存 '+fmt(info.fuel)+(info.cost!==null&&info.cost!==undefined?' · 单队费用 '+fmt(info.cost):'')));
  for(const note of info.notes??[])if(note)detail.append(el('p','',note));
  if(info.fleets?.length)detail.append(table(['舰队','当前条件'],info.fleets.map(f=>[f.name||f.buildingId,f.reason||'基础条件符合，仍需核对目标与预算'])));
  for(const action of info.actions??[]){
   const costs=(action.costs??[]).map(c=>(c.name||c.id)+' '+c.num).join('、');
   detail.append(el('p','',[action.label,costs].filter(Boolean).join(' · ')));
  }
  return true;
 }catch(error){
  if(!active())return false;
  detail.textContent='目标详情未同步：'+error.message;
  if(point.cityInfo){paintWorldCityCommands(panel,point,null);return true;}
  return false;
 }
}
const warIconShapes={
 attack:['#a43730','M6 5 17 16 M6 5 V9 M6 5 H10 M5 14 10 19 M8 16 5 20 M18 5 7 16 M18 5 H14 M18 5 V9 M14 19 19 14 M16 16 20 20'],
 defence:['#195b84','M12 4 19 7 V12 C19 16 16 19 12 21 C8 19 5 16 5 12 V7 Z M12 8 V16 M9 13 12 16 15 13'],
 fight:['#a74c16','M13 4 C14 9 19 10 19 15 A7 7 0 0 1 5 15 C4 12 7 9 8 8 C8 12 11 10 13 4 Z M12 13 C15 16 14 18 12 19 C10 18 10 16 12 13 Z'],
 assemble:['#735123','M6 20 V4 M7 5 H19 L16 9 19 13 H7 M4 20 H10'],
};
function warIcon(kind,transform){
 const [color,path]=warIconShapes[kind],icon=mapNode('g',{'data-war-icon':kind,'pointer-events':'none',...(transform?{transform}:{})});
 icon.append(mapNode('rect',{x:1,y:1,width:22,height:22,rx:5,fill:color,stroke:'#fff','stroke-width':1.5}),mapNode('path',{d:path,fill:'none',stroke:'#fff','stroke-width':1.9,'stroke-linecap':'round','stroke-linejoin':'round'}));return icon;
}
function cityWarKinds(point){
 const kinds=point.fighting?['fight']:point.declared?[point.warRole==='defence'?'defence':'attack']:[];
 if(point.assemble)kinds.push('assemble');return kinds;
}
function cityBadge(group,point,x,y,unit,r){
 const kinds=cityWarKinds(point),size=17*unit,gap=3*unit,width=kinds.length*size+Math.max(0,kinds.length-1)*gap,left=x-width/2,top=y-r-size-gap;
 if(point.fighting)group.append(mapNode('circle',{cx:x,cy:y,r:r+3*unit,fill:'none',stroke:'#a74c16','stroke-width':2,'vector-effect':'non-scaling-stroke'}));
 kinds.forEach((kind,index)=>group.append(warIcon(kind,'translate('+(left+index*(size+gap))+' '+top+') scale('+(size/24)+')')));
 return {x:left,y:top,w:width,h:size+gap};
}
function paintMapStateLegend(){const root=clear($('world-map-state-legend'));for(const [label,kind]of [['我盟宣战','attack'],['我盟受攻','defence'],['交战','fight'],['集结','assemble']]){const item=el('span'),svg=mapNode('svg',{viewBox:'0 0 24 24','aria-hidden':'true'});svg.append(warIcon(kind));item.append(svg,el('span','',label));root.append(item);}root.append(el('span','','攻/守数字：优先 + 普通队列'));}
function syncMapRows(root, rows, key, make, same = (a,b)=>a===b) {
 const previous=root.mapRows??new Map(), next=new Map();
 for(const row of rows){
  const id=key(row), old=previous.get(id);
  next.set(id,{row,node:old&&same(old.row,row)?old.node:make(row)});
 }
 for(const [id,old] of previous)if(next.get(id)?.node!==old.node)old.node.remove();
 let cursor=root.firstElementChild;
 for(const {node} of next.values()){
  if(node===cursor)cursor=cursor.nextElementSibling;
  else root.insertBefore(node,cursor);
 }
 root.mapRows=next;
 return next;
}
function drawWorldMap(){
 const data=worldMapData;if(!data||!$('world-map-scroll').clientWidth)return;const svg=$('world-map');
 const topology=JSON.stringify([worldMapOwner,data.worldId,data.scenario,data.width,data.height]);
 if(worldMapPainted!==topology){
  clear(svg);
  svg.append(mapNode('g',{id:'world-map-regions'}),mapNode('g',{id:'world-map-routes'}),mapNode('g',{id:'world-map-markers'}),mapNode('g',{id:'world-map-labels','pointer-events':'none'}));worldMapPainted=topology;
 }
 const v=mapViewBox();applyMapView();const unit=v.width/Math.max(1,$('world-map-scroll').clientWidth);
 worldMapMovingNodes=[];const movingByKey=new Map();
 const regions=$('world-map-regions');regions.style.display=worldLayers.has('regions')?'':'none';
 syncMapRows(regions,data.regions??[],region=>region.cityId,region=>mapNode('path',{d:region.path,fill:region.color,stroke:'#e9f0f2','stroke-width':.6,'vector-effect':'non-scaling-stroke','fill-rule':'evenodd'}),
  (a,b)=>a.path===b.path&&a.color===b.color);
 syncMapRows($('world-map-routes'),data.routes.filter(route=>worldLayers.has(route.layer||'fleets')),route=>route.key,route=>{
  const color=route.color||worldLayerColors[route.layer||'fleets'];
  const line=mapNode('line',{x1:route.start.x,y1:route.start.y,x2:route.end.x,y2:route.end.y,stroke:'color-mix(in srgb, '+color+' 55%, #101c28)','stroke-width':1.8,'stroke-dasharray':'4 3','vector-effect':'non-scaling-stroke'}),tip=mapNode('title');tip.textContent=route.name+(route.target?' → '+route.target:'');line.append(tip);return line;
 });
 const all=[],fleets=new Map();
 for(const p of data.points){if(!worldLayers.has(p.layer)&&!(p.layer==='cities'&&worldLayers.has('cityWar')&&(p.declared||p.fighting||p.assemble)))continue;if(p.layer==='fleets'&&!p.motion){const group=fleets.get(p.grid)??[];group.push(p);fleets.set(p.grid,group);}else all.push(p);}
 for(const cluster of fleets.values())all.push(cluster.length===1?cluster[0]:{...cluster[0],name:cluster.length+'支舰队（同位置）',cluster});
 // 矿区和城池优先显示点位，同格舰队从点位详情进入。
 all.sort((a,b)=>(worldMarkerOrder[a.layer]??0)-(worldMarkerOrder[b.layer]??0));
 worldMapDrawnPoints=all;
 const named=[],occupied=[],time=mapServerNow();
 // viewBox 缩小时，unit 会抵消画面放大。额外的比例让标记在屏幕上随缩放变大。
 const markerUnit=unit*Math.min(1.9,1+(worldMapView.zoom-1)*.14);
 const badgeUnit=unit*Math.min(2.65,1+(worldMapView.zoom-1)*.28);
 const shapes=all.map(point=>{
  const layer=point.layer,{x,y}=mapMotionPosition(point,time),r=(layer==='cities'?(point.capital||point.cityType===5?7:4):layer==='fleets'?7:layer==='fields'?2.7:layer==='treasure'?({1:7,2:10,3:14})[point.size]||7:5)*markerUnit;
  return {point,layer,x,y,r,unit,badgeUnit,selected:point.key===worldMapSelected,
   badge:layer==='cities'&&worldLayers.has('cityWar')&&(point.declared||point.fighting||point.assemble)};
 });
 const markers=syncMapRows($('world-map-markers'),shapes,row=>row.point.key,({point,layer,x,y,r,selected,badge})=>{
  const group=mapNode('g',{role:'button',tabindex:0,'aria-label':worldLayerNames[layer]+'：'+point.name+'，查看详情'}),title=mapNode('title');title.textContent=point.name+' · '+(point.motion?mapJourney(point.motion):point.detail);group.append(title);
  let shape,fill=point.routeColor||worldLayerColors[layer];
  if(point.motion){const m=point.motion,a=Math.atan2(m.end.y-m.start.y,m.end.x-m.start.x),vertices=[[r,0],[-r*.75,-r*.6],[-r*.25,0],[-r*.75,r*.6]].map(([dx,dy])=>[x+dx*Math.cos(a)-dy*Math.sin(a),y+dx*Math.sin(a)+dy*Math.cos(a)]);shape=mapNode('polygon',{points:vertices.map(p=>p.join(',')).join(' ')});}
  else if(layer==='cities'){
   fill='#f5fafb';
   if(point.capital||point.cityType===5){const star=Array.from({length:10},(_,i)=>{const a=-Math.PI/2+i*Math.PI/5,d=i%2?r*.45:r;return[x+Math.cos(a)*d,y+Math.sin(a)*d].join(',');});shape=mapNode('polygon',{points:star.join(' ')});}
   else if(point.cityType===1)shape=mapNode('rect',{x:x-r*.8,y:y-r*.8,width:r*1.6,height:r*1.6});
   else if(point.cityType>=3)shape=mapNode('polygon',{points:[[x,y-r],[x+r,y],[x,y+r],[x-r,y]].map(p=>p.join(',')).join(' ')});
   else shape=mapNode('circle',{cx:x,cy:y,r});
  }else if(layer==='fleets')shape=mapNode('circle',{cx:x,cy:y,r});
  else if(layer==='treasure'){shape=mapNode('path',{d:'M-10 1 H10 L6 6 H-6 Z M-7 0 V-4 H-1 V0 M0 0 V-4 H5 V0 M5 -4 V-7 H8 V0',transform:'translate('+x+' '+y+') scale('+(r/10)+')','stroke-linejoin':'round','data-ship-size':point.size||1});}
  else if(layer==='boss')shape=mapNode('polygon',{points:[[x,y-r],[x+r,y],[x,y+r],[x-r,y]].map(p=>p.join(',')).join(' ')});
  else if(layer==='chipMine')shape=mapNode('polygon',{points:[[x,y-r],[x+r*.78,y-r*.45],[x+r*.78,y+r*.45],[x,y+r],[x-r*.78,y+r*.45],[x-r*.78,y-r*.45]].map(p=>p.join(',')).join(' ')});
  else if(layer==='fields'||layer==='radar')shape=mapNode('rect',{x:x-r,y:y-r,width:r*2,height:r*2});
  else shape=mapNode('circle',{cx:x,cy:y,r});
  for(const[k,value]of Object.entries({fill,stroke:layer==='cities'?'#5e7884':'#f6fcfe','stroke-width':1.25,'vector-effect':'non-scaling-stroke',class:'map-symbol'}))shape.setAttribute(k,value);group.append(shape);
  if(badge)group.badgeBounds=cityBadge(group,point,x,y,badgeUnit,r);
  if(layer==='fleets'&&!point.motion){const count=mapNode('text',{x,y:y+3*unit,'text-anchor':'middle','font-size':9*unit,class:'map-fleet-count'});count.textContent=point.cluster?String(point.cluster.length):point.name.match(/\d+/)?.[0]||'舟';group.append(count);}
  if(selected)group.append(mapNode('circle',{cx:x,cy:y,r:r+4*unit,fill:'none',stroke:'#1166a7','stroke-width':2,'vector-effect':'non-scaling-stroke'}));
  group.append(mapNode('circle',{cx:x,cy:y,r:Math.max(r,8*unit),fill:'transparent',stroke:'none'}));
  group.onclick=()=>showWorldMapTarget(point);group.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();showWorldMapTarget(point);}};
  if(point.motion)group.setAttribute('data-motion-key',point.key);
  return group;
 },(a,b)=>(a.point===b.point||a.point.cluster&&b.point.cluster&&a.point.cluster.length===b.point.cluster.length&&a.point.cluster.every((p,i)=>p===b.point.cluster[i]))
  &&a.x===b.x&&a.y===b.y&&a.r===b.r&&a.unit===b.unit&&a.badgeUnit===b.badgeUnit&&a.selected===b.selected&&a.badge===b.badge);
 for(const {row:{point,layer,x,y,r,selected},node} of markers.values()){
  if(node.badgeBounds)occupied.push(node.badgeBounds);
  if(point.motion){const moving={point,node,title:node.firstElementChild,x,y,labels:[]};worldMapMovingNodes.push(moving);movingByKey.set(point.key,moving);}
  if(selected||layer==='fleets'||layer==='boss'||layer==='chipMine'||layer==='traffic'&&worldMapView.zoom>=2.5||layer==='cities'&&(point.capital||point.cityType===5||worldMapAllNames||worldMapView.zoom>=2.5||worldLayers.has('cityWar')&&(point.declared||point.assemble)))named.push({...point,x,y,r,priority:selected?0:layer==='fleets'?1:point.capital?2:3});
 }
 const placed=[];
 for(const p of named.sort((a,b)=>a.priority-b.priority)){
  if(p.x<v.x||p.y<v.y||p.x>v.x+v.width||p.y>v.y+v.height)continue;
  const text=p.layer==='fleets'?(p.cluster?'舰队×'+p.cluster.length:p.name.replace('远征舰队 ','舰队').replace(' 队','')):p.name;
  const q=p.cityInfo,queue=q&&worldLayers.has('cityWar')&&worldMapView.zoom>=2.5&&(p.declared||p.fighting||p.key===worldMapSelected)?'攻'+(q.priorityAttack??'?')+'+'+(q.attack??'?')+' 守'+(q.priorityDefence??'?')+'+'+(q.defence??'?'):'';
  const width=t=>[...t].reduce((n,c)=>n+(c.charCodeAt(0)>255?1:.6),0);
  const w=Math.max(width(text)*11+6,width(queue)*10+6)*unit,h=(queue?29:16)*unit;
  const above=[p.x-w/2,p.y-p.r-h-3*unit],below=[p.x-w/2,p.y+p.r+3*unit];
  const choices=[...(p.declared||p.fighting||p.assemble?[below,above]:[above,below]),[p.x+p.r+4*unit,p.y-h/2],[p.x-p.r-w-4*unit,p.y-h/2]];
  const box=choices.map(([x,y])=>({x,y,w,h})).find(b=>b.x>=v.x&&b.y>=v.y&&b.x+w<=v.x+v.width&&b.y+h<=v.y+v.height&&!occupied.some(a=>b.x<a.x+a.w&&b.x+b.w>a.x&&b.y<a.y+a.h&&b.y+b.h>a.y));if(!box)continue;occupied.push(box);
  placed.push({key:p.key,box,text,queue,unit,bold:p.capital||p.layer==='fleets'});
 }
 const labels=syncMapRows($('world-map-labels'),placed,row=>row.key,({box,text,queue,bold})=>{
  const group=mapNode('g');
  const background=mapNode('rect',{x:box.x,y:box.y,width:box.w,height:box.h,rx:2*unit,fill:'#f4fafc','fill-opacity':.9});
  const label=mapNode('text',{x:box.x+3*unit,y:box.y+11.5*unit,'font-size':11*unit,'font-weight':bold?600:400});label.textContent=text;
  group.append(background,label);
  if(queue){const counts=mapNode('text',{x:box.x+3*unit,y:box.y+24*unit,'font-size':10*unit,fill:'#9b4138'});counts.textContent=queue;group.append(counts);}
  return group;
 },(a,b)=>JSON.stringify(a)===JSON.stringify(b));
 for(const [key,{node}] of labels)movingByKey.get(key)?.labels.push(node);
}
function paintMapFleets(fleets) {
 const host=$('world-map-fleets'), headers=['舰队','耐久','状态','征程'];
 let body=host.querySelector('tbody');
 if(!body){host.append(table(headers,[]));body=host.querySelector('tbody');}
 syncMapRows(body,fleets,f=>f.id,f=>{
  const name=f.name.replace('远征舰队 ','舰队').replace(' 队',''),button=el('button','inline-link',name);
  button.type='button';button.setAttribute('aria-label','定位'+name);button.onclick=()=>locateOwnFleet(f);
  const number=value=>Number.isSafeInteger(value)?String(value):'未同步';
  const journey=el('div','world-map-fleet-journey');journey.append(el('span','',f.journey?f.journey.from+' → '+f.journey.to:f.location||'—'));
  if(f.journey||f.arriveAt||f.state.includes('维修')){
   const price=component('ui-speed-up-icon');
   price.title='手动加速';
   price.setAttribute('aria-label',name+'手动加速');
   price.onclick=async()=>{
    const account=current;price.disabled=true;
    try{
     const path='/api/world/fleet-speed';
     const {quotes,notes,diamondQuota}=await call(path+'/preview?buildingId='+encodeURIComponent(f.id));
     if(account!==current||$('tab-overview').classList.contains('hidden')||$('modal').open)return;
     const quote=quotes[0];
     openConfirm(name+' · '+(quote?.label||'手动加速'),[
      ...(quote?[el('p','', (quote.uncertain?'最多 ':'')+fmt(quote.cost)+' 钻石')]:[]),
      el('p','dim','今日钻石用量 '+fmt(diamondQuota.used)+' / '+fmt(diamondQuota.limit)),
      ...notes.map(text=>el('p','dim',text)),
     ],quote?async()=>{
      if(account!==current||snapshot.paused||disconnected.has(account))throw Error('账号已变化，请重新查看报价');
      price.disabled=true;
      try{
       const result=await call(path,{method:'POST',body:JSON.stringify({buildingId:f.id,quoteKey:quote.quoteKey,maxCost:quote.cost,confirm:true})});
       if(!result.ok && result.operation?.status!=='pending')throw Error(result.reason);
      }finally{
       price.disabled=false;
       if(account===current)void refreshWorldMap();
      }
     }:null,'确认加速');
    }catch(error){if(account===current)reportError(error);}
    finally{price.disabled=false;}
   };
   journey.append(price);
  }
  return table(headers,[[button,number(f.durability)+'/'+number(f.maxDura),fleetStateNode(f),journey]]).querySelector('tbody tr');
 });
}
async function refreshWorldMap({force=false,queryApi=call}={}){
 if(!current||snapshot.paused||disconnected.has(current)||worldMapLoading)return;const account=current,serial=++worldMapSerial;worldMapLoading=true;worldMapLastAttempt=Date.now();$('world-map-refresh').disabled=true;$('world-map-time').textContent='正在同步…';
 worldMapRefreshRequested=false;
 try{
  const path='/api/world/overview?delta=1'+(force?'&refresh=1':''), previous=worldMapData;
  const base=worldMapOwner===account?worldMapFrame:null;
  let reply=await queryApi(path+(base?.revision?'&since='+encodeURIComponent(base.revision):''));
  if(current!==account||serial!==worldMapSerial)return;
  let frame=mergeLiveView(base,reply);
  if(!frame&&(reply.patch||reply.unchanged)){
   reply=await queryApi(path);if(current!==account||serial!==worldMapSerial)return;
   frame=mergeLiveView(null,reply);
  }
  const data=frame?.state??reply;
  const fresh=worldMapOwner!==account||previous?.worldId!==data.worldId||previous?.scenario!==data.scenario;
  if(fresh||previous?.checkedAt!==data.checkedAt||!worldMapReceivedAt) worldMapReceivedAt=Date.now();
  worldMapOwner=account;worldMapFrame=frame;worldMapData=data;
  if(fresh){worldMapView={x:data.width/2,y:data.height/2,zoom:1};$('world-map-zoom').value='1';worldMapSelected=null;worldCityContext=null;$('world-map-detail').hidden=true;}
  $('world-map-time').textContent='更新 '+new Date(data.checkedAt*1000).toLocaleTimeString('zh-CN');
  if(fresh||previous.fuelUsage!==data.fuelUsage||previous.resources!==data.resources)paintWorldFuel(data);
  const number=value=>Number.isSafeInteger(value)?String(value):'未同步';
  if(fresh||previous.fleets!==data.fleets)paintMapFleets(data.fleets);
  if(fresh||previous.cityWars!==data.cityWars||previous.layers.cityWar!==data.layers.cityWar){
   const wars=clear($('world-map-wars'));wars.append(el('strong','','城战'));
   if(data.cityWars?.length)wars.append(table(['城市 / 状态','宣战','进攻队列','防守队列','交战 / 行军','本盟路途'],data.cityWars.map(w=>[w.name+' · '+w.status,w.declared.map(d=>d.attack+' → '+d.defence).join('；')||'未同步',number(w.attack)+' + 优先'+number(w.priorityAttack),number(w.defence)+' + 优先'+number(w.priorityDefence),number(w.battles)+' 点 / '+number(w.inbound)+' 队',number(w.alliedRoad)+' 队'])));
   else wars.append(el('p','dim',data.layers.cityWar==='未同步'?'宣战状态未同步':'当前没有已同步的宣战或交战城市'));
  }
  if(fresh||previous.treasures!==data.treasures||previous.layers.treasure!==data.layers.treasure){
   const treasures=clear($('world-map-treasures'));treasures.append(el('strong','','货轮'));
   if(data.treasures?.length)treasures.append(table(['货轮','归属 / 进度','守军 / 已出发','正在交战'],data.treasures.map(t=>[t.name,t.owner+' · '+number(t.progress)+'%',number(t.defenders)+' / '+number(t.inbound)+' 队',t.fighters.join(' / ')||'—'])));
   else treasures.append(el('p','dim',data.layers.treasure==='未同步'?'货轮状态未同步':'当前没有已同步的货轮'));
  }
  const layers=$('world-map-layers');
  const layerKey=JSON.stringify([worldMapOwner,data.layers,[...worldLayers],worldMapAllNames]);
  if(layers.layerKey!==layerKey||!layers.childElementCount){
  layers.layerKey=layerKey;clear(layers);
  for(const [key,name]of Object.entries(worldLayerNames)){
   const label=el('label'),check=el('input'),swatch=el('i','map-swatch');swatch.style.background=worldLayerColors[key];check.type='checkbox';check.checked=worldLayers.has(key);check.setAttribute('aria-label',name+'图层');label.title=key==='regions'?'真实城池区域与已同步归属':data.layers[key]||'未同步';check.onchange=()=>{if(check.checked)worldLayers.add(key);else worldLayers.delete(key);drawWorldMap();};label.append(check,swatch,el('span','',name+(data.layers[key]==='未同步'?'（未同步）':'')));layers.append(label);
  }
  const label=el('label'),names=el('input');names.type='checkbox';names.checked=worldMapAllNames;names.setAttribute('aria-label','全部城名');names.onchange=()=>{worldMapAllNames=names.checked;drawWorldMap();};label.append(names,el('span','','全部城名'));layers.append(label);
  }
  if(fresh||previous.owners!==data.owners||previous.regions!==data.regions){
   const legend=clear($('world-map-legend'));for(const owner of [{name:'未占领',color:'#c4d7df'},...((data.regions??[]).some(r=>r.owner===null)?[{name:'归属未同步',color:'#e1e7e8'}]:[]),...(data.owners??[])]){const item=el('span'),color=el('i','map-swatch');color.style.background=owner.color;if(owner.defaultName)item.title='当前按游戏主城默认名显示';item.append(color,el('span','',owner.name));legend.append(item);}
  }
  if(!$('world-map-state-legend').childElementCount)paintMapStateLegend();
  if(fresh||previous.notes!==data.notes)$('world-map-notes').textContent=data.notes.join(' ');
  if(fresh||previous.points!==data.points||previous.routes!==data.routes||previous.regions!==data.regions)drawWorldMap();
  if(worldMapSelected){const selected=worldMapDrawnPoints.find(p=>p.key===worldMapSelected)||data.points.find(p=>p.key===worldMapSelected);if(selected)void showWorldMapTarget(selected,true);else{$('world-map-detail').hidden=true;worldMapSelected=null;}}
 }catch(error){if(current===account&&serial===worldMapSerial)$('world-map-time').textContent='未同步：'+error.message;}
 finally{if(serial===worldMapSerial){worldMapLoading=false;worldMapLastAttempt=Date.now();$('world-map-refresh').disabled=false;}}
}
function maybeRefreshWorldMap(){
 if(!worldMapAutoRefresh||document.hidden||$('tab-overview').classList.contains('hidden'))return;
 if(!current||snapshot.paused||disconnected.has(current)){if(worldMapData)resetWorldMap();return;}
 if(worldMapOwner&&worldMapOwner!==current)resetWorldMap();
 if(!worldMapLoading&&(worldMapRefreshRequested||Date.now()-worldMapLastAttempt>=worldMapRefreshEvery*1000))void refreshWorldMap();
}
function updateWorldMapMotion(){
 if(!worldMapData||document.hidden||$('tab-overview').classList.contains('hidden'))return;
 if(!worldMapDrag&&!mapStale())for(const record of worldMapMovingNodes){
  const p=mapMotionPosition(record.point,mapServerNow()),transform='translate('+(p.x-record.x)+' '+(p.y-record.y)+')';record.node.setAttribute('transform',transform);for(const label of record.labels)label.setAttribute('transform',transform);record.title.textContent=record.point.name+' · '+mapJourney(record.point.motion);
 }
 worldMapJourneyNodes=worldMapJourneyNodes.filter(r=>r.node.isConnected);for(const r of worldMapJourneyNodes){const text=r.format();if(r.node.textContent!==text)r.node.textContent=text;}
}
setInterval(maybeRefreshWorldMap,1000);setInterval(updateWorldMapMotion,250);
$('world-map-refresh-seconds').onchange=()=>{const input=$('world-map-refresh-seconds'),value=Number(input.value);if(!Number.isInteger(value)||value<5||value>300){input.setCustomValidity('请填写5到300之间的整数');input.reportValidity();return;}input.setCustomValidity('');worldMapRefreshEvery=value;worldMapLastAttempt=0;maybeRefreshWorldMap();};
$('world-map-auto-refresh').onclick=()=>{worldMapAutoRefresh=!worldMapAutoRefresh;const button=$('world-map-auto-refresh');button.setAttribute('aria-pressed',String(worldMapAutoRefresh));button.textContent='自动刷新：'+(worldMapAutoRefresh?'开':'关');if(worldMapAutoRefresh){worldMapLastAttempt=0;maybeRefreshWorldMap();}};
$('world-map-refresh').onclick=()=>void refreshWorldMap({force:true,queryApi:manualRefreshCall});$('world-map-reset').onclick=mapFullView;
$('world-map-zoom').oninput=()=>mapZoom(Number($('world-map-zoom').value));
for (const button of document.querySelectorAll('.world-map-disclosures button[aria-controls]')) {
 const panel = $(button.getAttribute('aria-controls'));
 button.onclick = () => {
  panel.hidden = !panel.hidden;
  button.setAttribute('aria-expanded', String(!panel.hidden));
 };
}
function beginMapDrag(id,point,moved=false){worldMapDrag={id,x:point.x,y:point.y,cx:worldMapView.x,cy:worldMapView.y,view:mapViewBox(),moved};}
function beginMapPinch(){
 const entries=[...worldMapPointers].slice(0,2);if(entries.length<2)return;
 const a=entries[0][1],b=entries[1][1],rect=$('world-map').getBoundingClientRect(),view=mapViewBox();
 const x=((a.x+b.x)/2-rect.left)/rect.width,y=((a.y+b.y)/2-rect.top)/rect.height;
 worldMapPinch={ids:entries.map(row=>row[0]),distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)),zoom:worldMapView.zoom,view,anchor:{x:view.x+x*view.width,y:view.y+y*view.height}};
 worldMapDrag=null;worldMapDraggedAt=Date.now();$('world-map').classList.add('is-dragging');
 for(const[id]of entries)$('world-map').setPointerCapture(id);
}
function cancelMapGesture(){
 const ids=[...worldMapPointers.keys()];worldMapPointers.clear();worldMapPinch=null;worldMapDrag=null;
 if(ids.length)worldMapDraggedAt=Date.now();$('world-map').classList.remove('is-dragging');
 for(const id of ids)if($('world-map').hasPointerCapture(id))$('world-map').releasePointerCapture(id);
}
$('world-map').addEventListener('pointerdown',e=>{
 if(!worldMapData||e.pointerType!=='touch'&&e.button!==0)return;
 worldMapPointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
 if(worldMapPointers.size===1)beginMapDrag(e.pointerId,worldMapPointers.get(e.pointerId));
 else if(!worldMapPinch){e.preventDefault();beginMapPinch();}
});
$('world-map').addEventListener('pointermove',e=>{
 if(!worldMapData||!worldMapPointers.has(e.pointerId))return;
 worldMapPointers.set(e.pointerId,{x:e.clientX,y:e.clientY});const rect=$('world-map').getBoundingClientRect();
 if(worldMapPinch){
  e.preventDefault();const pinch=worldMapPinch,[a,b]=pinch.ids.map(id=>worldMapPointers.get(id));if(!a||!b)return;
  const zoom=Math.max(1,Math.min(8,pinch.zoom*Math.hypot(a.x-b.x,a.y-b.y)/pinch.distance));
  const width=pinch.view.width*pinch.zoom/zoom,height=pinch.view.height*pinch.zoom/zoom;
  worldMapView.zoom=zoom;worldMapView.x=pinch.anchor.x+(0.5-((a.x+b.x)/2-rect.left)/rect.width)*width;
  worldMapView.y=pinch.anchor.y+(0.5-((a.y+b.y)/2-rect.top)/rect.height)*height;
  $('world-map-zoom').value=String(zoom);worldMapDraggedAt=Date.now();applyMapView();return;
 }
 const d=worldMapDrag;if(!d||d.id!==e.pointerId)return;const dx=e.clientX-d.x,dy=e.clientY-d.y;
 if(!d.moved&&Math.hypot(dx,dy)<4)return;
 d.moved=true;$('world-map').setPointerCapture(e.pointerId);$('world-map').classList.add('is-dragging');
 worldMapView.x=d.cx-dx*d.view.width/rect.width;worldMapView.y=d.cy-dy*d.view.height/rect.height;applyMapView();
});
const endMapDrag=e=>{
 if(!worldMapPointers.has(e.pointerId))return;
 const moved=!!worldMapPinch||!!worldMapDrag?.moved;worldMapPointers.delete(e.pointerId);worldMapPinch=null;worldMapDrag=null;
 if($('world-map').hasPointerCapture(e.pointerId))$('world-map').releasePointerCapture(e.pointerId);
 if(moved)worldMapDraggedAt=Date.now();
 if(worldMapPointers.size>=2)beginMapPinch();
 else if(worldMapPointers.size===1){const[id,point]=[...worldMapPointers][0];beginMapDrag(id,point,moved);}
 else $('world-map').classList.remove('is-dragging');
 if(moved)drawWorldMap();
};
$('world-map').addEventListener('pointerup',endMapDrag);
$('world-map').addEventListener('pointercancel',()=>{cancelMapGesture();if(worldMapData)drawWorldMap();});
$('world-map').addEventListener('lostpointercapture',e=>{if(e.target===$('world-map')&&worldMapPointers.has(e.pointerId)&&!$('world-map').hasPointerCapture(e.pointerId)){cancelMapGesture();if(worldMapData)drawWorldMap();}});
window.addEventListener('blur',cancelMapGesture);
$('world-map').addEventListener('wheel',e=>{if(!e.ctrlKey||!worldMapData)return;e.preventDefault();const rect=$('world-map').getBoundingClientRect();mapZoom(worldMapView.zoom*(e.deltaY<0?1.15:1/1.15),{x:(e.clientX-rect.left)/rect.width,y:(e.clientY-rect.top)/rect.height});},{passive:false});
new ResizeObserver(()=>{if(worldMapData)drawWorldMap();}).observe($('world-map-scroll'));
