export function camposPendientes(texto:string):string[]{
 const t=texto.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
 const num=/\b(?:numeracion|numero\s+de\s+(?:casa|departamento))\b/.test(t);
 const dir=(!num&&/\b(?:direccion|domicilio)\b/.test(t))||/\b(?:falta|pendiente)[^.!?\n]{0,25}\bdireccion\s+(?:completa\s+)?(?:y|,)\b/.test(t)||/\bdireccion\s+(?:completa\s+)?(?:pendiente|faltante|no\s+informada)\b/.test(t);
 return [...(num?['numeracion']:[]),...(dir?['direccion']:[]),...(!num&&!dir?['sin_especificar']:[])];
}
export function analizarDatosResueltos(texto:string,pendientes:string[]):{tipo:'resuelto';campos:string[]}|{tipo:'revision'}{
 const t=texto.normalize('NFD').replace(/\p{M}/gu,'').replace(/[\u200B-\u200F\uFEFF]/g,'').split(/\n\s*(?:saludos|slds|atentamente|best\s+regards|isleinny|hebeline|gloria|gerardo|bethania)\b/i)[0].trim();
 if(!t||/\?|\b(?:no|falta|faltan|falto|pendiente|quizas|posible|podria|cuando|si|pero|error|incorrect\w*)\b|\bsin\s+(?:numero|numeracion|direccion)\b/i.test(t))return {tipo:'revision'};
 const n='(?<!\\d)\\d{1,6}[a-zA-Z]?(?!\\d)';
 const direccion=/\b(?:direccion|domicilio)\s*(?:complet[oa]\s*)?(?:(?:es|:|confirmad[oa])\s*)[^\n]{0,150}/ig;
 const valorInvertido=t.match(/([^\n]{3,180})\bes\s+(?:la\s+)?(?:direccion|domicilio)\b/i)?.[1]||'';
 const invertida=valorInvertido.replace(/^(?:hola|buenos\s+dias|buenas\s+tardes)\b[^,\n]{0,30}[,!]\s*/i,'');
 const dir=[...t.matchAll(direccion)].some(m=>new RegExp(n).test(m[0])&&m[0].replace(/\b(?:direccion|domicilio|completa|completo|es|confirmada|confirmado)\b/gi,'').match(/[a-zA-Z]{3}/)) || (new RegExp(n).test(invertida)&&(/\b(?:calle|avenida|av\.?|pasaje|camino|ruta)\b/i.test(invertida)||(invertida.match(/[a-zA-Z]{3,}/g)||[]).length>=2));
 const numeracion=new RegExp('\\b(?:numeracion|numero(?:\\s+de\\s+(?:casa|departamento))?|casa|departamento)\\s*(?:(?:es|corresponde\\s+a|confirmad[oa])\\s*)?[:#-]?\\s*'+n,'i').test(t);
 const soloNumero=new RegExp('^(?:(?:hola|buenos\\s+dias|buenas\\s+tardes)[,!:.]?\\s*)?'+n+'[.!]?$','i').test(t);
 const numInvertido=!!valorInvertido&&new RegExp(n).test(valorInvertido);
 const campos=pendientes.filter(c=>c==='direccion'?dir:c==='numeracion'?(dir||numeracion||soloNumero||numInvertido):false);
 return campos.length?{tipo:'resuelto',campos}:{tipo:'revision'};
}
