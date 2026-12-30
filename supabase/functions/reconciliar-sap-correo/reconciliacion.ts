import {analizarCS,extraerTextoNuevo,autenticacionProveedorOk,tokenDeDestinatarios,remitenteSimple} from './respuesta.ts';
import {analizarRetencion} from './retencion.ts';
export function candidatosPorHilo(items:any[],token:string,dominio:string,autorizados:Set<string>,desde:number){
 return items.filter(e=>autorizados.has(remitenteSimple(String(e.from??'')))&&tokenDeDestinatarios([...(Array.isArray(e.to)?e.to:[]),...(Array.isArray(e.cc)?e.cc:[]),...(Array.isArray(e.received_for)?e.received_for:[])],dominio)===token&&Date.parse(e.created_at)>=desde).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
}
export function evaluarCorreo(e:any,d:any,contexto:any,token:string,dominio:string){
 if(d.id!==e.id||d.object!=='email'||typeof e.message_id!=='string'||!e.message_id||d.message_id!==e.message_id||!autenticacionProveedorOk(d.authentication,d.from,remitenteSimple(e.from)))return null;
 if(tokenDeDestinatarios([...(Array.isArray(d.to)?d.to:[]),...(Array.isArray(d.cc)?d.cc:[]),...(Array.isArray(d.received_for)?d.received_for:[])],dominio)!==token)return null;
 if(!Number.isFinite(Date.parse(d.created_at))||Math.abs(Date.parse(d.created_at)-Date.parse(e.created_at))>60000)return null;
 const nuevo=extraerTextoNuevo(typeof d.text==='string'?d.text:'',typeof d.html==='string'?d.html:undefined);
 const a=analizarCS(nuevo,contexto), ret=analizarRetencion(nuevo);
 if(a.tipo!=='sap')return null;
 if(ret&& (ret.accion!=='retener'||ret.motivos.some(m=>!['bo','otro'].includes(m))))return null;
 return {sap:a.valor,motivos:ret?.accion==='retener'?ret.motivos:[],remitente:remitenteSimple(e.from),fecha:d.created_at,message_id:e.message_id};
}
export async function sha(s:string){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))).map(x=>x.toString(16).padStart(2,'0')).join('');}
