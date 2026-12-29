import {readdirSync} from 'node:fs';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
const root=new URL('../',import.meta.url);
const dirs=['supabase/functions/sincronizar-liberados/test/','supabase/functions/recibir-respuesta-pago/test/'];
const tests=dirs.flatMap(dir=>readdirSync(new URL(dir,root)).filter(n=>n.endsWith('.test.mjs')).map(n=>fileURLToPath(new URL(dir+n,root))));
const r=spawnSync(process.execPath,['--test',...tests],{stdio:'inherit'});process.exit(r.status??1);
