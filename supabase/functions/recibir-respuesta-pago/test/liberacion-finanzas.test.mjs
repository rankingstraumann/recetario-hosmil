import test from 'node:test';
import assert from 'node:assert/strict';
import {analizarFinanzas} from '../respuesta.ts';
import {analizarRetencion} from '../retencion.ts';
for(const text of ['Hola,\nPedido se ha liberado.','Pedido 3041485678 liberado','Pedido está liberado','Pago validado','Pago confirmado','Se ha liberado.\nPaola Leiva\nNo imprimir este correo'])test(text,()=>assert.equal(analizarFinanzas(text).tipo,'finanzas'));
for(const text of ['No se ha liberado','¿Se ha liberado?','Si se ha liberado, avisar','Pedido liberado pero falta validar','Pedido pendiente de liberación'])test(text,()=>assert.notEqual(analizarFinanzas(text).tipo,'finanzas'));
test('Customer: BO continúa siendo una objeción',()=>assert.equal(analizarRetencion('Pedido SAP 3041485678 en BO').accion,'retener'));
test('Customer: ingreso sin objeciones no abre retención',()=>assert.equal(analizarRetencion('Pedido procesado 3041485678'),null));
