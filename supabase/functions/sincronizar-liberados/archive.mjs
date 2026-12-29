import { inflateRawSync } from 'node:zlib';
import { ImportError, LIMITS, decodeText } from './parser.mjs';
function crc32(bytes) {let c=0xffffffff; for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;}
export function readArchive(bytes,name) {
  if(!bytes.length || bytes.length>LIMITS.bytes) throw new ImportError('archivo_tamano_invalido');
  if(name.toLowerCase().endsWith('.txt')) {
    if(bytes[0]===0x50&&bytes[1]===0x4b)throw new ImportError('extension_incorrecta');
    return decodeText(bytes);
  }
  if(!name.toLowerCase().endsWith('.zip'))throw new ImportError('solo_zip_o_txt');
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const u16=p=>v.getUint16(p,true),u32=p=>v.getUint32(p,true);
  let end=-1;
  for(let p=bytes.length-22;p>=Math.max(0,bytes.length-65557);p--) if(u32(p)===0x06054b50 && p+22+u16(p+20)===bytes.length){end=p;break;}
  if(end<0)throw new ImportError('zip_invalido');
  if(u16(end+4)||u16(end+6)||u16(end+8)!==u16(end+10))throw new ImportError('zip_multivolumen');
  const count=u16(end+10),start=u32(end+16),size=u32(end+12);
  if(!count || count>100 || start+size>end)throw new ImportError('zip_limites');
  let p=start;const texts=[];const paths=new Set();
  try {
    for(let i=0;i<count;i++) {
      if(u32(p)!==0x02014b50)throw new ImportError('zip_invalido');
      const flags=u16(p+8),method=u16(p+10),crc=u32(p+16),packed=u32(p+20),unpacked=u32(p+24),nl=u16(p+28),el=u16(p+30),cl=u16(p+32),local=u32(p+42);
      const path=new TextDecoder('utf-8',{fatal:true}).decode(bytes.slice(p+46,p+46+nl));
      if(!nl || nl>1024 || /(^\/|^[A-Za-z]:|\\|\0)/.test(path) || path.split('/').includes('..') || paths.has(path))throw new ImportError('zip_ruta_invalida');
      paths.add(path);p+=46+nl+el+cl;
      if(p>start+size)throw new ImportError('zip_invalido');
      if(!/\.txt$/i.test(path) || path.startsWith('__MACOSX/') || /\/\._/.test(path))continue;
      if(flags&1 || ![0,8].includes(method))throw new ImportError('zip_cifrado_o_no_admitido');
      if(!unpacked || unpacked>LIMITS.textBytes || !packed || unpacked>packed*200)throw new ImportError('zip_texto_grande');
      if(local>=start || u32(local)!==0x04034b50 || u16(local+8)!==method || u16(local+6)!==flags)throw new ImportError('zip_invalido');
      const offset=local+30+u16(local+26)+u16(local+28);
      if(offset+packed>start)throw new ImportError('zip_invalido');
      texts.push({method,crc,packed,unpacked,offset});
    }
    if(p!==start+size || texts.length!==1)throw new ImportError('zip_requiere_un_txt');
    const t=texts[0],compressed=bytes.subarray(t.offset,t.offset+t.packed);
    const data=t.method===0?compressed:new Uint8Array(inflateRawSync(compressed,{maxOutputLength:LIMITS.textBytes}));
    if(data.length!==t.unpacked || crc32(data)!==t.crc)throw new ImportError('zip_integridad_invalida');
    return decodeText(data);
  } catch(e) {if(e instanceof ImportError)throw e;throw new ImportError('zip_invalido');}
}
