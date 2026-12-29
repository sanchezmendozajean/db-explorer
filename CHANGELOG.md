# Changelog

## v0.5.0

### Novedades
- Botón **+** en la barra de pestañas para crear un script nuevo.
- El respaldo de una base se ejecuta en segundo plano y muestra su avance y resultado en una ventana propia, que queda abierta hasta que la cierres. Se puede cancelar (salvo en SQL Server).

## v0.4.2

### Correcciones
- *Generar DDL* de una base ya no falla con "El proceso de base de datos no respondió a tiempo" en servidores remotos con muchos objetos: se quitó el límite de 30 s y la generación hace muchas menos consultas al ordenar las tablas por sus claves foráneas.

### Cambios
- *Generar DDL* muestra un aviso con el avance (objetos procesados de un total) y un botón para cancelar.

## v0.4.1

### Cambios
- Al exportar, el diálogo para guardar el archivo se abre en la última carpeta usada (se recuerda entre sesiones).
- Exportar a JSON abre directamente el diálogo para guardar, sin el modal de confirmación; solo se muestra si el resultado está truncado, para elegir entre las filas cargadas o todas.

## v0.4.0

### Novedades
- **Renombrar tablas** en PostgreSQL, MariaDB/MySQL, SQLite y SQL Server: desde el campo de nombre de la pestaña Estructura (se aplica al guardar, mostrando el SQL) o con *Renombrar…* (F2) en el menú de la tabla.

### Cambios
- El botón "Agregar columna" pasó a la cabecera de la sección Columnas, alineado a la derecha de la tabla.
- El nombre de la tabla se edita en un campo con borde propio en la fila de acciones de la estructura.

## v0.3.2

### Cambios
- Al elegir "Reiniciar para instalar nueva versión" se muestra un aviso con barra de progreso dentro del programa antes de cerrarlo, porque la ventana externa de avance puede quedar bloqueada por el antivirus.
- Si esa ventana externa no puede abrirse, el motivo queda anotado en `actualizacion.log` (carpeta de datos del programa) para poder diagnosticarlo.

## v0.3.1

### Correcciones
- Se corrigió la publicación de la versión 0.3.0, que no llegó a generarse por una prueba del contrato IPC. Esta versión incluye todo lo de la 0.3.0 (rediseño de los modales) y las novedades de las versiones 0.2.2 a 0.2.4, que tampoco se habían publicado.

## v0.3.0

### Novedades
- **Rediseño de los modales**: todos los diálogos tienen un encabezado tintado según su intención (información, advertencia, peligro o éxito) con un ícono, y muestran en el subtítulo la conexión, la base y el chip QA/PROD cuando aplica. Los avisos y el progreso tienen bloques propios.
- **Respaldar y Restaurar**: la conexión y la base van en el encabezado, y el diálogo no se cierra con un clic fuera ni mientras la operación está en curso. Restaurar en Producción se muestra en rojo.

## v0.2.4

### Novedades
- **Generar DDL de una base**: nueva opción en el menú contextual de la base de datos que abre un script con la creación de todos sus objetos (esquemas, secuencias, tablas con índices y restricciones, vistas y rutinas). Las tablas se ordenan según sus claves foráneas.

## v0.2.3

### Novedades
- **Edición de estructura de tablas**: la pestaña Estructura es ahora la inicial y permite agregar, renombrar, cambiar y eliminar columnas con vista previa del SQL, en los cuatro motores. También se pueden crear tablas nuevas.


## v0.2.2

### Correcciones
- SQL Server: al ejecutar como script (Alt+X / F5), solo `GO` separa lotes. Antes cada `;` cortaba el script y las variables declaradas con `DECLARE` se perdían ("Must declare the scalar variable"). "Ejecutar sentencia" no cambia.

## v0.2.1

### Cambios
- Nuevo ícono de la aplicación (ventana, barra de tareas, barra de título, instalador y sitios web). La ventana usa el `.ico` para que Windows elija el tamaño adecuado.

## v0.2.0

### Novedades
- **Diagrama ER** de solo lectura de un esquema, en los cuatro motores: clic derecho en una conexión SQLite, un esquema (PostgreSQL, SQL Server), una base (MariaDB/MySQL) o una tabla → **Ver diagrama**. Muestra las tablas con sus columnas y las claves foráneas (también las compuestas) con notación de pata de gallo.
- Las cajas se **mueven arrastrando** su cabecera y las líneas las siguen; zoom con botones, Ctrl+rueda o Ctrl+`+`/`-`/0; **Ajustar** y **Reorganizar**. La caja bajo el cursor o seleccionada se resalta en celeste.
- El diagrama se **guarda solo en el espacio de trabajo** como `Diagrama-<conexión>.dbxdiagram` (un JSON propio de DB Explorer) en cuanto se abre, igual que un script nuevo. Al volver a abrir el diagrama de un esquema se reutiliza ese archivo y se actualiza desde la base. Se puede abrir desde la vista Archivos, incluso sin conexión (muestra la copia guardada).
- **Exportar a SVG** guarda el diagrama completo en el espacio de trabajo (`Diagrama-<conexión>.svg`, sin sobrescribir).
- Esquemas de más de 150 tablas: se elige cuáles dibujar.

### Cambios
- La pestaña Estructura recibe el destino estructurado de las claves foráneas (tabla y columnas referenciadas).
- El historial de consultas escribe más rápido (modo WAL): ya no espera un `fsync` del disco por cada sentencia.

### Avisos
- Las consultas del diagrama para SQL Server y MariaDB/MySQL no se probaron contra un servidor real antes de publicar.

## v0.1.6

### Correcciones
- **Detener** ya libera la pestaña cuando la conexión se cayó sin aviso (p. ej. al suspender el equipo): si el servidor no responde en 5 s, la sesión se descarta y la siguiente ejecución abre una nueva. Antes la consulta quedaba "Ejecutando…" para siempre.
- Cerrar una sesión con el servidor caído ya no se queda esperando.

### Cambios
- Las conexiones de PostgreSQL y MariaDB/MySQL activan TCP keepalive: una consulta sobre una conexión muerta falla sola en unos segundos en lugar de esperar indefinidamente.
- Tras suspender el equipo, la primera ejecución comprueba la sesión y reconecta si no responde, con un aviso en Mensajes (las variables y tablas temporales anteriores se pierden). Con una transacción manual abierta, esa ejecución falla avisando que la transacción se perdió, en lugar de correr fuera de ella.

## v0.1.5

### Novedades
- Botón **Conectar** en la barra del editor, junto al selector de conexión: conecta el motor de la pestaña sin pasar por el árbol (muestra un indicador mientras conecta y se oculta una vez conectado).
- Al instalar una actualización se muestra una ventana de avance ("Actualizando a la versión X…") hasta que el programa vuelve a abrirse.

### Cambios
- Buscar actualización usa una sola notificación con indicador animado, que se reemplaza por el resultado en lugar de dejar la anterior en pantalla.
- La lista de conexiones del selector de la pestaña se ordena alfabéticamente.

## v0.1.4

### Novedades
- Al pegar un valor único con varias celdas seleccionadas en la grilla (rango, columnas o filas enteras), se pega en todas las celdas editables.

### Correcciones
- El editor de procedimientos y funciones y la vista DDL no respetaban las preferencias del editor (tamaño de fuente, tabulación, ajuste de línea, etc.).

## v0.1.3

### Novedades
- **Dividir editor** (Ctrl+, botón de la barra, menú Ver y menú de la pestaña): dos grupos de pestañas lado a lado, con un único panel de resultados de ancho completo debajo que sigue a la pestaña enfocada. Las pestañas se mueven entre grupos arrastrándolas, y el estado se restaura al reiniciar.
- La ventana recuerda su posición, su tamaño y si estaba maximizada; si el monitor ya no está, abre centrada.
- **Tablas sin clave primaria ni índice único** ahora se pueden editar: cada fila se identifica por todos sus valores. Se avisa con la insignia "Sin clave" y al guardar siempre se muestra el SQL; si hay filas idénticas, no se aplica nada.
- Menú de la grilla: **Generar UUID** para las celdas seleccionadas y un menú propio al hacer clic derecho en el número de fila (copiar, agregar, duplicar y eliminar filas).
- Mayor contraste en el texto seleccionado.

### Cambios
- Renombrar base de datos se desactiva en MariaDB/MySQL (no tienen soporte nativo). En PostgreSQL y SQL Server, con una conexión de Producción, se muestra el SQL antes de aplicarlo.

### Correcciones
- El menú contextual de la grilla no se cerraba al hacer clic en otra celda.

## v0.1.2

### Novedades
- **Formatear sentencia** (Ctrl+Alt+F): formatea solo la sentencia bajo el cursor.
- El formateo deja la primera tabla junto al `FROM` y los `JOIN` sin sangría.
- Las opciones de formateo (sentencia y documento) están en el menú contextual del editor y en el botón Formatear de la barra.
- Doble clic en la zona vacía de la barra de pestañas abre un script nuevo, como en VS Code; el menú "Mostrar pestañas abiertas" también ofrece "Nuevo script".
- El buscador de Preferencias ocupa todo el ancho.

## v0.1.1

### Novedades
- **Diálogo de restauración** rediseñado: host de destino, opciones en dos columnas y confirmación junto a los botones.
- **Actualización automática**: al abrir busca y descarga la versión nueva (Preferencias › Actualizaciones); el engranaje muestra un punto rojo y ofrece "Reiniciar para instalar nueva versión". "Buscar actualización" permite la búsqueda manual. No aplica a la versión portable.

## v0.1.0

Primera versión pública de DB Explorer.

### Novedades
- Cliente de escritorio para **PostgreSQL, MariaDB/MySQL, SQLite y SQL Server**, con aspecto de VS Code y editor Monaco.
- Gestión de conexiones con las contraseñas cifradas por el sistema; explorador de objetos (bases, esquemas, tablas, vistas, rutinas).
- Editor SQL con autocompletado según el catálogo, formateo, ejecución de sentencia o de script, cancelación y modo de transacción manual.
- Grilla de resultados virtualizada con edición de celdas, visor de valores, filtros, formatos de datos y exportación.
- Pestaña de objeto con estructura, datos y edición de rutinas.
- Plan de ejecución visual para los cuatro motores.
- Explorador de archivos `.sql` con selección múltiple y filtro global, y espacios de trabajo.
- Respaldo y restauración de bases de datos.
- Instalador de Windows (NSIS) y versión portable.
