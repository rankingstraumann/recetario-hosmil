create table if not exists public.pago_recepcion_auditoria (
  mensaje_hash text primary key check (mensaje_hash ~ '^[a-f0-9]{64}$'),
  gestion_id uuid references public.pago_gestiones(id) on delete set null,
  http_status integer not null check (http_status in (200,503)),
  resultado text not null check (resultado ~ '^[a-zA-Z0-9_:-]{1,80}$'),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
alter table public.pago_recepcion_auditoria enable row level security;
revoke all on public.pago_recepcion_auditoria from public, anon, authenticated;
grant select,insert,update on public.pago_recepcion_auditoria to service_role;
create index if not exists pago_recepcion_auditoria_gestion_idx on public.pago_recepcion_auditoria(gestion_id, actualizado_en desc);
create index if not exists pago_recepcion_auditoria_fecha_idx on public.pago_recepcion_auditoria(actualizado_en desc);

create or replace function public.pago_recepcion_control()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare respuesta jsonb;
begin
 if not public.pago_liberaciones_acceso() then raise exception 'Sin permiso para consultar control de recepción' using errcode='42501'; end if;
 with pendientes as (
  select c.numero,c.institucion_codigo,c.estado,g.id,
    g.estado_envio,g.retencion_activa,g.retencion_motivos,p.ultimo_pago,
    floor(extract(epoch from (now()-p.ultimo_pago))/3600)::int horas,
    ev.tipo ultimo_evento,ev.motivo ultimo_motivo,ev.fecha ultimo_evento_en,
    aud.resultado recepcion_resultado,aud.http_status recepcion_http,aud.actualizado_en recepcion_en,
    exists(select 1 from public.pago_gestion_eventos e where e.gestion_id=g.id) tiene_eventos
  from public.cotizaciones c
  left join public.pago_gestiones g on g.cotizacion_id=c.id
  join lateral (select sum(cp.monto) pagado,max(cp.created_at) ultimo_pago from public.cotizacion_pagos cp where cp.cotizacion_id=c.id) p on p.pagado>=c.total and c.total>0
  left join lateral (select e.tipo,e.detalle->>'motivo' motivo,e.created_at fecha from public.pago_gestion_eventos e where e.gestion_id=g.id and e.tipo in ('respuesta_no_autorizada','respuesta_ambigua','error_tecnico') order by e.created_at desc limit 1) ev on true
  left join lateral (select a.resultado,a.http_status,a.actualizado_en from public.pago_recepcion_auditoria a where a.gestion_id=g.id order by a.actualizado_en desc limit 1) aud on true
  where c.deleted_at is null and c.estado in ('Pago informado','Pago validado','Pedido retenido','SAP registrado · pendiente de Finanzas') and g.sap_numero is null
 ), clas as (
  select numero,institucion_codigo,estado,horas,ultimo_pago,retencion_activa,retencion_motivos,ultimo_evento,ultimo_evento_en,recepcion_resultado,recepcion_en,
  case when retencion_activa then 'retencion_activa'
       when id is null then 'sin_gestion'
       when estado_envio is distinct from 'aceptado' then 'envio_no_confirmado'
       when recepcion_http=503 then 'error_tecnico_recepcion'
       when ultimo_evento='respuesta_no_autorizada' then 'autenticacion_no_verificada'
       when ultimo_evento='respuesta_ambigua' then 'respuesta_ambigua'
       when ultimo_evento='error_tecnico' then 'error_tecnico_recepcion'
       when recepcion_resultado='sin_contenido_accionable' then 'sin_contenido_accionable'
       when not tiene_eventos then 'sin_evento_de_respuesta'
       else 'sin_sap_con_antecedentes' end motivo
  from pendientes
 )
 select jsonb_build_object(
  'generado_en',now(),
  'pedidos',coalesce((select jsonb_agg(to_jsonb(clas) order by horas desc nulls last,numero) from clas),'[]'::jsonb),
  'recepcion_7d',coalesce((select jsonb_agg(to_jsonb(x) order by x.cantidad desc,x.resultado) from (
    select resultado,http_status, (gestion_id is not null) asociado,count(*) cantidad
    from public.pago_recepcion_auditoria where actualizado_en>=now()-interval '7 days'
    group by 1,2,3
  ) x),'[]'::jsonb),
  'inicio_registro', (select min(creado_en) from public.pago_recepcion_auditoria)
 ) into respuesta;
 return respuesta;
end $$;
revoke all on function public.pago_recepcion_control() from public,anon,authenticated;
grant execute on function public.pago_recepcion_control() to authenticated;
