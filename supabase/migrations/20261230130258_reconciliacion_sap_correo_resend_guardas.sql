create table if not exists public.pago_reconciliacion_turnos (
  token_hash text primary key check (token_hash ~ '^[a-f0-9]{64}$'),
  vence_en timestamptz not null
);
alter table public.pago_reconciliacion_turnos enable row level security;
revoke all on public.pago_reconciliacion_turnos from public,anon,authenticated;
grant select,delete on public.pago_reconciliacion_turnos to service_role;
create or replace function public.pago_reconciliar_sap_recibido(
 p_gestion_id uuid,p_sap text,p_dedupe text,p_remitente text,p_recibido_en timestamptz,p_motivos text[]
) returns text language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
declare g public.pago_gestiones; c record; r text; rm text;
begin
 if p_sap !~ '^30[0-9]{8}$' or p_dedupe !~ '^in:[a-f0-9]{40}$' or p_recibido_en is null or p_recibido_en < now()-interval '7 days' or p_recibido_en>now()+interval '5 minutes' then return 'datos_invalidos'; end if;
 if coalesce((select valor from public.pago_gestion_config where clave='confirmaciones_activo'),'false')<>'true' then return 'desactivado'; end if;
 if not exists(select 1 from public.pago_remitentes_autorizados where email=p_remitente and rol='customer_service' and activo) then return 'no_autorizado'; end if;
 select * into g from public.pago_gestiones where id=p_gestion_id for update;
 if not found or g.sap_numero is not null or g.retencion_activa is distinct from false or g.pedido_aplicado_en is not null or g.estado_envio<>'aceptado' or g.enviado_en is null or p_recibido_en<g.enviado_en or g.cobertura->>'cubre' is distinct from 'true' then return 'no_elegible'; end if;
 select id,estado,deleted_at into c from public.cotizaciones where id=g.cotizacion_id for update;
 if not found or c.deleted_at is not null or c.estado not in ('Pago informado','Pago validado') or not public.pago_gestion_puede_modificar(g.cotizacion_id) then return 'no_elegible'; end if;
 if exists(select 1 from public.pago_gestion_eventos where gestion_id=g.id and tipo in ('respuesta_cs','respuesta_ambigua','discrepancia_sap','actividad_posterior') and created_at>=p_recibido_en) then return 'actividad_posterior'; end if;
 if exists(select 1 from public.pago_gestion_eventos where dedupe_key=p_dedupe) then return 'duplicado'; end if;
 perform pg_advisory_xact_lock(hashtextextended('reconciliar-sap:'||p_sap,0));
 if exists(select 1 from public.pago_gestiones where sap_numero=p_sap and id<>g.id) then return 'sap_asociado_a_otro'; end if;
 if p_motivos is null or not(p_motivos <@ array['bo','otro']::text[]) then return 'retencion_requiere_revision'; end if;
 if cardinality(p_motivos)>0 then
   rm:= public.pago_gestion_retencion(g.id,'retener',p_motivos,'Retención informada por Customer Service; recuperada de correo autenticado',p_dedupe,p_remitente,true);
   if rm<>'pedido_retenido' then return rm; end if;
 end if;
 r:=public.pago_gestion_registrar_confirmacion(g.id,'sap',p_dedupe,p_sap,p_remitente,true);
 if r not in ('registrado','registrado_pedido_retenido','sap_registrado_pendiente_finanzas','pedido_ingresado') then raise exception 'Reconciliacion no aplicada'; end if;
 insert into public.pago_gestion_eventos(gestion_id,cotizacion_id,tipo,dedupe_key,remitente,detalle) values (g.id,g.cotizacion_id,'actividad_posterior','recuperacion:'||p_dedupe,p_remitente,jsonb_build_object('accion','sap_recuperado_desde_resend','fecha_correo',p_recibido_en,'resultado',r,'confirmacion_financiera_nueva',false)) on conflict do nothing;
 return r;
end $$;
revoke all on function public.pago_reconciliar_sap_recibido(uuid,text,text,text,timestamptz,text[]) from public,anon,authenticated;
grant execute on function public.pago_reconciliar_sap_recibido(uuid,text,text,text,timestamptz,text[]) to service_role;