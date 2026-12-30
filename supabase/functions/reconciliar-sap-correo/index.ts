import {createClient} from 'npm:@supabase/supabase-js@2.45.4';
import {candidatosPorHilo,evaluarCorreo,sha} from './reconciliacion.ts';
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
const sleep=()=>new Promise(r=>setTimeout(r,550));
Deno.serve(async(req)=>{
 if(req.method!=='POST')return json({error:'metodo'},405);
 const nonce=req.headers.get('x-reconciliacion-turno')??'';
 if(!/^[a-f0-9]{64}$/.test(nonce))return json({error:'no_autorizado'},403);
 const url=Deno.env.get('SUPABASE_URL'), key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'), resend=Deno.env.get('RESEND_API_KEY_RECEPCION');
 if(!url||!key||!resend)return json({error:'config'},500);
 const sb=createClient(url,key,{auth:{persistSession:false}});
 try{
 const claim=await sb.from('pago_reconciliacion_turnos').delete().eq('token_hash',await sha(nonce)).gt('vence_en',new Date().toISOString()).select('token_hash');
 if(claim.error||claim.data?.length!==1)return json({error:'no_autorizado'},403);
 const dominio=(Deno.env.get('GESTION_PAGOS_REPLY_DOMAIN')??'pedidos.recetariostra.cl').trim().toLowerCase();
 const desde=new Date(Date.now()-7*86400000).toISOString();
 const q=await sb.from('pago_gestiones').select('id,reply_token,enviado_en,cotizaciones!inner(estado,deleted_at,rut,paciente_whatsapp)').is('sap_numero',null).is('pedido_aplicado_en',null).eq('retencion_activa',false).eq('estado_envio','aceptado').gte('enviado_en',desde).in('cotizaciones.estado',['Pago informado','Pago validado']).is('cotizaciones.deleted_at',null).order('enviado_en',{ascending:false}).limit(100);
 if(q.error)return json({error:'candidatos'},500);
 const g=q.data.filter(x=>/^[a-f0-9]{32}$/.test(x.reply_token??''));const counts={candidatos:g.length,leidos:0,recuperados:0,revision:0,sin_respuesta:0,omitidos:0,errores:0};
 if(!g.length)return json(counts);
 const ar=await sb.from('pago_remitentes_autorizados').select('email').eq('rol','customer_service').eq('activo',true);
 if(ar.error)return json({error:'autorizados'},500);
 const auth=new Set(ar.data.map(x=>x.email.toLowerCase()));
 const get=async(path:string)=>{await sleep();return fetch('https://api.resend.com'+path,{headers:{Authorization:'Bearer '+resend},signal:AbortSignal.timeout(7500)});};
 let limite=24;
 for(let i=0;i<g.length;i+=20){
 const batch=g.slice(i,i+20);
 const params=new URLSearchParams({to:batch.map(x=>'reply+'+x.reply_token+'@'+dominio).join(','),start_date:desde,limit:'100'});
 let entradas:any[]=[];let completa=false;
 for(let p=0;p<3;p++){
 const response=await get('/emails/receiving?'+params.toString());if(!response.ok){counts.errores++;break;}
 const j=await response.json();if(!Array.isArray(j.data)){counts.errores++;break;}
 entradas.push(...j.data);if(j.has_more!==true){completa=true;break;}if(!j.data.length)break;params.set('after',j.data.at(-1).id);
 }
 if(!completa){counts.revision+=batch.length;continue;}
 for(const row of batch){
 const cs=candidatosPorHilo(entradas,row.reply_token,dominio,auth,Date.parse(row.enviado_en));
 if(!cs.length){counts.sin_respuesta++;continue;}
 if(cs.length>6||cs.length>limite){counts.omitidos++;continue;}
 // No tomar una respuesta anterior si existe una más reciente contradictoria o no interpretable.
 const evaluaciones=[];let fallo=false;
 for(const e of cs){
 if(!/^[a-f0-9-]{36}$/i.test(e.id??'')){fallo=true;break;}
 limite--;const response=await get('/emails/receiving/'+e.id);
 if(!response.ok){counts.errores++;fallo=true;break;}
 counts.leidos++;const d=await response.json();
 evaluaciones.push(evaluarCorreo(e,d,row.cotizaciones,row.reply_token,dominio));
 }
 const actual=evaluaciones[0];
 if(fallo||!actual||evaluaciones.some(x=>x&&(x.sap!==actual.sap||JSON.stringify(x.motivos)!==JSON.stringify(actual.motivos)))){counts.revision++;continue;}
 const dedupe='in:'+(await sha(actual.message_id)).slice(0,40);
 const r=await sb.rpc('pago_reconciliar_sap_recibido',{p_gestion_id:row.id,p_sap:actual.sap,p_dedupe:dedupe,p_remitente:actual.remitente,p_recibido_en:actual.fecha,p_motivos:actual.motivos});
 if(r.error){counts.errores++;continue;}
 if(['registrado','registrado_pedido_retenido','sap_registrado_pendiente_finanzas','pedido_ingresado'].includes(String(r.data)))counts.recuperados++;else counts.omitidos++;
 }
 }
 console.log(JSON.stringify({ev:'reconciliacion_sap',...counts}));
 return json(counts);
 }catch{return json({error:'reconciliacion_no_disponible'},500);}
});