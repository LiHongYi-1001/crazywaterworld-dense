// 独立只读地图验收：使用明确标注的模拟参与者，无真实游戏连接。
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'cw-map-preview-'));process.env.CW_DATA_DIR=directory;
const {commentsEighteenFixture}=await import('./fixtures/comments-eighteen.mjs');const f=await commentsEighteenFixture();
f.responses.CityDefenceRequest={fleets:[{name:'测试驻军甲（模拟）',guildIdx:1,power:12345678,isNpc:false},{name:'测试驻军乙（模拟）',guildIdx:2,power:8765432,isNpc:false},{name:'测试NPC（模拟）',guildIdx:1,power:50000,isNpc:true}]};
f.responses.TreasureLootDefenceRequest={fleets:[{name:'测试驻场舰队（模拟）',guildIdx:2,power:7654321,isNpc:false}]};
f.responses.TreasureLootListRequest.treasure[0].reward={asset:[{id:'GOLD',num:11580},{id:'RUBY',num:90}]};
const {GameClient}=await import('../src/client.mjs');const connected=new Set();
Object.defineProperty(GameClient.prototype,'connected',{get(){return connected.has(this);}});
GameClient.prototype.connect=async function(){connected.add(this);return{playerInfo:f.player};};
GameClient.prototype.request=async function(name,body,response){return f.client.request(name,body,response);};
GameClient.prototype.send=()=>{};GameClient.prototype.sendWatch=async()=>{throw Error('地图验收禁止游戏写入');};GameClient.prototype.stop=function(){connected.delete(this);this.stopping=true;};
const {saveStore}=await import('../src/accounts.mjs');saveStore({version:1,activeId:'map-fixture',accounts:[{id:'map-fixture',label:'地图验收（模拟账号）',url:'ws://127.0.0.1:1',login:{},automation:{enabled:false}}]});
const {createConsole}=await import('../src/server.mjs');const app=createConsole({port:0}),url=await app.listen();
console.log(JSON.stringify({url,browserUrl:url.replace('127.0.0.1','localhost'),city:f.targetCity,treasure:101,pid:process.pid}));
let closing=false;
async function close(){if(closing)return;closing=true;clearTimeout(timer);app.server.closeAllConnections();await app.close();const target=fs.realpathSync(directory),root=fs.realpathSync(os.tmpdir());if(path.dirname(target)!==root||!path.basename(target).startsWith('cw-map-preview-'))throw Error('测试目录边界不匹配');fs.rmSync(target,{recursive:true,force:true});process.exit(0);}
const timer=setTimeout(close,30*60*1000);process.on('SIGINT',close);process.on('SIGTERM',close);process.stdin.resume();process.stdin.on('data',chunk=>{if(chunk.toString().trim()==='stop')void close();});
