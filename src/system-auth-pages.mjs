import { ADMIN_SETUP_MINUTES, REMEMBER_LOGIN_DAYS } from './system-auth-store.mjs';
import { MAX_MANUAL_CONCURRENCY } from './account-resource-limits.mjs';
import { feedbackCss, feedbackScript } from './ui/feedback.mjs';

const style = `
:root {
  font:14px/1.6 "Microsoft YaHei UI","PingFang SC",system-ui,sans-serif;
  color:#18343c;
  background:#edf4f2;
  color-scheme:light;
  --accent:#126476;
  --muted:#4c686e;
  --line:#cbdcda;
}
* { box-sizing:border-box }
body { margin:0; min-height:100vh; min-height:100svh; display:grid; grid-template-rows:auto 1fr }
a { color:var(--accent); text-underline-offset:3px }
[hidden] { display:none!important }
header { background:#fff; border-bottom:1px solid var(--line) }
.login-topbar {
  width:min(100%,1120px); min-height:64px; margin:auto; padding-inline:20px;
  display:flex; align-items:center; justify-content:space-between; gap:12px;
}
.login-brand { display:flex; align-items:center; gap:9px; font-size:15px }
.login-brand-mark { position:relative; display:grid; place-items:center; width:34px; height:34px; flex:none; border-radius:8px; background:#124b58 }
.login-brand-mark::before { content:""; width:17px; height:17px; border:1.5px solid #faecd0; border-radius:50% }
.login-brand-mark::after { content:""; position:absolute; width:5px; height:11px; background:#faecd0; clip-path:polygon(100% 0,76% 73%,0 100%,20% 28%); transform:rotate(28deg) }
.login-return { display:inline-flex; align-items:center; min-height:44px; white-space:nowrap; font-size:13px }
.login { display:grid; place-items:center; padding:28px 16px }
.login-card {
  width:min(100%,432px); padding:32px; background:#fff; border:1px solid var(--line); border-radius:14px;
  box-shadow:0 14px 38px #17384112;
}
.login-heading { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:5px 12px }
.login-heading h1 { margin:0; font-size:26px; line-height:1.22; letter-spacing:-.02em }
.login-mode { color:#1d655b; font-size:12px; background:#eaf4f0; border-radius:5px; padding:2px 7px }
.login-mode[data-enabled="false"] { background:#eef3f4; color:var(--muted) }
.login-intro { margin:8px 0 22px; color:var(--muted); font-size:13px }
#login { display:grid; gap:14px }
.login-field label { display:block; margin-bottom:5px; font-weight:600 }
input,button { font:inherit }
.login-field input {
  display:block; width:100%; min-height:46px; padding:8px 11px; color:inherit; background:#fcfefd;
  border:1px solid #9ab5b6; border-radius:6px;
}
.login-field input:hover { border-color:#61898c }
.login-field input:focus { border-color:var(--accent); background:#fff }
:focus-visible { outline:2px solid #147888; outline-offset:3px }
.login-remember {
  display:flex; align-items:center; gap:9px; min-height:44px; margin:-3px 0; cursor:pointer;
}
.login-remember input { margin:0; width:17px; height:17px; flex:none; accent-color:var(--accent) }
.login-remember-copy { display:flex; flex-wrap:wrap; align-items:baseline; gap:1px 8px }
.login-remember small { font-size:12px; color:var(--muted) }
#login-submit {
  width:100%; min-height:46px; border:1px solid var(--accent); border-radius:6px; padding:8px 14px;
  background:var(--accent); color:#fff; font-weight:600; cursor:pointer;
}
#login-submit:hover:enabled { background:#0d5363 }
#login-submit:disabled { opacity:.58; cursor:wait }
#setup p { margin:0 0 8px }
#setup a { display:inline-flex; min-height:44px; align-items:center }
#setup .muted { color:var(--muted) }
@media(max-width:640px) {
  .login-topbar { min-height:56px; padding-inline:16px }
  .login { align-items:start; padding-block:24px }
  .login-card { padding:22px 20px; border-radius:12px }
  .login-heading h1 { font-size:24px }
  .login-field input { min-height:48px; font-size:16px }
  #login-submit { min-height:48px }
}
@media(max-width:360px) { .login-card { padding-inline:16px } }
`;
function shell(title, body, script) {
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + ' · 疯狂水世界</title><style>' + style + feedbackCss + '</style></head><body>' + body + '<script>' + feedbackScript + script + '</script></body></html>';
}
const common = (prefix='') => `
const $=id=>document.getElementById(${JSON.stringify(prefix)}+id);let state=null;
function message(text,error=false){showFeedback('system-auth',text,error?'error':'success');}
function report(error){message(error.message,true);}
async function api(url,method='GET',body){
 const headers={};if(method!=='GET'){headers['content-type']='application/json';if(state?.csrf)headers['x-system-csrf']=state.csrf;}
 const res=await fetch(url,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store'});
 const data=await res.json();if(!res.ok){if(res.status===401&&location.pathname==='/system'){document.body.replaceChildren();location.replace('/login?next=%2Fsystem');}throw Error(data.error||'请求失败');}return data;
}
function work(form,fn){
 form.addEventListener('submit',async event=>{event.preventDefault();const button=event.submitter; if(button)button.disabled=true;
 try{await fn();}catch(error){report(error);}finally{if(button)button.disabled=false;}});
}
`;
export const loginPage = shell('系统登录', `
<header><div class="login-topbar"><strong class="login-brand"><span class="login-brand-mark" aria-hidden="true"></span>疯狂水世界</strong><a class="login-return" href="/">返回控制台</a></div></header>
<main class="login"><section class="login-card" aria-labelledby="login-title">
<div class="login-heading"><h1 id="login-title">系统登录</h1><span id="mode" class="login-mode" hidden></span></div>
<p class="login-intro">使用系统用户登录，游戏账号独立管理。</p>
<form id="login" action="/api/auth/login" method="post">
  <div class="login-field"><label for="username">用户名</label><input id="username" name="username" autocomplete="username" autocapitalize="none" enterkeyhint="next" required maxlength="40"></div>
  <div class="login-field"><label for="password">密码</label><input id="password" name="password" type="password" autocomplete="current-password" enterkeyhint="go" required maxlength="128"></div>
  <label class="login-remember" for="remember">
    <input id="remember" name="remember" type="checkbox" aria-labelledby="remember-label" aria-describedby="remember-hint">
    <span class="login-remember-copy"><span id="remember-label">记住密码</span><small id="remember-hint">当前设备保持登录 ${REMEMBER_LOGIN_DAYS} 天</small></span>
  </label>
  <button id="login-submit" type="submit" disabled>登录</button>
</form>
<div id="setup" hidden><p>尚未创建系统管理员。</p><a href="/#tab-general">使用一次性设置码创建管理员</a></div>
</section></main>`, common() + `
const next=new URLSearchParams(location.search).get('next')==='/system'?'/#tab-general':'/';
const submit=$('login-submit');
api('/api/auth/status').then(s=>{
 state=s;
 if(s.authenticated){location.replace(next);return;}
 $('mode').textContent=s.enabled?'登录保护已开启':'业务登录保护未开启';
 $('mode').dataset.enabled=String(s.enabled);$('mode').hidden=false;
 $('setup').hidden=s.initialized;$('login').hidden=!s.initialized;submit.disabled=!s.initialized;
}).catch(e=>message(e.message,true));
work($('login'),async()=>{
 message('');submit.textContent='登录中…';
 try {
  await api('/api/auth/login','POST',{username:$('username').value,password:$('password').value,remember:$('remember').checked});
  try {
   const notices=new BroadcastChannel('cw-system-identity');notices.postMessage(null);notices.close();
  } catch { try { localStorage.setItem('cw-system-identity-changed',Date.now()+':'+Math.random()); } catch {} }
  $('password').value='';location.replace(next);
 } finally { submit.textContent='登录'; }
});
`);

const managementBody = `
<p id="identity" class="muted">正在读取登录信息…</p>
<form id="setup-form" hidden><p>首次使用，在这里创建系统管理员。登录保护默认关闭。</p><div class="fields">
<div><label for="setup-user">管理员用户名</label><input id="setup-user" autocomplete="username" required pattern="[a-zA-Z0-9_.\\-]{3,40}" maxlength="40"></div>
<div><label for="setup-code">一次性设置码</label><input id="setup-code" type="password" autocomplete="off" required minlength="43" maxlength="43"></div>
<div><label for="setup-password">管理员密码</label><input id="setup-password" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></div>
<div><label for="setup-confirm">确认管理员密码</label><input id="setup-confirm" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></div></div>
<p class="muted">在部署机终端或 SSH 会话中运行下方命令获取设置码，${ADMIN_SETUP_MINUTES} 分钟内有效。</p>
<p class="muted"><code id="setup-command" class="setup-command"></code></p>
<p class="muted">用户名为 3 至 40 位字母、数字、点、下划线或短横线。密码为 12 至 128 个字符。</p><button type="submit">创建管理员并登录</button></form>
<form id="inline-login" hidden><p>业务登录保护关闭时，管理系统用户仍需登录。</p><div class="fields"><div><label for="login-user">系统用户名</label><input id="login-user" autocomplete="username" required maxlength="40"></div><div><label for="login-password">系统密码</label><input id="login-password" type="password" autocomplete="current-password" required maxlength="128"></div></div><div class="actions"><button type="submit">登录系统管理</button></div></form>
<div class="actions"><button id="logout" class="secondary" hidden>退出系统登录</button><button id="show-password" type="button" class="secondary" hidden>修改我的密码</button></div>
<div id="admin" hidden>
<section><form id="settings"><label class="check"><input id="enabled" type="checkbox">开启业务登录保护</label><p class="muted">开启后，所有业务页面和接口必须登录。关闭后未登录访问者仅使用独立访客账号区，用户管理仍限管理员。切换立即生效，不停止已有挂机。</p><button type="submit">保存登录设置</button></form></section>
</div>
<dialog id="own" aria-labelledby="own-title"><h2 id="own-title">修改我的密码</h2><form id="password-form"><div class="fields"><div><label for="current-password">当前密码</label><input id="current-password" type="password" autocomplete="current-password" required maxlength="128"></div><div><label for="own-password">新密码</label><input id="own-password" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></div></div><p class="muted">密码修改后，全部设备需要重新登录。已运行的挂机继续执行。</p><div class="actions"><button type="submit">修改密码并重新登录</button><button id="cancel-password" type="button" class="secondary">取消</button></div></form></dialog>
`;
const usersBody = `
<p id="users-denied" class="muted">请先在系统管理中登录管理员。</p><div id="users-admin" hidden>
<dialog id="defaults-dialog" aria-labelledby="defaults-title"><form id="resource-limits"><h2 id="defaults-title">默认资源限制</h2><div class="fields">
<div><label for="automation-concurrency">单游戏账号挂机并发</label><input id="automation-concurrency" type="number" min="1" step="1" required autofocus></div>
<div><label for="manual-concurrency">单游戏账号手动并发</label><input id="manual-concurrency" type="number" min="1" max="${MAX_MANUAL_CONCURRENCY}" step="1" required></div>
<div><label for="default-account-limit">每个系统用户的默认游戏账号名额</label><input id="default-account-limit" type="number" min="0" step="1" required></div></div>
<p class="muted">主动刷新和游戏操作共用 1 至 ${MAX_MANUAL_CONCURRENCY} 个手动名额，超额提示「操作频繁」。页面自动查询不占名额。调低并发后，在途操作先完成。账号名额填 0 可停止新增账号。</p>
<div class="actions"><button type="submit">保存默认值</button><button id="cancel-defaults" type="button" class="secondary">取消</button></div></form></dialog>
<div class="table-scroll"><table aria-label="系统用户列表"><thead><tr><th>用户名</th><th>角色</th><th>状态</th><th>最近登录</th><th>操作</th></tr></thead><tbody id="users"></tbody></table></div>
<div class="pager"><span id="users-page-info" role="status" aria-live="polite"></span><label for="users-page-size">每页</label><select id="users-page-size"><option value="10">10 条</option><option value="20">20 条</option><option value="50">50 条</option></select><button id="users-prev" type="button">上一页</button><button id="users-next" type="button">下一页</button></div>
<dialog id="edit-dialog" aria-labelledby="edit-title"><form id="edit"><h2 id="edit-title">编辑用户</h2><div class="fields"><div><label for="edit-role">角色</label><select id="edit-role"><option value="member">普通用户</option><option value="admin">管理员</option></select></div><div><label for="edit-password">重置密码（留空保留原密码）</label><input id="edit-password" type="password" autocomplete="new-password" minlength="12" maxlength="128"></div><div><label class="check"><input id="edit-enabled" type="checkbox">启用用户</label></div></div>
<section><h2>资源限制</h2><div class="fields user-limits">
<div><label for="edit-automation">单游戏账号挂机并发</label><input id="edit-automation" type="number" min="1" step="1"></div>
<div><label for="edit-manual">单游戏账号手动并发</label><input id="edit-manual" type="number" min="1" max="${MAX_MANUAL_CONCURRENCY}" step="1"></div>
<div><label for="edit-quota">关联游戏账号名额</label><input id="edit-quota" type="number" min="0" step="1"></div></div>
<p class="muted">留空沿用默认值。名额填 0 可停止新增账号。</p></section>
<p class="muted" id="delete-hint" role="status"></p>
<div class="actions"><button type="submit">保存用户</button><button id="revoke" type="button" class="secondary">强制退出全部会话</button><button id="transfer" type="button" class="secondary" disabled>移交游戏账号</button><button id="delete" type="button" class="danger" disabled>删除用户</button><button id="cancel-edit" type="button" class="secondary">取消</button></div></form></dialog>
<dialog id="games-dialog" aria-labelledby="games-title"><form id="games-form"><h2 id="games-title">处理关联游戏账号</h2>
<p id="games-summary"></p><div class="fields">
<div id="games-mode-wrap"><label for="games-mode">关联游戏账号处理方式</label><select id="games-mode"></select></div>
<div id="games-target-wrap" hidden><label for="games-target">接收用户</label><select id="games-target"></select></div>
</div><p id="games-note" class="muted" role="status"></p><div class="actions"><button type="submit" id="games-confirm" disabled>确认</button><button type="button" id="games-cancel">取消</button></div></form></dialog>
<dialog id="create-dialog" aria-labelledby="create-title"><form id="create"><h2 id="create-title">新增用户</h2><div class="fields"><div><label for="new-user">用户名</label><input id="new-user" autocomplete="off" required pattern="[a-zA-Z0-9_.\\-]{3,40}" maxlength="40"><small>3 至 40 位字母、数字、点、下划线或短横线</small></div><div><label for="new-password">初始密码</label><input id="new-password" type="password" autocomplete="new-password" required minlength="12" maxlength="128"><small>12 至 128 个字符</small></div><div><label for="new-role">角色</label><select id="new-role"><option value="member">普通用户</option><option value="admin">管理员</option></select></div></div><div class="actions"><button type="submit">创建用户</button><button id="cancel-create" type="button" class="secondary">取消</button></div></form></dialog>
</div>
`;
const auditBody = `
<p id="logs-denied" class="muted">请先在系统管理中登录管理员。</p><div id="logs-admin" hidden><p class="muted">登录及用户管理操作记录，最多保留最近 200 条。</p><div class="table-scroll"><table aria-label="用户日志"><thead><tr><th>时间</th><th>操作者</th><th>操作</th><th>目标</th></tr></thead><tbody id="audit"></tbody></table></div>
<div class="pager"><span id="audit-page-info" role="status" aria-live="polite"></span><label for="audit-page-size">每页</label><select id="audit-page-size"><option value="10">10 条</option><option value="20">20 条</option><option value="50">50 条</option></select><button id="audit-prev" type="button">上一页</button><button id="audit-next" type="button">下一页</button></div></div>
<dialog id="clear-audit-dialog" aria-labelledby="clear-audit-title"><h2 id="clear-audit-title">清理用户日志</h2><p>确定清理全部用户日志吗？清理后无法恢复。</p><p class="muted">不会清理游戏运行日志，也不会停止挂机。</p><form id="clear-audit-form"><div class="actions"><button type="submit" class="danger">确认清理</button><button id="cancel-clear-audit" type="button" class="secondary">取消</button></div></form></dialog>
`;
const managementScript = `
let editing=null,allUsers=[],userPage=1,pageSize=10,allAudit=[],auditPage=1,auditSize=10,defaults={},countsRequest;
const expandedUsers=new Set();
const userFields=[['edit-automation','automationConcurrency','automationConcurrency'],['edit-manual','manualConcurrency','manualConcurrency'],['edit-quota','gameAccountLimit','accountsPerUser']];
if(typeof makeHelpTip==='function')for(const [id,text] of [
 ['automation-concurrency','同一游戏账号的挂机并发数，填写大于等于 1 的整数。0 不可用，默认值不能留空。'],
 ['manual-concurrency','主动刷新与手动游戏操作共用。填写 1 至 ${MAX_MANUAL_CONCURRENCY} 的整数，0 不可用，默认值不能留空。'],
 ['default-account-limit','填写非负整数，默认值不能留空。0 表示不允许新增关联，不会移除已经关联的账号。'],
 ['edit-automation','填写大于等于 1 的整数，0 不可用；留空沿用系统默认挂机并发。'],
 ['edit-manual','填写 1 至 ${MAX_MANUAL_CONCURRENCY} 的整数，0 不可用；留空沿用系统默认手动并发。'],
 ['edit-quota','填写非负整数。0 表示禁止新增关联，不移除已有账号；留空沿用默认名额。'],
]){
 const input=$(id),label=input?.previousElementSibling;
 if(!input||label?.htmlFor!==input.id)continue;
 const heading=document.createElement('div');heading.className='config-label-line';
 label.before(heading);heading.append(label,makeHelpTip(label.textContent,text));
}
function closeDialog(id){if($(id).open)$(id).close();}
for(const id of ['create-dialog','edit-dialog','own','clear-audit-dialog']){$(id).addEventListener('close',()=>{for(const input of $(id).querySelectorAll('input[type=password]'))input.value='';});}
$('show-password').onclick=()=>{$('password-form').reset();$('own').showModal();};$('cancel-password').onclick=()=>closeDialog('own');
const tabs=[...document.querySelectorAll('[data-general-tab]')];
window.selectGeneralTab=name=>{
 if(!['system','users','logs'].includes(name))return;
 for(const tab of tabs){const selected=tab.dataset.generalTab===name;tab.setAttribute('aria-selected',String(selected));tab.setAttribute('aria-current',selected?'page':'false');tab.tabIndex=selected?0:-1;}
 for(const panel of document.querySelectorAll('[data-general-panel]'))panel.hidden=panel.dataset.generalPanel!==name;
 if(name==='users' && expandedUsers.size && !$('users-admin').hidden)void refreshCounts();
};
for(const tab of tabs){tab.onclick=()=>{window.selectGeneralTab(tab.dataset.generalTab);history.replaceState(null,'','#general-'+tab.dataset.generalTab);};tab.onkeydown=event=>{let i=tabs.indexOf(tab);if(event.key==='ArrowRight')i=(i+1)%tabs.length;else if(event.key==='ArrowLeft')i=(i+tabs.length-1)%tabs.length;else if(event.key==='Home')i=0;else if(event.key==='End')i=tabs.length-1;else return;event.preventDefault();tabs[i].click();tabs[i].focus({preventScroll:true});};}
function cells(row,values){for(const value of values){const td=document.createElement('td');td.textContent=value;row.append(td);}}
function renderAudit(){
 const pages=Math.max(1,Math.ceil(allAudit.length/auditSize));auditPage=Math.min(Math.max(1,auditPage),pages);$('audit').replaceChildren();
 for(const entry of allAudit.slice((auditPage-1)*auditSize,auditPage*auditSize)){const tr=document.createElement('tr');cells(tr,[new Date(entry.at).toLocaleString('zh-CN'),entry.actor,entry.action,entry.target||'—']);$('audit').append(tr);}
 if(!allAudit.length){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=4;td.textContent='暂无用户日志';tr.append(td);$('audit').append(tr);}
 $('audit-page-info').textContent='第 '+auditPage+' / '+pages+' 页，共 '+allAudit.length+' 条日志';$('audit-prev').disabled=auditPage===1;$('audit-next').disabled=auditPage===pages;$('clear-audit').disabled=!allAudit.length;
}
$('audit-prev').onclick=()=>{auditPage--;renderAudit();};$('audit-next').onclick=()=>{auditPage++;renderAudit();};$('audit-page-size').onchange=()=>{auditSize=Number($('audit-page-size').value);auditPage=1;renderAudit();};
$('clear-audit').onclick=()=>{$('clear-audit-dialog').showModal();};$('cancel-clear-audit').onclick=()=>closeDialog('clear-audit-dialog');
work($('clear-audit-form'),async()=>{const result=await api('/api/system/audit/clear','POST',{confirm:true});closeDialog('clear-audit-dialog');auditPage=1;message('已清理 '+result.removed+' 条用户日志');await load();});
function displayCounts(count){return '已添加游戏账号 '+count.added+' 个 · 正在托管 '+count.hosting+' 个';}
function refreshCounts(){
 if(countsRequest)return countsRequest;
 const requester=state?.user?.id;
 countsRequest=api('/api/system/users?view=game-counts').then(({counts,handoff})=>{
   if(state?.user?.id!==requester||$('users-admin').hidden)return;
   for(const el of $('users').querySelectorAll('[data-count-owner]')){
     const count=counts[el.dataset.countOwner];el.textContent=count?displayCounts(count):'用户已移除';
   }
   if(!$('edit-dialog').open)return;
   const count=counts[editing];
   const user=allUsers.find(u=>u.id===editing);
   const lastAdmin=user?.role==='admin'&&user.enabled&&!allUsers.some(u=>u.id!==editing&&u.role==='admin'&&u.enabled);
   $('delete').disabled=!count||lastAdmin;
   const continuing=handoff?.source===editing;
   $('transfer').disabled=!continuing&&(!count?.added||!allUsers.some(u=>u.id!==editing));
   $('transfer').textContent=continuing?'继续上次交接':'移交游戏账号';
   $('delete-hint').textContent=!count?'用户已移除':displayCounts(count)+(continuing?'。交接尚待完成。':lastAdmin?'。系统须保留一名启用的管理员。':'');
 }).catch(error=>{
   for(const el of $('users').querySelectorAll('[data-count-owner]'))el.textContent='统计读取失败，重新展开可重试';
   if($('edit-dialog').open){$('delete').disabled=$('transfer').disabled=true;$('delete-hint').textContent='暂时无法核对账号归属，请重新打开后再试。';}
   report(error);
 }).finally(()=>{countsRequest=null;});
 return countsRequest;
}
function openUser(user){
 editing=user.id;closeDialog('create-dialog');$('edit-title').textContent='编辑用户 · '+user.username;
 $('edit-role').value=user.role;$('edit-enabled').checked=user.enabled;$('edit-password').value='';
 for(const [id,key,base] of userFields){$(id).value=user[key]??'';$(id).placeholder='默认 '+defaults[base];}
 $('delete').disabled=$('transfer').disabled=true;$('delete-hint').textContent='正在核对关联账号…';
 $('edit-dialog').showModal();void refreshCounts();
}
function renderUsers(){
 const pages=Math.max(1,Math.ceil(allUsers.length/pageSize));userPage=Math.min(Math.max(1,userPage),pages);$('users').replaceChildren();
 for(const user of allUsers.slice((userPage-1)*pageSize,userPage*pageSize)){
   const tr=document.createElement('tr');cells(tr,[user.username,user.role==='admin'?'管理员':'普通用户',user.enabled?'启用':'禁用',user.lastLoginAt?new Date(user.lastLoginAt).toLocaleString('zh-CN'):'尚未登录']);
   const td=document.createElement('td'),b=document.createElement('button');b.textContent='编辑';b.className='secondary';b.onclick=()=>openUser(user);td.append(b);tr.append(td);
   const detailRow=document.createElement('tr'),cell=document.createElement('td'),toggle=document.createElement('button'),stats=document.createElement('span');
   cell.colSpan=5;cell.className='user-game-counts';stats.dataset.countOwner=user.id;stats.setAttribute('role','status');stats.textContent='正在读取…';
   detailRow.id='sys-games-'+user.id;toggle.type='button';toggle.className='user-games-toggle';toggle.setAttribute('aria-label',user.username+'的关联游戏账号');
   toggle.setAttribute('aria-controls',detailRow.id);
   function show(open){detailRow.hidden=!open;toggle.setAttribute('aria-expanded',String(open));toggle.textContent=open?'▾':'▸';toggle.title=open?'收起关联游戏账号':'展开关联游戏账号';}
   show(expandedUsers.has(user.id));
   toggle.onclick=()=>{const open=detailRow.hidden;show(open);if(open){expandedUsers.add(user.id);void refreshCounts();}else expandedUsers.delete(user.id);};
   td.append(toggle);cell.append(stats);detailRow.append(cell);$('users').append(tr,detailRow);
 }
 if($('users').querySelector('[aria-expanded="true"]'))void refreshCounts();
 if(!allUsers.length){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=5;td.textContent='暂无系统用户';tr.append(td);$('users').append(tr);}
 $('users-page-info').textContent='第 '+userPage+' / '+pages+' 页，共 '+allUsers.length+' 个用户';$('users-prev').disabled=userPage===1;$('users-next').disabled=userPage===pages;
}
$('users-prev').onclick=()=>{userPage--;renderUsers();};$('users-next').onclick=()=>{userPage++;renderUsers();};$('users-page-size').onchange=()=>{pageSize=Number($('users-page-size').value);userPage=1;renderUsers();};
$('show-create').onclick=()=>{closeDialog('edit-dialog');$('create').reset();$('create-dialog').showModal();};$('cancel-create').onclick=()=>closeDialog('create-dialog');
$('show-defaults').onclick=()=>{
 $('automation-concurrency').value=defaults.automationConcurrency;
 $('manual-concurrency').value=defaults.manualConcurrency;
 $('default-account-limit').value=defaults.accountsPerUser;
 $('defaults-dialog').showModal();
};
$('cancel-defaults').onclick=()=>closeDialog('defaults-dialog');
async function load(){
 state=await api('/api/auth/status');
 $('setup-form').hidden=state.initialized;
 $('inline-login').hidden=!state.initialized||state.authenticated;
 $('logout').hidden=$('show-password').hidden=!state.authenticated;if(!state.authenticated)closeDialog('own');
 $('admin').hidden=!state.authenticated||state.user.role!=='admin';
 const canManage=state.authenticated&&state.user.role==='admin';
 const resourcePanel=document.getElementById('admin-resource-panel');
 if(resourcePanel){
   const revealed=resourcePanel.hidden&&canManage;
   resourcePanel.hidden=!canManage;
   if(revealed&&!document.getElementById('tab-general').classList.contains('hidden'))void refreshResourceVersion('read',true);
 }
 for(const kind of ['users','logs']){
   $(kind+'-admin').hidden=$(kind+'-actions').hidden=!canManage;
   $(kind+'-denied').hidden=canManage;
   $(kind+'-denied').textContent=state.authenticated?'仅管理员可查看此模块。':'请先在系统管理中登录管理员。';
 }
 if(!canManage){allUsers=[];expandedUsers.clear();userPage=1;$('users').replaceChildren();$('audit').replaceChildren();allAudit=[];auditPage=1;$('show-defaults').disabled=true;$('clear-audit').disabled=true;closeDialog('defaults-dialog');closeDialog('games-dialog');closeDialog('edit-dialog');closeDialog('create-dialog');closeDialog('clear-audit-dialog');}
 if(!state.authenticated){$('identity').textContent=state.initialized?'系统管理尚未登录':'尚未创建系统管理员';$('users').replaceChildren();$('audit').replaceChildren();return;}
 $('identity').textContent=state.user.displayName+' · '+(state.user.role==='admin'?'管理员':'普通用户')+' · 登录有效至 '+new Date(state.expiresAt).toLocaleString('zh-CN');
 $('admin').hidden=state.user.role!=='admin';if(state.user.role!=='admin')return;
 const [settings,list,history]=await Promise.all([api('/api/system/settings'),api('/api/system/users'),api('/api/system/audit')]);
 defaults=settings.resourceLimits;
 $('show-defaults').disabled=!defaults;
 $('enabled').checked=settings.enabled;allUsers=list.users;renderUsers();
 allAudit=history.entries;renderAudit();
}
$('setup-command').textContent='node tools/system-admin.mjs setup-code '+location.origin;
work($('resource-limits'),async()=>{
 const saved=await api('/api/system/resource-limits','POST',{automationConcurrency:$('automation-concurrency').valueAsNumber,
   manualConcurrency:$('manual-concurrency').valueAsNumber,accountsPerUser:$('default-account-limit').valueAsNumber});
 defaults=saved.resourceLimits;
 closeDialog('defaults-dialog');
 if(saved.manualPolicy)window.dispatchEvent(new CustomEvent('cw-manual-policy',{detail:saved.manualPolicy}));
 message('资源限制已生效');await load();
});
work($('setup-form'),async()=>{
 const username=$('setup-user').value,password=$('setup-password').value;
 await api('/api/auth/bootstrap','POST',{username,password,passwordConfirm:$('setup-confirm').value,setupCode:$('setup-code').value.trim()});
 $('setup-form').reset();
 try { await api('/api/auth/login','POST',{username,password}); }
 catch(error) { await load(); throw Error('管理员已创建。请登录系统管理。'+error.message); }
 window.systemAuth.changeIdentity();
});
work($('inline-login'),async()=>{await api('/api/auth/login','POST',{username:$('login-user').value,password:$('login-password').value});window.systemAuth.changeIdentity();});
work($('settings'),async()=>{if(!$('enabled').checked&&!confirm('关闭后，未登录访问者可以使用独立访客账号区，不能访问系统用户的游戏账号。确认关闭？'))return;await api('/api/system/settings','POST',{enabled:$('enabled').checked});message('登录设置已保存，立即生效');await load();});
work($('create'),async()=>{await api('/api/system/users','POST',{username:$('new-user').value,password:$('new-password').value,role:$('new-role').value});$('create').reset();closeDialog('create-dialog');userPage=Number.MAX_SAFE_INTEGER;message('用户已创建');await load();});
work($('edit'),async()=>{
 const user=allUsers.find(u=>u.id===editing),body={};
 if(user.role!==$('edit-role').value)body.role=$('edit-role').value;
 if(user.enabled!==$('edit-enabled').checked)body.enabled=$('edit-enabled').checked;
 if($('edit-password').value)body.password=$('edit-password').value;
 for(const [id,key] of userFields){const value=$(id).value===''?null:$(id).valueAsNumber;if(value!==(user[key]??null))body[key]=value;}
 if(!Object.keys(body).length){closeDialog('edit-dialog');return;}
 const result=await api('/api/system/users/'+editing,'PATCH',body);
 if(result.manualPolicy)window.dispatchEvent(new CustomEvent('cw-manual-policy',{detail:result.manualPolicy}));
 closeDialog('edit-dialog');message(result.sessionsInvalidated?'用户已更新，原会话已失效':'用户资源限制已生效');await load();
});
$('cancel-edit').onclick=()=>closeDialog('edit-dialog');
$('revoke').onclick=async()=>{try{await api('/api/system/users/'+editing+'/revoke','POST',{});closeDialog('edit-dialog');message('该用户全部会话已退出');await load();}catch(e){report(e);}};
let disposition,submittingGames=false;
const gameModes={'transfer':'移交游戏账号','transfer-delete':'移交游戏账号并删除用户','remove-delete':'删除用户及控制台关联账号'};
function showDisposition(){
 const mode=$('games-mode').value, move=mode.startsWith('transfer'),target=$('games-target');
 $('games-target-wrap').hidden=!move;target.required=move;
 $('games-confirm').disabled=!mode||move&&!target.value;
 $('games-confirm').textContent=mode?'确认'+gameModes[mode]:'确认';
 $('games-confirm').classList.toggle('danger',mode.endsWith('delete'));
 $('games-note').textContent=move?'交接时停止托管，接收方可按需恢复。移交可以超过接收方的账号名额。':mode==='remove-delete'&&disposition?.added?'将停止托管并移除这些游戏账号的控制台档案。游戏内角色保留。':'';
}
async function openDisposition(deleting){
 const source=editing,user=allUsers.find(u=>u.id===source);
 try{
   const preview=await api('/api/system/users/'+source+'/game-accounts');
   if(editing!==source||!$('edit-dialog').open||$('games-dialog').open)return;
   disposition={...preview,source};
   const pending=preview.pending, modes=pending?[pending.mode]:deleting?(preview.added?['','transfer-delete','remove-delete']:['remove-delete']):['transfer'];
   const mode=$('games-mode'),target=$('games-target');
   mode.replaceChildren(...modes.map(v=>new Option(v?gameModes[v]:'请选择处理方式',v)));mode.disabled=!!pending;
   $('games-mode-wrap').hidden=modes.length===1;
   target.replaceChildren(new Option('请选择接收用户',''),...allUsers.filter(u=>u.id!==source).map(u=>new Option(u.username+(u.enabled?'':'（已停用）'),u.id)));
   target.value=pending?.target||'';target.disabled=!!pending;
   $('games-title').textContent=pending?'继续上次交接':deleting?'删除系统用户':'移交游戏账号';
   $('games-summary').textContent=user.username+' · 已关联 '+preview.added+' 个游戏账号';
   showDisposition();$('games-dialog').showModal();
 }catch(error){report(error);}
}
$('games-mode').onchange=$('games-target').onchange=showDisposition;
$('transfer').onclick=()=>openDisposition(false);$('delete').onclick=()=>openDisposition(true);
$('games-cancel').onclick=()=>closeDialog('games-dialog');
$('games-dialog').addEventListener('cancel',event=>{if(submittingGames)event.preventDefault();});
work($('games-form'),async()=>{
 const {source,selection}=disposition,mode=$('games-mode').value,target=mode.startsWith('transfer')?$('games-target').value:null;
 if(submittingGames||!mode||mode.startsWith('transfer')&&!target)return;
 submittingGames=true;$('games-mode').disabled=$('games-target').disabled=$('games-cancel').disabled=true;
 try {
   const result=await api('/api/system/users/'+source+'/game-accounts','POST',{mode,target,selection,confirm:true});
   expandedUsers.delete(source);closeDialog('games-dialog');closeDialog('edit-dialog');
   message(result.mode==='remove-delete'?'用户已删除，已移除 '+result.count+' 个控制台账号':'已移交 '+result.count+' 个游戏账号'+(result.mode==='transfer-delete'?'，原系统用户已删除':''));
   await load();
 }finally{
   submittingGames=false;$('games-cancel').disabled=false;$('games-mode').disabled=$('games-target').disabled=!!disposition.pending;
 }
});
$('logout').onclick=async()=>{try{await api('/api/auth/logout','POST',{});if(state.enabled)window.systemAuth.expire();else window.systemAuth.changeIdentity();}catch(e){report(e);}};
work($('password-form'),async()=>{await api('/api/auth/password','POST',{currentPassword:$('current-password').value,password:$('own-password').value});if(state.enabled)window.systemAuth.expire(true);else window.systemAuth.changeIdentity();});
load().catch(e=>message(e.message,true));
setInterval(async()=>{try{const s=await api('/api/auth/status');if(s.authenticated!==state?.authenticated||s.initialized!==state?.initialized)await load();}catch{/* 下次轮询再次检查认证状态。 */}},5000);
`;
export const systemManagementMarkup = managementBody.replaceAll('id="','id="sys-').replaceAll('for="','for="sys-').replaceAll('aria-labelledby="','aria-labelledby="sys-');
export const systemUsersMarkup = usersBody.replaceAll('id="','id="sys-').replaceAll('for="','for="sys-').replaceAll('aria-labelledby="','aria-labelledby="sys-');
export const systemAuditMarkup = auditBody.replaceAll('id="','id="sys-').replaceAll('for="','for="sys-').replaceAll('aria-labelledby="','aria-labelledby="sys-');
export const systemManagementScript = '(()=>{'+common('sys-')+managementScript+'})();';
export const systemManagementCss = `
#tab-general>div,[data-general-panel],[data-general-panel] [data-slot="card"],[data-general-panel] [data-slot="card-content"],.system-management{min-width:0;max-width:100%;box-sizing:border-box}
.system-management .table-scroll{min-width:0;max-width:100%;overflow-x:auto}.system-management dialog .danger[type=submit]{background:#a22f25;border-color:#a22f25;color:#fff}
.system-management .muted{color:var(--muted)}.system-management p{margin:6px 0 10px}
.system-management .setup-command{overflow-wrap:anywhere}
.system-management dialog{width:min(540px,94vw);max-height:90dvh;overflow:auto;padding:20px;border:1px solid var(--line);border-radius:8px;background:#fff;color:var(--ink);box-shadow:0 12px 40px #102d3930}.system-management dialog::backdrop{background:#102d398c}body:has(.system-management dialog[open]){overflow:hidden}
.system-management section{border:0;border-top:1px solid var(--line);border-radius:0;padding:12px 0 0;margin:12px 0 0;background:transparent}
.system-management h2{font-size:14px;margin:0 0 8px}.system-management .fields{display:grid;grid-template-columns:1fr 1fr;gap:4px 12px}.system-management .fields>div{min-width:0}
.system-management label{display:block;margin:6px 0 4px}.system-management input:not([type=checkbox]),.system-management select{width:100%;max-width:100%}
.system-management .check{display:flex;gap:8px;align-items:center}.system-management .check input{width:auto;accent-color:var(--teal)}
.system-management button{font:inherit;min-height:30px;padding:4px 9px;border:1px solid var(--line);border-radius:3px;background:#fff;color:var(--ink);cursor:pointer}.system-management button[type=submit]{background:var(--teal);border-color:var(--teal);color:#fff}.system-management button.danger{color:#a22f25;border-color:#a22f25}.system-management button:disabled{opacity:.55;cursor:wait}
.system-management .actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.system-management .actions:has(>button[hidden]:only-child){display:none}
.system-management .table-scroll{overflow:auto}.system-management th,.system-management td{white-space:nowrap}.system-management [role=status]{overflow-wrap:anywhere}.system-management .error{color:#a22f25}.system-management [hidden]{display:none!important}
.system-management .pager{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:12px}.system-management .pager label{margin:0}.system-management .pager select{width:auto}.system-management .pager>span{margin-right:auto}
.system-title-actions:not([hidden]){display:flex;align-items:center;gap:4px;margin-inline-start:auto}
.system-management .user-game-counts{padding:4px 8px}.system-management .user-games-toggle{margin-left:4px;padding-inline:6px}.system-management .user-limits{grid-template-columns:repeat(auto-fit,minmax(min(100%,132px),1fr))}
@media(max-width:560px){.system-management .fields{grid-template-columns:1fr}}
`;
