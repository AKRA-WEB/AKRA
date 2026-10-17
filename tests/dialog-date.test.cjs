// Actual Vue caller/API payloads; no live APIs. Dialog layout/focus verified by root real browser.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {rig,tick}=require('./helpers/bm-dialog-runtime.cjs');
function page(){
 const f=rig();let config;const storage=new Map(),calls=[];
 f.c.Vue={createApp(value){config=value;return{mount(){}};}};f.c.localStorage={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)};
 f.c.fetch=()=>{};f.document.title='Fixture';f.document.hidden=false;f.document.removeEventListener=()=>{};
 f.window.location={hostname:'fixture.invalid',pathname:'/AKRA/',search:''};f.window.AkraModule={getToken:()=>'',sessionStamp:()=> 'main-stamp'};
 const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');for(const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi))if(match[1].trim())f.run(match[1]);
 f.run(fs.readFileSync(path.join(__dirname,'../js/bm-date-display.js'),'utf8'));f.c.appUser={id:'u1',identityId:'fixture-owner'};f.c.currentUser='Test';f.c.sessionToken='token';
 const app={...config.data()};for(const[name,fn]of Object.entries(config.methods))app[name]=fn.bind(app);app.isAuthorized=true;app.triggerToast=()=>{};app.apiCall=async payload=>{calls.push(payload);return false;};
 return{...f,app,calls,storage,config};
}
test('W5 existing delete/undo/pick confirmations cancel without any mutations',async()=>{
 for(const[name,arg]of [['confirmDelete',{id:4,name:'Product'}],['confirmRemovePickList',{pickId:7,productName:'Product',qty:2}],['confirmUndo',{type:'in',productName:'Product',qty:2}]]){const f=page();f.app.products=[{id:4,name:'Product',stock:5}];f.app[name](arg);f.button('ยกเลิก').dispatch('click');await tick();assert.equal(f.calls.length,0,name);assert.equal(f.native.length,0);}
});
test('W5 confirm sends original deletion/pick/reversal payload once and locks repeated activations',async()=>{
 for(const[name,arg,expected]of [['confirmDelete',{id:4,name:'Product'},{action:'deleteProduct',productId:4}],['confirmRemovePickList',{pickId:7,productName:'Product',qty:2},{action:'removePickList',pickId:7}],['confirmUndo',{type:'in',productName:'Product',qty:2},{action:'transaction',productId:4,productName:'Product [ยกเลิก]',type:'out',qty:2,user:'Test'}]]){
  const f=page();f.app.products=[{id:4,name:'Product',stock:5}];f.app.loggedInUser='Test';let finish;f.app.apiCall=payload=>{f.calls.push(payload);return new Promise(resolve=>finish=resolve);};f.app[name](arg);f.app[name](arg);f.button('ยืนยัน').dispatch('click');await tick();f.app[name](arg);assert.equal(f.calls.length,1,name);assert.equal(JSON.stringify(f.calls[0]),JSON.stringify(expected));finish(false);await tick();assert.equal(f.calls.length,1);
 }
});
test('W5 owner/token/Main stamp/raw stored session change across confirmation fences original action',async()=>{
 for(const change of ['owner','token','main','stored','busy']){const f=page();f.app.confirmDelete({id:4,name:'Product'});if(change==='owner')f.c.appUser={id:'u2'};if(change==='token')f.c.sessionToken='new';if(change==='main')f.window.AkraModule.sessionStamp=()=> 'replacement';if(change==='stored')f.storage.set('akra_w5_session_token','replacement');if(change==='busy')f.app.isSubmitting=true;f.button('ยืนยัน').dispatch('click');await tick();assert.equal(f.calls.length,0,change);}
});
test('a stale W5 confirmation gives generic feedback on the still-authorized visible page only',async()=>{
 for(const change of ['owner','token','main','stored']){
  const f=page(),toasts=[];f.app.triggerToast=message=>toasts.push(message);const pending=f.app.confirmDelete({id:4,name:'Private old product'});
  if(change==='owner')f.c.appUser={id:'replacement'};if(change==='token')f.c.sessionToken='replacement';if(change==='main')f.window.AkraModule.sessionStamp=()=> 'replacement';if(change==='stored')f.storage.set('akra_w5_session_token','replacement');
  f.button('ยืนยัน').dispatch('click');await pending;await tick();assert.equal(f.calls.length,0,change);assert.equal(toasts.length,1,change);assert.match(toasts[0],/ยกเลิกการยืนยัน/);assert.doesNotMatch(toasts[0],/Private old product|สำเร็จ/);assert.equal(f.dialog(),undefined);
 }
});
test('W5 canceled, retired, hidden or unmounted confirmation cannot toast into another page',async()=>{
 for(const boundary of ['cancel','unauthorized','hidden','unmounted']){
  const f=page(),toasts=[];f.app.triggerToast=message=>toasts.push(message);f.app.confirmDelete({id:4,name:'Private old product'});
  if(boundary!=='cancel')f.c.appUser={id:'replacement'};
  if(boundary==='unauthorized')f.app.isAuthorized=false;if(boundary==='hidden')f.document.hidden=true;if(boundary==='unmounted')f.config.unmounted.call(f.app);
  f.button(boundary==='cancel'?'ยกเลิก':'ยืนยัน').dispatch('click');await tick();assert.equal(f.calls.length,0,boundary);assert.equal(toasts.length,0,boundary);
 }
});
test('W5 display uses BE without changing date keys, today filtering, export format or API date payload',()=>{
 const f=page(),date='2026-10-12';assert.equal(f.app.formatThaiDisplayDate(date),'12 ต.ค. 2569');assert.equal(f.app.formatThaiDisplayDate('12/10/2569'),'12 ต.ค. 2569');assert.equal(f.app.formatDisplayDate(date),'12/10/26');assert.equal(f.app.formatDate('2026-10-11T18:00:00Z'),'12/10/26 - 01:00:00');assert.equal(date,'2026-10-12');
});
test('W5 destructive and warning confirmations retain their semantic variants',async()=>{
 const f=page();f.app.confirmDelete({id:4,name:'Product'});assert.equal(f.dialog().attributes['data-variant'],'danger');assert.match(f.button('ยืนยัน').style.cssText,/#be123c/);f.button('ยกเลิก').dispatch('click');await tick();
 f.app.showConfirmUI('คำเตือน','สต็อกอาจไม่พอ','bg-amber-500','fas fa-exclamation-circle text-amber-500',()=>{},{});assert.equal(f.dialog().attributes['data-variant'],'warning');assert.match(f.button('ยืนยัน').style.cssText,/#92400e/);f.button('ยกเลิก').dispatch('click');await tick();
});
test('W5 error and informational alerts retain variants; simultaneous alerts are both shown in order',async()=>{
 const f=page();const first=f.app.showAlert('ข้อผิดพลาด','ข้อความแรก',true),second=f.app.showAlert('แจ้งเตือน','ข้อความที่สอง',false);
 assert.equal(f.dialog().attributes['data-variant'],'danger');assert.equal(f.dialog().children[1].textContent,'ข้อความแรก');f.button('ตกลง').dispatch('click');await first;await tick();
 assert.ok(f.dialog(),'the queued alert remains available');assert.equal(f.dialog().attributes['data-variant'],'default');assert.equal(f.dialog().children[1].textContent,'ข้อความที่สอง');f.button('ตกลง').dispatch('click');assert.equal(await second,true);assert.equal(f.dialog(),undefined);
});
test('queued alerts opened by a retired session are canceled without being shown',async()=>{
 const f=page();const first=f.app.showAlert('ข้อผิดพลาด','ข้อความแรก'),second=f.app.showAlert('ข้อผิดพลาด','ข้อความเก่า');f.c.sessionToken='replacement-token';f.window.BMDialog.cancel();await Promise.all([first,second]);assert.equal(f.dialog(),undefined);
});
test('login retirement continues after a same-owner alert is canceled',async()=>{
 const f=page(),routes=[];f.window.AkraModule.authRequired=url=>routes.push(url);f.storage.set('akra_w5_session_token','token');
 const pending=f.c.redirectToLogin('เข้าสู่ระบบใหม่','token');assert.ok(f.dialog());f.window.BMDialog.cancel();await pending;
 assert.equal(routes.length,1);assert.equal(f.c.appUser,null);assert.equal(f.c.sessionToken,null);assert.equal(f.storage.has('akra_w5_session_token'),false);
});
test('a settled login alert cannot route a replacement owner, token, Main stamp or stored session',async()=>{
 for(const change of ['owner','token','main','stored']){
  const f=page(),routes=[];f.window.AkraModule.authRequired=url=>routes.push(url);const pending=f.c.redirectToLogin('เข้าสู่ระบบใหม่','token');
  if(change==='owner')f.c.appUser={id:'replacement'};if(change==='token')f.c.sessionToken='replacement';if(change==='main')f.window.AkraModule.sessionStamp=()=> 'replacement';if(change==='stored')f.storage.set('akra_w5_session_token','replacement');
  f.window.BMDialog.cancel();await pending;assert.equal(routes.length,0,change);
 }
});
test('a mandatory version update continues after same-owner dialog cancellation',async()=>{
 const f=page(),reloads=[];f.window.location.href='https://fixture.invalid/AKRA/';f.window.location.replace=url=>reloads.push(url);f.c.fetch=async()=>({ok:true,json:async()=>({version:'new-version'})});
 const pending=f.c.checkAppVersion();await tick();assert.ok(f.dialog());f.window.BMDialog.cancel();assert.equal(await pending,false);assert.equal(reloads.length,1);assert.match(reloads[0],/update=/);
});
test('old version-read and dialog completions cannot reload a replacement session',async()=>{
 for(const boundary of ['fetch','dialog'])for(const change of ['owner','token','main','stored']){
  const f=page(),reloads=[];f.window.location.href='https://fixture.invalid/AKRA/';f.window.location.replace=url=>reloads.push(url);let finish;
  f.c.fetch=()=>new Promise(resolve=>finish=resolve);const pending=f.c.checkAppVersion();
  const replace=()=>{if(change==='owner')f.c.appUser={id:'replacement'};if(change==='token')f.c.sessionToken='replacement';if(change==='main')f.window.AkraModule.sessionStamp=()=> 'replacement';if(change==='stored')f.storage.set('akra_w5_session_token','replacement');};
  if(boundary==='fetch')replace();finish({ok:true,json:async()=>({version:'new-version'})});await tick();if(boundary==='dialog')replace();f.window.BMDialog.cancel();await pending;assert.equal(reloads.length,0,boundary+'/'+change);
 }
});
