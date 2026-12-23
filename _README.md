# SSG Hub

Sitio estático publicado en <https://app.sacabasummergames.com/>.

## Estado de las inscripciones

La sección está dentro de **Organización** y usa su misma clave para descifrar
`inscripciones.enc.json`. El monitor local consulta Wodbuster cada 15 minutos
y publica exclusivamente recuentos cifrados: equipos y atletas por categoría,
captura anterior y hora de la captura válida.

La subida del JSON se realiza automáticamente mediante el monitor local, que
necesita acceso Git de escritura. Su clon selecciona la cuenta
`sacabasummergamesApp` mediante una configuración local de Git Credential Manager.
Dejar abierto el Hub no actualiza por sí solo el archivo; el monitor debe funcionar.

El Hub comprueba el archivo cada minuto mientras Organización está abierta.
**Actualizar reporte** vuelve a leer el archivo publicado; no consulta Wodbuster.
GitHub Pages puede tardar varios minutos en desplegar una actualización.

**Consultar Wodbuster ahora** solicita una captura nueva desde cualquier dispositivo,
sin esperar los 15 minutos. Usa una aplicación independiente de Google Apps Script:
solo recibe identificadores aleatorios y fechas, firmados con HMAC-SHA256 mediante
una clave derivada de la clave de Organización. La clave no se publica en el código.
El monitor comprueba la cola cada 30 segundos, agrupa solicitudes y publica el
resultado dentro del reporte cifrado. No se abre ningún puerto a Internet.

Enviar la solicitud no confirma su ejecución: el botón muestra que está pendiente
hasta encontrar su confirmación en el reporte publicado. Indica por separado los
fallos de consulta y la falta de confirmación tras 10 minutos. Se necesita el
ordenador encendido, el monitor activo, sesión válida y publicación automática.
La solicitud pendiente caduca a los 10 minutos. Reintentar una publicación o
confirmación no vuelve a consultar Wodbuster.

Si el monitor está apagado, su sesión caduca o falla la sincronización, el
reporte conserva la última captura y muestra su fecha. Tras 20 minutos sin
una captura actual, o si la última consulta falló, aparece un aviso.
El estado de inscripción no acredita que el pago se haya completado.

### Capacidad y SOLD OUT

El monitor consulta también **Max.Ins.** en la configuración de categorías.
La tabla muestra equipos inscritos frente al máximo, plazas libres y estado.
Cuando inscritos >= máximo aparece **SOLD OUT**, con fila resaltada y un aviso
destacado que indica las categorías agotadas en la última captura válida.
Si se liberan plazas o aumenta el límite, el estado vuelve a disponible.
Los límites se actualizan en cada consulta; no se guardan capturas parciales
si falla alguna de las dos páginas. Los reportes antiguos sin límites muestran
**Sin capacidad**, no una disponibilidad supuesta.

Los avisos son exclusivamente visuales en el Hub y el panel local.
Se ha retirado la activación de notificaciones de escritorio, bloqueadas por
el administrador. No se solicitan permisos de notificación ni se envían correos.

### Gráficos

La pestaña **Gráficos**, junto a **Listado**, compara equipos inscritos (vendidos)
y plazas libres por categoría y en total. También muestra mujeres y hombres
inscritos frente a sus plazas libres, calculados por equipos: femeninos = 2
mujeres, masculinos = 2 hombres, mixtos = 1 mujer y 1 hombre. No se consultan
datos personales ni se confirma el pago.

Ambas vistas usan la misma captura, fecha y avisos de actualización.
La capacidad desconocida se indica explícitamente y no se supone que sea cero.
Los gráficos se vacían al cerrar Organización.
Las barras y las estadísticas se dibujan solo al mostrar su pestaña y cuando
cambian sus datos. Las pestañas ocultas conservan los datos nuevos pendientes;
al volver a ellas se muestra la última captura, manteniendo los filtros.
Esto evita redibujados innecesarios sin botones adicionales ni cambios en la
recogida automática de inscripciones.
Las cifras de inscritos y libres incluyen su porcentaje sobre la capacidad,
con un decimal. Sin capacidad conocida no se inventan porcentajes. Una
sobreocupación puede superar el 100 %; las plazas libres nunca son negativas.

### Estadísticas

La tercera pestaña muestra líneas por categoría de **equipos inscritos netos**.
Permite seleccionar **Horas** o **Días**, ocultar categorías y consultar el
primer SOLD OUT observado y el tiempo transcurrido desde la apertura.
Las bajas pueden hacer descender las líneas: no son ventas brutas ni ingresos.

El inicio es **01/12/2026 a las 10:00, Europe/Madrid**. Las inscripciones
anteriores se asignan a ese instante. Antes del inicio se muestra un aviso,
sin inventar puntos futuros. Los días siguen el calendario de Madrid y sus
cambios de hora; el último intervalo es parcial. El gráfico muestra totales
acumulados netos al cierre de los intervalos, no solo altas dentro de ellos.

El monitor coteja fechas de cobro/devolución con categorías mediante el capitán
y comprueba que los movimientos expliquen los recuentos. Son fechas financieras,
no una garantía de la hora de alta. Una asociación ambigua, movimiento ausente,
descuadre o cambio de aforo usa la hora de captura marcada como **estimada**.
Las bajas con transacción ya asociada conservan su categoría aunque el equipo
desaparezca del listado. Los cobros de importe cero también son inscripciones.

Si no hubo captura previa al inicio, la reconstrucción inicial se marca como
estimada. Los fallos de Finanzas no borran los recuentos: se advierten en esta
pestaña. El histórico no se limita a las 100 capturas del listado local.
El historial publicado contiene solo fechas y recuentos por categoría, cifrados;
nunca correos, nombres, importes ni identificadores de transacción.

Publica también `inscripciones-graficos.js`, `inscripciones-graficos.css` e
`inscripciones-consultas.js`, además de `inscripciones-estadisticas.js`, junto
a `index.html`: contienen la lógica y el estilo compartidos con el panel local,
sin dependencias externas ni recuentos en claro.

Los recuentos solo se muestran tras descifrar correctamente Organización.
Al cerrar la sección se vacían la tabla y la clave del reporte en memoria, y se
cancelan sus consultas. La opción de recordar la clave mantiene su comportamiento
anterior. Usa una clave larga: el archivo cifrado y su historial son públicos.

## Envío de correos

La sección **Envío de correos** también está dentro de **Organización**. Envía
correos desde `info@sacabasummergames.com` a las listas **Atletas**,
**Colaboradores** y **Staff**, uno a uno y de forma paulatina para evitar que se
consideren spam.

- **Listas de contactos → Actualizar lista**: carga un Excel (.xlsx) o un CSV,
  elige la lista y la columna de los correos. Los correos nuevos se añaden; los
  que ya estaban no se duplican y se actualizan sus datos. Se puede repetir tantas
  veces como haga falta. Los correos no válidos y los repetidos se descartan.
- **Nueva campaña**: elige una o varias listas, escribe el asunto y el texto,
  revisa la vista previa, envíate una prueba y lanza el envío. Si un correo está
  en varias listas, se envía una sola vez. El texto admite campos del Excel como
  `{{Nombre}}`.
- **Imágenes y pie de correo**: los botones «Subir imagen» e «Imagen desde
  enlace» insertan una foto en el texto (las subidas se guardan en una carpeta de
  Drive de la cuenta, compartida por enlace). **Pie de correo** guarda una firma
  común que se añade al final de cada campaña.
- El estado muestra el progreso y permite **pausar**, **reanudar**, **cancelar** y
  **reintentar fallidos**.

El Excel se lee en el navegador. Las listas y el registro se guardan en una hoja
de cálculo privada de la cuenta de Gmail, nunca en este repositorio. El envío lo
hace un servicio de Google Apps Script independiente: código e instrucciones de
instalación en [`apps-script/correos/`](apps-script/correos/LEEME.md). El servicio
solo acepta órdenes firmadas con una clave derivada de la clave de Organización.

La cuenta gratuita de Gmail limita el método estándar a unos 100 destinatarios al
día. El método «API de Gmail» suele permitir unos 400.

No publiques cookies de Wodbuster, claves, perfiles de navegador ni bases de
datos en este repositorio. La clave del monitor se configura localmente con
`Configurar_hub.cmd` y se guarda cifrada con DPAPI para el usuario de Windows.
