# Sincronización de Pedidos Liberados

Funcionalidad integrada al panel Inside Sales. Valesca y Daniel disponen de un permiso de importación específico; no cambia la RPC que reserva a Daniel la modificación manual de estados.

## Uso

Exportar el chat de WhatsApp sin multimedia, abrir Cotizaciones, seleccionar «Sincronizar pedidos liberados», cargar ZIP/TXT y pulsar el botón de sincronización. No hay confirmaciones individuales. El resultado distingue actualizados, mensajes ya procesados, pedidos ya liberados y excepciones. Solo las excepciones muestran filas de revisión. El archivo no se conserva en Storage.

## Fuentes y garantías

- Solo análisis determinista. El procesamiento operativo no usa IA ni API de WhatsApp. El importador procesa un archivo manual y no afirma autenticar criptográficamente sus autores.
- Se conserva autor del aviso, fecha/hora en America/Santiago, hash del mensaje, hash del archivo, versión del parser, usuario importador, fecha de aplicación y resultado.
- SAP de exactamente 10 dígitos (prefijo 30) se mantiene como texto, sin coincidencias aproximadas. Coincidencias múltiples se rechazan; no se crean pedidos ni se sustituyen sus SAP desde el archivo.
- Archivo repetido o el mismo mensaje presente en distintas exportaciones no duplica efectos ni eventos. Un archivo con excepciones puede cargarse nuevamente tras resolverlas; las operaciones aplicadas siguen deduplicadas.
- Una cancelación jamás cancela automáticamente un pedido. Cualquier cancelación/contradicción requiere revisión, incluso si se cargó en un archivo anterior.
- Solo una liberación inequívoca de un participante del grupo exclusivo de Cobranzas confirmado por el propietario puede actualizar un pedido exacto y elegible, pagado completamente y con asociación SAP anterior al aviso. No se retroceden facturados, logística, despachados, cerrados, anulados o eliminados.
- Las retenciones por BO, datos u otras incidencias permanecen. Solo una observación exclusivamente financiera puede cerrarse por una liberación financiera posterior. Una liberación vieja no borra una observación nueva.
- Finanzas conserva su fecha original y Customer la suya. Fechas financieras existentes no se sustituyen. El momento de aplicación queda separado de la fecha informada; la actualización no se disfraza de respuesta de correo autenticada.
- RLS en todas las tablas nuevas. La RPC de aplicación es exclusiva de service_role. La Edge Function valida sesión y permiso antes de leer el archivo y obtiene el actor desde el usuario validado, nunca desde un campo enviado por el navegador.
- El catálogo de alias identifica contactos para trazabilidad y se administra separadamente de los remitentes de correo. El propietario confirmó que todos los participantes del grupo son Cobranzas; no se exige identificar uno por uno sus nombres visibles. Identificar un alias no concede permiso para validar mediante correo ni agrega destinatarios.
- ZIP: un solo TXT, almacenado o deflate, UTF-8/UTF-16 con BOM, CRC, límites de tamaño, sin extracción a disco, rechazo de cifrado, rutas inseguras o archivos múltiples. Mes/día o día/mes se deduce solo con evidencia inequívoca del propio archivo; fechas ambiguas y cambios de hora ambiguos no actualizan.

## Código y pruebas

- `admin.html` y `liberados-ui.js`: acción integrada y resumen.
- `supabase/functions/sincronizar-liberados`: lector ZIP/TXT, parser, validación de usuario y solicitud a RPC. Nuevo despliegue con verify_jwt=true y comprobación explícita de usuario.
- `supabase/functions/recibir-respuesta-pago`: regla SAP estricta (10 dígitos, prefijo 30) y reconocimiento separado de las incidencias de retención; conserva Svix, autenticación del remitente, roles y retenciones. Su verify_jwt=false existente se conserva porque recibe el webhook firmado.
- `001_sincronizacion.sql`: permiso específico, autores identificados, lotes, resultados, deduplicación y RPC transaccional. Fuente manual claramente distinguida.
- `002_sap_nueve_diez.sql`: migración histórica anterior.
- `003_sap_prefijo_30.sql`: formato estricto y validadores de asociación, sustitución, BO e importación; parser v2 conserva el hash de mensajes v1 para evitar duplicaciones.
- `pruebas-db.sql`: pedidos y usuarios ficticios, para laboratorio con rollback. Nunca ejecutar fixtures contra producción.
- `node scripts/test-liberados.mjs`: pruebas offline del importador y regresión del receptor; Node 24 o compatible con TypeScript nativo. No usa secretos ni servicios externos.

## Pendientes de publicación

La copia de desarrollo parte de origin/main 18b4eddbd6524dad0cfab2f6b33f413a509ab871. Se debe comprobar que sigue vigente y conciliar cualquier cambio nuevo antes de incorporar archivos; no sobrescribir catálogos ni contactos posteriores.

El propietario autorizó incorporar y publicar la implementación completa. La carga del archivo real no forma parte de la publicación: se ejecuta mediante el botón de sincronización. Los workflows existentes no despliegan automáticamente estas nuevas funciones; deben publicarse junto con el esquema y comprobarse antes de promover el panel.

Daniel confirmó que «pyell» corresponde a Gonzalo Rojas, gonzalo.rojas@straumann.com. Se conserva el alias original y la correspondencia indicada. Paola conserva también su correspondencia conocida. La ausencia de correspondencia en otros nombres no impide registrar liberaciones explícitas del grupo exclusivo confirmado; se mantiene su autor original en la auditoría. Esto no agrega autorizaciones al receptor de correos.

Después de publicar: comprobar concesiones/RLS con advisors, ejecutar preview de solo lectura sobre el archivo real, verificar acceso de Valesca y rechazo de otros usuarios, y comprobar estados/mediciones. La primera carga real queda a cargo del botón de sincronización autorizado por el propietario; adjuntar el archivo para auditarlo no autoriza aplicarlo automáticamente.
