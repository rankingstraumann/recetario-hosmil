// Pure deterministic parser. No network, AI, message execution or fuzzy SAP matching.
export const VERSION = 'wa-liberados-2';
// Preserve prior message hashes so redeploying never reapplies historical notices.
const HASH_VERSION = 'wa-liberados-1';
export const LIMITS = Object.freeze({ bytes: 5 * 1024 * 1024, textBytes: 10 * 1024 * 1024, messages: 12000, operations: 16000 });
export class ImportError extends Error { constructor(code) { super(code); this.code = code; } }
const clean = s => String(s).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/\u00a0|\u202f/g, ' ');
export const authorKey = s => clean(s).normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
const norm = s => clean(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLowerCase();
const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23' });
const timeCache = new Map();
export function chileInstant(y, m, d, h, min, sec = 0) {
  if (y < 2000 || y > 2099 || m < 1 || m > 12 || d < 1 || d > 31 || h < 0 || h > 23 || min < 0 || min > 59 || sec < 0 || sec > 59) return null;
  const wall = Date.UTC(y,m-1,d,h,min,sec), round = new Date(wall);
  if (round.getUTCMonth() !== m-1 || round.getUTCDate() !== d) return null;
  const key = [y,m,d,h,min,sec].join('-');
  if (timeCache.has(key)) return timeCache.get(key);
  const matches = [];
  // Santiago has used UTC-3/-4 throughout the supported 2000–2099 operational window.
  // Intl is the authority: gaps yield zero instants; repeated wall clocks yield two.
  for (const offset of [3,4]) {
    const instant = wall + offset * 3600000;
    const p = Object.fromEntries(formatter.formatToParts(instant).map(x=>[x.type, Number(x.value)]));
    if (p.year===y && p.month===m && p.day===d && p.hour===h && p.minute===min && p.second===sec) matches.push(new Date(instant).toISOString());
  }
  const value = matches.length===1 ? matches[0] : null;
  if (timeCache.size > 20000) timeCache.clear();
  timeCache.set(key,value); return value;
}
function header(line) {
  const s = clean(line);
  // iOS bracketed or Android unbracketed; AM/PM and a. m./p. m.; optional seconds.
  const m = s.match(/^(?:\[)?(\d{1,4})[\/.\-](\d{1,2})[\/.\-](\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]\.?\s*m\.?)?(?:\]\s*|\s+-\s+)(.*)$/i);
  if (!m) return null;
  const [a,b,c] = [Number(m[1]),Number(m[2]),Number(m[3])];
  let h = Number(m[4]); const ampm = m[7]?.replace(/[^apm]/gi,'').toLowerCase();
  const invalidClock = !!ampm && (h<1 || h>12);
  if (ampm) h=(h%12)+(ampm==='pm'?12:0);
  const sep = m[8].indexOf(': ');
  return { a,b,c,iso:m[1].length===4,h,min:Number(m[5]),sec:Number(m[6]||0),invalidClock, author:sep<0?null:authorKey(m[8].slice(0,sep)),body:sep<0?m[8]:m[8].slice(sep+2) };
}
export async function sha256(s) {
  const bytes = typeof s==='string' ? new TextEncoder().encode(s) : s;
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
}
export function decodeText(bytes) {
  if (!bytes.length || bytes.length>LIMITS.textBytes) throw new ImportError('texto_tamano_invalido');
  let encoding='utf-8';
  if(bytes[0]===255 && bytes[1]===254) encoding='utf-16le';
  else if(bytes[0]===254 && bytes[1]===255) encoding='utf-16be';
  let s; try {s=new TextDecoder(encoding,{fatal:true}).decode(bytes);} catch {throw new ImportError('codificacion_invalida');}
  if(s.includes('\0') || s.includes('\ufffd')) throw new ImportError('texto_corrupto');
  return clean(s).replace(/\r\n?/g,'\n');
}
function classify(body) {
  const lines=body.split('\n').map(norm).filter(Boolean), result=[];
  let unsafe=false;
  for(const l of lines) {
    let m;
    if((m=l.match(/^(?:pedido\s+)?(30\d{8})\s+(?:(?:se ha|ha sido|fue|esta)\s+liberado|se libero)[.!]*$/))) result.push({sap:m[1],kind:'liberacion'});
    else if((m=l.match(/^(?:pedido\s+)?(30\d{8})\s+(?:se cancelo|se ha cancelado|ha sido cancelado|fue cancelado|cancelado)[.!]*$/))) result.push({sap:m[1],kind:'cancelacion'});
    else if(/^(?:pedido\s+)?\d+\s+(?:(?:(?:se ha|ha sido|fue|esta)\s+liberado|se libero)|(?:se cancelo|se ha cancelado|ha sido cancelado|fue cancelado|cancelado))[.!]*$/.test(l)) continue;
    else if(!/^(?:(?:hola|buenos dias|buenas tardes|buenas noches|gracias|saludos)[,.!\s]*)+$/.test(l)) unsafe=true;
  }
  // Never extract a shorter code out of a longer number, or treat a conversational
  // confirmation/quotation/question as an instruction to release.
  if(unsafe) return [...new Set((body.match(/(?<!\d)30\d{8}(?!\d)/g)||[]))].map(sap=>({sap,kind:'ambigua'}));
  return result;
}
export async function parseText(text) {
  if(new TextEncoder().encode(text).length>LIMITS.textBytes) throw new ImportError('texto_grande');
  const messages=[];let orphan=false;
  for(const line of clean(text).replace(/\r\n?/g,'\n').split('\n')) {
    const h=header(line);
    if(h) { messages.push(h); if(messages.length>LIMITS.messages) throw new ImportError('demasiados_mensajes'); }
    else if(messages.length) {
      // A malformed timestamp must not be inherited by the previous valid message.
      if(/^\[?\d{1,4}[\/.\-]\d{1,2}[\/.\-]\d/.test(line)) orphan=true;
      messages[messages.length-1].body+='\n'+line;
    } else if(/30\d{8}/.test(line)) orphan=true;
  }
  if(!messages.length) throw new ImportError('exportacion_no_reconocida');
  if(orphan) throw new ImportError('cabecera_no_reconocida');
  const evidence=new Set();
  for(const m of messages.filter(m=>!m.iso)) {
    if(m.a>12 && m.b<=12) evidence.add('DMY');
    if(m.b>12 && m.a<=12) evidence.add('MDY');
  }
  const order=evidence.size===1?[...evidence][0]:null;
  const operations=[];let ignored=0;
  for(const m of messages) {
    if(!m.author) {ignored++;continue;}
    let y=m.iso?m.a:m.c; if(y<100)y+=2000;
    const month=m.iso?m.b:order==='DMY'?m.b:m.a,day=m.iso?m.c:order==='DMY'?m.a:m.b;
    const instant=(m.iso || order) && !m.invalidClock ? chileInstant(y,month,day,m.h,m.min,m.sec):null;
    const detected=classify(m.body);
    if(!detected.length) {ignored++;continue;}
    const messageHash=await sha256([HASH_VERSION,m.author,instant||[m.a,m.b,m.c,m.h,m.min,m.sec].join('/'),norm(m.body)].join('|'));
    for(const op of detected) operations.push({...op,author:m.author,reported_at:instant,message_hash:messageHash,issue:!instant?'fecha_ambigua_o_invalida':op.kind==='ambigua'?'mensaje_no_inequivoco':null});
    if(operations.length>LIMITS.operations) throw new ImportError('demasiadas_operaciones');
  }
  const seen=new Set();let duplicate_lines=0;
  const unique=operations.filter(o=>{const key=o.message_hash+'|'+o.sap;if(seen.has(key)){duplicate_lines++;return false;}seen.add(key);return true;});
  // Any cancellation or unsafe statement in the same file blocks every release
  // for that exact SAP, regardless of message order or sender recognition.
  const blocked=new Set(unique.filter(o=>o.kind!=='liberacion'||o.issue).map(o=>o.sap));
  for(const op of unique) if(op.kind==='liberacion' && blocked.has(op.sap) && !op.issue) op.issue='contradiccion_en_archivo';
  const noticeKeys=new Set();let repeated_sap_notices=0;
  for(const op of unique){const key=op.kind+'|'+op.sap;if(noticeKeys.has(key))repeated_sap_notices++;else noticeKeys.add(key);}
  return {version:VERSION,date_order:order||'AMBIGUO',messages:messages.length,ignored,duplicate_lines,repeated_sap_notices,operations:unique};
}
