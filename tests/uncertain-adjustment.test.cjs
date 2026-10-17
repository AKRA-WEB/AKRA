// Actual current W5 methods in a VM. Main verification and server are fictional;
// this is UI transport/lifecycle evidence, not signature, SQL or browser evidence.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const scripts=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m=>m[1]).filter(s=>s.trim());
const owner={id:'fixture-admin',name:'Fixture Admin',identityId:'10000000-0000-4000-8000-000000000011',sessionVersion:1,authorizationRevision:'fixture-revision',roles:['ADMIN'],perms:{'app-akra':['viewW5','manageProducts']}};
async function fixture(){
  let config,saved=0,logged=0,serverStock=14;
  const storage=new Map(),requests=[],alerts=[],toasts=[],timers=[];
  const window={location:{hostname:'fixture.invalid',search:'?sso=fictional-token',pathname:'/AKRA/'},history:{replaceState(){window.location.search='';}},addEventListener(){},removeEventListener(){},scrollTo(){},
    AkraModule:{embedded:false,isLocalPreview:()=>false,getToken:()=>'',authRequired(){},markSaved(){saved++;},verifySession:async appId=>{assert.equal(appId,'app-w5');return{...owner};}}};
  window.BMDialog={alert:async()=>true,cancel(){}};
  const context=vm.createContext({window,URLSearchParams,Date,console,document:{title:'Fixture',hidden:false,addEventListener(){},removeEventListener(){}},
    localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)},
    setTimeout:fn=>{timers.push(fn);return timers.length;},clearTimeout(){},setInterval:()=>0,clearInterval(){},
    fetch:(url,options)=>new Promise((resolve,reject)=>requests.push({url,options,resolve,reject})),
    Vue:{createApp:value=>{config=value;return{mount(){}};}}});
  for(const code of scripts)vm.runInContext(code,context);
  context.AppVersionGuard.blockIfStale=async()=>false;
  assert.equal(await context.verifyAccess(),true,'fictional Main boundary must verify before authorization');
  window.sendAppLog=()=>{logged++;};
  const app={...config.data(),isAuthorized:true,isOnline:true,isAdmin:true,loggedInUser:owner.name,products:[{id:1,name:'Fixture stock',stock:14,unit:'ชิ้น'}],history:[]};
  for(const [name,fn] of Object.entries(config.methods))app[name]=fn.bind(app);
  app.showAlert=(...args)=>alerts.push(args);app.triggerToast=message=>toasts.push(message);
  app.openAdjustModal(app.products[0]);app.adjustModal.newStock=15;
  return{context,window,app,storage,requests,alerts,toasts,timers,get saved(){return saved;},get logged(){return logged;},get serverStock(){return serverStock;},commit(){serverStock=15;}};
}
const tick=()=>new Promise(setImmediate);
const response=(body,status=200)=>({ok:status>=200&&status<300,status,json:async()=>body});
test('14.04 entry, version file and every local script cache stamp agree',()=>{
  const version=JSON.parse(fs.readFileSync(path.join(__dirname,'../version.json'),'utf8')).version;
  assert.equal(version,'20261014.04');assert.equal(html.match(/CURRENT_VERSION\s*=\s*"([^"]+)"/)[1],version);
  const local=[...html.matchAll(/<script\b[^>]*\bsrc="([^\"]+)"/g)].map(m=>m[1]).filter(src=>!/^https?:/.test(src));
  assert.equal(local.length,5);for(const src of local)assert.equal(new URL(src,'https://fixture.invalid/AKRA/').searchParams.get('v'),version,src);
});
function retained(f){
  assert.equal(f.app.products[0].stock,14,'uncertain response must not infer stock');
  assert.equal(f.app.adjustModal.show,true,'pending adjustment remains visible');
  assert.equal(f.app.adjustModal.newStock,15,'pending draft retained');
  assert.equal(f.app.history.length,0,'no invented history');
  assert.equal(f.toasts.length,0,'no success toast');assert.equal(f.saved,0,'must not mark saved');assert.equal(f.logged,0,'must not log success');
  assert.equal(f.app.isSubmitting,false);assert.equal(f.app.dataMutationPending,false);
}
function uncertain(f){
  assert.equal(f.alerts.length,1);assert.equal(f.alerts[0][0],'ตรวจสอบผลการบันทึก');
  assert.match(f.alerts[0][1],/ตรวจสอบยอดปัจจุบันก่อนลองบันทึกซ้ำ/);assert.equal(f.alerts[0][2],true);
}
for(const mode of ['truncated','throw','null','empty-object','array','boolean','missing-success','null-success','string-success','number-success','generic-500','empty-503','false-success-500','true-success-500'])test('adjustStock uncertain '+mode+' keeps draft and requires authoritative readback without replay',async()=>{
  const f=await fixture(),pending=f.app.saveAdjustStock();await tick();
  assert.equal(f.requests.length,1);assert.equal(JSON.parse(f.requests[0].options.body).action,'adjustStock');assert.equal(f.requests[0].options.method,'POST');
  f.commit();
  if(mode==='throw')f.requests[0].reject(new TypeError('fictional response lost'));
  else if(mode==='truncated')f.requests[0].resolve({ok:true,status:200,json:async()=>{throw new SyntaxError('fictional truncated JSON');}});
  else{const body={null:null,'empty-object':{},array:[],boolean:true,'missing-success':{newStock:15},'null-success':{success:null},'string-success':{success:'true'},'number-success':{success:1},'generic-500':{success:false,error:'internal_error'},'empty-503':{},'false-success-500':{success:false},'true-success-500':{success:true}}[mode];f.requests[0].resolve(response(body,mode.endsWith('500')?500:mode==='empty-503'?503:200));}
  await pending;
  retained(f);uncertain(f);assert.equal(f.serverStock,15);assert.equal(f.requests.length,1,'exactly one attempted write');
  f.app.isOnline=false;f.app.isOnline=true;await tick();
  assert.equal(f.requests.length,1,'reconnect must not replay adjustment');
  assert.equal(f.app.adjustModal.newStock,15,'reconnect retains draft');
  // The actual existing refresh fence makes an authoritative GET, never a replay.
  const read=f.app.loadData(true);await tick();assert.equal(f.requests.length,2);assert.match(f.requests[1].url,/action=getData/);assert.equal(f.requests[1].options.method,undefined);
  assert.equal(f.app.products[0].stock,14,'stock unchanged before read completes');
  f.requests[1].resolve(response({success:true,products:[{id:1,name:'Fixture stock',stock:f.serverStock,unit:'ชิ้น'}],history:[],pickList:[]}));await read;
  assert.equal(f.app.products[0].stock,15,'only authoritative readback changes displayed stock');
  assert.equal(f.app.adjustModal.newStock,15);assert.equal(f.app.adjustModal.show,true);assert.equal(f.saved,0);
  assert.equal(f.requests.filter(r=>r.options.method==='POST').length,1);
});
for(const [body,status,title] of [
  [{success:false,error:'invalid_stock'},400,'ข้อผิดพลาด'],
  [{success:false,error:'invalid_stock'},500,'ข้อผิดพลาด'],
  [{error:'invalid_stock'},500,'ข้อผิดพลาด'],
  [{error:'invalid_stock'},200,'ข้อผิดพลาด'],
  [{success:false,error:'permission_denied'},500,'ไม่มีสิทธิ์เข้าถึง'],
  [{error:'permission_denied'},200,'ไม่มีสิทธิ์เข้าถึง'],
  [{error:'admin_permission_required'},403,'ไม่มีสิทธิ์เข้าถึง'],
  [{success:false,error:'invalid_or_expired_token'},500,'เซสชันหมดอายุ'],
  [{error:'no_token'},401,'เซสชันหมดอายุ'],
  [null,401,'เซสชันหมดอายุ'],
  [null,403,'ไม่มีสิทธิ์เข้าถึง']
])test('explicit rejection '+status+' '+(body?.error||'status-only')+' keeps current error precedence',async()=>{
  const f=await fixture(),product=f.app.products[0],pending=f.app.saveAdjustStock();await tick();f.requests[0].resolve(response(body,status));await pending;
  assert.equal(f.requests.length,1);assert.equal(f.serverStock,14);assert.equal(product.stock,14);assert.equal(f.app.history.length,0);assert.equal(f.saved,0);assert.equal(f.toasts.length,0);assert.equal(f.alerts.at(-1)[0],title);
  if(title==='เซสชันหมดอายุ'){assert.equal(f.app.isAuthorized,false);assert.equal(f.app.products.length,0,'existing expiry path clears private UI');assert.equal(f.storage.has('akra_w5_session_token'),false);}
  assert.equal(f.alerts.some(a=>a[0]==='ตรวจสอบผลการบันทึก'),false,'definite rejection is not an uncertain-result warning');
});
for(const state of ['missing-owner','missing-token','not-authorized','preview','offline'])test('pre-send '+state+' sends zero requests',async()=>{
  const f=await fixture();
  if(state==='missing-owner')f.context.appUser=null;
  if(state==='missing-token')f.context.sessionToken='';
  if(state==='not-authorized')f.app.isAuthorized=false;
  if(state==='preview')f.window.isPreviewEnv=true;
  if(state==='offline')f.app.isOnline=false;
  await f.app.saveAdjustStock();assert.equal(f.requests.length,0);assert.equal(f.serverStock,14);assert.equal(f.app.products[0].stock,14);assert.equal(f.app.adjustModal.newStock,15);assert.equal(f.saved,0);
});
for(const mode of ['success','truncated','throw','malformed','explicit-rejection'])test('changed session suppresses '+mode+' old-owner response effects',async()=>{
  const f=await fixture(),pending=f.app.saveAdjustStock();await tick();assert.equal(f.requests.length,1);
  f.context.appUser={...owner,identityId:'10000000-0000-4000-8000-000000000012'};f.context.sessionToken='replacement-token';
  if(mode==='throw')f.requests[0].reject(Error('fictional lost reply'));
  else if(mode==='truncated')f.requests[0].resolve({ok:true,status:200,json:async()=>{throw Error('fictional truncated reply');}});
  else f.requests[0].resolve(response(mode==='success'?{success:true}:mode==='malformed'?{}:{success:false,error:'permission_denied'},mode==='explicit-rejection'?403:200));
  await pending;assert.equal(f.requests.length,1);retained(f);assert.equal(f.alerts.length,0,'old-owner result must not alert replacement owner');
});
for(const changed of ['owner-only','token-only','missing-token'])test(changed+' during adjust suppresses late uncertain warning',async()=>{
  const f=await fixture(),pending=f.app.saveAdjustStock();await tick();assert.equal(f.requests.length,1);
  if(changed==='owner-only')f.context.appUser={...owner,identityId:'10000000-0000-4000-8000-000000000012'};
  else f.context.sessionToken=changed==='missing-token'?'':'replacement-token';
  f.requests[0].resolve(response({}));await pending;retained(f);assert.equal(f.alerts.length,0);assert.equal(f.requests.length,1);
});
test('definite successful adjust retains original stock/history/success behavior',async()=>{
  const f=await fixture(),pending=f.app.saveAdjustStock();await tick();f.commit();f.requests[0].resolve(response({success:true}));await pending;
  assert.equal(f.requests.length,1);assert.equal(f.app.products[0].stock,15);assert.equal(f.app.adjustModal.show,false);assert.equal(f.app.history.length,1);assert.equal(f.app.history[0].type,'adjust');assert.equal(f.saved,1);assert.equal(f.logged,1);assert.equal(f.toasts.length,1);assert.equal(f.alerts.length,0);
});
for(const mode of ['throw','truncated','explicit','legacy-object'])test('non-adjust transaction '+mode+' retains ordinary transport contract',async()=>{
  const f=await fixture(),pending=f.app.apiCall({action:'transaction'});await tick();
  if(mode==='throw')f.requests[0].reject(Error('fictional network error'));
  else if(mode==='truncated')f.requests[0].resolve({ok:true,status:200,json:async()=>{throw Error('fictional truncated reply');}});
  else f.requests[0].resolve(response(mode==='explicit'?{success:false,error:'invalid_qty'}:{}));
  const result=await pending;assert.equal(f.requests.length,1);
  if(mode==='legacy-object'){assert.ok(result);assert.equal(f.saved,1);assert.equal(f.alerts.length,0);}
  else{assert.equal(result,false);assert.equal(f.alerts[0][0],'ข้อผิดพลาด');assert.equal(f.alerts[0][1],mode==='explicit'?'invalid_qty':'เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์');assert.equal(f.saved,0);}
});
for(const status of [401,403])for(const kind of ['truncated','non-JSON'])test('adjustStock '+status+' '+kind+' reply retains definite HTTP denial',async()=>{
  const f=await fixture(),product=f.app.products[0],pending=f.app.saveAdjustStock();await tick();assert.equal(f.requests.length,1);
  f.requests[0].resolve({ok:false,status,json:async()=>{throw new SyntaxError(kind==='truncated'?'Unexpected end of JSON input':'Unexpected token < in HTML error page');}});await pending;
  assert.equal(f.requests.length,1);assert.equal(f.serverStock,14);assert.equal(product.stock,14);assert.equal(f.saved,0);assert.equal(f.logged,0);assert.equal(f.toasts.length,0);assert.equal(f.app.history.length,0);assert.equal(f.app.adjustModal.newStock,15);
  assert.equal(f.alerts.length,1);assert.equal(f.alerts[0][0],status===401?'เซสชันหมดอายุ':'ไม่มีสิทธิ์เข้าถึง');assert.equal(f.alerts[0][2],true);
  assert.equal(f.alerts.some(a=>a[0]==='ตรวจสอบผลการบันทึก'),false);
  assert.equal(f.app.isAuthorized,status!==401);assert.equal(f.app.products.length,status===401?0:1);assert.equal(f.storage.has('akra_w5_session_token'),status!==401);
  assert.equal(f.app.isSubmitting,false);assert.equal(f.app.dataMutationPending,false);
});
for(const status of [401,403])for(const changed of ['owner-only','token-only','missing-token','owner-and-token'])test('late '+status+' unparseable denial after '+changed+' has zero new-owner effects',async()=>{
  const f=await fixture(),pending=f.app.saveAdjustStock();await tick();
  if(changed==='owner-only'||changed==='owner-and-token')f.context.appUser={...owner,identityId:'10000000-0000-4000-8000-000000000012'};
  if(changed!=='owner-only'){f.context.sessionToken=changed==='missing-token'?'':'replacement-token';f.storage.set('akra_w5_session_token',f.context.sessionToken);}
  const currentToken=f.storage.get('akra_w5_session_token');
  f.requests[0].resolve({ok:false,status,json:async()=>{throw new SyntaxError('fictional HTML rejection');}});await pending;
  assert.equal(f.requests.length,1);retained(f);assert.equal(f.alerts.length,0);assert.equal(f.app.isAuthorized,true);assert.equal(f.storage.get('akra_w5_session_token'),currentToken,'old-owner denial cannot clear replacement session');
});
for(const status of [401,403])test('non-adjust '+status+' unparseable reply retains ordinary connection error',async()=>{
  const f=await fixture(),pending=f.app.apiCall({action:'transaction'});await tick();
  f.requests[0].resolve({ok:false,status,json:async()=>{throw new SyntaxError('fictional HTML rejection');}});
  assert.equal(await pending,false);assert.equal(f.requests.length,1);assert.equal(f.alerts[0][0],'ข้อผิดพลาด');assert.equal(f.alerts[0][1],'เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์');assert.equal(f.app.isAuthorized,true);assert.equal(f.app.products.length,1);assert.equal(f.saved,0);assert.equal(f.storage.get('akra_w5_session_token'),'fictional-token');
});
for(const action of ['adjustStock','transaction'])for(const [status,error,title] of [
  [401,'permission_denied','เซสชันหมดอายุ'],
  [401,'admin_permission_required','เซสชันหมดอายุ'],
  [403,'invalid_or_expired_token','เซสชันหมดอายุ'],
  [403,'no_token','เซสชันหมดอายุ']
])test(action+' conflicting HTTP'+status+'/'+error+' retains existing expiry-first precedence',async()=>{
  const f=await fixture(),product=f.app.products[0],pending=action==='adjustStock'?f.app.saveAdjustStock():f.app.apiCall({action});await tick();
  f.requests[0].resolve(response({success:false,error},status));await pending;
  assert.equal(f.requests.length,1);assert.equal(f.alerts.at(-1)[0],title);assert.equal(f.app.isAuthorized,false);assert.equal(f.app.products.length,0);assert.equal(f.storage.has('akra_w5_session_token'),false);assert.equal(product.stock,14);assert.equal(f.saved,0);assert.equal(f.toasts.length,0);assert.equal(f.logged,0);
});
