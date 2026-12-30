// Telemetría mínima de webhooks email.received ya verificados por handle().
export async function prepararAuditoriaRecepcion(rawBody: string, svixId: string | null, result: {status:number;body:Record<string,unknown>}, gestionId: string | null) {
  if (![200,503].includes(result.status)) return null;
  let ev: any;
  try { ev=JSON.parse(rawBody); } catch { return null; }
  if (ev?.type!=='email.received'||!ev.data||typeof ev.data!=='object') return null;
  const resultado=String(result.body.resultado??result.body.error??'sin_resultado');
  if (resultado==='bloqueado_modo_prueba'||!/^[A-Za-z0-9_:-]{1,80}$/.test(resultado)) return null;
  const ref=String(ev.data.email_id||svixId||'');
  if(!/^[A-Za-z0-9_-]{6,160}$/.test(ref))return null;
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('recepcion:'+ref));
  const mensaje_hash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
  const gestion_id=gestionId&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(gestionId)?gestionId:null;
  return {mensaje_hash,gestion_id,http_status:result.status,resultado,actualizado_en:new Date().toISOString()};
}
