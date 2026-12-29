export type Retencion = {accion:'retener';motivos:string[];detalle:string}|{accion:'liberar'}|{accion:'resolver_bo'}|{accion:'ambigua'}|null;
// Solo se llama tras autenticar el correo y comprobar el rol Customer.
export function analizarRetencion(texto:string):Retencion {
 const t=texto.split(/\n\s*Customer\s+Service\b/i)[0].normalize('NFD').replace(/\p{M}/gu,'');
 const liberar=/\bpedido\s+completo\s+y\s+liberado\s+para\s+despacho\b/i.test(t);
 const condicion=/\?|\b(?:si|quiz[aá]s|posible|podr[ií]a|excepto)\b/i.test(t);
 const bo=/\b(?:en\s+BO|back\s*orders?|sin\s+stock|falta\s+de\s+stock|stock\s+insuficiente)\b/i.test(t);
 const infoBase=/\b(?:falta|faltan|falt[oó]|falta[n]?\s+confirmar|pendiente|confirmar|confirmen|solicitar|solicito)\b[^.!?\n]{0,70}\b(?:direcci[oó]n|domicilio|numeraci[oó]n|n[uú]mero\s+de\s+(?:casa|departamento)|datos\s+de\s+despacho|informaci[oó]n)\b|\b(?:direcci[oó]n|domicilio|datos\s+de\s+despacho)\b[^.!?\n]{0,70}\b(?:pendiente|faltante|falta|falt[oó]|confirmar|sin\s+numeraci[oó]n)\b/i.test(t);
 const info=infoBase&&!/\bno\s+(?:falta|faltan|falt[oó])\b/i.test(t);
 const esperaFinanzas=/\ba\s+la\s+espera\s+de\s+(?:revisi[oó]n|validaci[oó]n)\s+(?:del\s+)?(?:comprobante|pago)\b/i.test(t);
 const productoResuelto=/(?:^|[.,;\n])\s*se\s+(?:actualiza|actualiz[oó]|cambi[oó]|reemplaz[oó])\s+(?:el\s+)?(?:producto|c[oó]digo)\s+para\s+despachar\s*(?:[.!;\n]|$)/i.test(t);
 const otro=/\bpedido\b[^.!?\n]{0,35}\b(?:retenido|retenida|guardado)\b/i.test(t);
 if(liberar){
  if(condicion||bo||info||/\b(?:no|pero|pendiente|faltan|falta|retenido)\b/i.test(t))return {accion:'ambigua'};
  return {accion:'liberar'};
 }
 if(productoResuelto&&!bo&&!info&&!otro)return {accion:'resolver_bo'};
 // No interpretar una negación o pregunta aislada como una instrucción de retener.
 if(/\b(?:no\s+(?:queda|est[aá]|dejar|retener)|sin\s+BO|BO\s+resuelto)\b/i.test(t))return null;
 const motivos=[...(info?['informacion_pendiente']:[]),...(bo?['bo']:[]),...(!bo&&!info&&otro&&!esperaFinanzas?['otro']:[])];
 if(!motivos.length)return null;
 return {accion:'retener',motivos,detalle:motivos.map(m=>m==='bo'?'Falta de stock / BO':m==='informacion_pendiente'?'Información de despacho pendiente de confirmar con la ejecutiva':'Incidencia informada por Customer; pendiente de reconfirmación').join(' · ')};
}
