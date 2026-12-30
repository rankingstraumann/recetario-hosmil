// respuesta.ts -- Analisis PURO de respuestas de Customer Service / Finanzas (Fase E). Sin red, sin BD, sin Deno.
// Principio rector: ante CUALQUIER duda => 'ambigua' (queda para revision manual) y NUNCA se cambia un estado.
// Formato SAP confirmado por Daniel: exactamente 10 dígitos, prefijo 30. El reconocimiento del número se separa de la liberación del pedido.

// ---------------------------------------------------------------------------------------------------------------
// 1) Texto NUEVO de la respuesta (sin citas, sin el correo original, sin cadenas "De:/Enviado:")
// ---------------------------------------------------------------------------------------------------------------
export function htmlATexto(html: string): string {
  return html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<blockquote[\s\S]*?<\/blockquote>/gi, '\n')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&amp;/gi, '&')
    .replace(/[ \t]+/g, ' ');
}

const SEP_UNA_LINEA = [
  /^\s*-{2,}\s*(original message|mensaje original|forwarded message|mensaje reenviado)/i,
  /^\s*_{5,}\s*$/,
  /^\s*(el|on)\s.+(escribi[oó]|wrote)\s*:?\s*$/i,
];
const ENCABEZADO_CITA = /^\s*\*?(de|from)\*?\s*:\s*\S/i;
const SIGUIENTE_CITA = /^\s*\*?(enviado( el)?|sent|fecha|date|para|to|asunto|subject)\*?\s*:/i;

export function extraerTextoNuevo(texto: string, html?: string): string {
  const base = (texto && texto.trim()) ? texto : (html ? htmlATexto(html) : '');
  const lineas = base.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    // Aviso corporativo conocido: su "No" legal no es una negación del pedido.
    // Se elimina únicamente ese párrafo, no las instrucciones anteriores o posteriores.
    const aviso=l.replace(/[*_\u200B-\u200F\uFEFF]/g,'').trim();
    if (/^(?:this|the)\s+message\s+may\s+contain\s+confidential\s+information\b/i.test(aviso) && /e-mail/i.test(aviso)) continue;
    if (/^\s*>/.test(l)) continue;                                                    // linea citada
    if (SEP_UNA_LINEA.some((r) => r.test(l))) break;
    if (/^\s*(el|on)\s/i.test(l) && i + 1 < lineas.length && /(escribi[oó]|wrote)\s*:?\s*$/i.test(l + ' ' + lineas[i + 1]) ) break;   // "El ... <correo>\n escribió:"
    if (ENCABEZADO_CITA.test(l) && lineas.slice(i + 1, i + 5).some((x) => SIGUIENTE_CITA.test(x))) break;   // bloque Outlook "De: / Enviado: / Para: / Asunto:"
    out.push(l);
  }
  return out.join('\n').trim();
}

// ---------------------------------------------------------------------------------------------------------------
// 2) Finanzas: confirmacion EXPLICITA de que el pago fue validado
// ---------------------------------------------------------------------------------------------------------------
export const FRASES_FINANZAS: RegExp[] = [
  /\bpago\s+(?:validado|confirmado)\b/i,
  /\b(?:se\s+ha\s+liberado|pedido(?:\s+30\d{8})?\s+(?:(?:est[aá]|queda)\s+)?liberado)\b/i,
  /\bpedido\s+(?:fue|ha\s+sido|se\s+encuentra)\s+liberado\b/i,
  /^\s*liberado[.!]?\s*$/im,
];
// Cualquier señal de duda, negacion, condicion o pregunta invalida la confirmacion (queda para revision).
const DUDA_FIN = /\b(no|ni|aun|a[uú]n|todav[ií]a|pendiente|falta|faltan|rechaz\w*|observ\w*|diferencia\w*|incompleto|parcial|menor|menos|devol\w*|revis\w*|verific(?:ar|amos|ando)|cuando|si|pero|excepto)\b|\?/i;
const BENIGNO = /\b(?:sin|no\s+(?:hay|existen|tiene|tenemos|presenta))\s+(?:observaci\w+|problemas?|diferencias?|reparos?|novedad\w*)\b/gi;   // "sin observaciones" NO es duda
const MENCION_FIN = /\b(pago|transferencia|abono|dep[oó]sito|comprobante|valid\w*|confirm\w*|concili\w*)\b/i;

export type AnalisisFin = { tipo: 'finanzas' } | {tipo:'observacion_finanzas';motivo:string} | { tipo: 'ambigua'; motivo: string } | { tipo: 'nada' };
export function analizarFinanzas(textoNuevo: string): AnalisisFin {
  const t = textoNuevo.trim().split(/\n\s*(?:Paola\s+Leiva\b|Samantha\s+Rodr[ií]guez\b|Antonio\s+Ibacache\b|Paulina\s+Castro\b|Saludos\s+cordiales\b|Best\s+regards\b)/i)[0].trim();
  if (!t) return { tipo: 'nada' };
  const pos = FRASES_FINANZAS.some((r) => r.test(t));
  const duda = DUDA_FIN.test(t.replace(BENIGNO, ' '));
  const tn=t.normalize('NFD').replace(/\p{M}/gu,'');
  const observacion=/\b(?:pago|comprobante)\s+(?:fue\s+)?rechazado\b|\bno\s+liberar\s+(?:el\s+)?pedido\b|\bpedido\s+no\s+salio\s+retenido\b/i.test(tn);
  if(observacion&&!pos&&!/\?|\b(?:si|quizas|podria|cuando)\b/i.test(tn))return {tipo:'observacion_finanzas',motivo:'observacion_finanzas_requiere_retencion'};
  if(pos&&new Set([...t.matchAll(/(?<!\d)30\d{8}(?!\d)/g)].map(m=>m[0])).size>1)return {tipo:'ambigua',motivo:'finanzas_multiples_pedidos'};
  if (pos && !duda) return { tipo: 'finanzas' };
  if (pos && duda) return { tipo: 'ambigua', motivo: 'finanzas_confirmacion_con_dudas' };
  if (MENCION_FIN.test(t)) return { tipo: 'ambigua', motivo: 'finanzas_sin_confirmacion_explicita' };
  return { tipo: 'nada' };
}

// ---------------------------------------------------------------------------------------------------------------
// 3) Customer Service: numero de pedido SAP (unico e inequivoco)
// ---------------------------------------------------------------------------------------------------------------
export interface CtxCS { rut?: string | null; telefono?: string | null }
const KW_SAP = /\b(?:pedido|sap|orden\s+de\s+venta|ov|ingresado|procesado)\b/i;
const DUDA_CS = /\b(no|aun|a[uú]n|todav[ií]a|pendiente|falta|faltan|error|problema|anul\w*|cancel\w*|rechaz\w*|corregir|err[oó]ne\w*|reemplaz\w*|modific\w*|antes|anterior)\b|\?/i;
const soloDigitos = (s?: string | null) => (s || '').replace(/\D/g, '');

// Identificación del SAP (no autorización de pago ni liberación de una retención).
// Debe ser un número completo; no se toma una subcadena de un número mayor.
export function numerosSAP(texto: string, ctx: CtxCS = {}): string[] {
  const excluidos = new Set([soloDigitos(ctx.rut).replace(/\d$/, ''), soloDigitos(ctx.rut), soloDigitos(ctx.telefono)].filter(x => x.length >= 6));
  const candidatos = new Set<string>();
  for (const m of texto.matchAll(/(?<![\d+\-.,\/])30\d{8}(?![\d]|-[0-9kK]\b|[.,]\d)/g)) {
    const n=m[0], antes=texto.slice(Math.max(0,m.index!-24),m.index!);
    if (excluidos.has(n) || /(?:\+?56\s*9?|\b(?:rut|r\.u\.t\.|id|tel[eé]fono|celular|m[oó]vil|total|monto|precio|abono|factura|comprobante|referencia|orden\s+de\s+compra)\s*[:#-]?)\s*$/i.test(antes)) continue;
    candidatos.add(n);
  }
  return [...candidatos];
}

// Declaración explícita de ingreso/identificación. El resto del mensaje puede
// mencionar BO, comprobante, stock o datos pendientes sin negar la existencia del SAP.
const DECLARACION_SAP = /\b(?:(?:pedido\s+)?(?:ingresado|procesado|creado|generado)|(?:se\s+ingres[oó]|se\s+proces[oó])\s+(?:el\s+)?pedido|(?:este\s+es\s+el\s+)?n[uú]mero\s+de\s+pedido)\s*(?:n[°ºo]\s*)?[:#-]?\s*30\d{8}(?!\d)/i;
// Estas señales sí cuestionan el número o el ingreso, no la liberación posterior.
export const DUDA_INGRESO = /\b(?:no\s+(?:se\s+)?(?:(?:debe|pudo|puede|ha)\s+)?(?:ingres(?:ar|[oó]|ado)|proces(?:ar|[oó]|ado)|cre(?:ar|[oó]|ado)|gener(?:ar|[oó]|ado))|no\s+es\s+(?:correcto|el\s+(?:pedido|sap|n[uú]mero))|(?:n[uú]mero|sap|pedido)\s*(?:es\s+)?(?:incorrect[oa]|err[oó]ne[oa]|anulad[oa]|cancelad[oa]|eliminad[oa]|con\s+error)|(?:corregir|reemplazar|anular|cancelar|eliminar)\s+(?:el\s+)?(?:n[uú]mero|sap|pedido)|(?:n[uú]mero|sap)\s+por\s+confirmar|(?:pedido|sap)\s+no\s+(?:ingresado|procesado|creado|generado)|(?:n[uú]mero|sap)\s*(?:30\d{8}\s*)?no\s+corresponde|(?:si|cuando)\s+(?:se\s+)?(?:ingres[aeoó]|proces[aeoó]|cre[aeoó]|gener[aeoó]))\b/i;
export type AnalisisCS = { tipo: 'sustitucion_sap'; anterior: string; nuevo: string } | { tipo: 'sap'; valor: string } | { tipo: 'ambigua'; motivo: string } | { tipo: 'nada' };
export function analizarCS(textoNuevo: string, ctx: CtxCS = {}): AnalisisCS {
  const t = textoNuevo.trim().split(/\n\s*Customer\s+Service\b/i)[0].trim();
  if (!t) return { tipo: 'nada' };
  const candidatos = numerosSAP(t,ctx);
  // Sustitución: exige dos SAP válidos y una declaración inequívoca de baja y alta.
  const antiguo = [...t.matchAll(/\b(?:el\s+)?pedido\s+(30\d{8})(?!\d)\s+(?:fue|ha\s+sido)\s+(?:eliminado|anulado|cancelado)\b/gi)];
  const nuevoSap = [...t.matchAll(/\b(?:pedido\s+con\s+n[uú]mero\s+de\s+pedido\s+nuevo|(?:n[uú]mero\s+de\s+)?pedido\s+nuevo|nuevo\s+(?:pedido|sap))\s*[:#-]?\s*(30\d{8})(?!\d)/gi)];
  if (antiguo.length || nuevoSap.length) {
    const condicion = /\?|\b(?:si|quiz[aá]s|posible|podr[ií]a|no|todav[ií]a|pendiente|corregir|err[oó]neo|error)\b/i.test(t);
    if (antiguo.length===1 && nuevoSap.length===1 && candidatos.length===2 && !condicion && antiguo[0][1]!==nuevoSap[0][1] && candidatos.includes(antiguo[0][1]) && candidatos.includes(nuevoSap[0][1]))
      return {tipo:'sustitucion_sap',anterior:antiguo[0][1],nuevo:nuevoSap[0][1]};
    return {tipo:'ambigua',motivo:'cs_sustitucion_no_inequivoca'};
  }
  // Un solo número válido, incluso repetido, queda asociado a este hilo autenticado.
  // Si hay más de uno, no se adivina cuál corresponde.
  if (candidatos.length>1) return {tipo:'ambigua',motivo:'cs_multiples_numeros'};
  if (candidatos.length===1) {
    const encontrada=DECLARACION_SAP.exec(t);
    const declaracion=encontrada?.[0].endsWith(candidatos[0])?encontrada:null;
    // Una pregunta/condición respecto de la propia declaración no equivale a ingreso.
    // Las preguntas posteriores sobre despacho/pago/retención no invalidan el código.
    const antes=declaracion ? t.slice(Math.max(t.lastIndexOf('\n',declaracion.index),t.lastIndexOf('.',declaracion.index),t.lastIndexOf(';',declaracion.index))+1,declaracion.index) : '';
    const despues=declaracion ? t.slice(declaracion.index+declaracion[0].length) : '';
    const dudaDeclaracion=declaracion && (/¿|\b(?:si|quiz[aá]s|podr[ií]a|posiblemente)\b/i.test(antes) || /^\s*(?:\?|(?:si|cuando)\b|con\s+error\b|(?:es\s+)?(?:incorrect[oa]|err[oó]ne[oa]|anulad[oa]|cancelad[oa])\b|no\s+corresponde\b|fue\s+(?:cancelado|anulado|eliminado)\b)/i.test(despues) || DUDA_INGRESO.test(t));
    if (declaracion && !dudaDeclaracion) return {tipo:'sap',valor:candidatos[0]};
    if (DUDA_CS.test(t) || DUDA_INGRESO.test(t) || dudaDeclaracion) return {tipo:'ambigua',motivo:'cs_numero_con_dudas'};
    // Una respuesta con solo el SAP (o una mención inequívoca) es suficiente:
    // el remitente y el token del hilo ya fueron comprobados en logic.ts.
    return {tipo:'sap',valor:candidatos[0]};
  }
  if (KW_SAP.test(t) && /\b(ingres\w*|cread\w*|generad\w*|procesad\w*|listo)\b/i.test(t)) return {tipo:'ambigua',motivo:'cs_sin_numero_reconocible'};
  return {tipo:'nada'};
}

// ---------------------------------------------------------------------------------------------------------------
// 4) Identidad del hilo y del remitente
// ---------------------------------------------------------------------------------------------------------------
const soloCorreo = (s: string) => { const m = s.match(/<([^<>]+)>/); return (m ? m[1] : s).trim().toLowerCase(); };
/** Token de hilo: SOLO desde direcciones reply+<32 hex>@<dominio exacto>. Si hay mas de un token distinto => null (ambiguo). */
export function tokenDeDestinatarios(dirs: string[], dominio: string): string | null {
  const toks = new Set<string>();
  for (const d of dirs || []) { const m = soloCorreo(String(d)).match(/^reply\+([a-f0-9]{32})@(.+)$/); if (m && m[2] === dominio.toLowerCase()) toks.add(m[1]); }
  return toks.size === 1 ? [...toks][0] : null;
}

/** El remitente se toma como DIRECCION SIMPLE (nunca el nombre visible). */
export function remitenteSimple(from: string): string { return soloCorreo(String(from || '')); }

/** Objeto `authentication` que Resend devuelve en GET /emails/receiving/{id} (documentado: pass | fail | gray | processing_failed | unknown, o null). */
export interface AuthResend { spf?: unknown; dkim?: unknown; dmarc?: unknown }
export type VeredictoAuth = 'verificado' | 'no_verificado' | 'reintentar';
/**
 * Autenticacion del remitente con el resultado que entrega Resend. REGLA SEGURA (por defecto y unica implementada):
 *   - 'verificado'    : dmarc === 'pass' (DMARC exige alineacion del dominio del From con SPF o DKIM; es la unica senal que prueba que el
 *                       dominio del From es el que dice ser). spf/dkim 'pass' por separado NO bastan: pueden ser de un dominio ajeno.
 *   - 'reintentar'    : dmarc === 'processing_failed' (fallo de procesamiento de Resend, no del remitente): se responde 503 y Resend reintenta.
 *   - 'no_verificado' : cualquier otro valor (fail, gray, unknown, ausente, null, tipos raros). La BD registra el evento y NO cambia nada.
 * Relajar esta regla (p.ej. dominios corporativos sin DMARC, que darian 'gray') solo se decide con evidencia de la prueba aislada real.
 */
export function autenticacionResend(a: AuthResend | null | undefined): VeredictoAuth {
  const raw = a && typeof a === 'object' ? (a as AuthResend).dmarc : undefined;
  const d = typeof raw === 'string' ? raw.toLowerCase() : '';
  if (d === 'pass') return 'verificado';
  if (d === 'processing_failed') return 'reintentar';
  return 'no_verificado';
}

/** Vincula el veredicto autenticado del proveedor al remitente del evento firmado. Nunca analiza cabeceras MIME. */
export function autenticacionProveedorOk(authentication: unknown, providerFrom: unknown, expectedFrom: string): boolean {
  if (!authentication || typeof authentication !== 'object' || Array.isArray(authentication)) return false;
  if (autenticacionResend(authentication as AuthResend) !== 'verificado' || typeof providerFrom !== 'string') return false;
  return remitenteSimple(providerFrom) === expectedFrom && /^[^<>@\s]+@[^<>@\s]+\.[^<>@\s]+$/.test(expectedFrom);
}

// ---------------------------------------------------------------------------------------------------------------
// 5) Firma del webhook (Svix, el esquema que usa Resend): HMAC-SHA256 de "id.timestamp.cuerpo", tolerancia 5 min
// ---------------------------------------------------------------------------------------------------------------
const b64d = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64e = (u: Uint8Array) => btoa(String.fromCharCode(...u));
export async function verificarSvix(h: { id: string | null; timestamp: string | null; signature: string | null }, cuerpo: string, secreto: string, ahoraMs = Date.now()): Promise<boolean> {
  try {
    if (!h.id || !h.timestamp || !h.signature || !secreto) return false;
    const ts = Number(h.timestamp); if (!Number.isFinite(ts) || Math.abs(ahoraMs / 1000 - ts) > 300) return false;
    const key = await crypto.subtle.importKey('raw', b64d(secreto.replace(/^whsec_/, '')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const esperado = b64e(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${h.id}.${h.timestamp}.${cuerpo}`))));
    let ok = false;
    for (const par of h.signature.split(' ')) {
      const [v, sig] = par.split(',');
      if (v !== 'v1' || !sig || sig.length !== esperado.length) continue;
      let d = 0; for (let i = 0; i < sig.length; i++) d |= sig.charCodeAt(i) ^ esperado.charCodeAt(i);
      if (d === 0) ok = true;
    }
    return ok;
  } catch { return false; }
}
