import fs from 'node:fs';import vm from 'node:vm';import assert from 'node:assert/strict';
const source=fs.readFileSync(new URL('../src/world-map-ui.js',import.meta.url),'utf8');
const view=source.slice(source.indexOf('function mapViewBox(){'),source.indexOf('function mapZoom('));
const gestures=source.slice(source.indexOf('function beginMapDrag('),source.indexOf("$('world-map').addEventListener('wheel'"));
function fixture(){
 const handlers=new Map(),windowHandlers=new Map(),captures=new Set(),classes=new Set(),attributes={};let time=1000;
 const svg={classList:{add:c=>classes.add(c),remove:c=>classes.delete(c)},setPointerCapture:id=>captures.add(id),hasPointerCapture:id=>captures.has(id),releasePointerCapture:id=>{captures.delete(id);handlers.get('lostpointercapture')?.({pointerId:id,target:svg});},getBoundingClientRect:()=>({left:0,top:0,width:400,height:400}),setAttribute:(key,value)=>attributes[key]=value,addEventListener:(name,fn)=>handlers.set(name,fn)};
 const slider={value:'1'},context=vm.createContext({Map,Date:{now:()=>time},$:id=>id==='world-map'?svg:id==='world-map-scroll'?{clientWidth:400,clientHeight:400}:slider,window:{addEventListener:(key,fn)=>windowHandlers.set(key,fn)}});
 vm.runInContext("let worldMapData={width:240,height:240},worldMapView={x:120,y:120,zoom:1},worldMapDrag=null,worldMapPinch=null,worldMapDraggedAt=0;const worldMapPointers=new Map();function drawWorldMap(){applyMapView();}"+view+gestures,context);
 const state=()=>JSON.parse(vm.runInContext('JSON.stringify({view:worldMapView,drag:worldMapDrag,pinch:worldMapPinch,points:worldMapPointers.size,draggedAt:worldMapDraggedAt})',context));
 const event=(name,id,x=200,y=200,extra={})=>{time+=10;handlers.get(name)({type:name,pointerId:id,clientX:x,clientY:y,pointerType:'touch',button:0,target:svg,preventDefault(){},...extra});};
 return {event,state,svg,classes,captures,attributes,windowHandlers};
}
let passed=0;const test=(name,run)=>{run();passed++;console.log('通过：'+name);};
test('双指放大和缩小围绕触点中心，缩放范围1至8',()=>{
 const f=fixture();f.event('pointerdown',1,160,200);f.event('pointerdown',2,240,200);f.event('pointermove',1,120,200);f.event('pointermove',2,280,200);
 assert.equal(f.state().view.zoom,2);assert.equal(f.state().view.x,120);assert.equal(f.state().view.y,120);
 f.event('pointermove',1,-2000,200);f.event('pointermove',2,2400,200);assert.equal(f.state().view.zoom,8);
 f.event('pointermove',1,199,200);f.event('pointermove',2,201,200);assert.equal(f.state().view.zoom,1);
});
test('双指转单指继续拖动，松开后无残留捕获并抑制误点击',()=>{
 const f=fixture();f.event('pointerdown',1,160,200);f.event('pointerdown',2,240,200);f.event('pointermove',1,120,200);f.event('pointermove',2,280,200);f.event('pointerup',2,280,200);
 const before=f.state().view.x;f.event('pointermove',1,150,200);assert(f.state().view.x<before);f.event('pointerup',1,150,200);
 assert.equal(f.state().points,0);assert.equal(f.captures.size,0);assert.equal(f.state().drag,null);assert(!f.classes.has('is-dragging'));assert(f.state().draggedAt>0);
});
test('从标记的隐式捕获转到SVG不会取消手势；真正丢失捕获会清理',()=>{
 const f=fixture();f.event('pointerdown',1,160,200);f.event('pointerdown',2,240,200);
 f.event('lostpointercapture',1,160,200,{target:{nodeName:'polygon'}});assert.equal(f.state().points,2);
 f.captures.delete(1);f.event('lostpointercapture',1);assert.equal(f.state().points,0);assert.equal(f.state().pinch,null);
});
test('触控取消与窗口失焦均清理；单次点击不被当成拖动',()=>{
 const f=fixture();f.event('pointerdown',1);f.event('pointerup',1);assert.equal(f.state().draggedAt,0);
 f.event('pointerdown',1,160);f.event('pointerdown',2,240);f.event('pointercancel',1);assert.equal(f.state().points,0);assert.equal(f.captures.size,0);
 f.event('pointerdown',3);f.event('pointermove',3,220,220);f.windowHandlers.get('blur')();assert.equal(f.state().points,0);assert(!f.classes.has('is-dragging'));
});
test('点位增删换序时保留未变化的标记节点',()=>{
 const sync=vm.runInNewContext(source.slice(source.indexOf('function syncMapRows('),source.indexOf('function drawWorldMap('))+'\nsyncMapRows');
 const nodes=[];
 const root={get firstElementChild(){return nodes[0]??null;},insertBefore(node,at){
  node.remove();nodes.splice(at?nodes.indexOf(at):nodes.length,0,node);
 }};
 const make=row=>({row,remove(){const index=nodes.indexOf(this);if(index>=0)nodes.splice(index,1);},
  get nextElementSibling(){return nodes[nodes.indexOf(this)+1]??null;}});
 const first={key:'first'},second={key:'second'},third={key:'third'};
 sync(root,[first,second,third],row=>row.key,make);
 const stable=nodes[1];
 sync(root,[second,{...first,detail:'更新'},{key:'fourth'}],row=>row.key,make);
 assert.equal(nodes[0],stable);
 assert.deepEqual(nodes.map(node=>node.row.key),['second','first','fourth']);
 assert.equal(nodes[1].row.detail,'更新');
});
console.log('地图触控事件专项 '+passed+'/'+passed+' 通过；不替代手机真机触控验证');
