// 今日统计只读取控制台已经观测到的余额变化，不查询游戏库存。
let dailyResourceOwner=null,dailyResourceRead=null,dailyResourceSignature='';
const dailyResourceTime=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const dailySpendTime=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});

function resetDailyResourceStats() {
 const root=$('daily-resource-groups');clear(root);dailyResourceSignature='';
 $('daily-resource-status').textContent=current?'等待读取今日统计':'请先选择账号';
}

function renderDailyResourceStats(data) {
 const root=$('daily-resource-groups'),signature=JSON.stringify(data);
 if(signature===dailyResourceSignature)return;
 dailyResourceSignature=signature;
 const openGroups=new Set([...root.querySelectorAll('details[data-group][open]')].map(node=>node.dataset.group));
 const openSpending=new Set(root.dataset.day===data.day
  ? [...root.querySelectorAll('details[data-resource][open]')].map(node=>node.dataset.resource) : []);
 root.dataset.day=data.day;clear(root);
 const status=$('daily-resource-status');
 if(!data.startedAt){status.textContent=data.day+'（北京时间） · 今日暂无余额记录'+(data.warning?' · '+data.warning:'');return;}
 const coverage='从 '+dailyResourceTime.format(new Date(data.startedAt))+' 起记录（北京时间）';
 status.textContent=[data.day,coverage,'按余额变化统计',data.connected?'':'当前未连接，显示已记录数据',data.segments>1?'断线间隔未计入':'',data.experienceGap?'跨等级经验变化未计入':'',data.warning].filter(Boolean).join(' · ');
 const renderRows=rows=>{
  const result=table(['资源','增加','减少','当前数量'],rows.map(row=>[
   row.name,row.values?fmt(row.values.increase):'—',row.values?fmt(row.values.decrease):'—',
   row.values?.balance==null?'—':fmt(row.values.balance),
  ]));
  const resourceRows=[...result.querySelector('tbody').rows];
  rows.forEach((row,index)=>{
   if(!Array.isArray(row.spending))return;
   const details=el('details','daily-resource-spending');
   details.dataset.resource=row.id;details.open=openSpending.has(row.id);
   details.append(el('summary','',row.name+'使用记录 · '+row.spending.length+' 笔'));
   if(row.spending.length){
    details.append(table(['时间','用量','余额','关联操作'],[...row.spending].reverse().map(entry=>[
     dailySpendTime.format(new Date(entry.at)),fmt(entry.used),fmt(entry.balance),entry.label??'来源未确认',
    ])));
   }else details.append(el('p','dim','今日暂无逐笔记录'));
   const detailRow=el('tr','daily-resource-spending-row'),cell=el('td','');cell.colSpan=4;
   cell.append(details);detailRow.append(cell);resourceRows[index].after(detailRow);
  });
  return result;
 };
 for(const category of ['通用资源','联盟资源','成长资源']){
  const rows=data.rows.filter(row=>row.category===category);
  if(!rows.length)continue;
  root.append(el('h4','menu-subheading',category));
  if(category!=='成长资源'){root.append(renderRows(rows));continue;}
  for(const group of new Set(rows.map(row=>row.group))){
   const members=rows.filter(row=>row.group===group),details=el('details','daily-resource-subgroup');
   details.dataset.group=group;details.open=openGroups.has(group);
   details.append(el('summary','',group+' · '+members.length+' 项'),renderRows(members));root.append(details);
  }
 }
}

async function refreshDailyResourceStats() {
 if(dailyResourceOwner!==current){dailyResourceOwner=current;dailyResourceRead=null;resetDailyResourceStats();}
 if(!current||document.hidden||!$('daily-resource-panel').open||$('tab-overview').classList.contains('hidden')||dailyResourceRead)return;
 const request={account:current};dailyResourceRead=request;
 try {
  const result=await call('/api/resources/today');
  if(current===request.account&&dailyResourceRead===request)renderDailyResourceStats(result);
 } catch {
  if(current===request.account&&dailyResourceRead===request){dailyResourceSignature='';$('daily-resource-status').textContent='今日统计读取失败，将自动重试';}
 } finally {if(dailyResourceRead===request)dailyResourceRead=null;}
}

$('daily-resource-panel').addEventListener('toggle',refreshDailyResourceStats);
setInterval(refreshDailyResourceStats,15000);
