import test from 'node:test';import assert from 'node:assert/strict';
import {analizarRetencion} from '../retencion.ts';
import {extraerTextoNuevo} from '../respuesta.ts';
for(const txt of ['El código queda en BO','Falta de stock','Producto sin stock','Stock insuficiente'])test('retiene BO: '+txt,()=>assert.deepEqual(analizarRetencion(txt)?.motivos,['bo']));
for(const txt of ['Falta dirección de despacho','Favor confirmar dirección con ejecutiva','Dirección pendiente'])test('retiene información: '+txt,()=>assert.deepEqual(analizarRetencion(txt)?.motivos,['informacion_pendiente']));
test('varios motivos simultáneos',()=>assert.deepEqual(analizarRetencion('Falta dirección. Producto en BO')?.motivos,['informacion_pendiente','bo']));
test('otro motivo de retención',()=>assert.deepEqual(analizarRetencion('Pedido queda retenido por incidencia')?.motivos,['otro']));
test('reconfirmación completa libera',()=>assert.equal(analizarRetencion('Pedido completo y liberado para despacho')?.accion,'liberar'));
for(const txt of ['¿Pedido completo y liberado para despacho?','Si el pedido completo y liberado para despacho','Pedido completo y liberado para despacho pero falta dirección','Pedido completo y liberado para despacho. Sigue en BO'])test('no libera contradicción: '+txt,()=>assert.notEqual(analizarRetencion(txt)?.accion,'liberar'));
for(const txt of ['Gracias','Pedido SAP: 3041234567','No queda retenido','Sin BO'])test('no inventa retención: '+txt,()=>assert.equal(analizarRetencion(txt),null));
test('cita antigua no libera',()=>assert.equal(analizarRetencion(extraerTextoNuevo('Gracias\n\nEl martes escribió:\n> Pedido completo y liberado para despacho')),null));
test('firma no bloquea reconfirmación',()=>assert.equal(analizarRetencion('Pedido completo y liberado para despacho\nCustomer Service\nNo distribuir')?.accion,'liberar'));

for (const txt of [
 'Pedido quedará retenido a la espera de confirmación del comprobante por parte de Cobranzas',
 'Pedido queda retenido a la espera de revisión del pago',
 'Pedido guardado pendiente de validación de pago',
 'Pedido retenido por confirmación del comprobante',
 'INGRESADO 3041234567 *PERO RETENIDO*\n@.M.CL.CobranzasChile Favor revisar pago paciente 47514525',
 'INGRESADO 3041234567 *PERO RETENIDO*\nFavor revisar pago de paciente 47516242'
]) test('espera financiera sin retención adicional: '+txt,()=>assert.equal(analizarRetencion(txt),null));
for(const txt of [
 'Pedido queda retenido por incidencia. Favor revisar pago',
 'Pedido retenido por cambio de fecha, a la espera de confirmación del pago',
 'Pedido retenido a la espera de confirmación del comprobante. Favor corregir el enlace',
 'INGRESADO 3041234567 *PERO RETENIDO*',
 'Pedido retenido a la espera de confirmación del pago. Producto sin stock',
 'Pedido retenido a la espera de confirmación del pago. Falta dirección de despacho'
]) test('protege retención real o ambigua: '+txt,()=>assert.equal(analizarRetencion(txt)?.accion,'retener'));
