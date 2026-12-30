-- Formato SAP confirmado: 10 dígitos con prefijo 30; sin modificar asociaciones históricas.
UPDATE public.pago_gestion_config SET valor='^30[0-9]{8}$',updated_at=now() WHERE clave='sap_regex';

CREATE OR REPLACE FUNCTION public.pago_gestion_resolver_bo(p_gestion_id uuid, p_sap text, p_dedupe text, p_remitente text, p_auth_ok boolean)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE g public.pago_gestiones; restantes text[]; rem text:=lower(btrim(coalesce(p_remitente,'')));
BEGIN
 IF p_auth_ok IS DISTINCT FROM true THEN RETURN 'autenticacion_requerida'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.pago_remitentes_autorizados WHERE activo AND email=rem AND rol='customer_service') THEN RETURN 'solo_customer_puede_reconfirmar'; END IF;
 IF coalesce((SELECT valor FROM public.pago_gestion_config WHERE clave='confirmaciones_activo'),'false')<>'true' THEN RETURN 'desactivado'; END IF;
 IF coalesce(length(p_dedupe),0) NOT BETWEEN 6 AND 180 OR coalesce(p_sap,'')!~'^30[0-9]{8}$' THEN RETURN 'resolucion_bo_invalida'; END IF;
 SELECT * INTO g FROM public.pago_gestiones WHERE id=p_gestion_id FOR UPDATE;
 IF NOT FOUND THEN RETURN 'gestion_inexistente'; END IF;
 IF g.estado_envio='omitido_historico' OR NOT public.pago_gestion_puede_modificar(g.cotizacion_id) THEN RETURN 'gestion_no_modificable'; END IF;
 IF g.sap_numero IS DISTINCT FROM p_sap THEN RETURN 'sap_no_coincide'; END IF;
 IF EXISTS(SELECT 1 FROM public.pago_gestion_eventos WHERE dedupe_key IN ('bo:'||p_dedupe,'ret:bo:'||p_dedupe)) THEN RETURN 'duplicado'; END IF;
 IF NOT g.retencion_activa OR NOT('bo'=ANY(g.retencion_motivos)) THEN RETURN 'sin_bo_activo'; END IF;
 IF EXISTS(SELECT 1 FROM public.cotizaciones WHERE id=g.cotizacion_id AND (deleted_at IS NOT NULL OR estado IN('Anulado','Despachado','Cerrado','En preparación logística'))) THEN RETURN 'estado_no_aplicable'; END IF;
 restantes:=array_remove(g.retencion_motivos,'bo');
 IF cardinality(restantes)=0 THEN RETURN public.pago_gestion_retencion(g.id,'liberar','{}','Producto actualizado para despachar','bo:'||p_dedupe,rem,true); END IF;
 INSERT INTO public.pago_gestion_eventos(gestion_id,cotizacion_id,tipo,dedupe_key,remitente,detalle) VALUES(g.id,g.cotizacion_id,'actividad_posterior','bo:'||p_dedupe,rem,jsonb_build_object('accion','bo_resuelto','motivos_pendientes',restantes,'origen','producto_actualizado_para_despachar'));
 UPDATE public.pago_gestiones SET retencion_motivos=restantes,retencion_detalle=CASE WHEN restantes=ARRAY['informacion_pendiente'] THEN 'Información de despacho pendiente de confirmar con la ejecutiva' ELSE 'Incidencia pendiente de reconfirmación de Customer' END,updated_at=now() WHERE id=g.id;
 RETURN 'bo_resuelto_otros_motivos_pendientes';
END $function$
;

CREATE OR REPLACE FUNCTION public.pago_gestion_sustituir_sap(p_gestion_id uuid, p_dedupe text, p_anterior text, p_nuevo text, p_remitente text, p_auth_ok boolean)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE g public.pago_gestiones; v_estado text; v_rem text:=lower(btrim(coalesce(p_remitente,'')));
BEGIN
 IF p_auth_ok IS DISTINCT FROM true THEN RETURN 'autenticacion_requerida'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.pago_remitentes_autorizados WHERE email=v_rem AND activo AND rol='customer_service') THEN RETURN 'remitente_no_autorizado'; END IF;
 IF coalesce((SELECT valor FROM public.pago_gestion_config WHERE clave='confirmaciones_activo'),'false')<>'true'
 OR coalesce((SELECT valor FROM public.pago_gestion_config WHERE clave='sustitucion_sap_activo'),'false')<>'true' THEN RETURN 'desactivado'; END IF;
 IF p_anterior IS NULL OR p_nuevo IS NULL OR p_anterior !~ '^30[0-9]{8}$' OR p_nuevo !~ '^30[0-9]{8}$' OR p_anterior=p_nuevo OR coalesce(length(p_dedupe),0) NOT BETWEEN 6 AND 200 THEN RETURN 'sustitucion_invalida'; END IF;
 SELECT * INTO g FROM public.pago_gestiones WHERE id=p_gestion_id FOR UPDATE;
 IF NOT FOUND THEN RETURN 'gestion_inexistente'; END IF;
 IF NOT public.pago_gestion_puede_modificar(g.cotizacion_id) THEN RETURN 'bloqueado_modo_prueba'; END IF;
 IF g.estado_envio NOT IN ('aceptado','incierto') THEN RETURN 'gestion_no_enviada'; END IF;
 IF EXISTS(SELECT 1 FROM public.pago_gestion_eventos WHERE dedupe_key='sust:'||p_dedupe) THEN RETURN 'duplicado'; END IF;
 SELECT estado INTO v_estado FROM public.cotizaciones WHERE id=g.cotizacion_id AND deleted_at IS NULL FOR UPDATE;
 IF v_estado IS NULL OR v_estado NOT IN ('Pago informado','Pago validado','SAP registrado · pendiente de Finanzas','Pedido ingresado al sistema','Pendiente de BO','Pedido retenido') THEN RETURN 'estado_no_aplicable'; END IF;
 IF g.sap_numero IS DISTINCT FROM p_anterior THEN RETURN 'sap_anterior_no_coincide'; END IF;
 PERFORM public.pago_gestion_exigir_modificable(g.cotizacion_id);
 INSERT INTO public.pago_gestion_eventos(gestion_id,cotizacion_id,tipo,dedupe_key,remitente,detalle)
 VALUES(g.id,g.cotizacion_id,'actividad_posterior','sust:'||p_dedupe,v_rem,
 jsonb_build_object('accion','sustitucion_sap','sap_anterior',p_anterior,'estado_anterior_sap','eliminado_por_customer','sap_nuevo',p_nuevo,'fuente','respuesta_customer_autenticada','primera_respuesta_customer',g.sap_registrado_en,'estado_cotizacion_conservado',v_estado))
 ON CONFLICT(dedupe_key) DO NOTHING;
 IF NOT FOUND THEN RETURN 'duplicado'; END IF;
 UPDATE public.pago_gestiones SET sap_numero=p_nuevo,updated_at=now() WHERE id=g.id;
 -- No se altera estado, BO, fechas originales de Customer, Finanzas ni despacho.
 RETURN 'sap_sustituido';
END $function$
;

CREATE OR REPLACE FUNCTION public.pago_liberaciones_importar(p_actor uuid, p_archivo_hash text, p_texto_hash text, p_nombre text, p_version text, p_operaciones jsonb, p_resumen_parser jsonb, p_aplicar boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE actor_email text; batch uuid; op jsonb; g public.pago_gestiones; c public.cotizaciones;
 n integer:=0; matches integer; verdict text; at_time timestamptz; fin_email text; sum_paid numeric;
 details jsonb[]:='{}'; counts jsonb:='{}'; previous_file boolean; blocked_saps text[]; last_obs timestamptz;
 safe_sap text; safe_hash text; safe_author text; kind text; eligible_states text[]:=ARRAY['Pago informado','Pago validado','SAP registrado · pendiente de Finanzas','Pedido retenido'];
BEGIN
 SELECT lower(u.email) INTO actor_email FROM auth.users u JOIN public.pago_liberaciones_operadores a ON a.email=lower(u.email) AND a.activo
 JOIN public.admin_perfiles ap ON ap.user_id=u.id WHERE u.id=p_actor AND(u.banned_until IS NULL OR u.banned_until<=now());
 IF actor_email IS NULL THEN RAISE EXCEPTION 'No autorizado para sincronizar liberaciones' USING ERRCODE='42501'; END IF;
 IF p_archivo_hash IS NULL OR p_archivo_hash !~ '^[0-9a-f]{64}$' OR p_texto_hash IS NULL OR p_texto_hash !~ '^[0-9a-f]{64}$' OR (p_version IS NULL OR p_version NOT IN ('wa-liberados-1','wa-liberados-2'))
 OR p_nombre IS NULL OR length(p_nombre) NOT BETWEEN 1 AND 200 OR jsonb_typeof(p_operaciones) IS DISTINCT FROM 'array'
 OR jsonb_array_length(p_operaciones)>16000 OR p_aplicar IS NULL THEN RAISE EXCEPTION 'Lote inválido' USING ERRCODE='22023'; END IF;
 -- Shared SAP lock protects exact-match cardinality from concurrent CS assignment.
 -- Order stays pago_gestiones -> cotizaciones, as in the existing Finance path.
 IF p_aplicar THEN
  PERFORM pg_advisory_xact_lock(hashtext('pago_liberaciones_importar'));
  LOCK TABLE public.pago_gestiones IN SHARE ROW EXCLUSIVE MODE;
 END IF;
 SELECT EXISTS(SELECT 1 FROM public.pago_liberaciones_importaciones WHERE archivo_hash=p_archivo_hash) INTO previous_file;
 SELECT coalesce(array_agg(DISTINCT x->>'sap'),'{}') INTO blocked_saps FROM jsonb_array_elements(p_operaciones) x WHERE x->>'kind'<>'liberacion' OR x->>'issue' IS NOT NULL;
 IF p_aplicar THEN INSERT INTO public.pago_liberaciones_importaciones(actor_id,archivo_hash,texto_hash,archivo_nombre,parser_version)
 VALUES(p_actor,p_archivo_hash,p_texto_hash,p_nombre,p_version) RETURNING id INTO batch; END IF;
 FOR op IN SELECT value FROM jsonb_array_elements(p_operaciones) ORDER BY value->>'sap',value->>'reported_at',value->>'message_hash' LOOP
  n:=n+1;g:=NULL;c:=NULL;fin_email:=NULL;at_time:=NULL;
  safe_sap:=op->>'sap';safe_hash:=op->>'message_hash';safe_author:=op->>'author';kind:=op->>'kind';
  IF safe_sap IS NULL OR safe_sap !~ '^30[0-9]{8}$' OR safe_hash IS NULL OR safe_hash !~ '^[0-9a-f]{64}$' OR safe_author IS NULL OR length(safe_author) NOT BETWEEN 1 AND 200 OR kind IS NULL OR kind NOT IN('liberacion','cancelacion','ambigua') THEN
   RAISE EXCEPTION 'Operación inválida' USING ERRCODE='22023'; END IF;
  BEGIN at_time:=(op->>'reported_at')::timestamptz; EXCEPTION WHEN OTHERS THEN at_time:=NULL; END;
  verdict:=NULL;
  IF kind='cancelacion' THEN verdict:='cancelacion_a_revision';
  ELSIF kind='ambigua' OR op->>'issue' IS NOT NULL THEN verdict:=CASE WHEN op->>'issue'='fecha_ambigua_o_invalida' THEN 'fecha_a_revision' ELSE 'mensaje_a_revision' END;
  ELSIF safe_sap=ANY(blocked_saps) THEN verdict:='contradiccion_a_revision';
  ELSIF EXISTS(SELECT 1 FROM public.pago_liberaciones_resultados r WHERE r.sap=safe_sap AND r.clase IN('cancelacion','ambigua')) THEN verdict:='antecedente_a_revision';
  ELSIF at_time IS NULL OR at_time>now()+interval '1 minute' THEN verdict:='fecha_a_revision';
  END IF;
  IF verdict IS NULL AND EXISTS(SELECT 1 FROM public.pago_liberaciones_aplicadas a WHERE a.mensaje_hash=safe_hash AND a.sap=safe_sap) THEN verdict:='ya_procesado'; END IF;
  IF verdict IS NULL THEN
   SELECT count(*) INTO matches FROM public.pago_gestiones WHERE sap_numero=safe_sap;
   IF matches=0 THEN verdict:='sap_sin_pedido'; ELSIF matches<>1 THEN verdict:='sap_asociacion_multiple'; END IF;
  END IF;
  IF verdict IS NULL THEN
   IF p_aplicar THEN
    SELECT * INTO g FROM public.pago_gestiones WHERE sap_numero=safe_sap FOR UPDATE;
    SELECT * INTO c FROM public.cotizaciones WHERE id=g.cotizacion_id FOR UPDATE;
   ELSE
    SELECT * INTO g FROM public.pago_gestiones WHERE sap_numero=safe_sap;
    SELECT * INTO c FROM public.cotizaciones WHERE id=g.cotizacion_id;
   END IF;
   IF c.id IS NULL OR c.deleted_at IS NOT NULL OR c.estado='Anulado' OR g.estado_envio='omitido_historico' THEN verdict:='pedido_no_elegible';
   ELSIF c.estado=ANY(ARRAY['En preparación logística','Despachado','Cerrado','Facturado']) THEN verdict:='estado_avanzado_sin_cambios';
   ELSIF g.fin_confirmado_en IS NOT NULL THEN verdict:='ya_liberado';
   ELSIF c.estado='Pedido ingresado al sistema' THEN verdict:='estado_avanzado_sin_cambios';
   ELSIF NOT(c.estado=ANY(eligible_states)) THEN verdict:='pedido_no_elegible';
   ELSIF NOT public.pago_gestion_puede_modificar(c.id) OR coalesce((SELECT valor FROM public.pago_gestion_config WHERE clave='confirmaciones_activo'),'false')<>'true' THEN verdict:='automatizacion_desactivada';
   ELSIF g.sap_registrado_en IS NULL OR g.sap_registrado_en>at_time THEN verdict:='asociacion_sap_posterior';
   ELSIF EXISTS(SELECT 1 FROM public.pago_gestion_eventos e WHERE e.gestion_id=g.id AND e.detalle->>'accion'='sustitucion_sap' AND e.detalle->>'sap_nuevo'=safe_sap AND e.created_at>at_time) THEN verdict:='asociacion_sap_posterior';
   ELSIF at_time<g.solicitado_en THEN verdict:='fecha_anterior_gestion';
   ELSE
    SELECT coalesce(sum(monto),0) INTO sum_paid FROM public.cotizacion_pagos WHERE cotizacion_id=c.id;
    IF c.total IS NULL OR c.total<=0 OR sum_paid<c.total THEN verdict:='pago_incompleto_a_revision'; END IF;
   END IF;
   IF verdict IS NULL AND g.retencion_activa THEN
    IF g.retencion_motivos IS DISTINCT FROM ARRAY['finanzas_observado']::text[] THEN verdict:='retencion_no_financiera';
    ELSE
     SELECT max((detalle->>'recibido_en')::timestamptz) INTO last_obs FROM public.pago_gestion_eventos WHERE gestion_id=g.id AND dedupe_key LIKE 'fin-obs:retener:%' AND created_at>=g.retencion_iniciada_en;
     IF last_obs IS NULL OR at_time<last_obs THEN verdict:='retencion_financiera_posterior'; END IF;
    END IF;
   END IF;
   IF verdict IS NULL THEN
    SELECT a.email_finanzas INTO fin_email FROM public.pago_liberaciones_autores a WHERE a.alias=safe_author AND a.activo;
    -- Unmapped display names remain in the audit. The owner confirmed every
    -- participant of this specific source group reports financial releases.
   END IF;
   IF verdict IS NULL THEN
    verdict:=CASE WHEN p_aplicar THEN 'actualizado' ELSE 'elegible' END;
    IF p_aplicar THEN
     -- Only the financial observation can be resolved by a financial release.
     IF g.retencion_activa THEN
      INSERT INTO public.pago_gestion_eventos(gestion_id,cotizacion_id,tipo,dedupe_key,remitente,detalle)
      VALUES(g.id,c.id,'actividad_posterior','wa-ret:'||safe_hash||':'||safe_sap,actor_email,jsonb_build_object('accion','retencion_liberada','fuente','whatsapp_exportado','autor_informante',safe_author,'inicio_ciclo',g.retencion_iniciada_en,'fin_ciclo',at_time,'importacion_id',batch));
     END IF;
     UPDATE public.pago_gestiones SET fin_confirmado_en=at_time,fin_evento_dedupe='wa:'||safe_hash||':'||safe_sap,
      retencion_activa=false,retencion_motivos=CASE WHEN g.retencion_activa THEN '{}'::text[] ELSE retencion_motivos END,
      retencion_detalle=CASE WHEN g.retencion_activa THEN NULL ELSE retencion_detalle END,
      retencion_liberada_en=CASE WHEN g.retencion_activa THEN at_time ELSE retencion_liberada_en END,
      pedido_aplicado_en=coalesce(pedido_aplicado_en,now()),updated_at=now() WHERE id=g.id;
     UPDATE public.cotizaciones SET estado='Pedido ingresado al sistema',historial=coalesce(historial,'[]')||jsonb_build_object('estado','Pedido ingresado al sistema','fecha',now(),'origen','sincronizacion_whatsapp','informado_en',at_time,'importado_por',p_actor,'importacion_id',batch) WHERE id=c.id;
     INSERT INTO public.pago_gestion_eventos(gestion_id,cotizacion_id,tipo,dedupe_key,remitente,detalle)
     VALUES(g.id,c.id,'actividad_posterior','wa:'||safe_hash||':'||safe_sap,actor_email,jsonb_build_object('accion','liberacion_informada_registrada','fuente','whatsapp_exportado','grupo_origen','Pedidos Liberados','criterio_fuente','grupo_exclusivo_cobranzas_confirmado_por_propietario','autor_informante',safe_author,'email_finanzas_mapeado',fin_email,'informado_en',at_time,'importado_en',now(),'importacion_id',batch,'sap',safe_sap,'autorizacion_inside_sales',false));
     INSERT INTO public.pago_liberaciones_aplicadas(mensaje_hash,sap,gestion_id,importacion_id,informado_en) VALUES(safe_hash,safe_sap,g.id,batch,at_time);
    END IF;
   END IF;
  END IF;
  IF p_aplicar THEN INSERT INTO public.pago_liberaciones_resultados(importacion_id,ordinal,sap,mensaje_hash,autor,informado_en,clase,resultado,gestion_id) VALUES(batch,n,safe_sap,safe_hash,safe_author,at_time,kind,verdict,g.id); END IF;
  counts:=jsonb_set(counts,ARRAY[verdict],to_jsonb(coalesce((counts->>verdict)::integer,0)+1));
  details:=array_append(details,jsonb_build_object('sap',safe_sap,'numero',c.numero,'resultado',verdict,'autor',safe_author,'informado_en',at_time));
 END LOOP;
 IF p_aplicar THEN UPDATE public.pago_liberaciones_importaciones SET resumen=jsonb_build_object('resultados',counts,'parser',p_resumen_parser,'archivo_repetido',previous_file) WHERE id=batch; END IF;
 RETURN jsonb_build_object('importacion_id',batch,'aplicado',p_aplicar,'archivo_repetido',previous_file,'contadores',counts,'filas',to_jsonb(details));
END $function$
;

