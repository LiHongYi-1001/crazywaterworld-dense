// 水世界牌盘面只展示本次读取；跨账号和过期请求不会覆盖当前视图。
const snapUi={owner:null,serial:0,busy:false,view:null};
function snapAccountChanged(){snapUi.serial++;snapUi.owner=current;snapUi.view=null;snapUi.busy=false;clear($('snap-board'));clear($('snap-hand'));clear($('snap-plan'));$('snap-status').textContent='账号已切换，请刷新盘面。';$('snap-step').disabled=true;}
function renderSnapBoard(view){
 const state=view.state??{},match=state.pveMatch??state.pvpMatch?.state,board=clear($('snap-board')),hand=clear($('snap-hand')),plan=clear($('snap-plan'));
 const label=id=>String(id||'未同步卡牌'),cardText=c=>{const cfg=view.catalog?.find(r=>r.heroId===c.heroId);return label(c.heroId)+(cfg?' · 费用 '+cfg.cost+' · 基础战力 '+cfg.power:'');};
 $('snap-status').textContent=match?.round?'第 '+match.round.round+' 回合 · 能量 '+match.round.energy+(state.pvpMatch?' · 真人对局':' · 人机对局'):'当前没有已同步的对局';
 if(match?.zones?.length){const own=match.mySide===1?'sideA':'sideB',enemy=match.mySide===1?'sideB':'sideA';for(const zone of match.zones){const field=el('section','snap-field');field.append(el('h3','','战场 '+zone.zoneIndex+(zone.unlocked?'':' · 未开放')));const rows=el('div','snap-sides');for(const[key,name]of [[own,'我方'],[enemy,'对方']]){const side=el('div');side.append(el('p','snap-power',name+' '+(zone[key]?.power??'未同步')));side.append(el('p','dim',(zone[key]?.cards??[]).map(cardText).join('、')||'暂无卡牌'));rows.append(side);}field.append(rows);board.append(field);}}
 else board.append(el('p','dim','尚无可显示的棋盘。可先核对下方策略状态。'));
 if(match?.hand?.length){hand.append(el('h3','','当前手牌'));const list=el('ul');for(const card of match.hand)list.append(el('li','',cardText(card)));hand.append(list);}
 if(state.pvpInfo)plan.append(el('p','dim','真人匹配：免费剩余 '+(state.pvpInfo.remainFree??'未同步')+' · 当前积分 '+(state.pvpInfo.totalPoints??'未同步')));
 for(const note of view.notes??[])plan.append(el('p','dim',note));
 const action=view.actions?.[0];if(action)plan.append(el('p','', '下一步：'+action.label));
 if(!view.moduleEnabled)plan.append(el('p','dim','水世界牌模块未开启，可先查看盘面；开启及额度在游戏配置中设置。'));
 $('snap-step').disabled=snapUi.busy||!view.executionReady||!action||current!==snapUi.owner||snapshot.paused||disconnected.has(current);
 $('snap-updated').textContent='已读取 '+new Date().toLocaleTimeString('zh-CN',{hour12:false});
}
async function refreshSnapBoard(queryApi=call){
 if(current==null||snapshot.paused||disconnected.has(current)){snapAccountChanged();$('snap-status').textContent='先连接当前账号，再读取盘面。';return;}
 const owner=current,serial=++snapUi.serial;snapUi.owner=owner;snapUi.busy=true;$('snap-refresh').disabled=true;$('snap-step').disabled=true;$('snap-status').textContent='正在读取当前盘面…';
 try{const view=await queryApi('/api/snap');if(owner!==current||serial!==snapUi.serial)return;snapUi.view=view;snapUi.busy=false;renderSnapBoard(view);}
 catch(error){if(owner!==current||serial!==snapUi.serial)return;$('snap-status').textContent='读取未完成：'+error.message;clear($('snap-board'));clear($('snap-hand'));clear($('snap-plan'));}
 finally{if(owner===current&&serial===snapUi.serial){snapUi.busy=false;$('snap-refresh').disabled=false;}}
}
$('snap-refresh').onclick=()=>refreshSnapBoard(manualRefreshCall);
$('snap-step').onclick=()=>{
 const owner=current,view=snapUi.view;if(!view||owner!==snapUi.owner||snapUi.busy)return;const action=view.actions?.[0];if(!action)return;
 const body=el('div');body.append(el('p','',action.label),el('p','dim','只执行一步。服务器盘面、时段或保存策略变化时会重新核对；耗券和钻石仍受每日额度约束。'));
 openConfirm('水世界牌执行一步',[body],async()=>{if(owner!==current||snapshot.paused||disconnected.has(current))throw Error('账号状态已变化，请刷新后再试');snapUi.busy=true;$('snap-step').disabled=true;let outcome;try{const result=await call('/api/snap/step',{method:'POST',body:JSON.stringify({confirm:true,actionKey:view.actionKey})});if(owner!==current)return;outcome=result.reports?.at(-1);}finally{if(owner===current){snapUi.busy=false;await refreshSnapBoard();if(outcome)$('snap-plan').prepend(el('p',outcome.ok||outcome.skipped?'dim':'warn','本次结果：'+(outcome.reason||outcome.error||outcome.label)));}}});
};
