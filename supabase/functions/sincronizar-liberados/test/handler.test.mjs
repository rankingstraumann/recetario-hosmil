import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {createHandler} from '../handler.mjs';
function setup({auth=true,access=true,rpcError=false}={}) {
 const calls=[];const getEnv=k=>({SUPABASE_URL:'http://localhost',SUPABASE_ANON_KEY:'test-anon',SUPABASE_SERVICE_ROLE_KEY:'test-service'})[k];
 const createClient=(url,key,options)=>({auth:{getUser:async()=>({data:{user:auth?{id:'actor-validado-en-servidor'}:null},error:auth?null:{code:'bad-jwt'}})},rpc:async(name,args)=>{calls.push({key,name,args});if(name==='pago_liberaciones_acceso')return{data:access};return rpcError?{error:{code:'40001',message:'never expose internals'}}:{data:{aplicado:args.p_aplicar,contadores:{actualizado:1},filas:[]}};}});
 return {handler:createHandler({createClient,getEnv}),calls};
}
function req({mode='execute',name='chat.txt',text='[21/12/26, 09:00] Finanzas: 3042233487 se ha liberado.',bytes}={}){const f=new FormData();f.set('file',new File([bytes||text],name));f.set('mode',mode);f.set('p_actor','forged-actor');return new Request('http://localhost',{method:'POST',headers:{Authorization:'Bearer ficticio'},body:f});}
test('no JWT rejected before parsing',async()=>{const x=setup();const r=await x.handler(new Request('http://localhost',{method:'POST'}));assert.equal(r.status,401);assert.equal(x.calls.length,0);});
test('invalid JWT rejected',async()=>{const x=setup({auth:false});assert.equal((await x.handler(req())).status,401);assert.equal(x.calls.length,0);});
test('nonoperator rejected before service role',async()=>{const x=setup({access:false});assert.equal((await x.handler(req())).status,403);assert.equal(x.calls.length,1);});
test('execute parses server-side; actor cannot be overridden',async()=>{const x=setup();const r=await x.handler(req());assert.equal(r.status,200);const call=x.calls.at(-1);assert.equal(call.key,'test-service');assert.equal(call.args.p_actor,'actor-validado-en-servidor');assert.equal(call.args.p_aplicar,true);assert.equal(call.args.p_operaciones[0].sap,'3042233487');});
test('preview explicitly read-only',async()=>{const x=setup();assert.equal((await x.handler(req({mode:'preview'}))).status,200);assert.equal(x.calls.at(-1).args.p_aplicar,false);});
test('unknown mode rejected',async()=>{const x=setup();assert.equal((await x.handler(req({mode:'inventado'}))).status,400);assert.equal(x.calls.length,1);});
test('ZIP parsed by same handler',async()=>{const x=setup();const r=await x.handler(req({name:'chat.zip',bytes:readFileSync(new URL('./fixtures/strict-valid.zip',import.meta.url))}));assert.equal(r.status,200);assert.equal(x.calls.at(-1).args.p_operaciones[0].sap,'3042233487');});
test('conversation without explicit release changes nothing',async()=>{const x=setup();assert.equal((await x.handler(req({text:'[21/12/26, 09:00] Finanzas: Buenos días'}))).status,422);assert.equal(x.calls.length,1);});
test('DB error never leaks internal details',async()=>{const x=setup({rpcError:true});const r=await x.handler(req());assert.equal(r.status,500);assert.equal((await r.json()).code,'sincronizacion_no_completada');});
test('unsupported HTTP method and OPTIONS',async()=>{const x=setup();assert.equal((await x.handler(new Request('http://localhost'))).status,405);assert.equal((await x.handler(new Request('http://localhost',{method:'OPTIONS'}))).status,200);});
