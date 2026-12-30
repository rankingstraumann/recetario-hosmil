import {analizarRetencion} from './retencion.ts';
import {camposPendientes,analizarDatosResueltos} from './datos.ts';
// logic.ts -- Receptor de respuestas de Customer Service / Finanzas (Fase E). Dependencias inyectadas: se prueba sin red.
// NO DESPLEGADA. Se mantiene inerte mientras pago_gestion_config.confirmaciones_activo<>'true' (la BD responde 'desactivado').
//
// Cadena de confianza (todas deben cumplirse para registrar algo):
//   firma Svix valida  ->  token de hilo reply+<32hex>@dominio  ->  gestion existente y YA enviada  ->  remitente en la lista autorizada
//   (direccion simple, nunca nombre visible)  ->  DMARC pass del proveedor y remitente coincidente  ->  rol correcto  ->  contenido inequivoco.
// Cualquier eslabon que falle NO cambia estados: o se descarta (sin gestion) o queda un evento para revision manual.
import { analizarCS, numerosSAP, DUDA_INGRESO, analizarFinanzas, autenticacionProveedorOk, extraerTextoNuevo, remitenteSimple, tokenDeDestinatarios, verificarSvix } from './respuesta.ts';

export interface Cfg { webhookSecret: string; replyDomain: string }
export interface Res<T> { data: T | null; error: { code?: string } | null }
export interface Cuerpo { text?: string | null; html?: string | null; from?: string | null; created_at?:string|null; authentication?: Record<string, unknown> | null; headers?: Record<string, unknown> | null }
export interface Deps {
  cfg: Cfg;
  rpc(name: string, args?: Record<string, unknown>): Promise<Res<any>>;
  /** Cuerpo y cabeceras del correo recibido (el webhook de Resend solo trae metadatos). null = no disponible (error transitorio). */
  obtenerCuerpo(emailId: string): Promise<Cuerpo | null>;
  /** RUT y telefono del paciente: solo para no confundirlos con un N° SAP. */
  getContexto(cotizacionId: string): Promise<{ rut?: string | null; paciente_whatsapp?: string | null } | null>;
  now?: () => number;
  log(o: Record<string, unknown>): void;
}
export interface Entrada { rawBody: string; svixId: string | null; svixTimestamp: string | null; svixSignature: string | null }
export interface Resultado { status: number; body: Record<string, unknown> }

const LOG_OK = new Set(['ev', 'gid', 'resultado', 'rol', 'motivo', 'code', 'auth']);
export function safeLog(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (!LOG_OK.has(k)) continue;
    if (typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string' && /^[A-Za-z0-9_:\-]{1,60}$/.test(v)) out[k] = v;
  }
  return out;
}

async function sha(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const ok = (resultado: string): Resultado => ({ status: 200, body: { ok: true, resultado } });
const transitorio = (motivo: string): Resultado => ({ status: 503, body: { ok: false, error: motivo } });   // Resend reintenta; todo es idempotente
const extracto = (t: string) => t.replace(/\s+/g, ' ').trim().slice(0, 300);

export async function handle(e: Entrada, deps: Deps): Promise<Resultado> {
  const log = (o: Record<string, unknown>) => deps.log(safeLog(o));
  // 1) Firma del webhook
  if (!(await verificarSvix({ id: e.svixId, timestamp: e.svixTimestamp, signature: e.svixSignature }, e.rawBody, deps.cfg.webhookSecret, (deps.now ?? Date.now)()))) {
    log({ ev: 'firma_invalida' }); return { status: 401, body: { ok: false, error: 'firma_invalida' } };
  }
  // 2) Evento
  let ev: any; try { ev = JSON.parse(e.rawBody); } catch { return ok('json_invalido_ignorado'); }
  if (ev?.type !== 'email.received' || !ev.data || typeof ev.data !== 'object') return ok('evento_ignorado');
  const d = ev.data;
  const from = remitenteSimple(String(d.from ?? ''));
  const destinos: string[] = [...(Array.isArray(d.to) ? d.to : []), ...(Array.isArray(d.cc) ? d.cc : []), ...(Array.isArray(d.received_for) ? d.received_for : [])].map(String);
  const emailId = String(d.email_id ?? '');
  const dedupe = 'in:' + (await sha(String(d.message_id || emailId || e.svixId || ''))).slice(0, 40);

  // 3) Hilo: token en la direccion de respuesta
  const token = tokenDeDestinatarios(destinos, deps.cfg.replyDomain);
  if (!token) { log({ ev: 'sin_token' }); return ok('sin_token'); }
  const rs = await deps.rpc('pago_gestion_resolver_respuesta', { p_token: token });
  if (rs.error) { log({ ev: 'resolver_error', code: rs.error.code ?? 'rpc' }); return transitorio('resolver'); }
  const g = Array.isArray(rs.data) ? rs.data[0] : rs.data;
  if (!g) { log({ ev: 'token_desconocido' }); return ok('token_desconocido'); }
  const gid = String(g.gestion_id).slice(0, 8);
  // No leer cuerpos ni escribir eventos sobre cotizaciones fuera de la lista de prueba.
  if (g.modificable === false) { log({ ev: 'bloqueado_modo_prueba', gid }); return ok('bloqueado_modo_prueba'); }
  if (!g.recibe) { log({ ev: 'gestion_no_enviada', gid, motivo: String(g.estado_envio) }); return ok('gestion_no_enviada'); }

  // 4) Remitente (lista autorizada) -- antes de leer el cuerpo
  const rr = await deps.rpc('pago_remitente_rol', { p_email: from });
  if (rr.error) { log({ ev: 'rol_error', gid, code: rr.error.code ?? 'rpc' }); return transitorio('rol'); }
  let rol: string | null = typeof rr.data === 'string' ? rr.data : null;
  let datosEjecutiva:any=null;
  if(rol!=='customer_service'&&rol!=='finanzas'){
    const re=await deps.rpc('pago_gestion_contexto_ejecutiva',{p_gestion_id:g.gestion_id,p_email:from});
    if(re.error)return transitorio('ejecutiva');
    if(re.data?.autorizada===true){rol='ejecutiva';datosEjecutiva=re.data;}
  }
  if (!rol || !['customer_service','finanzas','ejecutiva'].includes(rol)) {
    // La BD registra 'respuesta_no_autorizada' (con el motivo) y NO cambia nada.
    const r = await deps.rpc('pago_gestion_registrar_confirmacion', { p_gestion_id: g.gestion_id, p_tipo: 'sap', p_dedupe: dedupe, p_valor: null, p_remitente: from, p_auth_ok: false });
    if (r.error) return transitorio('registrar');
    log({ ev: 'remitente_no_autorizado', gid, resultado: String(r.data) }); return ok(String(r.data));
  }
  const tipo = rol === 'customer_service' ? 'sap' : 'finanzas';

  // 5) Cuerpo y autenticacion del correo
  const cuerpo = await deps.obtenerCuerpo(emailId);
  if (!cuerpo) { log({ ev: 'cuerpo_no_disponible', gid }); return transitorio('cuerpo'); }
  // El proveedor puede no haber completado el análisis: permitir reintento sin consumir dedupe.
  if (String(cuerpo.authentication?.dmarc ?? '').toLowerCase() === 'processing_failed') {
    log({ ev: 'autenticacion_no_procesada', gid }); return transitorio('autenticacion');
  }
  const auth = autenticacionProveedorOk(cuerpo.authentication, cuerpo.from, from);
  if (!auth) {
    const r = await deps.rpc('pago_gestion_registrar_confirmacion', { p_gestion_id: g.gestion_id, p_tipo: tipo, p_dedupe: dedupe, p_valor: null, p_remitente: from, p_auth_ok: false });
    if (r.error) return transitorio('registrar');
    log({ ev: 'autenticacion_fallida', gid, rol, auth: false, resultado: String(r.data) }); return ok(String(r.data));
  }

  // 6) Contenido (solo el texto NUEVO de la respuesta)
  const nuevo = extraerTextoNuevo(cuerpo.text ?? '', cuerpo.html ?? undefined);
  if(rol==='ejecutiva'){
    if(!datosEjecutiva?.informacion_pendiente)return ok('ejecutiva_sin_datos_pendientes');
    const a=analizarDatosResueltos(nuevo,datosEjecutiva.datos_pendientes||[]);
    const fecha=cuerpo.created_at;
    const revisar=async(motivo:string)=>{
      const rev=await deps.rpc('pago_gestion_revision_datos_ejecutiva',{p_gestion_id:g.gestion_id,p_dedupe:dedupe,p_remitente:from,p_motivo:motivo,p_auth_ok:true});
      return rev.error?transitorio('ambigua'):ok(motivo);
    };
    if(a.tipo==='revision'||!fecha||!Number.isFinite(Date.parse(fecha)))return revisar('datos_ejecutiva_requieren_revision');
    const r=await deps.rpc('pago_gestion_resolver_datos_ejecutiva',{p_gestion_id:g.gestion_id,p_campos:a.campos,p_dedupe:dedupe,p_remitente:from,p_auth_ok:true,p_recibido_en:fecha});
    if(r.error)return transitorio('datos_ejecutiva');
    if(['respuesta_anterior_retencion','datos_no_coinciden'].includes(String(r.data)))return revisar(String(r.data));
    return ok(String(r.data));
  }
  const ctx = tipo === 'sap' ? await deps.getContexto(g.cotizacion_id) : null;
  if (tipo === 'sap' && !ctx) {
    log({ ev: 'contexto_no_disponible', gid }); return transitorio('contexto');
  }
  const retencion = tipo === 'sap' ? analizarRetencion(nuevo) : null;
  const aplicarRetencion = async (accion:string,motivos:string[]=[],detalle:string='') => deps.rpc('pago_gestion_retencion', {p_gestion_id:g.gestion_id,p_accion:accion,p_motivos:motivos,p_detalle:detalle,p_dedupe:dedupe,p_remitente:from,p_auth_ok:true});
  if(retencion?.accion==='ambigua') {
    const rev=await deps.rpc('pago_gestion_registrar_ambigua',{p_gestion_id:g.gestion_id,p_dedupe:dedupe,p_remitente:from,p_motivo:'reconfirmacion_retencion_ambigua',p_extracto:extracto(nuevo)});
    return rev.error?transitorio('ambigua'):ok('reconfirmacion_retencion_ambigua');
  }
  if(retencion?.accion==='retener') {
    const rr=await aplicarRetencion('retener',retencion.motivos,retencion.detalle);
    if(rr.error)return transitorio('retener');
    if(!['pedido_retenido','duplicado'].includes(String(rr.data)))return ok(String(rr.data));
    if(retencion.motivos.includes('informacion_pendiente')){
      const rd=await deps.rpc('pago_gestion_marcar_datos_pendientes',{p_gestion_id:g.gestion_id,p_campos:camposPendientes(nuevo),p_dedupe:dedupe,p_remitente:from,p_auth_ok:true});
      if(rd.error)return transitorio('campos_pendientes');
    }
  }
  let a = tipo === 'sap' ? analizarCS(nuevo, { rut: ctx?.rut, telefono: ctx?.paciente_whatsapp }) : analizarFinanzas(nuevo);
  if(a.tipo==='observacion_finanzas'||a.tipo==='finanzas'){
    if(!cuerpo.created_at||!Number.isFinite(Date.parse(cuerpo.created_at))){
      const rev=await deps.rpc('pago_gestion_registrar_ambigua',{p_gestion_id:g.gestion_id,p_dedupe:dedupe,p_remitente:from,p_motivo:'finanzas_fecha_no_fiable',p_extracto:'Respuesta financiera sin fecha fiable del proveedor'});
      return rev.error?transitorio('ambigua'):ok('finanzas_fecha_no_fiable');
    }
    const ro=await deps.rpc('pago_gestion_observacion_finanzas',{p_gestion_id:g.gestion_id,p_accion:a.tipo==='finanzas'?'confirmar':'retener',p_dedupe:dedupe,p_remitente:from,p_auth_ok:true,p_recibido_en:cuerpo.created_at});
    if(!ro.error&&['respuesta_anterior_observacion','observacion_anterior_confirmacion','fecha_no_fiable'].includes(String(ro.data))){
      const rev=await deps.rpc('pago_gestion_registrar_ambigua',{p_gestion_id:g.gestion_id,p_dedupe:dedupe,p_remitente:from,p_motivo:String(ro.data),p_extracto:'Respuesta financiera fuera de secuencia; requiere revisión'});
      if(rev.error)return transitorio('ambigua');
    }
    return ro.error?transitorio('observacion_finanzas'):ok(String(ro.data));
  }
  // Preserve the existing retention-before-SAP flow for a labeled, unique SAP.
  // Do not pick one labeled number out of multiple valid SAPs in the response.
  if(retencion?.accion==='retener' && a.tipo==='ambigua' && a.motivo==='cs_numero_con_dudas') {
    const operativo=nuevo.split(/\n\s*Customer\s+Service\b/i)[0];
    const unicos=numerosSAP(operativo,{rut:ctx?.rut,telefono:ctx?.paciente_whatsapp});
    const declaraciones=[...operativo.matchAll(/\b(?:pedido|sap|ov)(?:\s+(?:sap|procesado|ingresado))?\s*[:#]?\s*(30\d{8})(?!\d)/gi)];
    const invalido=/\?|\b(?:no\s+(?:es|ingresar|procesar)|incorrect\w*|err[oó]ne\w*|corregir|anulad\w*|cancelad\w*|reemplaz\w*|(?:si|cuando)\s+(?:se\s+)?(?:ingres|proces))\b/i.test(operativo);
    if(unicos.length===1&&declaraciones.some(m=>m[1]===unicos[0])&&!invalido&&!DUDA_INGRESO.test(operativo))a=analizarCS('SAP: '+unicos[0],{rut:ctx?.rut,telefono:ctx?.paciente_whatsapp});
  }
  if (a.tipo === 'nada' && retencion?.accion==='liberar') { const rr=await aplicarRetencion('liberar'); return rr.error?transitorio('liberar'):ok(String(rr.data)); }
  if (retencion?.accion==='resolver_bo' && a.tipo!=='sap') {
    const rev=await deps.rpc('pago_gestion_registrar_ambigua',{p_gestion_id:g.gestion_id,p_dedupe:dedupe,p_remitente:from,p_motivo:'resolucion_bo_sin_sap_inequivoco',p_extracto:extracto(nuevo)});
    return rev.error?transitorio('ambigua'):ok('resolucion_bo_sin_sap_inequivoco');
  }
  if (a.tipo === 'nada') { log({ ev: 'sin_contenido_accionable', gid, rol }); return ok('sin_contenido_accionable'); }
  if (a.tipo === 'ambigua') {
    const r = await deps.rpc('pago_gestion_registrar_ambigua', { p_gestion_id: g.gestion_id, p_dedupe: dedupe, p_remitente: from, p_motivo: a.motivo, p_extracto: extracto(nuevo) });
    if (r.error) return transitorio('ambigua');
    log({ ev: 'ambigua', gid, rol, motivo: a.motivo, resultado: String(r.data) }); return ok(String(r.data));
  }

  if (a.tipo === 'sustitucion_sap') {
    const r = await deps.rpc('pago_gestion_sustituir_sap', {p_gestion_id:g.gestion_id,p_dedupe:dedupe,p_anterior:a.anterior,p_nuevo:a.nuevo,p_remitente:from,p_auth_ok:true});
    if (r.error) return transitorio('sustituir');
    if (!['sap_sustituido','duplicado'].includes(String(r.data))) {
      const rev = await deps.rpc('pago_gestion_registrar_ambigua', {p_gestion_id:g.gestion_id,p_dedupe:dedupe,p_remitente:from,p_motivo:String(r.data),p_extracto:extracto(nuevo)});
      if(rev.error) return transitorio('ambigua');
    }
    if(retencion?.accion==='liberar' && ['sap_sustituido','duplicado'].includes(String(r.data))) { const rr=await aplicarRetencion('liberar'); if(rr.error)return transitorio('liberar'); return ok(String(rr.data)); }
    log({ev:'sustitucion_sap',gid,rol,resultado:String(r.data)});
    return ok(String(r.data));
  }

  // 7) Confirmacion inequivoca: la BD vuelve a verificar remitente/rol/autenticacion y decide el avance de estado
  const r = await deps.rpc('pago_gestion_registrar_confirmacion', {
    p_gestion_id: g.gestion_id, p_tipo: tipo, p_dedupe: dedupe, p_valor: a.tipo === 'sap' ? a.valor : null, p_remitente: from, p_auth_ok: true,
  });
  if (r.error) { log({ ev: 'registrar_error', gid, code: r.error.code ?? 'rpc' }); return transitorio('registrar'); }
  if(retencion?.accion==='resolver_bo'&&a.tipo==='sap'&&['registrado_pedido_retenido','duplicado','registrado','sap_registrado_pendiente_finanzas','pedido_ingresado'].includes(String(r.data))){
    const rr=await deps.rpc('pago_gestion_resolver_bo',{p_gestion_id:g.gestion_id,p_sap:a.valor,p_dedupe:dedupe,p_remitente:from,p_auth_ok:true});
    return rr.error?transitorio('resolver_bo'):ok(String(rr.data));
  }
  if(retencion?.accion==='liberar' && !['no_autorizado','discrepancia_sap','sap_a_revision','desactivado','bloqueado_modo_prueba','ignorado_historico','gestion_inexistente'].includes(String(r.data))) { const rr=await aplicarRetencion('liberar'); return rr.error?transitorio('liberar'):ok(String(rr.data)); }
  log({ ev: 'confirmacion', gid, rol, resultado: String(r.data) });
  return ok(String(r.data));
}
