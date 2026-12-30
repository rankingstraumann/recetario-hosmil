import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {handle, safeLog} from '../logic.ts';
import {autenticacionProveedorOk} from '../respuesta.ts';
const SECRET='whsec_'+Buffer.from('offline-webhook-key-not-a-real-secret').toString('base64');
const NOW=Date.UTC(2026,9,17,19,0,0),TOKEN='a'.repeat(32),DOMAIN='payments.example.invalid';
const CS='cs@example.invalid',FIN='finance@example.invalid';
function entry({from=CS,to=[`reply+${TOKEN}@${DOMAIN}`],type='email.received',message='msg_001',timestamp=String(NOW/1000)}={}){
 const rawBody=JSON.stringify({type,data:{from,to,email_id:'email_001',message_id:message}}),svixId='evt_offline_001';
 return {rawBody,svixId,svixTimestamp:timestamp,svixSignature:'v1,'+createHmac('sha256',Buffer.from(SECRET.slice(6),'base64')).update(`${svixId}.${timestamp}.${rawBody}`).digest('base64')};
}
function setup({role='customer_service',receives=true,body,resolveError=false,registerError=false,result='registrado',known=true}={}){
 const calls=[],logs=[];let bodies=0,contexts=0;
 const deps={cfg:{webhookSecret:SECRET,replyDomain:DOMAIN},now:()=>NOW,log:o=>logs.push(o),
 rpc:async(name,args)=>{calls.push({name,args});
 if(name==='pago_gestion_resolver_respuesta')return resolveError?{error:{code:'XX'},data:null}:{error:null,data:known?[{gestion_id:'g_synthetic_001',cotizacion_id:'q_synthetic_001',recibe:receives,estado_envio:receives?'aceptado':'pendiente'}]:[]};
 if(name==='pago_remitente_rol')return {error:null,data:role};
 return registerError?{error:{code:'XX'},data:null}:{error:null,data:result};},
 obtenerCuerpo:async()=>{bodies++;return body===undefined?{text:'Pedido SAP 3041234567',from:CS,authentication:{dmarc:'pass'}}:body===null?null:{created_at:new Date(NOW).toISOString(),...body};},
 getContexto:async()=>{contexts++;return {rut:'FICTICIO',paciente_whatsapp:'000000000'};}};
 return {deps,calls,logs,get bodies(){return bodies},get contexts(){return contexts}};
}
const registrations=s=>s.calls.filter(c=>c.name==='pago_gestion_registrar_confirmacion');
test('invalid webhook signature touches no DB or email body',async()=>{const s=setup();const r=await handle({...entry(),svixSignature:'v1,invalid'},s.deps);assert.equal(r.status,401);assert.equal(s.calls.length,0);assert.equal(s.bodies,0)});
test('expired signed webhook is rejected',async()=>{const s=setup();const r=await handle(entry({timestamp:String(NOW/1000-301)}),s.deps);assert.equal(r.status,401);assert.equal(s.calls.length,0)});
test('different event type is ignored before DB access',async()=>{const s=setup();assert.equal((await handle(entry({type:'email.delivered'}),s.deps)).body.resultado,'evento_ignorado');assert.equal(s.calls.length,0)});
test('missing or ambiguous thread tokens do not access DB',async()=>{for(const to of [[],[`reply+${TOKEN}@wrong.invalid`],[`reply+${TOKEN}@${DOMAIN}`,`reply+${'b'.repeat(32)}@${DOMAIN}`]]){const s=setup();assert.equal((await handle(entry({to}),s.deps)).body.resultado,'sin_token');assert.equal(s.calls.length,0)}});
test('unknown management token is ignored',async()=>{const s=setup({known:false});assert.equal((await handle(entry(),s.deps)).body.resultado,'token_desconocido');assert.equal(s.bodies,0)});
test('pending management cannot receive a confirmation',async()=>{const s=setup({receives:false});assert.equal((await handle(entry(),s.deps)).body.resultado,'gestion_no_enviada');assert.equal(s.calls.length,1)});
test('resolver error is retryable and never registers',async()=>{const s=setup({resolveError:true});assert.equal((await handle(entry(),s.deps)).status,503);assert.equal(registrations(s).length,0)});
test('unauthorized sender is registered only with auth=false without reading body',async()=>{const s=setup({role:null});await handle(entry({from:'unauthorized@example.invalid'}),s.deps);assert.equal(s.bodies,0);assert.equal(registrations(s)[0].args.p_auth_ok,false)});
test('body API unavailable is retryable without registration',async()=>{const s=setup({body:null});assert.equal((await handle(entry(),s.deps)).status,503);assert.equal(registrations(s).length,0)});
test('missing quote context cannot turn an unfiltered identity number into SAP',async()=>{const s=setup();s.deps.getContexto=async()=>null;const r=await handle(entry(),s.deps);assert.equal(r.status,503);assert.equal(r.body.error,'contexto');assert.equal(registrations(s).length,0)});
for(const [label,body] of [
 ['missing provider verdict',{text:'Pedido SAP 3041234567',from:CS}],
 ['forged MIME header only',{text:'Pedido SAP 3041234567',from:CS,headers:{'Authentication-Results':'attacker.invalid; dmarc=pass header.from=example.invalid'}}],
 ['provider failure despite forged MIME pass',{text:'Pedido SAP 3041234567',from:CS,authentication:{dmarc:'fail'},headers:{'Authentication-Results':'mx.example.invalid; dmarc=pass header.from=example.invalid'}}],
 ['DKIM alone without alignment',{text:'Pedido SAP 3041234567',from:CS,authentication:{dkim:'pass',dmarc:'none'}}],
 ['provider From differs from signed event',{text:'Pedido SAP 3041234567',from:'other@example.invalid',authentication:{dmarc:'pass'}}]
])test(label+' blocks automatic acceptance',async()=>{const s=setup({body});await handle(entry(),s.deps);assert.equal(registrations(s).length,1);assert.equal(registrations(s)[0].args.p_auth_ok,false);assert.equal(registrations(s)[0].args.p_valor,null)});
test('trusted provider DMARC and matching From accept SAP for DB decision',async()=>{const s=setup();const r=await handle(entry(),s.deps);assert.equal(r.status,200);assert.deepEqual(registrations(s)[0].args,{p_gestion_id:'g_synthetic_001',p_tipo:'sap',p_dedupe:registrations(s)[0].args.p_dedupe,p_valor:'3041234567',p_remitente:CS,p_auth_ok:true});assert.equal(s.contexts,1)});
test('finance statement uses atomic financial RPC without SAP context',async()=>{const s=setup({role:'finanzas',body:{text:'Pago validado',from:FIN,authentication:{dmarc:'pass'}}});await handle(entry({from:FIN}),s.deps);const r=s.calls.find(c=>c.name==='pago_gestion_observacion_finanzas');assert.equal(r.args.p_accion,'confirmar');assert.equal(r.args.p_auth_ok,true);assert.equal(s.contexts,0);assert.equal(registrations(s).length,0)});
test('ambiguous finance statement queues review only',async()=>{const s=setup({role:'finanzas',body:{text:'Pago validado, pero falta revisar el monto',from:FIN,authentication:{dmarc:'pass'}}});await handle(entry({from:FIN}),s.deps);assert.equal(s.calls.filter(c=>c.name==='pago_gestion_registrar_ambigua').length,1);assert.equal(registrations(s).length,0)});
test('old quoted confirmation cannot advance the quote',async()=>{const s=setup({role:'finanzas',body:{text:'Gracias\n\nEl lun, 12 oct 2026 escribió:\n> Pago validado',from:FIN,authentication:{dmarc:'pass'}}});assert.equal((await handle(entry({from:FIN}),s.deps)).body.resultado,'sin_contenido_accionable');assert.equal(registrations(s).length,0)});
test('ambiguous SAP queues review without choosing a number',async()=>{const s=setup({body:{text:'Pedido SAP 3041234567 o pedido 3049876543',from:CS,authentication:{dmarc:'pass'}}});await handle(entry(),s.deps);assert.equal(s.calls.filter(c=>c.name==='pago_gestion_registrar_ambigua').length,1);assert.equal(registrations(s).length,0)});
test('registration failure is retryable',async()=>{const s=setup({registerError:true});assert.equal((await handle(entry(),s.deps)).status,503)});
test('DB duplicate decision is preserved and message dedupe is stable',async()=>{const s=setup({result:'duplicado'});assert.equal((await handle(entry(),s.deps)).body.resultado,'duplicado');await handle(entry(),s.deps);assert.equal(registrations(s)[0].args.p_dedupe,registrations(s)[1].args.p_dedupe)});
test('provider helper refuses malformed and untrusted shapes',()=>{for(const a of [null,[],{dmarc:true},{dmarc:'pass.example'},{dmarc:'fail'}])assert.equal(autenticacionProveedorOk(a,CS,CS),false);assert.equal(autenticacionProveedorOk({dmarc:'pass'},`CS <${CS}>`,CS),true)});
test('receiver logs omit email, signed URL, patient and raw body',async()=>{const s=setup();await handle(entry(),s.deps);const text=JSON.stringify(s.logs);assert.ok(!text.includes(CS));assert.ok(!text.includes(TOKEN));assert.ok(!text.includes('3041234567'));assert.deepEqual(safeLog({ev:'safe',headers:'secret',token:TOKEN,email:CS,text:'patient'}),{ev:'safe'})});

const bodySust='El pedido 3041111111 fue eliminado. Nuevo pedido 3042222222';
test('sustitución autenticada va solo al RPC específico',async()=>{const s=setup({body:{text:bodySust,from:CS,authentication:{dmarc:'pass'}},result:'sap_sustituido'});const r=await handle(entry(),s.deps);assert.equal(r.body.resultado,'sap_sustituido');assert.equal(registrations(s).length,0);const llamada=s.calls.find(c=>c.name==='pago_gestion_sustituir_sap');assert.equal(llamada.args.p_anterior,'3041111111');assert.equal(llamada.args.p_nuevo,'3042222222');});
test('sustitución no admite Finance ni From falsificado',async()=>{for(const [role,from,auth] of [['finanzas',FIN,'pass'],['customer_service',CS,'fail']]){const s=setup({role,body:{text:bodySust,from,authentication:{dmarc:auth}}});await handle(entry({from}),s.deps);assert.equal(s.calls.filter(c=>c.name==='pago_gestion_sustituir_sap').length,0);}});
test('sustitución con anterior distinto queda para revisión',async()=>{const s=setup({body:{text:bodySust,from:CS,authentication:{dmarc:'pass'}},result:'sap_anterior_no_coincide'});await handle(entry(),s.deps);assert.equal(s.calls.filter(c=>c.name==='pago_gestion_registrar_ambigua').length,1);});

function mockRetencion(s){const original=s.deps.rpc;s.deps.rpc=async(n,a)=>{if(n==='pago_gestion_retencion'){s.calls.push({name:n,args:a});return {error:null,data:a.p_accion==='retener'?'pedido_retenido':'retencion_liberada'};}return original(n,a);};}
test('BO e información se registran antes del SAP',async()=>{const s=setup({body:{text:'Pedido: 3041234567\nFalta dirección. Producto en BO\nCustomer Service\nNo distribuir',from:CS,authentication:{dmarc:'pass'}}});mockRetencion(s);await handle(entry(),s.deps);const ret=s.calls.find(c=>c.name==='pago_gestion_retencion');assert.deepEqual(ret.args.p_motivos,['informacion_pendiente','bo']);assert.equal(registrations(s)[0].args.p_valor,'3041234567');});
test('solo Customer reconfirma retención',async()=>{const s=setup({body:{text:'Pedido completo y liberado para despacho',from:CS,authentication:{dmarc:'pass'}}});mockRetencion(s);assert.equal((await handle(entry(),s.deps)).body.resultado,'retencion_liberada');assert.equal(s.calls.find(c=>c.name==='pago_gestion_retencion').args.p_accion,'liberar');});
test('Finanzas no libera aunque escriba reconfirmación',async()=>{const s=setup({role:'finanzas',body:{text:'Pago validado. Pedido completo y liberado para despacho',from:FIN,authentication:{dmarc:'pass'}}});await handle(entry({from:FIN}),s.deps);assert.equal(s.calls.filter(c=>c.name==='pago_gestion_retencion').length,0);});
test('liberación contradictoria queda para revisión',async()=>{const s=setup({body:{text:'Pedido completo y liberado para despacho pero falta dirección',from:CS,authentication:{dmarc:'pass'}}});await handle(entry(),s.deps);assert.equal(s.calls.filter(c=>c.name==='pago_gestion_retencion').length,0);assert.equal(s.calls.filter(c=>c.name==='pago_gestion_registrar_ambigua').length,1);});

test('resolver BO exige CS autenticado y SAP correcto',async()=>{const s=setup({body:{text:'Por favor liberar pedido si corresponde, se actualiza producto para despachar.\n47517212\n3041234567',from:CS,authentication:{dmarc:'pass'}},result:'registrado_pedido_retenido'});await handle(entry(),s.deps);assert.equal(registrations(s)[0].args.p_valor,'3041234567');assert.equal(s.calls.find(c=>c.name==='pago_gestion_resolver_bo').args.p_sap,'3041234567');});
test('Finanzas no resuelve BO por cambio de producto',async()=>{const s=setup({role:'finanzas',body:{text:'Se actualiza producto para despachar.\nPedido: 3041234567',from:FIN,authentication:{dmarc:'pass'}}});await handle(entry({from:FIN}),s.deps);assert.equal(s.calls.filter(c=>c.name==='pago_gestion_resolver_bo').length,0);});
test('faltó numeración abre retención aunque no haya SAP',async()=>{const s=setup({body:{text:'En la dirección del paciente faltó la numeración.',from:CS,authentication:{dmarc:'pass'}}});mockRetencion(s);await handle(entry(),s.deps);assert.deepEqual(s.calls.find(c=>c.name==='pago_gestion_retencion').args.p_motivos,['informacion_pendiente']);assert.equal(registrations(s).length,0);});
test('revisión de comprobante registra SAP sin retención adicional',async()=>{const s=setup({body:{text:'Pedido procesado: 3041234567\nPedido quedara retenido a la espera de revisión del comprobante por parte de Cobranzas',from:CS,authentication:{dmarc:'pass'}}});await handle(entry(),s.deps);assert.equal(s.calls.filter(c=>c.name==='pago_gestion_retencion').length,0);assert.equal(registrations(s)[0].args.p_valor,'3041234567');});

function ejecutiva({texto='Numero de casa: 123',auth='pass',fecha='2026-10-17T19:00:00Z',autorizada=true,pendientes=['numeracion'],activo=true}={}){
 const s=setup({role:null,body:{text:texto,from:'exec@example.invalid',authentication:{dmarc:auth},created_at:fecha}}),rpc=s.deps.rpc;
 s.deps.rpc=async(n,a)=>{if(n==='pago_gestion_contexto_ejecutiva'){s.calls.push({name:n,args:a});return {error:null,data:{autorizada,informacion_pendiente:activo,datos_pendientes:pendientes}};}return rpc(n,a);};return s;
}
test('ejecutiva propia resuelve solo dato identificado sin registrar SAP ni Finanzas',async()=>{const s=ejecutiva();await handle(entry({from:'exec@example.invalid'}),s.deps);const r=s.calls.find(c=>c.name==='pago_gestion_resolver_datos_ejecutiva');assert.deepEqual(r.args.p_campos,['numeracion']);assert.equal(registrations(s).length,0);assert.equal(s.contexts,0);assert.ok(!JSON.stringify(r.args).includes('123'));});
test('ejecutiva de otra institución no lee cuerpo ni resuelve',async()=>{const s=ejecutiva({autorizada:false});await handle(entry({from:'exec@example.invalid'}),s.deps);assert.equal(s.bodies,0);assert.equal(s.calls.filter(c=>c.name==='pago_gestion_resolver_datos_ejecutiva').length,0);});
test('ejecutiva sin autenticación no resuelve',async()=>{const s=ejecutiva({auth:'fail'});await handle(entry({from:'exec@example.invalid'}),s.deps);assert.equal(s.calls.filter(c=>c.name==='pago_gestion_resolver_datos_ejecutiva').length,0);});
test('respuesta ambigua no guarda domicilio en extracto',async()=>{const s=ejecutiva({texto:'¿Numero de casa 123?'});await handle(entry({from:'exec@example.invalid'}),s.deps);const r=s.calls.find(c=>c.name==='pago_gestion_revision_datos_ejecutiva');assert.ok(r);assert.ok(!JSON.stringify(r.args).includes('123'));});
test('ejecutiva sin fecha fiable queda para revisión',async()=>{const s=ejecutiva({fecha:null});await handle(entry({from:'exec@example.invalid'}),s.deps);assert.equal(s.calls.filter(c=>c.name==='pago_gestion_resolver_datos_ejecutiva').length,0);assert.ok(s.calls.find(c=>c.name==='pago_gestion_revision_datos_ejecutiva'));});
test('ejecutiva no levanta BO sin información pendiente',async()=>{const s=ejecutiva({activo:false});await handle(entry({from:'exec@example.invalid'}),s.deps);assert.equal(s.calls.filter(c=>c.name==='pago_gestion_resolver_datos_ejecutiva').length,0);});

test('SAP estricto con BO registra primero la retención y después el número',async()=>{const s=setup({body:{text:'INGRESADO 3042407605 *PERO RETENIDO*\n¿cómo seguimos con este pedido? Sin stock: Código a reemplazar.',from:CS,authentication:{dmarc:'pass'}}});mockRetencion(s);await handle(entry(),s.deps);const i=s.calls.findIndex(c=>c.name==='pago_gestion_retencion');const j=s.calls.findIndex(c=>c.name==='pago_gestion_registrar_confirmacion');assert.ok(i>=0&&j>i);assert.deepEqual(s.calls[i].args.p_motivos,['bo']);assert.equal(s.calls[j].args.p_valor,'3042407605');assert.equal(s.calls[j].args.p_tipo,'sap');});
test('retención no anula revisión de dos SAP ni de ingreso denegado',async()=>{for(const text of ['Pedido: 3042407605 y 3042407606\nProducto en BO','Pedido: 3042407605\nNo se pudo ingresar el pedido. Producto en BO']){const s=setup({body:{text,from:CS,authentication:{dmarc:'pass'}}});mockRetencion(s);await handle(entry(),s.deps);assert.equal(registrations(s).length,0);assert.ok(s.calls.find(c=>c.name==='pago_gestion_registrar_ambigua'));}});

for(const msg of [
 'Pedido ingresado: 3041234567\nPedido quedará retenido a la espera de confirmación del comprobante por parte de Cobranzas',
 'INGRESADO 3041234567 *PERO RETENIDO*\n@.M.CL.CobranzasChile Favor revisar pago paciente 47514525',
 'INGRESADO 3041234567 *PERO RETENIDO*\nFavor revisar pago de paciente 47516242'
])test('Customer confirma SAP en espera financiera: '+msg,async()=>{const s=setup({body:{text:msg,from:CS,authentication:{dmarc:'pass'}}});await handle(entry(),s.deps);assert.equal(s.calls.filter(c=>c.name==='pago_gestion_retencion').length,0);assert.equal(registrations(s).length,1);assert.equal(registrations(s)[0].args.p_valor,'3041234567');assert.equal(registrations(s)[0].args.p_tipo,'sap');assert.ok(!s.calls.find(c=>c.name==='pago_gestion_observacion_finanzas'));});
