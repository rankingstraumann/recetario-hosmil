// recibir-respuesta-pago -- Fase E (NO DESPLEGADA). Webhook de correo entrante de Resend. verify_jwt=false al desplegar: la autenticacion es la
// firma Svix del webhook (RESEND_WEBHOOK_SECRET). Con confirmaciones_activo<>'true' la BD no registra nada ('desactivado').
// Contrato API contrastado con documentación oficial: /emails/receiving/:id y authentication.dmarc.
// Sin veredicto DMARC del proveedor o si From no coincide, no se acepta una confirmación automática.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { handle } from './logic.ts';
import { readWebhookBody } from './request-body.ts';
import { prepararAuditoriaRecepcion } from './auditoria.ts';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json(405, { ok: false, error: 'metodo_no_permitido' });
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'), resendKey = Deno.env.get('RESEND_API_KEY_RECEPCION');
  const webhookSecret = Deno.env.get('RESEND_WEBHOOK_SECRET') ?? '';
  const replyDomain = (Deno.env.get('GESTION_PAGOS_REPLY_DOMAIN') ?? 'pedidos.recetariostra.cl').trim().toLowerCase();
  if (!url || !key || !resendKey || webhookSecret.length < 16) { console.log(JSON.stringify({ ev: 'config_invalida' })); return json(500, { ok: false, error: 'config' }); }
  const read = await readWebhookBody(req);
  if (!read.ok) return json(read.status, { ok: false, error: read.status === 413 ? 'cuerpo_grande' : 'cuerpo_invalido' });
  const rawBody = read.body;
  const sb = createClient(url, key, { auth: { persistSession: false } });
  try {
    let gestionId: string | null = null;
    const r = await handle({
      rawBody, svixId: req.headers.get('svix-id'), svixTimestamp: req.headers.get('svix-timestamp'), svixSignature: req.headers.get('svix-signature'),
    }, {
      cfg: { webhookSecret, replyDomain },
      rpc: async (n, a) => { try {
        const res = await sb.rpc(n, a) as any;
        if (n === 'pago_gestion_resolver_respuesta' && !res.error) {
          const g = Array.isArray(res.data) ? res.data[0] : res.data;
          if (g?.gestion_id && g.modificable !== false) gestionId = String(g.gestion_id);
        }
        return res;
      } catch (e) { return { data: null, error: { code: 'EXC' } }; } },
      obtenerCuerpo: async (emailId) => {
        if (!/^[A-Za-z0-9_-]{6,80}$/.test(emailId)) return null;
        try {
          const resp = await fetch(`https://api.resend.com/emails/receiving/${emailId}`, { headers: { Authorization: `Bearer ${resendKey}` }, signal: AbortSignal.timeout(10000) });
          if (!resp.ok) return null;
          const j = await resp.json();
          if (j.id !== emailId || j.object !== 'email') return null;
          return { text: j.text ?? null, html: j.html ?? null, headers: j.headers ?? null, from: j.from ?? null, created_at:j.created_at??null, authentication: j.authentication ?? null };
        } catch { return null; }
      },
      getContexto: async (id) => {
        const q = await sb.from('cotizaciones').select('rut,paciente_whatsapp').eq('id', id).maybeSingle();
        return q.error ? null : (q.data as any);
      },
      log: (o) => console.log(JSON.stringify(o)),
    });
    // Solo después de la verificación original; no guarda texto, remitente ni token.
    try {
      const registro = await prepararAuditoriaRecepcion(rawBody, req.headers.get('svix-id'), r, gestionId);
      if (registro) {
        const a = await sb.from('pago_recepcion_auditoria').upsert(registro,{onConflict:'mensaje_hash'});
        if (a.error) console.log(JSON.stringify({ev:'auditoria_recepcion_error'}));
      }
    } catch (_) { console.log(JSON.stringify({ev:'auditoria_recepcion_error'})); }
    return json(r.status, r.body);
  } catch (e) {
    console.log(JSON.stringify({ ev: 'error', code: (e as Error).name }));
    return json(500, { ok: false, error: 'error_interno' });
  }
});
