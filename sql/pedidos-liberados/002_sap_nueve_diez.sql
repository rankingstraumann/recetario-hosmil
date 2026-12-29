-- Preserve the existing authenticated CS association/replacement/BO flow.
UPDATE public.pago_gestion_config SET valor='^[0-9]{9,10}$',updated_at=now() WHERE clave='sap_regex';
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
 IF coalesce(length(p_dedupe),0) NOT BETWEEN 6 AND 180 OR coalesce(p_sap,'')!~'^[0-9]{9,10}$' THEN RETURN 'resolucion_bo_invalida'; END IF;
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
 IF p_anterior IS NULL OR p_nuevo IS NULL OR p_anterior !~ '^[0-9]{9,10}$' OR p_nuevo !~ '^[0-9]{9,10}$' OR p_anterior=p_nuevo OR coalesce(length(p_dedupe),0) NOT BETWEEN 6 AND 200 THEN RETURN 'sustitucion_invalida'; END IF;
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
