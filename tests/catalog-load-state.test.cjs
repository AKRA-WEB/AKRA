// Actual Vue read methods and computed view state; every fetch is synthetic.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const scripts=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m=>m[1]).filter(s=>s.trim());
function fixture(){
 let config;const requests=[],storage=new Map(),alerts=[];
 const c=vm.createContext({console,Date,Promise,window:{},document:{hidden:false,addEventListener(){},removeEventListener(){}},
  localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
  fetch:(url,options)=>new Promise((resolve,reject)=>requests.push({resolve,reject})),Vue:{createApp(value){config=value;return{mount(){}};}}});
 scripts.forEach(s=>vm.runInContext(s,c));c.appUser={id:'fixture',identityId:'10000000-0000-4000-8000-000000000011',sessionVersion:1,authorizationRevision:'one'};c.sessionToken='fixture-token';
 const app={...config.data()};for(const[name,fn]of Object.entries(config.methods))app[name]=fn.bind(app);
 for(const[name,fn]of Object.entries(config.computed))Object.defineProperty(app,name,{get:()=>fn.call(app)});
 app.isAuthorized=true;app.showAlert=(...args)=>alerts.push(args);
 const reply=(index,products=[],status=200)=>requests[index].resolve({ok:status<400,status,json:async()=>({success:status<400,products,history:[],pickList:[],reason:status===500?'internal_error':undefined})});
 return{c,app,requests,reply,alerts};
}
test('initial pending and failed read cannot be presented as successful empty; read retry clears error',async()=>{
 const f=fixture();const pending=f.app.loadData();assert.equal(f.app.catalogLoadState,'loading');
 f.reply(0,[],500);await pending;assert.equal(f.app.catalogLoadState,'error');assert.equal(f.app.loadError.title,'ระบบขัดข้องชั่วคราว');
 const retry=f.app.loadData();const duplicate=f.app.loadData();assert.equal(f.requests.length,2);assert.equal(f.app.catalogLoadState,'loading');
 f.reply(1);await Promise.all([retry,duplicate]);assert.equal(f.app.catalogLoadState,'ready');assert.equal(f.app.loadError,null);assert.equal(f.app.filteredCatalogProducts.length,0);
});
test('cached empty and existing data survive silent failures without empty/error flash or stale overwrite',async()=>{
 const f=fixture();f.c.cached={products:[],history:[],pickList:[]};vm.runInContext("setCache('AKRA_WMS_DATA',cached)",f.c);
 const initial=f.app.loadData();assert.equal(f.app.catalogLoadState,'ready');f.reply(0);await initial;
 const silent=f.app.loadData(true);assert.equal(f.app.catalogLoadState,'ready');f.requests[1].reject(new TypeError('offline'));await silent;
 assert.equal(f.app.catalogLoadState,'ready');assert.equal(f.app.loadError,null);
 const success=f.app.loadData(true);f.reply(2,[{id:1,name:'สินค้าเดิม',stock:4}]);await success;
 const late=f.app.loadData(true);f.app.dataRevision++;f.reply(3,[{id:2,name:'stale',stock:9}]);await late;assert.equal(f.app.products[0].id,1);
});
test('network and timeout use recoverable read wording; typed transaction fields remain',async()=>{
 for(const error of [new TypeError('offline'),Object.assign(new Error('deadline'),{name:'AbortError'})]){
  const f=fixture();f.app.form.qty=7;const pending=f.app.loadData();f.requests[0].reject(error);await pending;
  assert.equal(f.app.loadError.title,'เชื่อมต่อไม่ได้');assert.equal(f.app.form.qty,7);assert.equal(f.alerts.length,0,'read errors stay inline');
 }
});
test('cached foreground failure retains data and fields; silent success clears the visible read error',async()=>{
 const f=fixture();f.c.cached={products:[{id:1,name:'cached',stock:8}],history:[],pickList:[]};vm.runInContext("setCache('AKRA_WMS_DATA',cached)",f.c);f.app.form.qty=3;
 const pending=f.app.loadData();assert.equal(f.app.dataLoaded,true);assert.equal(f.app.filteredCatalogProducts.length,1);
 f.reply(0,[],500);await pending;assert.equal(f.app.catalogLoadState,'ready');assert.equal(f.app.dataLoaded,true);assert.equal(f.app.filteredCatalogProducts.length,1);assert.equal(f.app.loadError.title,'ระบบขัดข้องชั่วคราว');assert.equal(f.app.products[0].stock,8);assert.equal(f.app.form.qty,3);
 const refresh=f.app.loadData(true);f.reply(1,[{id:1,name:'fresh',stock:9}]);await refresh;assert.equal(f.app.catalogLoadState,'ready');assert.equal(f.app.dataLoaded,true);assert.equal(f.app.filteredCatalogProducts.length,1);assert.equal(f.app.products[0].stock,9);assert.equal(f.app.loadError,null);assert.equal(f.app.form.qty,3);
});
