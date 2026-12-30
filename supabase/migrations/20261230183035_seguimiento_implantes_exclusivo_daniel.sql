CREATE OR REPLACE FUNCTION public.seguimiento_implantes_recetario(p_marca_grupo text DEFAULT NULL::text, p_institucion text DEFAULT NULL::text)
 RETURNS TABLE(cotizacion_id uuid, numero text, institucion_codigo text, estado text, doctor text, paciente text, paciente_whatsapp text, paciente_email text, total numeric, created_at timestamp with time zone, ultimo_movimiento timestamp with time zone, dias_sin_movimiento integer, unid_neodent bigint, unid_straumann bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_p record;
BEGIN
  IF v_uid IS DISTINCT FROM 'd4e43b8f-09fe-4dc6-ba3a-7d88df27a0d1'::uuid THEN RAISE EXCEPTION 'No autorizado' USING ERRCODE='42501'; END IF;
  SELECT ap.es_super_admin, ap.es_observador INTO v_p FROM public.admin_perfiles ap WHERE ap.user_id=v_uid;
  IF NOT FOUND OR v_p.es_super_admin IS DISTINCT FROM TRUE OR v_p.es_observador IS TRUE THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE='42501'; END IF;
  RETURN QUERY
  WITH imp AS (
    SELECT c.id AS cid, (it->>'cantidad')::int AS cant, f.marca AS marca
    FROM public.cotizaciones c
    CROSS JOIN LATERAL jsonb_array_elements(c.items) it
    JOIN public.productos p ON p.codigo::text = it->>'codigo'
    JOIN public.producto_familias f ON f.id=p.familia_id AND f.tipo='implante'
    WHERE c.deleted_at IS NULL AND c.numero NOT ILIKE '%PRUEBA%'
      AND c.estado NOT IN ('Anulado','Pago validado','Pedido ingresado al sistema')),
  agg AS (SELECT m.cid, sum(m.cant) FILTER (WHERE m.marca='Neodent') AS n, sum(m.cant) FILTER (WHERE m.marca<>'Neodent') AS s
          FROM imp m GROUP BY m.cid)
  SELECT c.id, c.numero, c.institucion_codigo, c.estado, c.doctor, c.paciente, c.paciente_whatsapp, c.paciente_email,
         c.total, c.created_at,
         COALESCE((SELECT max((h->>'fecha')::timestamptz) FROM jsonb_array_elements(c.historial) h), c.created_at),
         floor(extract(epoch FROM (now() - COALESCE((SELECT max((h->>'fecha')::timestamptz) FROM jsonb_array_elements(c.historial) h), c.created_at)))/86400)::int,
         COALESCE(a.n,0)::bigint, COALESCE(a.s,0)::bigint
  FROM agg a JOIN public.cotizaciones c ON c.id=a.cid
  WHERE (p_institucion IS NULL OR c.institucion_codigo=p_institucion)
    AND (p_marca_grupo IS NULL OR (p_marca_grupo='Neodent' AND COALESCE(a.n,0)>0) OR (p_marca_grupo='Straumann' AND COALESCE(a.s,0)>0))
  ORDER BY 12 DESC, c.created_at;
END $function$
;
REVOKE ALL ON FUNCTION public.seguimiento_implantes_recetario(text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.seguimiento_implantes_recetario(text,text) TO authenticated;