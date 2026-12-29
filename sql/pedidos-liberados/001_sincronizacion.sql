-- New, scoped import path. Does not impersonate an authenticated Finance email.
CREATE TABLE public.pago_liberaciones_operadores (
 email text PRIMARY KEY CHECK(email=lower(btrim(email))), activo boolean NOT NULL DEFAULT true
);
CREATE TABLE public.pago_liberaciones_autores (
 alias text PRIMARY KEY CHECK(alias=lower(btrim(alias))),
 email_finanzas text NOT NULL CHECK(email_finanzas=lower(btrim(email_finanzas)) AND email_finanzas ~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'),
 activo boolean NOT NULL DEFAULT true
);
CREATE TABLE public.pago_liberaciones_importaciones (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid NOT NULL REFERENCES auth.users(id),
 archivo_hash text NOT NULL CHECK(archivo_hash ~ '^[0-9a-f]{64}$'), texto_hash text NOT NULL CHECK(texto_hash ~ '^[0-9a-f]{64}$'),
 archivo_nombre text NOT NULL CHECK(length(archivo_nombre) BETWEEN 1 AND 200), parser_version text NOT NULL,
 resumen jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pago_liberaciones_archivo_idx ON public.pago_liberaciones_importaciones(archivo_hash);
CREATE TABLE public.pago_liberaciones_resultados (
 importacion_id uuid NOT NULL REFERENCES public.pago_liberaciones_importaciones(id), ordinal integer NOT NULL,
 sap text NOT NULL CHECK(sap ~ '^[0-9]{9,10}$'), mensaje_hash text NOT NULL CHECK(mensaje_hash ~ '^[0-9a-f]{64}$'),
 autor text NOT NULL, informado_en timestamptz, clase text NOT NULL CHECK(clase IN('liberacion','cancelacion','ambigua')),
 resultado text NOT NULL, gestion_id uuid REFERENCES public.pago_gestiones(id),
 PRIMARY KEY(importacion_id,ordinal)
);
CREATE INDEX pago_liberaciones_sap_idx ON public.pago_liberaciones_resultados(sap,clase);
CREATE TABLE public.pago_liberaciones_aplicadas (
 mensaje_hash text NOT NULL, sap text NOT NULL, gestion_id uuid NOT NULL REFERENCES public.pago_gestiones(id),
 importacion_id uuid NOT NULL REFERENCES public.pago_liberaciones_importaciones(id), informado_en timestamptz NOT NULL,
 PRIMARY KEY(mensaje_hash,sap)
);
CREATE INDEX pago_gestiones_sap_exacto_idx ON public.pago_gestiones(sap_numero) WHERE sap_numero IS NOT NULL;
ALTER TABLE public.pago_liberaciones_operadores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pago_liberaciones_autores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pago_liberaciones_importaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pago_liberaciones_resultados ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pago_liberaciones_aplicadas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pago_liberaciones_operadores,public.pago_liberaciones_autores,public.pago_liberaciones_importaciones,public.pago_liberaciones_resultados,public.pago_liberaciones_aplicadas FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.pago_liberaciones_operadores,public.pago_liberaciones_autores,public.pago_liberaciones_importaciones,public.pago_liberaciones_resultados,public.pago_liberaciones_aplicadas TO service_role;

INSERT INTO public.pago_liberaciones_operadores(email) VALUES('valesca.neira@straumann.com'),('daniel.jordan@straumann.com');
-- Alias mapping is provenance, not a second authorization workflow for Finance.
-- Daniel confirmed the entire export source is the exclusive Cobranzas group.
INSERT INTO public.pago_liberaciones_autores(alias,email_finanzas)
 SELECT 'paola finanzas finanzas',email FROM public.pago_remitentes_autorizados WHERE email='paola.leiva@straumann.com' AND activo AND rol='finanzas';
INSERT INTO public.pago_liberaciones_autores(alias,email_finanzas) VALUES('pyell','gonzalo.rojas@straumann.com');

CREATE FUNCTION public.pago_liberaciones_acceso() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path='pg_catalog','public' AS $$
 SELECT EXISTS(SELECT 1 FROM auth.users u JOIN public.pago_liberaciones_operadores o ON o.email=lower(u.email) AND o.activo
 JOIN public.admin_perfiles p ON p.user_id=u.id WHERE u.id=auth.uid()
 AND (u.banned_until IS NULL OR u.banned_until<=now()));
$$;
REVOKE ALL ON FUNCTION public.pago_liberaciones_acceso() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.pago_liberaciones_acceso() TO authenticated,service_role;

CREATE FUNCTION public.pago_liberaciones_importar(p_actor uuid,p_archivo_hash text,p_texto_hash text,p_nombre text,p_version text,p_operaciones jsonb,p_resumen_parser jsonb,p_aplicar boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public' AS $$
DECLARE actor_email text; batch uuid; op jsonb; g public.pago_gestiones; c public.cotizaciones;
 n integer:=0; matches integer; verdict text; at_time timestamptz; fin_email text; sum_paid numeric;
 details jsonb[]:='{}'; counts jsonb:='{}'; previous_file boolean; blocked_saps text[]; last_obs timestamptz;
 safe_sap text; safe_hash text; safe_author text; kind text; eligible_states text[]:=ARRAY['Pago informado','Pago validado','SAP registrado · pendiente de Finanzas','Pedido retenido'];
BEGIN
 SELECT lower(u.email) INTO actor_email FROM auth.users u JOIN public.pago_liberaciones_operadores a ON a.email=lower(u.email) AND a.activo
 JOIN public.admin_perfiles ap ON ap.user_id=u.id WHERE u.id=p_actor AND(u.banned_until IS NULL OR u.banned_until<=now());
 IF actor_email IS NULL THEN RAISE EXCEPTION 'No autorizado para sincronizar liberaciones' USING ERRCODE='42501'; END IF;
 IF p_archivo_hash IS NULL OR p_archivo_hash !~ '^[0-9a-f]{64}$' OR p_texto_hash IS NULL OR p_texto_hash !~ '^[0-9a-f]{64}$' OR p_version IS DISTINCT FROM 'wa-liberados-1'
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
  IF safe_sap IS NULL OR safe_sap !~ '^[0-9]{9,10}$' OR safe_hash IS NULL OR safe_hash !~ '^[0-9a-f]{64}$' OR safe_author IS NULL OR length(safe_author) NOT BETWEEN 1 AND 200 OR kind IS NULL OR kind NOT IN('liberacion','cancelacion','ambigua') THEN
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
END $$;
REVOKE ALL ON FUNCTION public.pago_liberaciones_importar(uuid,text,text,text,text,jsonb,jsonb,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pago_liberaciones_importar(uuid,text,text,text,text,jsonb,jsonb,boolean) TO service_role;
