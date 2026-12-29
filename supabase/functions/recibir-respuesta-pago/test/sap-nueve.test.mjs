import test from 'node:test';import assert from 'node:assert/strict';import {analizarCS,analizarFinanzas} from '../respuesta.ts';
for(const s of ['Pedido: 117363487','Pedido SAP 117363487','Procesado: 117363487'])test('SAP de nueve confirmado: '+s,()=>assert.deepEqual(analizarCS(s),{tipo:'sap',valor:'117363487'}));
test('dos SAP de diferente longitud no se eligen por aproximación',()=>assert.equal(analizarCS('Pedido: 117363487 y pedido: 3042407605').tipo,'ambigua'));
test('validación financiera con dos SAP de diferente longitud requiere revisión',()=>assert.equal(analizarFinanzas('Pedido 117363487 liberado y 3042407605').tipo,'ambigua'));
test('sustitución explícita nueve a diez dígitos',()=>{const r=analizarCS('El pedido 117363487 fue cancelado. Nuevo pedido: 3042407605');assert.equal(r.tipo,'sustitucion_sap');});
