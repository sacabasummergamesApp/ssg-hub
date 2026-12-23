# Servicio de envío de correos (Apps Script)

Este servicio envía los correos de la sección **Organización → Envío de correos**
del Hub. Se instala **una sola vez** en la cuenta `sacabasummergames@gmail.com` y
envía desde el alias `info@sacabasummergames.com`, que ya está configurado en
Gmail («Enviar como»).

Guarda las listas (Atletas, Colaboradores y Staff), las campañas y el registro de
envíos en una hoja de cálculo privada de esa cuenta, **SSG Hub · Envíos de correo**.
Ningún dato personal se publica en este repositorio.

## Instalación (unos 10 minutos)

1. Entra en <https://script.google.com> con **sacabasummergames@gmail.com** y crea
   un **Nuevo proyecto**. Llámalo, por ejemplo, `SSG Hub · Correos`.
2. En **Configuración del proyecto** (rueda dentada), marca
   **Mostrar el archivo de manifiesto «appsscript.json» en el editor**.
3. En el **Editor**:
   - sustituye el contenido de `Código.gs` por el de [`Code.gs`](Code.gs);
   - sustituye el contenido de `appsscript.json` por el de [`appsscript.json`](appsscript.json);
   - pulsa **Guardar**.
4. Obtén la clave del servicio. En el Hub, abre **Organización** con la clave del
   equipo y ve a **Envío de correos → Configuración del servicio → Mostrar clave
   del servicio**. Copia el texto que aparece (64 caracteres).
5. Vuelve a **Configuración del proyecto → Propiedades del script → Añadir propiedad**:
   - Propiedad: `MAIL_SECRET`
   - Valor: el texto copiado en el paso anterior.
6. En el **Editor**, elige la función `instalar` en el desplegable y pulsa
   **Ejecutar**. Google pedirá permisos para Gmail, Hojas de cálculo, Drive y
   disparadores. Si aparece «Google no ha verificado esta aplicación», pulsa
   **Configuración avanzada → Ir a SSG Hub · Correos**: la aplicación es tuya.
   En el **Registro de ejecución** deben aparecer el alias verificado y los
   enlaces a la hoja de control y a la carpeta de imágenes.
7. **Implementar → Nueva implementación**, tipo **Aplicación web**:
   - Ejecutar como: **Yo (sacabasummergames@gmail.com)**
   - Quién tiene acceso: **Cualquier usuario**

   Pulsa **Implementar** y copia la **URL de la aplicación web** (termina en `/exec`).
8. Configura esa URL en el Hub. Tienes dos opciones:
   - en cada dispositivo, desde **Envío de correos → Configuración del servicio**;
   - o para todos los dispositivos, poniéndola en `DEFAULT_URL` dentro de `correos.js`.

«Cualquier usuario» solo significa que la URL acepta peticiones. El servicio
rechaza cualquier orden que no esté firmada con la clave de Organización.

## Actualizar el código

Pega el código nuevo y ve a **Implementar → Gestionar implementaciones → Editar
(lápiz) → Versión: Nueva versión → Implementar**. Así la URL no cambia.

Si el código nuevo usa algún servicio de Google que antes no usaba (por ejemplo,
Drive para las imágenes), ejecuta antes `instalar` desde el editor para aceptar
el permiso nuevo. Si no, el Hub mostrará un error de autorización.

## Pie de correo e imágenes

- El pie común se guarda en la propiedad del script `FOOTER` y se edita desde
  **Envío de correos → Pie de correo**.
- Las imágenes que se suben desde el Hub se reducen a 1200 px de ancho y se
  guardan en la carpeta de Drive **SSG Hub · Imágenes de correo**, compartidas
  como «Cualquier persona con el enlace». No subas fotos privadas ni documentos.
  Si borras una imagen de la carpeta, dejará de verse en los correos ya enviados.

## Estadísticas de atletas

La pestaña **Estadísticas** del Hub (necesita la clave de Organización) muestra
repetidores frente a nuevos, ritmo de inscripción, edad, sexo, países y boxes,
comparando cada edición con la anterior.

- Los datos salen de la exportación de Wodbuster («usuarios.xlsx», hojas Atletas y
  Usuarios). Se guardan en la pestaña **Inscripciones** de la hoja privada; el Hub
  solo recibe recuentos, nunca correos ni nombres.
- Se actualizan solas al usar **Actualizar lista → Atletas** con ese archivo, o desde
  «Cargar exportación de Wodbuster» en la propia pestaña (no toca las listas de correo).
- Cada edición empieza el 30 de mayo del año anterior. Al cargar un archivo se
  sustituye entera la edición con más filas (así desaparecen las bajas); las filas
  sueltas de otras ediciones se ignoran.
- Para comparar hay que cargar una vez la exportación de la edición anterior.

## Cómo envía

- Un correo por destinatario: nunca usa CC ni CCO.
- Un disparador se ejecuta cada 5 minutos y envía unos pocos correos, con pausas
  aleatorias entre ellos. Reparte el máximo diario a lo largo de la franja horaria
  elegida (por defecto, de 9:00 a 21:00, hora de Madrid).
- Hay dos métodos de envío:
  - **Estándar** (`GmailApp`): Google permite unos **100 destinatarios al día** a una
    cuenta de Gmail gratuita. Con 800 atletas, la campaña dura unos 8 días.
  - **API de Gmail**: suele permitir unos **400-500 al día**. No hay garantía: si
    Google corta antes, el servicio lo detecta, para ese día sin marcar fallos y
    continúa al día siguiente.
- Si un envío falla, se reintenta hasta 3 veces y después queda como «fallido».
  Desde el Hub se pueden reintentar los fallidos.
- Solo puede haber una campaña activa o pausada a la vez.

## Listas y bajas

- Las pestañas **Contactos**, **Campañas** y **Cola** de la hoja de control las
  gestiona el servicio: no las edites a mano mientras haya una campaña enviándose.
- Si alguien responde «BAJA», añade su correo en la pestaña **Bajas**. Esos correos
  se excluyen de todas las campañas nuevas.
- Con el método API de Gmail, los correos llevan además la cabecera
  `List-Unsubscribe`, que Gmail muestra como «Anular suscripción».

## Detener todo

Ejecuta `desinstalarDisparador` desde el editor. Las campañas quedan como estén.
