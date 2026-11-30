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

Los avisos de escritorio se activan en el panel local del monitor con permiso
del navegador y necesitan mantener ese panel abierto. Se genera un evento al
agotarse cada categoría, no en cada consulta, y otro si vuelve a agotarse tras
recuperar plazas. El Hub muestra el estado, pero no envía notificaciones push
con el navegador cerrado.

Los recuentos solo se muestran tras descifrar correctamente Organización.
Al cerrar la sección se vacían la tabla y la clave del reporte en memoria, y se
cancelan sus consultas. La opción de recordar la clave mantiene su comportamiento
anterior. Usa una clave larga: el archivo cifrado y su historial son públicos.

No publiques cookies de Wodbuster, claves, perfiles de navegador ni bases de
datos en este repositorio. La clave del monitor se configura localmente con
`Configurar_hub.cmd` y se guarda cifrada con DPAPI para el usuario de Windows.
