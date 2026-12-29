import { readArchive } from './archive.mjs';
import { parseText, sha256, LIMITS, ImportError } from './parser.mjs';

const CORS = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, x-client-info, content-type','Access-Control-Allow-Methods':'POST, OPTIONS'};
const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers:{...CORS,'Content-Type':'application/json','Cache-Control':'no-store'}});
const fail=(status,code)=>reply(status,{ok:false,code});
// Bound the entire multipart request, including callers who omit Content-Length.
async function boundedBody(req) {
 const max=LIMITS.bytes+128*1024;
 if(Number(req.headers.get('content-length')||0)>max)throw new ImportError('archivo_tamano_invalido');
 const reader=req.body?.getReader();if(!reader)throw new ImportError('sin_archivo');
 const chunks=[];let size=0;
 try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>max){await reader.cancel();throw new ImportError('archivo_tamano_invalido');}chunks.push(value);}}finally{reader.releaseLock();}
 const all=new Uint8Array(size);let offset=0;for(const c of chunks){all.set(c,offset);offset+=c.length;}return all;
}
export function createHandler({createClient,getEnv,log=()=>{}}) { return async(req)=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers:CORS});
 if(req.method!=='POST')return fail(405,'metodo_no_admitido');
 const url=getEnv('SUPABASE_URL'),anon=getEnv('SUPABASE_ANON_KEY'),service=getEnv('SUPABASE_SERVICE_ROLE_KEY');
 const auth=req.headers.get('authorization')||'';
 if(!url||!anon||!service)return fail(503,'servicio_no_disponible');
 if(!auth.startsWith('Bearer '))return fail(401,'sesion_requerida');
 const userClient=createClient(url,anon,{global:{headers:{Authorization:auth}},auth:{persistSession:false}});
 const u=await userClient.auth.getUser();
 if(u.error||!u.data.user)return fail(401,'sesion_requerida');
 const permission=await userClient.rpc('pago_liberaciones_acceso');
 if(permission.error||permission.data!==true)return fail(403,'sin_permiso_sincronizar');
 try{
  if(!req.headers.get('content-type')?.startsWith('multipart/form-data;'))return fail(400,'formato_solicitud_invalido');
  const bounded=await boundedBody(req);
  const form=await new Response(bounded,{headers:{'Content-Type':req.headers.get('content-type')}}).formData();
  const file=form.get('file');
  if(!(file instanceof File))return fail(400,'sin_archivo');
  const mode=String(form.get('mode')||'execute');
  if(!['execute','preview'].includes(mode))return fail(400,'modo_invalido');
  if(!file.size||file.size>LIMITS.bytes)return fail(413,'archivo_tamano_invalido');
  const bytes=new Uint8Array(await file.arrayBuffer());
  const text=readArchive(bytes,file.name);
  const parsed=await parseText(text);
  if(!parsed.operations.length)return fail(422,'sin_mensajes_operativos');
  const client=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
  const {operations,...summary}=parsed;
  const result=await client.rpc('pago_liberaciones_importar',{
   p_actor:u.data.user.id,p_archivo_hash:await sha256(bytes),p_texto_hash:await sha256(text),p_nombre:file.name.slice(0,200),
   p_version:parsed.version,p_operaciones:operations,p_resumen_parser:summary,p_aplicar:mode==='execute'
  });
  if(result.error){log(JSON.stringify({event:'wa_sync_rpc_error',code:result.error.code}));return fail(result.error.code==='42501'?403:500,'sincronizacion_no_completada');}
  return reply(200,{ok:true,parser:summary,...result.data});
 }catch(e){
  if(e instanceof ImportError)return fail(422,e.code);
  log(JSON.stringify({event:'wa_sync_error'}));
  return fail(500,'sincronizacion_no_completada');
 }
}; }
