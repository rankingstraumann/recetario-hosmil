import test from 'node:test';import assert from 'node:assert/strict';import {createHmac} from 'node:crypto';import {handle} from '../logic.ts';
const key=Buffer.from('ficticio-no-secret'),secret='whsec_'+key.toString('base64'),now=Date.UTC(2026,9,23,12);
async function run(text,{role='finanzas',auth='pass',fecha='2026-10-23T12:00:00Z',resultado='registrado'}={}){
 const from='finance@example.invalid',rawBody=JSON.stringify({type:'email.received',data:{from,to:['reply+'+'a'.repeat(32)+'@payments.example.invalid'],email_id:'ficticio_001',message_id:'ficticio-fin-001'}}),id='ficticio_evt',ts=String(now/1000),calls=[];
 const entrada={rawBody,svixId:id,svixTimestamp:ts,svixSignature:'v1,'+createHmac('sha256',key).update(`${id}.${ts}.${rawBody}`).digest('base64')};
 await handle(entrada,{cfg:{webhookSecret:secret,replyDomain:'payments.example.invalid'},now:()=>now,log:()=>{},getContexto:async()=>({}),obtenerCuerpo:async()=>({text,from,created_at:fecha,authentication:{dmarc:auth}}),rpc:async(n,a)=>{calls.push({name:n,args:a});return {error:null,data:n==='pago_gestion_resolver_respuesta'?[{gestion_id:'ficticio_g',cotizacion_id:'ficticio_c',recibe:true}]:n==='pago_remitente_rol'?role:resultado};}});return calls;
}
test('Liberado va a confirmar financiero',async()=>assert.equal((await run('Liberado')).find(c=>c.name==='pago_gestion_observacion_finanzas').args.p_accion,'confirmar'));
test('observación de pedido no retenido va a retener',async()=>assert.equal((await run('Este pedido no salió retenido.')).find(c=>c.name==='pago_gestion_observacion_finanzas').args.p_accion,'retener'));
test('sin autenticación no aplica liberación',async()=>assert.equal((await run('Liberado',{auth:'fail'})).filter(c=>c.name==='pago_gestion_observacion_finanzas').length,0));
test('sin fecha no aplica liberación',async()=>assert.equal((await run('Liberado',{fecha:null})).filter(c=>c.name==='pago_gestion_observacion_finanzas').length,0));
test('liberación fuera de secuencia queda para revisión',async()=>assert.ok((await run('Liberado',{resultado:'respuesta_anterior_observacion'})).find(c=>c.name==='pago_gestion_registrar_ambigua')));
