import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../liberados-ui.js',import.meta.url),'utf8');
const context={window:{}};
vm.runInNewContext(source.replace('  function render(){','  window.__resumenOperativoTest=resumenOperativo; window.__autorVisibleTest=autorVisible;\n  function render(){'),context);
const resumir=filas=>JSON.parse(JSON.stringify(context.window.__resumenOperativoTest({filas})));
const fila=(sap,resultado,asociaciones_recetario=1)=>({sap,resultado,asociaciones_recetario});
test('122 avisos sin asociación no aparecen en los pendientes del lote real simulado',()=>{
  const rows=[...Array.from({length:115},(_,i)=>fila('30'+String(i).padStart(8,'0'),'sap_sin_pedido',0)),
    ...Array.from({length:7},(_,i)=>fila('30'+String(i+1000).padStart(8,'0'),'cancelacion_a_revision',0)),
    ...Array.from({length:4},(_,i)=>fila('30'+String(i+2000).padStart(8,'0'),'retencion_no_financiera')),
    ...Array.from({length:4},(_,i)=>fila('30'+String(i+3000).padStart(8,'0'),'ya_procesado')),
    ...Array.from({length:6},(_,i)=>fila('30'+String(i+4000).padStart(8,'0'),'estado_avanzado_sin_cambios'))];
  const r=resumir(rows);assert.equal(r.actualizados,0);assert.equal(r.gestionados,10);assert.equal(r.pendientes,4);assert.equal(r.filas.length,4);
});
test('cancelación, contradicción y asociación múltiple vinculadas sí requieren revisión',()=>{
  const r=resumir([fila('3040000001','cancelacion_a_revision'),fila('3040000002','contradiccion_a_revision'),fila('3040000003','sap_asociacion_multiple',2)]);
  assert.equal(r.pendientes,3);
});
test('repeticiones no crean pendientes duplicados y la revisión prevalece sobre gestionado',()=>{
  const r=resumir([fila('3040000001','cancelacion_a_revision'),fila('3040000001','cancelacion_a_revision'),fila('3040000001','ya_procesado'),fila('3040000002','actualizado'),fila('3040000002','ya_procesado')]);
  assert.equal(r.pendientes,1);assert.equal(r.filas.length,1);assert.equal(r.actualizados,1);assert.equal(r.gestionados,0);
});
test('una coincidencia posterior vuelve al reporte',()=>{
  assert.equal(resumir([fila('3040000001','cancelacion_a_revision',0)]).pendientes,0);
  assert.equal(resumir([fila('3040000001','cancelacion_a_revision',1)]).pendientes,1);
});
test('si no hay metadato todavía, no se ocultan posibles cancelaciones vinculadas',()=>{
  const r=resumir([{sap:'3040000001',resultado:'cancelacion_a_revision'},{sap:'3040000002',resultado:'sap_sin_pedido'}]);
  assert.equal(r.pendientes,1);
});

test('Pyell se presenta como Gonzalo Rojas sin alterar el autor original',()=>{for(const alias of ['pyell','Pyell',' PYELL '])assert.equal(context.window.__autorVisibleTest(alias),'Gonzalo Rojas');assert.equal(context.window.__autorVisibleTest('otro autor'),'otro autor');});
