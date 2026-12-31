/* Motor de búsqueda compartible. Solo interpreta términos; los registros y precios salen del maestro autorizado. */
(function(root){
"use strict";
function normalizeProductText(s){return String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/(\d),(\d)/g,"$1.$2").replace(/[×]/g,"x");}
function codeKey(s){return String(s||"").toUpperCase().replace(/[.\-\s]/g,"");}
function extractProductCodes(q){return [...new Set((String(q).toUpperCase().match(/\b(?:[0-9]{2,6}\.[0-9]{3,8}[A-Z0-9]*|[A-Z]{2,5}-[0-9]{4,12}[A-Z0-9]*|721020)\b/g)||[]))];}

function measureSlots(q,label){
 const t=normalizeProductText(q);
 const pair=t.match(/\b(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)(?=\s*mm\b|[^a-z0-9.]|$)/);
 if(label==="Membranas de biomateriales")return pair?{width:Number(pair[1]),length:Number(pair[2])}:{};
 if(label!=="Cicatrizadores")return {};
 const slots={};
 if(pair){slots.diameter=Number(pair[1]);slots.height=Number(pair[2]);}
 const number="(\\d+(?:\\.\\d+)?)";
 for(const [name,word] of [["diameter","diametro"],["height","altura"]]){
  const a=t.match(new RegExp(number+"\\s*(?:mm\\s*)?(?:de\\s+)?"+word+"\\b"));
  const b=t.match(new RegExp("\\b"+word+"\\s*(?:de\\s+|[:=]\\s*)?"+number));
  if(a||b)slots[name]=Number((a||b)[1]);
 }
 return slots;
}
function slotLabel(p){
 const m=p.slots||{},s=[];
 if(p.platform)s.push("Plataforma "+p.platform.toUpperCase());
 if(m.diameter!==undefined)s.push("Diámetro "+m.diameter+" mm");
 if(m.height!==undefined)s.push("Altura "+m.height+" mm");
 if(m.width!==undefined&&m.length!==undefined)s.push(m.width+" × "+m.length+" mm");
 return s.join(" · ");
}
function nextQuestion(p,total){
 const m=p.slots||{};
 if(p.description==="Cicatrizadores"){
  if(m.diameter===undefined&&m.height===undefined)return "¿Qué diámetro y altura necesitas? Ej.: 4,5 de diámetro y 2,5 de altura.";
  if(m.diameter===undefined)return "¿Qué diámetro necesitas?";
  if(m.height===undefined)return "¿Qué altura necesitas?";
 }
 if(p.description.startsWith("Cuerpo")&&!p.platform)return "¿Qué plataforma necesitas? Ej.: GM, NGM, HS, BLX o BLC.";
 if(p.description==="Membranas de biomateriales"&&m.width===undefined&&m.length===undefined)return "¿Qué medida necesitas? Ej.: 20 x 30 mm.";
 if(p.description==="Membranas de biomateriales"&&total>1&&!p.membraneType)return "¿Qué tipo de membrana buscas? Ej.: Jason o collprotect."
 return total>1?"Hay varias referencias. Verifica la variante o inicia otra consulta.":"Puedes iniciar otra consulta o precisar los criterios.";
}
function followUp(q,ctx){
 if(!ctx)return {type:"new"};
 const old=ctx.plan, n=normalizeProductText(q).trim().replace(/[?.!]+$/,"");
 if(planProductQuery(q))return {type:"new"};
 const p={...old,brands:[...old.brands],dimensions:[...old.dimensions],slots:{...(old.slots||{})}};
 if(p.description==="Membranas de biomateriales"){const name=n.match(/^(?:tipo\s+)?(jason|collprotect|permamem)(?:\s+membrane)?$/);if(name){p.membraneType=name[1];return {type:"refine",plan:p};}}
 const platform=n.match(/^(?:(?:es|para|en|de|plataforma)\s+)?(grand\s+morse|gm|ngm|hs|blx|blc|blt)$/);
 if(platform){
  const name=platform[1].replace(/\s+/g," ")==="grand morse"?"gm":platform[1];
  const brand=["gm","ngm","hs"].includes(name)?"Neodent":name==="blt"?"BLT":"Straumann";
  if((p.platform&&p.platform!==name)||(p.brands.length&&!p.brands.includes(brand)))return {type:"clarify",message:"La plataforma indicada contradice la consulta activa. Pulsa Nueva consulta para cambiarla."};
  p.platform=name;p.brands=[brand];return {type:"refine",plan:p};
 }
 const slots=measureSlots(q,p.description);
 const pure=n.match(/^(?:de\s+)?(\d+(?:\.\d+)?)\s*(?:mm)?$/);
 if(pure&&p.description==="Cicatrizadores"){
  const m=p.slots;
  if(m.diameter===undefined&&m.height===undefined)return {type:"clarify",message:"¿Ese valor corresponde al diámetro o a la altura?"};
  if(m.diameter===undefined)slots.diameter=Number(pure[1]);else if(m.height===undefined)slots.height=Number(pure[1]);else return {type:"clarify",message:"Ya tenemos ambas medidas. Indica expresamente diámetro o altura, o inicia otra consulta."};
 }
 if(Object.keys(slots).length){
  if(Object.values(slots).some(x=>!Number.isFinite(x)||x<=0))return {type:"clarify",message:"Indica medidas positivas y verifica los datos."};
  for(const key of Object.keys(slots)){
   if(p.slots[key]!==undefined&&p.slots[key]!==slots[key])return {type:"clarify",message:"La nueva medida contradice la consulta activa. Inicia una nueva consulta para cambiarla."};
  }
  p.slots={...p.slots,...slots};return {type:"refine",plan:p};
 }
 if(pure)return {type:"clarify",message:"Indica a qué corresponde la medida, o inicia una nueva consulta."};
 return {type:"new"};
}

function planProductQuery(q){
 const n=normalizeProductText(q),codes=extractProductCodes(q);
 if(codes.length)return {kind:"code",codes,description:"Búsqueda exacta de referencia"};
 if(/\bnovamag\b/.test(n))return {kind:"family",terms:["NOVAMag"],description:"NOVAMag",brands:["Compartida"],dimensions:[],slots:{},desc:/novamag/};
 if(/\bmaxgraft\b/.test(n)&&/\b(?:hya|hialuron\w*|hyaluron\w*)\b/.test(n)){const vol=n.match(/\b(\d+(?:\.\d+)?)\s*(?:ml|cc)\b/);const variant=n.match(/\b(xs|s|l)\b/);return {kind:"family",terms:["maxgraft +HyA"],description:"maxgraft +HyA",brands:["Compartida"],dimensions:[],slots:{},desc:/maxgraft.*hya/,variant:variant&&variant[1],volume:vol&&Number(vol[1]),structure:/\bcorticoesponjoso\b/.test(n)?"corticoesponjoso":/\besponjoso\b/.test(n)?"esponjoso":null};}
 const brands=[];if(/\b(?:neodent|grand\s+morse|ngm|gm|hs)\b/.test(n))brands.push("Neodent");if(/\b(?:blc|blx|tlx|tlc)\b/.test(n))brands.push("Straumann");if(/\bblt\b/.test(n))brands.push("BLT");if(/\bstraumann\b/.test(n)&&!brands.includes("BLT")&&!brands.includes("Straumann"))brands.push("Straumann","BLT");
 if(/\b(?:nuvo)\b/.test(n))return {kind:"unavailable",description:"No se identificó esta marca en el catálogo conectado. No se sustituirá por otra marca."};
 if(/\b(?:no|excepto|sin)\s+(?:neodent|straumann|gm|ngm|blx|blc|blt)\b/.test(n))return null;
 const platform=/\bngm\b/.test(n)?"ngm":/\b(?:grand\s+morse|gm)\b/.test(n)?"gm":/\bhs\b/.test(n)?"hs":/\b(?:blx|blc)\b/.test(n)?(n.match(/\b(blx|blc)\b/)[1]):/\bblt\b/.test(n)?"blt":null;
 const rules=[
 {hit:/\b(?:scan\s*bod(?:y|ies)|escane\w*|scanpost|cuerpo\s+de\s+referencia)\b/,terms:["scanbody","escaneado","scanpost"],label:"Cuerpo de escaneo / transfer para escaneado",desc:/scanbody|escanead|scanpost/},
 {hit:/\b(?:cerrar|cierre|cobertura|cover\s*screw|tapa\s+(?:de\s+)?(?:implante|cierre)|casquillo\s+de\s+cierre)\b/,terms:["cobertura","cierre"],label:"Tornillo de cobertura / cierre",desc:/tornillo.*(?:cobertura|cierre)|casquillo.*cierre|tapa.*cierre/},
 {hit:/\b(?:membran\w*|membrane)\b/,terms:["membran"],label:"Membranas de biomateriales",desc:/membran/},
 {hit:/\b(?:cicatriz\w*|formar\s+la\s+encia|pilar\s+de\s+cicatrizacion|healing\s+abutment)\b/,terms:["cicatrizador","cicatrizacion","healing"],label:"Cicatrizadores",desc:/cicatriz|healing/},
 {hit:/\b(?:base\s+de\s+titanio|ti\s*base|variobase)\b/,terms:["base de titanio","variobase"],label:"Bases de titanio",desc:/base.*titanio|variobase/},
 {hit:/\b(?:transfer\s+de\s+impresion|toma\s+de\s+impresion|cofia\s+de\s+impresion)\b/,terms:["impresion","transfer"],label:"Componentes de impresión",desc:/impresion|transfer/}
 ];
 const matches=rules.filter(r=>r.hit.test(n));
 if(matches.length!==1)return null;
 const rule=matches[0];
 const dims=[...new Set([...n.matchAll(/\b(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)(?=\s*mm\b|[^a-z0-9.]|$)/g)].flatMap(m=>[m[1],m[2]]).concat([...n.matchAll(/\b(\d+(?:\.\d+)?)\s*mm\b/g)].map(m=>m[1])))];
 return {kind:"semantic",terms:rule.terms,description:rule.label,brands,platform,desc:rule.desc,membraneType:rule.label==="Membranas de biomateriales"?(n.match(/\b(jason|collprotect|permamem)\b/)||[])[1]||(/\bcolageno\b/.test(n)?"colageno":null):null,implantOnly:rule.label.startsWith("Cuerpo")&&/\bimplante\b/.test(n),healingOnImplant:rule.label==="Cicatrizadores"&&(/\bimplante\b|formar\s+la\s+encia/.test(n))&&!/\bbase\b|cocr/.test(n),dimensions:dims,slots:measureSlots(q,rule.label)};
}
function matchesPlan(row,p){
 const d=normalizeProductText(row.descripcion),family=normalizeProductText(row.familia),brand=row.marca;
 if(p.brands.length&&!p.brands.includes(brand))return false;
 if(!p.desc.test(d))return false;
 if(p.membraneType&&(p.membraneType==="colageno"?!/\b(?:jason|collprotect)\b/.test(d):!d.includes(p.membraneType)))return false;
 if(p.variant&&!new RegExp("\\b"+p.variant+"\\b").test(d))return false;
 if(p.volume!=null&&![...d.matchAll(/\b(\d+(?:\.\d+)?)\s*(?:ml|cc)\b/g)].some(m=>Number(m[1])===p.volume))return false;
 if(p.structure==="esponjoso"&&!/\besponjoso\b/.test(d))return false;
 if(p.structure==="corticoesponjoso"&&!/\bcorticoesponjoso\b/.test(d))return false;
 if(p.platform){const rp=new RegExp("\\b"+p.platform+"\\b");if(!rp.test(d)&&!((p.platform==="blx"||p.platform==="blc"||p.platform==="blt")&&rp.test(family)))return false;}
 if(p.implantOnly&&!/\bimplante\b/.test(d)){
   // BLX/BLC scanbody explicitly identified in its official description; the
   // term "implante" is not present in this record. Do not admit generic ScanPost.
   const explicitBLScanbody=brand==="Straumann"&&["blx","blc"].includes(p.platform)&&/\bscanbody\b/.test(d)&&new RegExp("\\b"+p.platform+"\\b").test(d)&&/toma de impresion/.test(family)&&!/\b(?:pilar|base|munon|scanpost)\b/.test(d);
   if(!explicitBLScanbody)return false;
 }
 if(p.healingOnImplant&&/\b(?:base|cocr|munon|pilar)\b/.test(d))return false;
 if(p.dimensions.length){const nums=d.match(/\d+(?:\.\d+)?/g)||[];if(!p.dimensions.every(v=>nums.some(x=>Number(x)===Number(v))))return false;}
 const m=p.slots||{};if(Object.keys(m).length){const pairs=[...d.matchAll(/\b(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)(?=\s*mm\b|[^a-z0-9.]|$)/g)].map(x=>[Number(x[1]),Number(x[2])]);if(p.description==="Cicatrizadores"&&!pairs.some(([a,b])=>(m.diameter===undefined||a===m.diameter)&&(m.height===undefined||b===m.height)))return false;if(p.description==="Membranas de biomateriales"&&!pairs.some(([a,b])=>(a===m.width&&b===m.length)||(a===m.length&&b===m.width)))return false;}
 return true;
}

async function search(q,ctx,fetchRows){
 const f=followUp(q,ctx);if(f.type==="clarify")return {rows:[],message:f.message,context:ctx};
 const p=f.type==="refine"?f.plan:planProductQuery(q);if(!p)return null;
 if(p.kind==="unavailable")return {rows:[],message:p.description,context:null};
 if(p.kind==="code"){const batches=await Promise.all(p.codes.map(c=>fetchRows(c,30)));const rows=batches.flatMap((items,i)=>items.filter(r=>codeKey(r.codigo)===codeKey(p.codes[i])));const missing=p.codes.filter(c=>!rows.some(r=>codeKey(r.codigo)===codeKey(c)));return {rows,message:missing.length?"Referencia exacta no encontrada: "+missing.join(", "):"Referencia consultada directamente.",context:null,comparison:/\b(?:diferencia|comparar|compara|comparacion)\b/.test(normalizeProductText(q))&&p.codes.length>1};}
 const batches=await Promise.all(p.terms.map(t=>fetchRows(t,200)));const seen=new Set();const rows=batches.flat().filter(r=>{const id=r.producto_id||[r.codigo,r.descripcion,r.marca].join("|");if(seen.has(id)||!matchesPlan(r,p))return false;seen.add(id);return true;});
 if(p.healingOnImplant)rows.sort((a,b)=>Number(!/tapas.*cicatriz/.test(normalizeProductText(a.familia)))-Number(!/tapas.*cicatriz/.test(normalizeProductText(b.familia))));
 const limited=rows.length>30||batches.some(b=>b.length===200);const info=rows.length?p.description+" · "+(slotLabel(p)||"Referencias del catálogo")+". "+nextQuestion(p,rows.length):"No se encontraron referencias que cumplan los criterios. No se sustituirán marca, plataforma o medidas.";
 return {rows:rows.slice(0,30),message:info+(limited?" Resultados limitados: acota la consulta.":""),context:p.kind==="semantic"?{plan:p,query:q}:null};
}
root.ProductSearchEngine=Object.freeze({search,planProductQuery,matchesPlan,followUp,codeKey});
})(globalThis);
