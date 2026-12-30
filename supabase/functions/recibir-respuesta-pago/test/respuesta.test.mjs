// Pruebas unitarias del analisis de respuestas (sin red ni BD).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { extraerTextoNuevo, analizarFinanzas, analizarCS, tokenDeDestinatarios, remitenteSimple, autenticacionResend, verificarSvix, htmlATexto } from '../respuesta.ts';

const TOK = 'a'.repeat(32);

// ---------- texto nuevo ----------
test('texto nuevo: Gmail ES (cita con ">" y encabezado "El ... escribió:")', () => {
  const t = 'Pago validado.\n\nSaludos\n\nEl lun, 12 oct 2026 a las 10:00, Recetario <no-responder@recetariostra.cl> escribió:\n> Institución: UDP\n> Pedido SAP 9999999999';
  assert.equal(extraerTextoNuevo(t), 'Pago validado.\n\nSaludos');
});
test('texto nuevo: Gmail ES con encabezado partido en dos lineas', () => {
  const t = 'Pedido SAP 3041234567\n\nEl lun, 12 oct 2026 a las 10:00, Recetario\n<no-responder@recetariostra.cl> escribió:\n> N° Cotización: C-1';
  assert.equal(extraerTextoNuevo(t), 'Pedido SAP 3041234567');
});
test('texto nuevo: Gmail EN y Outlook ES (De:/Enviado:)', () => {
  assert.equal(extraerTextoNuevo('OK pago confirmado\nOn Mon, Oct 12, 2026 at 10:00 AM X <x@y.cl> wrote:\n> hola'), 'OK pago confirmado');
  const o = 'Pedido 3041234567\n\n________________________________\nDe: Recetario <no-responder@recetariostra.cl>\nEnviado: lunes, 12 de octubre de 2026 10:00\nPara: m.cl.customerservicechile@straumann.com\nAsunto: X\n\nPedido SAP 5555555555';
  assert.equal(extraerTextoNuevo(o), 'Pedido 3041234567');
  const o2 = 'Listo, pago validado\nDe: Recetario <x@y.cl>\nEnviado el: lunes\nPara: z\nAsunto: w\nPedido 8888888888';
  assert.equal(extraerTextoNuevo(o2), 'Listo, pago validado');
});
test('texto nuevo: "-----Original Message-----" y solo HTML (blockquote descartado)', () => {
  assert.equal(extraerTextoNuevo('Pago validado\n-----Original Message-----\nPedido 3041234567'), 'Pago validado');
  const h = '<div>Pedido SAP <b>3041234567</b></div><blockquote>Pedido SAP 9999999999</blockquote>';
  assert.match(extraerTextoNuevo('', h), /3041234567/); assert.doesNotMatch(extraerTextoNuevo('', h), /9999999999/);
  assert.equal(htmlATexto('a&nbsp;&amp;&lt;b'), 'a &<b');
});
test('texto nuevo: un "De:" aislado (sin Enviado/Para/Asunto) NO corta el mensaje', () => {
  assert.match(extraerTextoNuevo('De: ventas llegó el pago\nPago validado'), /Pago validado/);
});

// ---------- Finanzas ----------
for (const ok of ['Pago validado', 'Pago validado.', 'ok pago validado', 'Pago confirmado', 'Pago confirmado.', 'PAGO CONFIRMADO', 'Pago confirmado, gracias', 'Pago validado!', 'Pago confirmado. Gracias', 'Pago validado, sin observaciones', 'Pago validado. No hay observaciones']) {
  test(`Finanzas: confirma -> "${ok}"`, () => assert.deepEqual(analizarFinanzas(ok), { tipo: 'finanzas' }));
}
for (const [txt, motivo] of [
  ['Pago OK', 'finanzas_sin_confirmacion_explicita'], ['Transferencia recibida y validada', 'finanzas_sin_confirmacion_explicita'], ['El pago fue confirmado', 'finanzas_sin_confirmacion_explicita'], ['Comprobante verificado', 'finanzas_sin_confirmacion_explicita'],
  ['No se ha visto el pago', 'finanzas_sin_confirmacion_explicita'], ['Pago pendiente de validar', 'finanzas_sin_confirmacion_explicita'], ['¿Pueden enviar el comprobante?', 'finanzas_sin_confirmacion_explicita'],
  ['Pago validado pero falta una diferencia', 'finanzas_confirmacion_con_dudas'], ['Pago validado, aún no concilia el saldo', 'finanzas_confirmacion_con_dudas'], ['Pago validado?', 'finanzas_confirmacion_con_dudas'],
  ['Pago validado, si el paciente confirma', 'finanzas_confirmacion_con_dudas'], ['Estamos revisando el pago', 'finanzas_sin_confirmacion_explicita'],
  ['Pago validado por $50.000 menos', 'finanzas_confirmacion_con_dudas'], ['Pago validado, pago parcial', 'finanzas_confirmacion_con_dudas'],
]) test(`Finanzas: ambigua -> "${txt}"`, () => assert.deepEqual(analizarFinanzas(txt), { tipo: 'ambigua', motivo }));
for (const n of ['', '   ', 'Gracias, saludos', 'Recibido']) test(`Finanzas: nada -> "${n}"`, () => assert.deepEqual(analizarFinanzas(n), { tipo: 'nada' }));
test('Finanzas: un N° SAP dicho por Finanzas no es confirmacion', () => assert.deepEqual(analizarFinanzas('Pedido SAP 3041234567'), { tipo: 'nada' }));

// ---------- Customer Service ----------
const cs = (t, c) => analizarCS(t, c);
for (const [txt, val] of [
  ['Pedido SAP: 3041234567', '3041234567'], ['Pedido ingresado N° 3041234567', '3041234567'], ['Se ingresó el pedido 3041234567. Saludos', '3041234567'],
  ['SAP 3041234567', '3041234567'], ['Orden de venta 3041234567 creada', '3041234567'], ['Pedido SAP:\n3041234567', '3041234567'], ['N° pedido SAP 3041234567 (UDP)', '3041234567'],
  ['pedido 3041234567\npedido 3041234567', '3041234567'],   // mismo numero repetido = inequivoco
]) test(`CS: SAP -> "${txt.replace(/\n/g, '\\n')}"`, () => assert.deepEqual(cs(txt), { tipo: 'sap', valor: val }));
for (const [txt, motivo] of [
  ['Pedido SAP 3041234567 y 3041234568', 'cs_multiples_numeros'], ['Pedido anterior 3041111111 reemplazado por 3042222222', 'cs_multiples_numeros'],
  ['Pedido SAP 3041234567 pendiente de liberar', 'cs_numero_con_dudas'], ['Pedido SAP 3041234567 con error', 'cs_numero_con_dudas'], ['¿Pedido SAP 3041234567?', 'cs_numero_con_dudas'],
  ['Pedido ingresado, luego les aviso el número', 'cs_sin_numero_reconocible'], ['Listo el pedido', 'cs_sin_numero_reconocible'],
]) test(`CS: ambigua -> "${txt}"`, () => assert.deepEqual(cs(txt), { tipo: 'ambigua', motivo }));
for (const n of ['', 'Gracias', 'Recibido, lo reviso', 'Pago validado']) test(`CS: nada -> "${n}"`, () => assert.deepEqual(cs(n), { tipo: 'nada' }));
test('CS: no confunde RUT, telefono, montos ni numero sin palabra clave con un N° SAP', () => {
  assert.deepEqual(cs('Pedido para RUT 16072120-0', { rut: '16072120-0' }), { tipo: 'nada' });
  assert.deepEqual(cs('Pedido del paciente RUT 16072120-0, SAP 3041234567', { rut: '16072120-0' }), { tipo: 'sap', valor: '3041234567' });
  assert.deepEqual(cs('Pedido SAP 3041234567, contacto +56 9 12345678'), { tipo: 'sap', valor: '3041234567' });
  assert.deepEqual(cs('Pedido por $1.234.567'), { tipo: 'nada' });
  assert.deepEqual(cs('Total 3041234567'), { tipo: 'nada' }, 'sin palabra clave no se toma');
  assert.deepEqual(cs('Pedido 12345678', { telefono: '912345678' }).tipo, 'nada', 'un código de ocho dígitos no es el SAP institucional de diez');
});

// ---------- hilo y remitente ----------
test('token de hilo: solo reply+<32hex>@dominio exacto; varios tokens distintos => null', () => {
  const d = 'pedidos.recetariostra.cl';
  assert.equal(tokenDeDestinatarios([`reply+${TOK}@${d}`], d), TOK);
  assert.equal(tokenDeDestinatarios([`Pagos <reply+${TOK}@${d}>`, 'x@y.cl'], d), TOK);
  assert.equal(tokenDeDestinatarios([`REPLY+${TOK}@PEDIDOS.RECETARIOSTRA.CL`], d), TOK);
  assert.equal(tokenDeDestinatarios([`reply+${TOK}@evil.cl`], d), null);
  assert.equal(tokenDeDestinatarios([`reply+${TOK}@${d}.evil.cl`], d), null);
  assert.equal(tokenDeDestinatarios([`reply+${'b'.repeat(32)}@${d}`, `reply+${TOK}@${d}`], d), null);
  assert.equal(tokenDeDestinatarios([`reply+${TOK}@${d}`, `reply+${TOK}@${d}`], d), TOK);
  assert.equal(tokenDeDestinatarios([`reply+xyz@${d}`, 'a@b.cl'], d), null);
});
test('remitente: direccion simple, nunca el nombre visible', () => {
  assert.equal(remitenteSimple('Cobranza <COBRANZA.cl@straumann.com>'), 'cobranza.cl@straumann.com');
  assert.equal(remitenteSimple('"cobranza.cl@straumann.com" <evil@x.cl>'), 'evil@x.cl');
});
test('autenticacion (objeto de Resend): solo dmarc=pass verifica; processing_failed reintenta; todo lo demas falla cerrado', () => {
  const A = autenticacionResend;
  assert.equal(A({ spf: 'pass', dkim: 'pass', dmarc: 'pass' }), 'verificado');
  assert.equal(A({ dmarc: 'PASS' }), 'verificado');
  assert.equal(A({ spf: 'pass', dkim: 'pass', dmarc: 'fail' }), 'no_verificado');
  assert.equal(A({ spf: 'pass', dkim: 'pass', dmarc: 'gray' }), 'no_verificado');       // dominio sin DMARC publicado: NO se acepta
  assert.equal(A({ spf: 'pass', dkim: 'pass' }), 'no_verificado');                       // spf/dkim solos no prueban el dominio del From
  assert.equal(A({ dmarc: 'unknown' }), 'no_verificado');
  assert.equal(A({ dmarc: 'processing_failed' }), 'reintentar');
  for (const x of [null, undefined, {}, 'pass', 1, true, { dmarc: ['pass'] }, { dmarc: { v: 'pass' } }, { dmarc: ' pass' }, { dmarc: 'pass ' }]) assert.equal(A(x), 'no_verificado', JSON.stringify(x));
});

// ---------- firma Svix ----------
const SECRET = 'whsec_' + Buffer.from('clave-de-prueba-0123456789').toString('base64');
const firmar = (id, ts, body, secret = SECRET) => 'v1,' + createHmac('sha256', Buffer.from(secret.replace('whsec_', ''), 'base64')).update(`${id}.${ts}.${body}`).digest('base64');
test('Svix: firma valida, firmas multiples, y rechazos', async () => {
  const body = '{"type":"email.received"}', id = 'msg_1', now = 1_800_000_000_000, ts = String(now / 1000);
  const h = (sig, over = {}) => ({ id, timestamp: ts, signature: sig, ...over });
  assert.equal(await verificarSvix(h(firmar(id, ts, body)), body, SECRET, now), true);
  assert.equal(await verificarSvix(h('v1,AAAA ' + firmar(id, ts, body)), body, SECRET, now), true);
  assert.equal(await verificarSvix(h(firmar(id, ts, body)), body + ' ', SECRET, now), false, 'cuerpo alterado');
  assert.equal(await verificarSvix(h(firmar(id, ts, body, 'whsec_' + Buffer.from('otra').toString('base64'))), body, SECRET, now), false, 'otra clave');
  assert.equal(await verificarSvix(h(firmar(id, ts, body), { id: 'msg_2' }), body, SECRET, now), false, 'otro id');
  assert.equal(await verificarSvix(h(firmar(id, ts, body)), body, SECRET, now + 301_000), false, 'repeticion antigua');
  assert.equal(await verificarSvix(h(firmar(id, ts, body)), body, SECRET, now - 301_000), false, 'fecha futura');
  assert.equal(await verificarSvix(h(null), body, SECRET, now), false); assert.equal(await verificarSvix(h(firmar(id, ts, body)), body, '', now), false);
  assert.equal(await verificarSvix(h('v2,' + firmar(id, ts, body).slice(3)), body, SECRET, now), false, 'version desconocida');
});

test('SAP procesado no se invalida por incidencia de retención',()=>{assert.deepEqual(analizarCS('Pedido procesado: 3041234567\nPedido quedara guardado, no se pudo dejar retenido, favor de revisar'),{tipo:'sap',valor:'3041234567'});assert.equal(analizarCS('Pedido procesado: 3041234567\nNo es correcto, corregir').tipo,'ambigua');assert.equal(analizarCS('No se pudo dejar retenido. SAP: 3041234567').tipo,'ambigua');});

test('Aviso legal de firma CS no invalida pedido procesado',()=>{assert.deepEqual(analizarCS('PEDIDO PROCESADO: 3041234567\nPedido quedara retenido a la espera de revisión del comprobante\nEjecutivo\nCustomer Service\nNo distribuir. No copiar.'),{tipo:'sap',valor:'3041234567'});assert.equal(analizarCS('PEDIDO PROCESADO: 3041234567\nNúmero erróneo, corregir\nCustomer Service\nNo distribuir').tipo,'ambigua');});

const sustitucion='El pedido 3041111111 fue eliminado\nPedido con numero de pedido nuevo3042222222';
test('sustitución explícita con nuevo pegado al SAP',()=>assert.deepEqual(analizarCS(sustitucion),{tipo:'sustitucion_sap',anterior:'3041111111',nuevo:'3042222222'}));
test('sustitución y aviso legal de firma',()=>assert.equal(analizarCS(sustitucion+'\nCustomer Service\nNo distribuir').tipo,'sustitucion_sap'));
for(const [label,t] of [
 ['condicional','Si el pedido 3041111111 fue eliminado. Nuevo pedido 3042222222'],
 ['pregunta','El pedido 3041111111 fue eliminado? Nuevo pedido 3042222222'],
 ['negación','El pedido 3041111111 no fue eliminado. Nuevo pedido 3042222222'],
 ['sin anterior','Nuevo pedido 3042222222'],
 ['varios nuevos','El pedido 3041111111 fue eliminado. Nuevo pedido 3042222222 y 3043333333'],
 ['mismo número','El pedido 3041111111 fue eliminado. Nuevo pedido 3041111111'],
 ['citado','Gracias\n\nEl martes escribió:\n> El pedido 3041111111 fue eliminado. Nuevo pedido 3042222222']
])test('sustitución bloqueada: '+label,()=>assert.notEqual(analizarCS(extraerTextoNuevo(t)).tipo,'sustitucion_sap'));
