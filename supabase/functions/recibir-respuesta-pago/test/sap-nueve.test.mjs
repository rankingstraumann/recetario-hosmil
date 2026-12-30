import test from 'node:test';import assert from 'node:assert/strict';import {analizarCS,analizarFinanzas,numerosSAP,extraerTextoNuevo} from '../respuesta.ts';
for(const s of ['Pedido: 117363487','Pedido SAP 301234567','Procesado: 117363487','Pedido 1234567890','Pedido 30412345678','Pedido 13041234567'])test('ID no SAP excluido: '+s,()=>assert.notEqual(analizarCS(s).tipo,'sap'));
test('único SAP válido con otros identificadores',()=>assert.deepEqual(analizarCS('ID: 117363487\nPedido ingresado: 3042407605\nRUT 12345678-9\nTeléfono +56 9 23456789'),{tipo:'sap',valor:'3042407605'}));
test('dos SAP válidos distintos requieren revisión',()=>assert.equal(analizarCS('Pedido 3042407605 y 3042407606').tipo,'ambigua'));
test('repetición del mismo SAP no es ambigua',()=>assert.deepEqual(analizarCS('Pedido 3042407605\nSAP 3042407605'),{tipo:'sap',valor:'3042407605'}));
test('SAP válido solo en respuesta nueva',()=>assert.deepEqual(analizarCS(extraerTextoNuevo('3042407605\n\nEl martes escribió:\n> SAP 3042407606')),{tipo:'sap',valor:'3042407605'}));
test('no se infiere sustitución desde un ID de nueve dígitos',()=>assert.notEqual(analizarCS('El pedido 117363487 fue cancelado. Nuevo pedido: 3042407605').tipo,'sustitucion_sap'));
test('validación financiera con dos SAP válidos requiere revisión',()=>assert.equal(analizarFinanzas('Pedido 3042407605 liberado y 3042407606').tipo,'ambigua'));
test('números ajenos de nueve o diez dígitos no bloquean confirmación financiera',()=>assert.equal(analizarFinanzas('Pedido 3042407605 liberado. ID 117363487. Ref 1234567890').tipo,'finanzas'));
test('fronteras numéricas, RUT, teléfono',()=>assert.deepEqual(numerosSAP('13042407605 30424076050 RUT: 3042407606 Teléfono: 3042407607 SAP: 3042407605'),['3042407605']));
for(const body of [
 'ESTE ES EL NUMERO DE PEDIDO 3042407605, no lo mande en el correo anterior',
 'Paciente ya creado; ID 12345678\nPedido ingresado 3042407605\nFavor revisar el comprobante de pago. El pedido no arrojó la alerta de retención, por lo que quedará guardado a espera de su autorización para procesar',
 'Id: 12345678\nPedido ingresado: 3042407605\nPedido quedara retenido a la espera de confirmación del comprobante. En el link del comprobante aparecia esto, favor de corregir',
 'Paciente ya creado; ID 12345678\nPedido ingresado 3042407605\nFavor revisar el comprobante de pago y liberar el pedido (el monto del comprobante no coincide con el monto del pedido)',
 'INGRESADO 3042407605 *PERO RETENIDO* Favor revisar pago paciente 12345678 ¿cómo seguimos con este pedido? Sin stock: 109.958 Código ND – REEMPLAZAR CÓDIGO'
])test('SAP informado con incidencia independiente: '+body.slice(0,45),()=>assert.deepEqual(analizarCS(body),{tipo:'sap',valor:'3042407605'}));
for(const body of ['¿Pedido ingresado 3042407605?','Si pedido ingresado 3042407605','No se pudo ingresar el pedido 3042407605','Pedido ingresado 3042407605\nNo es correcto, corregir','Pedido procesado: 3042407605 con error','Pedido 3042407605 cancelado','El pedido 3042407605 fue cancelado','Pedido ingresado 3042407605\nNúmero erróneo, corregir'])test('no se registra ingreso dudoso: '+body,()=>assert.notEqual(analizarCS(body).tipo,'sap'));
