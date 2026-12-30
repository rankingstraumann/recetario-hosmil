// Integrated panel action; one execution button, no per-order confirmation.
(function () {
  var busy=false,sessionId='',file=null,result=null,error='';
  var labels={actualizado:'Actualizado',ya_liberado:'Ya liberado',ya_procesado:'Mensaje ya procesado',estado_avanzado_sin_cambios:'Estado avanzado · sin cambios',sap_sin_pedido:'SAP sin pedido asociado',sap_asociacion_multiple:'SAP asociado a varios pedidos',autor_a_revision:'Identificar autor de Finanzas',fecha_a_revision:'Revisar fecha y hora',mensaje_a_revision:'Revisar mensaje',contradiccion_a_revision:'Avisos contradictorios',antecedente_a_revision:'Cancelación o incidencia anterior',cancelacion_a_revision:'Cancelación · revisión manual',retencion_no_financiera:'Retención por otra incidencia',retencion_financiera_posterior:'Observación financiera posterior',asociacion_sap_posterior:'SAP asociado después del aviso',fecha_anterior_gestion:'Aviso anterior a la gestión',pago_incompleto_a_revision:'Pago incompleto · revisar',pedido_no_elegible:'Pedido no elegible',automatizacion_desactivada:'Proceso desactivado'};
  var normal=['actualizado','ya_liberado','ya_procesado','estado_avanzado_sin_cambios'];
  var errors={sesion_requerida:'Tu sesión venció. Vuelve a ingresar.',sin_permiso_sincronizar:'Tu cuenta no tiene permiso para esta sincronización.',archivo_tamano_invalido:'Selecciona un ZIP o TXT de hasta 5 MB.',zip_requiere_un_txt:'El ZIP debe contener una sola exportación TXT.',codificacion_invalida:'La codificación del texto no se pudo leer.',texto_corrupto:'El texto contiene caracteres dañados.',sin_mensajes_operativos:'No se encontraron avisos operativos con SAP de 10 dígitos que comiencen con 30.',exportacion_no_reconocida:'El archivo no tiene el formato de una exportación de WhatsApp.',cabecera_no_reconocida:'Hay una fecha o cabecera que requiere revisión.',sincronizacion_no_completada:'No se recibió confirmación de la sincronización. Puedes cargar de nuevo el mismo archivo; los mensajes aplicados no se duplicarán.'};
  function h(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function autorVisible(autor){return String(autor||'').trim().toLowerCase()==='pyell'?'Gonzalo Rojas':autor;}
  function root(){return document.getElementById('liberados-dialog');}
  // Only notices with a current exact association in the recetarios are operational.
  // A missing field (older backend) falls back conservatively, rather than hiding exceptions.
  function resumenOperativo(data){
    var vinculados=(data.filas||[]).filter(function(r){return typeof r.asociaciones_recetario==='number'?r.asociaciones_recetario>0:r.resultado!=='sap_sin_pedido';});
    var excepciones=vinculados.filter(function(r){return normal.indexOf(r.resultado)<0;});
    var pendientes=new Set(excepciones.map(function(r){return r.sap;}));
    var actualizados=new Set(vinculados.filter(function(r){return r.resultado==='actualizado'&&!pendientes.has(r.sap);}).map(function(r){return r.sap;}));
    var gestionados=new Set(vinculados.filter(function(r){return normal.indexOf(r.resultado)>=0&&r.resultado!=='actualizado'&&!pendientes.has(r.sap)&&!actualizados.has(r.sap);}).map(function(r){return r.sap;}));
    var seen=new Set();
    var filas=excepciones.filter(function(r){var key=r.sap+'|'+r.resultado;if(seen.has(key))return false;seen.add(key);return true;});
    return {actualizados:actualizados.size,gestionados:gestionados.size,pendientes:pendientes.size,filas:filas};
  }
  function render(){
    var el=root();if(!el)return;
    var operativo=result?resumenOperativo(result):null;
    var rows=operativo?operativo.filas:[];
    var summary=operativo?'<li>Pedidos actualizados: <b>'+operativo.actualizados+'</b></li><li>Pedidos ya gestionados: <b>'+operativo.gestionados+'</b></li><li>Pedidos pendientes de revisión: <b>'+operativo.pendientes+'</b></li>':'';
    el.innerHTML='<div role="dialog" aria-modal="true" aria-labelledby="liberados-title" style="background:white;border-radius:14px;padding:24px;width:min(850px,96vw);max-height:90vh;overflow:auto;">'+
      '<div style="display:flex;align-items:start;justify-content:space-between;gap:12px;"><h2 id="liberados-title" style="margin:0 0 12px;font-size:19px;">Pedidos liberados por Finanzas</h2><button id="liberados-close" class="btn-logout" '+(busy?'disabled':'')+'>Cerrar</button></div>'+
      '<p style="font-size:13px;">Exporta «Pedidos Liberados» desde WhatsApp sin multimedia y selecciona el ZIP o TXT.</p>'+
      '<p style="font-size:12px;color:#52636a;">Esta acción registra liberaciones informadas por Finanzas. No constituye una autorización financiera de Inside Sales.</p>'+
      '<label style="display:block;font-size:13px;margin:16px 0;">Archivo ZIP o TXT (máximo 5 MB)<input id="liberados-file" type="file" accept=".zip,.txt" '+(busy?'disabled':'')+' style="display:block;margin-top:8px;max-width:100%;"></label>'+
      '<div style="font-size:12px;margin:8px 0;">'+(file?'Archivo seleccionado: '+h(file.name):'Sin archivo seleccionado')+'</div>'+
      '<button id="liberados-run" class="btn-primary" style="width:auto;" '+(busy||!file?'disabled':'')+'>'+(busy?'Sincronizando…':'Sincronizar pedidos liberados')+'</button>'+
      '<div aria-live="polite">'+(error?'<p style="color:#991b1b;">'+h(error)+'</p>':'')+(result?'<h3 style="font-size:15px;">Resultado</h3><ul style="font-size:13px;line-height:1.8;">'+summary+'</ul><p style="font-size:12px;">Referencia: '+h(result.importacion_id)+' · Zona horaria: America/Santiago</p>'+(result.archivo_repetido?'<p style="font-size:12px;">Este archivo ya se había cargado. Se conservaron las liberaciones anteriores.</p>':'')+(rows.length?'<details open><summary>Pedidos que requieren revisión ('+operativo.pendientes+')</summary><div style="overflow:auto;margin-top:12px;"><table><thead><tr><th>SAP</th><th>Cotización</th><th>Motivo</th><th>Autor informado</th></tr></thead><tbody>'+rows.map(function(r){return '<tr><td>'+h(r.sap)+'</td><td>'+h(r.numero||(r.asociaciones_recetario>1?'Varias cotizaciones':'Sin asociación'))+'</td><td>'+h(labels[r.resultado]||r.resultado)+'</td><td>'+h(autorVisible(r.autor))+'</td></tr>';}).join('')+'</tbody></table></div></details>':'<p style="font-size:13px;color:#176844;">No hay pedidos vinculados que requieran revisión.</p>'):'')+'</div></div>';
    document.getElementById('liberados-close').onclick=function(){if(!busy){el.remove();file=null;}};
    document.getElementById('liberados-file').onchange=function(e){file=e.target.files[0]||null;result=null;error='';render();};
    document.getElementById('liberados-run').onclick=run;
  }
  async function run(){
    if(busy||!file)return;
    if(file.size>5*1024*1024||!file.size||!(/\.(zip|txt)$/i.test(file.name))){error=errors.archivo_tamano_invalido;render();return;}
    busy=true;error='';result=null;render();
    try{
      var auth=await sb.auth.getSession();var session=auth.data.session;
      if(!session||session.user.id!==sessionId)throw Error('sesion_requerida');
      var form=new FormData();form.append('file',file);form.append('mode','execute');
      var response=await sb.functions.invoke('sincronizar-liberados',{body:form});
      if(response.error){var body;try{body=await response.error.context.json();}catch(e){}throw Error(body&&body.code||'sincronizacion_no_completada');}
      var current=await sb.auth.getSession();if(!current.data.session||current.data.session.user.id!==sessionId)return;
      if(!response.data||!response.data.ok)throw Error(response.data&&response.data.code||'sincronizacion_no_completada');
      result=response.data;
      await cargarCotizaciones();
    }catch(e){error=errors[e.message]||'No se pudo procesar el archivo. Verifica que sea una exportación TXT o ZIP válida de WhatsApp.';}
    finally{busy=false;render();}
  }
  window.abrirSincronizacionLiberados=async function(){
    var access=await sb.rpc('pago_liberaciones_acceso');
    if(access.error||access.data!==true){alert(errors.sin_permiso_sincronizar);return;}
    var auth=await sb.auth.getSession();if(!auth.data.session)return;
    sessionId=auth.data.session.user.id;file=null;result=null;error='';
    var old=root();if(old)old.remove();
    var el=document.createElement('div');el.id='liberados-dialog';el.style.cssText='position:fixed;inset:0;background:rgba(15,23,42,.45);z-index:10000;display:flex;align-items:center;justify-content:center;padding:12px;';
    el.addEventListener('keydown',function(e){
      if(e.key==='Escape'&&!busy){e.preventDefault();el.remove();file=null;return;}
      if(e.key==='Tab'){
        var nodes=el.querySelectorAll('button:not([disabled]),input:not([disabled]),summary');if(!nodes.length)return;
        var first=nodes[0],last=nodes[nodes.length-1];
        if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
        else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
      }
    });
    document.body.appendChild(el);render();document.getElementById('liberados-file').focus();
  };
  window.cerrarSincronizacionLiberados=function(){if(root())root().remove();file=null;result=null;error='';sessionId='';};
})();
