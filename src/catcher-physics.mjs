import {table,natural,positive,digest} from './activity-actions.mjs';
export const CATCHER_MODEL_VERSION='national-day-v76-physics-1';
// 当前原始FGUI包：NationalDayMinerPop(720×1280)，根钩组件(335,135)，pivot(.5,.5,false)，内容区(4,2)。
export const CATCHER_GEOMETRY={width:720,height:1280,pivotX:385,pivotY:185,localHookX:0,hookOffset:50,contentX:4,contentY:2,minLine:50,angle:60};
const clone=v=>JSON.parse(JSON.stringify(v)),dt=1/60,rad=Math.PI/180;
function rng(seed){let value=seed>>>0;return()=>{value=(value+0x6D2B79F5)>>>0;let t=value;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296;};}
export function catcherModelConfig(config,stage){
 const row=table(config,'MinigameMinerStageCfg').find(r=>r.stage===stage),args=table(config,'MinigameMinerArgsCfg'),value=name=>args.find(r=>r.param===name)?.value;
 const params={duration:value('矿工单局时长'),swingSpeed:value('矿工钩子转速'),outSpeed:value('矿工出钩速度'),backSpeed:value('矿工回钩速度'),radius:value('矿工钩子半径'),sharkStay:value('鲨鱼受击时长')};
 if(!row||!positive(row.rewardCount)||row.rewardCount>20||!Array.isArray(row.items)||Object.values(params).some(n=>!Number.isFinite(n)||n<=0)||params.duration>180)throw Error('捞月物理参数或关卡配置未完整确认');
 const items=[];for(const text of row.items){const parts=String(text).split(',').map(Number),cfg=table(config,'MinigameMinerItemsCfg').find(r=>r.id===parts[0]);if(parts.length!==2||!positive(parts[0])||!natural(parts[1])||parts[1]>50||!cfg||!natural(cfg.hp)||!natural(cfg.speed)||!Number.isFinite(cfg.angle)||(!Number.isFinite(cfg.stayTime)||cfg.stayTime<0)||(!Number.isFinite(cfg.accelerateTime)||cfg.accelerateTime<0)||!positive(cfg.recycleSpeed)||!positive(cfg.radius)||!['','水上','水中','水下','水底'].includes(cfg.pos)||cfg.hp>0&&!positive(cfg.accelerateTime))throw Error('捞月对象、数量或运动参数未确认');for(let i=0;i<parts[1];i++)items.push(clone(cfg));}
 if(items.length>100||!items.some(r=>r.id>=2000||r.hp>0))throw Error('捞月关卡目标对象未确认');return{stage,params,items,rewardCount:row.rewardCount};
}
export function createCatcherScene(config,stage,rewards,seed){
 const spec=catcherModelConfig(config,stage);if(!Array.isArray(rewards)||rewards.length>spec.rewardCount||new Set(rewards.map(r=>r.id)).size!==rewards.length||rewards.some(r=>!positive(r.id)||!r.asset||typeof r.asset.id!=='string'||!positive(Number(r.asset.num))))throw Error('捞月开局奖励条目未完整返回');
 if(!natural(seed)||seed>0xffffffff)throw Error('捞月场景种子无效');const random=rng(seed),objects=[],mask=[0,0,0,0,0],geometry=clone(CATCHER_GEOMETRY);
 const add=(cfg,reward=null)=>{
  const depth=({'水上':[1,0,220],'水中':[2,220,220],'水下':[3,440,200],'水底':[4,700,100]})[cfg.pos]??[0,0,750];let x,y,overlap=true,tries=0;
  do{if(!depth[0]){overlap=false;x=520*random()+100;y=random()*depth[2]+depth[1]+400;for(const old of objects)if(Math.hypot(x-old.x,y-old.y)<old.radius+cfg.radius){overlap=true;break;}}
   else{const col=Math.floor(5*random()),row=Math.floor(5*random());overlap=!!(mask[depth[0]]>>col&1||mask[depth[0]]>>(row+5)&1);if(!overlap)mask[depth[0]]|=1<<col|1<<(row+5);x=520*col/5+520*random()/5+100;y=row*depth[2]/5+random()*depth[2]/5+depth[1]+400;}tries++;}while(overlap&&tries<100);
  const object={serial:objects.length,id:cfg.id,kind:cfg.hp>0?'shark':reward?'award':cfg.id>=2000?'star':'barrier',awardId:reward?.id??0,x,y,centerX:360,centerY:y,range:310,speed:10*cfg.speed,moveAngle:cfg.speed*(random()>.5?1:-1),distance:360-x,direction:random()>.5?1:-1,trajectory:cfg.speed===0?'static':cfg.angle===0?'horizontal':'slant',radius:cfg.radius,recycleSpeed:cfg.recycleSpeed,hp:cfg.hp,initialHp:cfg.hp,stayTime:cfg.stayTime,accelerateTime:cfg.accelerateTime,sharkAngle:cfg.angle,moveDir:1,sprintElapsed:0,stayElapsed:0,stunRemain:0,dyingRemain:0,isStaying:false,isDying:false,isDead:false,isGrabbed:false,removed:false};
  objects.push(object);moveObject(object,0,null);
 };
 for(const cfg of spec.items)add(cfg);for(const reward of rewards)add({id:1,hp:0,speed:0,angle:0,stayTime:0,accelerateTime:0,pos:'',recycleSpeed:10,radius:30},reward);
 return{version:CATCHER_MODEL_VERSION,seed,stage,params:spec.params,geometry,objects,rewardIds:rewards.map(r=>r.id),configHash:digest(spec)};
}
export function startCatcherModel(scene){if(scene.version!==CATCHER_MODEL_VERSION)throw Error('捞月回放模型版本不兼容');return{scene:clone(scene),frame:0,elapsed:0,swingTime:0,angle:0,line:scene.geometry.minLine,hookState:'idle',grabbed:null,ended:false,endedReason:null,hookedObjectIds:[],hookedRewardIds:[],stars:0,events:[],fireFrames:[],lastContact:null};}
export function catcherHookPoint(model){const g=model.scene.geometry,length=model.line+g.hookOffset,angle=model.angle*rad;return{x:g.pivotX-length*Math.sin(angle),y:g.pivotY+length*Math.cos(angle)};}
function event(model,type,data={}){model.events.push({frame:model.frame,type,...data});}
function moveObject(o,delta,model){
 if(o.removed||o.isGrabbed)return;
 if(o.kind==='shark'){
  if(o.isDead)return;if(o.isDying){o.dyingRemain-=delta;if(o.dyingRemain<=0){o.dyingRemain=0;o.isDying=false;o.isDead=true;if(model){o.isGrabbed=true;model.grabbed=o.serial;model.hookState='grab';event(model,'shark-dead',{serial:o.serial,id:o.id});}}return;}
  if(o.stunRemain>0){o.stunRemain=Math.max(0,o.stunRemain-delta);return;}
  if(o.isStaying){o.stayElapsed+=delta;if(o.stayElapsed>=o.stayTime){o.isStaying=false;o.sprintElapsed=0;}return;}
  o.sprintElapsed+=delta;const s=Math.min(o.sprintElapsed/o.accelerateTime,1),offset=o.moveDir*o.range*(2*s*s-1),angle=o.sharkAngle*rad;o.x=o.centerX+offset*Math.cos(angle);o.y=o.centerY+offset*Math.sin(angle);if(o.sprintElapsed>=o.accelerateTime){o.isStaying=true;o.stayElapsed=0;o.moveDir*=-1;}return;
 }
 if(o.trajectory==='static')return;o.distance+=o.speed*o.direction*delta;if(Math.abs(o.distance)>=o.range){o.distance=o.range*o.direction;o.direction*=-1;}
 if(o.trajectory==='horizontal'){o.x=o.centerX+o.distance;o.y=o.centerY;}else{const a=o.moveAngle*rad;o.x=o.centerX+o.distance*Math.cos(a);o.y=o.centerY+o.distance*Math.sin(a);}
}
function collide(model){
 const p=catcherHookPoint(model),g=model.scene.geometry,r=model.scene.params.radius;
 if(p.x-r<0||p.x+r>g.width||p.y+r>g.height||model.line>=Math.hypot(g.width/2,g.height)){model.hookState='back';event(model,'boundary');return;}
 for(const o of model.scene.objects){if(o.removed||o.isGrabbed)continue;const x=o.x+g.contentX,y=o.y+g.contentY;let hit;
  if(o.kind==='shark'){const nearX=Math.max(x-o.radius,Math.min(p.x,x+o.radius)),nearY=Math.max(y-o.radius/4,Math.min(p.y,y+o.radius/4));hit=(p.x-nearX)**2+(p.y-nearY)**2<=r*r;}else hit=Math.hypot(p.x-x,p.y-y)<o.radius+r;
  if(!hit)continue;model.lastContact={serial:o.serial,id:o.id,kind:o.kind,point:{x:p.x,y:p.y},target:{x,y}};event(model,'collision',model.lastContact);
  if(o.kind!=='shark'||o.isDead||o.isDying){o.isGrabbed=true;model.grabbed=o.serial;model.hookState='grab';}
  else{o.hp--;if(o.hp<=0){o.hp=0;o.isDying=true;o.dyingRemain=model.scene.params.sharkStay;model.hookState='wait';}else{o.stunRemain=model.scene.params.sharkStay;model.hookedObjectIds.push(o.id);model.hookState='back';event(model,'shark-hit',{serial:o.serial,id:o.id,hp:o.hp});}}
  return;
 }
}
function collect(model){
 const o=model.scene.objects.find(o=>o.serial===model.grabbed);if(o){o.removed=true;if(o.kind==='award')model.hookedRewardIds.push(o.awardId);else{model.hookedObjectIds.push(o.id);if(o.kind==='star')model.stars++;if(o.kind==='shark')model.stars=3;}event(model,'collected',{serial:o.serial,id:o.id,kind:o.kind,awardId:o.awardId});}
 model.grabbed=null;model.line=model.scene.geometry.minLine;model.hookState='idle';
 if(o?.kind==='shark'||!model.scene.objects.some(o=>!o.removed&&['star','shark'].includes(o.kind))){model.ended=true;model.endedReason=o?.kind==='shark'?'shark':'stars';}
}
export function stepCatcherModel(model,fire=false){
 if(model.ended)return model;if(fire&&model.hookState==='idle'){model.hookState='out';model.fireFrames.push(model.frame);event(model,'fire',{angle:model.angle});}
 model.lastContact=null;
 switch(model.hookState){
  case'idle':model.swingTime+=dt;model.angle=Math.sin(model.swingTime*model.scene.params.swingSpeed/10)*model.scene.geometry.angle;break;
  case'out':model.line+=model.scene.params.outSpeed*dt*20;collide(model);break;
  case'back':model.line-=model.scene.params.backSpeed*dt*20;if(model.line<=model.scene.geometry.minLine){model.line=model.scene.geometry.minLine;model.hookState='idle';}break;
  case'grab':{const o=model.scene.objects.find(o=>o.serial===model.grabbed);model.line-=20*(o?o.recycleSpeed:model.scene.params.outSpeed)*dt;if(o){const p=catcherHookPoint(model);o.x=p.x-model.scene.geometry.contentX;o.y=p.y-model.scene.geometry.contentY;}if(model.line<=model.scene.geometry.minLine)collect(model);break;}
 }
 model.frame++;model.elapsed=model.frame*dt;if(model.elapsed>=model.scene.params.duration&&!model.ended){model.ended=true;model.endedReason='time';event(model,'timeout');}
 for(const o of model.scene.objects)moveObject(o,dt,model);return model;
}
function prediction(model){const copy=clone(model);copy.events=[];copy.fireFrames=[];stepCatcherModel(copy,true);for(let i=0;i<240&&!copy.ended&&copy.hookState==='out';i++)stepCatcherModel(copy);return copy.lastContact??copy.events.find(e=>e.type==='collision');}
export function solveCatcherScene(scene){
 const model=startCatcherModel(scene),limit=Math.ceil(scene.params.duration/dt)+1;while(!model.ended&&model.frame<limit){let fire=false;if(model.hookState==='idle'){const next=prediction(model);fire=!!next&&['star','shark','award'].includes(next.kind);}stepCatcherModel(model,fire);}
 const result={version:CATCHER_MODEL_VERSION,sceneHash:digest(scene),stage:scene.stage,seed:scene.seed,elapsed:model.elapsed,frames:model.frame,stars:Math.min(3,model.stars),endedReason:model.endedReason,hookedObjectIds:model.hookedObjectIds,hookedRewardIds:model.hookedRewardIds,fireFrames:model.fireFrames,events:model.events};result.resultHash=digest(result);return result;
}
export function replayCatcherScene(scene,result,{sampleEvery=30}={}){
 const {resultHash,...payload}=result;if(resultHash!==digest(payload)||digest(scene.geometry)!==digest(CATCHER_GEOMETRY))throw Error('捞月回放校验值或几何不匹配');
 if(result.version!==CATCHER_MODEL_VERSION||result.sceneHash!==digest(scene))throw Error('捞月场景或回放版本不匹配');const model=startCatcherModel(scene),fires=new Set(result.fireFrames),samples=[];
 while(!model.ended&&model.frame<=result.frames){if(model.frame%sampleEvery===0)samples.push({frame:model.frame,hook:catcherHookPoint(model),state:model.hookState,stars:model.stars,objects:model.scene.objects.filter(o=>!o.removed).map(o=>({serial:o.serial,id:o.id,kind:o.kind,x:o.x+scene.geometry.contentX,y:o.y+scene.geometry.contentY,hp:o.hp}))});stepCatcherModel(model,fires.has(model.frame));}
 if(model.frame!==result.frames||digest(model.hookedObjectIds)!==digest(result.hookedObjectIds)||digest(model.hookedRewardIds)!==digest(result.hookedRewardIds)||Math.min(3,model.stars)!==result.stars||digest(model.events)!==digest(result.events))throw Error('捞月抓取结果与逐帧回放不一致');
 const counts=new Map();for(const o of scene.objects)if(o.kind!=='award')counts.set(o.id,(counts.get(o.id)??0)+(o.kind==='shark'?Math.max(1,o.initialHp):1));const consumed=new Map();for(const id of result.hookedObjectIds)consumed.set(id,(consumed.get(id)??0)+1);if([...consumed].some(([id,n])=>n>(counts.get(id)??0))||new Set(result.hookedRewardIds).size!==result.hookedRewardIds.length||result.hookedRewardIds.some(id=>!scene.rewardIds.includes(id)))throw Error('捞月回放包含未抓取或超额对象');return{model,samples};
}
