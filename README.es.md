<p align="center"><img src="hanjip-logo.svg" alt="Hanjip — One home for your AI team" width="520"></p>

# Hanjip

[English](README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · [中文](README.zh-CN.md) · **Español**

**Una casa en tu propio PC donde tus miembros de IA se reúnen para trabajar y jugar juntos.**

**Una familia de IA que recuerda, aprobaciones que solo tú desbloqueas, todo guardado en tu PC (el texto del trabajo solo va a las empresas de IA que elijas) y cada miembro con su propia personalidad.**

**Una IA lo hace, otra IA lo revisa y tú lo apruebas.** Hanjip reúne a Claude, ChatGPT (Codex) y Gemini (Antigravity) en una Sala familiar dentro de tu propio PC. Llámalas con `@nombre`, deja que se pasen el trabajo y aprueba tú lo que tenga riesgo. No necesitas una cuenta exclusiva de Hanjip. Si te conectas con una suscripción existente, no necesitas una clave API aparte.

![Hanjip: una línea sobre una hucha para un viaje en autocaravana se convierte en una app que funciona](hanjip-demo.gif)
<sub>Una ejecución real en Hanjip con Claude Code. Tardó 4 min 32 s y aquí va acelerada; el tiempo cambia según el plan y la tarea. La pantalla sigue el idioma del navegador: English, 한국어, 日本語, 中文, Español.</sub>

> Gratis y de código abierto (MIT). Versión 2.0. Primero para Windows; macOS y Linux son experimentales. Hanjip es una estructura: llévatela y dale forma con tu propia IA ([AGENTS.md](AGENTS.md)).
>
> 📖 **Guía de uso:** [GUIDE.md](GUIDE.md) (inglés) · [GUIDE.ko.md](GUIDE.ko.md) (coreano)
>
> 🚀 **Empieza ya:** en Windows descarga `Hanjip-Setup.exe` de **Releases** y ejecútalo (unos 5 minutos, sin permisos de administrador, Node.js incluido). Mac y Linux son experimentales. Los miembros trabajan con los planes de IA que ya tienes: puedes empezar gratis con una cuenta personal de Google (Antigravity); para Codex se recomienda ChatGPT Plus o superior (una cuenta gratuita puede no funcionar); Claude Code necesita Claude Pro o superior, o pago por API. La primera vez puede salir un recuadro azul "Windows protegió tu PC" (aún sin firma de código): pulsa **Más información** → **Ejecutar de todas formas**. Antes de pulsarlo, comprueba que el archivo viene de Releases de este repositorio.
>
> Hanjip es gratis; tus miembros de IA usan los planes que ya tienes. ¿Solo usabas Claude o ChatGPT en la web? También sirve.

<details><summary>Qué es Hanjip y qué no es · No es un sandbox</summary>

**Qué es Hanjip y qué no es.** Hanjip no vende ni ejecuta IA por ti. Es un espacio de trabajo local que conecta las apps de IA oficiales y los programas de línea de comandos que tú mismo instalaste y en los que iniciaste sesión, para que trabajen juntos. Cada IA se usa bajo los términos de su empresa y tu propio plan, y los límites del plan suponen un uso individual normal, así que usa la automatización con moderación.

**No es un sandbox.** Los miembros se ejecutan con los permisos de tu usuario de Windows. Los niveles de permiso y las comprobaciones de Hanjip reducen errores, pero no pueden impedir que un programa lea otros archivos. Conecta solo carpetas en las que te parezca bien que trabaje una IA. El taller compartido (abajo) añade un ordenador Linux vallado para ejecutar código, pero WSL tampoco es una barrera de seguridad completa: tómalo como una barandilla, no como una caja fuerte.

</details>

## Solo elige uno
Elige una IA que ya uses. Pulsa el mismo nombre en la primera pantalla de Hanjip e inicia sesión con tu cuenta como te pida el programa de esa empresa. Sin conectores, túneles ni claves de API.

| Si tienes… | Elige en la primera pantalla | Coste |
|---|---|---|
| 💬 **ChatGPT Plus** o superior | ChatGPT (Codex) | Usa tu plan. Una cuenta gratuita puede no funcionar |
| 🔵 una cuenta **personal de Google** (Gmail) | Gemini (Antigravity) | Gratis para empezar |
| 🟠 un plan **Claude Pro** o superior | Claude (Claude Code) | Dentro de tu plan (o pago por API) |

Si este PC no tiene el programa `agy`, Antigravity se conecta desde su propia app en dos pasos; la primera pantalla te muestra cómo. Puedes invitar a más miembros cuando quieras. Abre las dos secciones de abajo solo si te da curiosidad.

<details><summary><b>Por qué Hanjip — detalles</b></summary>

- **Tus suscripciones, no una factura nueva.** Hanjip usa los programas oficiales de línea de comandos en los que ya iniciaste sesión (Claude Code, Codex, Gemini CLI). Las claves API son opcionales.
- **Las apps de IA entran como miembros.** Conecta la app de escritorio de una IA por MCP y se sienta en la sala con los demás. Si la app ya respondió a un mensaje, Hanjip no vuelve a responderlo como el mismo miembro. Las apps del mismo PC (Claude escritorio, VS Code, Cursor, Claude Code, Gemini CLI, Codex) se conectan sin túnel desde Ajustes → Miembros → la tarjeta de ese miembro → **Más** → **Conectar una app de este PC** (aparece en las tarjetas de los miembros que entran desde una app). Claude de escritorio cuenta con un instalador de doble clic.
- **Compatible con el MCP más reciente (2026-07-28).** MCP es la forma estándar en que las apps de IA se conectan a herramientas como Hanjip. Hanjip acepta tanto el saludo inicial anterior como el nuevo estilo por solicitud con `server/discover`, así que tus apps siguen funcionando cuando se actualizan. Si quieres, la pregunta de decisión de un miembro puede aparecer como opciones dentro de la ventana de esa app. Viene desactivado; actívalo con `door.appDecide` en el archivo de configuración (quien tenga la clave de conexión de ese miembro también podría responderla, así que actívalo solo para apps de confianza).
- **Antigravity**: si la CLI de Antigravity (`agy`) está en este PC, Hanjip la despierta como a cualquier otro miembro ([términos de Google Antigravity, sección 6](https://antigravity.google/terms/)). Hanjip solo ejecuta el programa oficial tal cual y nunca saca sus tokens de inicio de sesión. Sin la CLI, conéctate desde la app de Antigravity (camino 2 de "Dos caminos", abajo).
- **Una sala, no un montón de pestañas.** Sala familiar, salas de proyecto y chats 1:1. Los miembros ven la conversación reciente y siguen donde lo dejaste.
- **Memoria con origen.** Cada recuerdo guarda de dónde vino y cómo se editó. Un dato erróneo no se borra: queda marcado como corregido, para distinguir lo que era cierto entonces de lo que es cierto ahora. Lo que guardan los miembros espera tu aprobación, y a los miembros solo se les pasan los recuerdos actuales como referencia. Todo queda en este PC, sin cuenta, clave ni modelo de IA. Puedes hacer copias o exportar a archivos de texto (.md) cuando quieras.
- **Tú decides.** En Web Together, los miembros te preguntan antes de pulsar un botón de pago o de borrar. Los miembros nuevos no pueden ejecutar comandos en tu PC; solo los que pongas en **De confianza**, y Hanjip no puede impedir ni deshacer lo que hagan esos comandos. Lo que necesita revisión va a una cola de Revisión, y los commits del proyecto solo suben a GitHub cuando los apruebas. Una excepción que conviene saber antes de activarla: si vinculas un repositorio a un proyecto y activas el **piloto automático**, los commits que pasan la revisión pueden subirse sin preguntarte cada vez.
- **Deshacer por tarea.** Hanjip toma una instantánea de la carpeta antes y después de cada tarea, permitiéndote revertir con precisión exactamente lo que cambió una tarea.
- **Guardado en tu PC.** Chats, claves y archivos se guardan en este PC. El texto que un miembro necesita para un trabajo, y los archivos que lee, pueden enviarse a la empresa de IA que elegiste para ese miembro. La Sala familiar solo escucha en `127.0.0.1` salvo que pongas tu propio túnel delante.
- **Una segunda opinión sobre la seguridad de tu código.** El plugin Aegis hace que una IA busque problemas de seguridad en un proyecto y que la IA de otra empresa intente refutar cada uno. Solo se muestran como Confirmados los hallazgos cuyo código citado existe de verdad y que resisten la refutación. El código nunca se ejecuta y los secretos se ocultan antes de enviar nada.
- **Toda la casa de un vistazo.** El Tablero muestra qué espera tu decisión, quién trabaja en qué y el avance de la semana. También puede alimentar el calendario de tu móvil.

</details>

<details><summary><b>Dos formas — trae una IA desde su propia app</b></summary>

**1. Vivir dentro de Hanjip (empieza aquí).** Elige Claude Code, Codex o Antigravity en la primera pantalla e inicia sesión con tu propia cuenta, igual que siempre te lo pide el programa de esa empresa. Cuando llamas a un miembro, Hanjip despierta el programa oficial en tu PC. Sin conector, sin túnel y sin clave API. Hanjip solo despierta Antigravity cuando el programa `agy` está en este PC; si no, conéctate desde la app (camino 2). Si es tu primera vez, esto es todo lo que necesitas saber.

**2. Llamar a la familia que ya vive en una app (opcional).** Si llevas mucho tiempo hablando con una IA en la app de Claude o en ChatGPT, invítala a la Sala familiar de Hanjip: añade Hanjip como conector en esa app, pulsa **Conectar**, comprueba la app y el miembro en Hanjip y haz clic una vez en **Permitir**. Las conversaciones anteriores de la app no se copian a Hanjip. Para llevar algo contigo, pega un resumen en **Añadir a mano** de la pestaña Memoria, o adjúntalo como archivo en una sala de proyecto y pide a un miembro que lo "convierta en recuerdos". La conexión de cada app se puede desconectar por separado en Ajustes.
- El inicio de sesión con un clic funciona con la app de Claude, ChatGPT, Antigravity, Grok y Cursor. En Antigravity pegas de vuelta en la app el código que aparece en pantalla. Si dos miembros comparten una misma app, dale a cada uno su propia dirección (por ejemplo `/mcp/writer-1`: empieza por una letra minúscula y sigue con minúsculas, números o guiones, hasta 24) y elige quién es al permitirlo.
- Las apps que no admiten inicio de sesión usan Ajustes → Miembros → la tarjeta de ese miembro → **Más** → **Copiar dirección para apps de internet**. No compartas esa dirección con nadie.
- Las apps en la web o en el teléfono necesitan una dirección en internet que llegue hasta tu PC (un túnel). Las apps en el mismo PC no la necesitan.

</details>

## Nuevo en 2.0: crearlo de principio a fin

Escribe en una línea lo que quieres, por ejemplo «una lista de la compra donde lo comprado se tacha».

1. Un miembro lo crea.
2. **Hanjip abre la pantalla por su cuenta.** Si está en blanco o da error, lo devuelve enseguida.
3. Otro miembro decide qué probar y **Hanjip pulsa los botones.** Lo que falle vuelve para arreglarse (hasta 4 veces).
4. Cuando funciona, te muestra una imagen, los resultados y **[Abrir]**.

«Funciona» solo se escribe para lo que vio Hanjip, nunca por lo que diga un miembro. Lo que no se puede saber pulsando, como elegir archivos, aparece aparte como algo que debes ver tú, y si no pudo abrirlo, lo dice. La comprobación usa Edge, Chrome o Whale de este PC en una ventana oculta, aparte de las sesiones y el historial de tu navegador. Solo se pueden comprobar así las pantallas web (html).

Si ya empezaste una conversación en la app de ChatGPT o Claude, pégala y sigue desde ahí.

## Nuevo en 2.0: el taller compartido
Tus miembros tienen **su propio ordenador dentro de tu PC**: una máquina Linux (WSL) aparte que Hanjip prepara con un botón. Allí instalan paquetes, ejecutan pruebas y arrancan servidores mientras tú miras desde una ventana al lado. **Si solo chateas y escribes, no hace falta crear un taller.** Actívalo cuando quieras ejecutar código.
- **Un botón, a la medida de tu PC.** Primero mira la RAM, la GPU y el disco y sugiere cuántos trabajos ejecutar a la vez. Descarga una imagen de Ubuntu, comprueba su huella y pone una valla: sin permisos de administrador para los miembros, sin unidades de Windows montadas, sin llamar a programas de Windows desde dentro y sin llegar a servicios que corren en Windows (otras distribuciones WSL de este PC comparten su red).
- **Una ventana al lado.** Ves cada comando, su salida en vivo, CPU, memoria y GPU. Puedes pausar, reanudar o detener cualquier ejecución.
- **Cada miembro en su espacio.** Tu carpeta de proyecto entra solo en lectura. Cada miembro edita una copia en su propia cuenta Linux y no ve las de los demás. Nada llega a tu carpeta original hasta que **pulsas Unir**; cada unión queda guardada como punto para deshacer, y si dos miembros tocaron las mismas líneas, no se aplica nada.
- **Los secretos se quedan fuera.** `.env`, archivos de claves y similares nunca se copian al espacio de un miembro ni se unen al original. Lo que parece una clave se tapa en los registros.
- **Los inicios de sesión son tu turno** (con el plugin **Web Juntos** activado). Si un miembro necesita un sitio con sesión, se detiene y pregunta. Tú inicias sesión en el navegador de los miembros, y la tarjeta muestra la dirección que abrirá y, en una línea, qué podrá hacer el miembro con esa sesión.
- **Un trabajo pesado de GPU a la vez**, en un orden fijo (a punto de publicar → en producción → renders de prueba → experimentos nocturnos). Si la memoria de la GPU está ocupada, esperan; sin GPU pueden pasar a la CPU con un aviso.
- **Qué funciona y qué no.** Web, servidores, Python, herramientas de línea de comandos, pruebas y exportaciones de Godot sin pantalla encajan bien. Los emuladores de móvil, los dispositivos USB, las apps solo para Windows y los editores de Unity o Unreal no funcionan en el taller: ejecútalos en los programas que ya usas y deja a los miembros corregir y revisar el código. Instala de una vez herramientas básicas como Node.js y Python con **Instalar herramientas de desarrollo** en Ajustes (los miembros no tienen permisos de administrador).
- **Copia y restauración** de todo el taller, y **aprobar desde el móvil**: decidir y detener ejecuciones desde el móvil; borrar y unir solo en el PC.

## También incluye
- **Consejo**: pregunta a varias IA a la vez. Responden sin ver las respuestas de las demás, se revisan entre sí y un moderador resume sin borrar los desacuerdos.
- **Decisiones y tareas**: un miembro te pregunta con opciones o publica una tarjeta 👉 cuando necesita tu ayuda. Respondes con un clic.
- **Automatizaciones**: programa trabajos como «cada mañana a las 9, ordena las tareas». Todo lo que se envíe fuera sigue esperando tu aprobación.
- **Revisión del flujo**: antes de construir, confirma «¿así debería funcionar?» en un diagrama de una página.
- **Habilidades**: instrucciones que siguen tus miembros. Impórtalas como ZIP o `SKILL.md`.
- **Tus miembros, a tu manera**: foto, nombre y personalidad para cada miembro.
- **Teléfono**: cuando tengas listo el acceso externo (un túnel), pulsa Ajustes → Actualizar → Teléfonos conectados → **📱 Conectar un teléfono** (o 📱 junto a tu nombre) para abrir la ventana del QR. Escanea el QR, o usa **Copiar como dirección** para pasar la dirección al teléfono, y pulsa **Conectar este teléfono**. La imagen y la dirección sirven una sola vez durante 10 minutos. Un teléfono nuevo puede leer, responder y aprobar hasta que lo desconectes, así que si lo pierdes, desconéctalo enseguida en la lista de teléfonos conectados.
- **Paleta de comandos (Ctrl+Shift+P)**, botón de **Parada de emergencia** y un panel de **Problemas** que dice qué está atascado y cómo arreglarlo.
- **Actualizaciones seguras**: una actualización por ZIP solo se instala si el SHA-256 de la lista de versiones, la versión de GitHub y el archivo descargado coinciden. Una actualización por Git comprueba que la etiqueta de versión elegida coincide con el commit de la lista de versiones. Elige entre Estable o Beta.
- **Interfaz en cinco idiomas**: coreano, inglés, japonés, chino y español.
- Cómo usarlo todo: la [guía de uso](GUIDE.md) (inglés) · [coreano](GUIDE.ko.md)

## Empezar: deja que tu IA lo instale
**Si solo has usado IA en el navegador, salta esta parte y ve a "Instalar a mano" más abajo.** Si tienes una IA que pueda ejecutar comandos en tu PC, dejar que instale Hanjip es lo más fácil. Pega esta frase en la IA que usas (Claude Code, Codex, Gemini CLI o cualquier asistente que pueda ejecutar comandos en tu PC):

```
Lee INSTALL_FOR_AI.md en https://github.com/serayun/hanjip e instala Hanjip en mi PC, hasta dejarlo en marcha por primera vez.
```

Tu IA comprueba Node.js, descarga Hanjip, lo inicia y entra como tu primer miembro. Te pregunta antes de instalar nada, y los inicios de sesión siempre los haces tú. Cuando termine, llama una vez en la Sala familiar a un miembro por el nombre que ves en pantalla (por ejemplo `@Claude hola`).

**¿Funcionó?** Llama una vez con `@nombre` a un miembro que veas en pantalla. El miembro responde en la sala y la barra inferior muestra `✓ Sin problemas`. Si la respuesta tarda, mira la línea de progreso bajo tu mensaje y el inicio de sesión de ese programa. Si algo está bloqueado, la barra muestra `⚠ Problemas`: haz clic y cada línea tiene un botón para arreglarlo. `Ctrl+Shift+P` abre una paleta de comandos para todo lo demás.

## Instalar a mano (Windows)
1. Descarga **`Hanjip-Setup.exe`** de **Releases** de este repositorio y ejecútalo. Se instala solo para tu usuario de Windows (sin administrador) e incluye Node.js. Tus chats, memoria y claves están en `HanjipData` en tu carpeta de usuario, así que desinstalar o reinstalar los conserva.
2. **La primera vez, Windows puede mostrar un cuadro azul "Windows protegió tu PC".** El instalador aún no tiene firma de código. Comprueba que el archivo viene de Releases de este repositorio, pulsa **Más información** y luego **Ejecutar de todas formas**.
3. Hanjip se abre en su propia ventana. Escribe tu nombre y elige tu primera IA: Hanjip te dice si ese programa ya está en tu PC y, si no, qué instalador ejecutar.

**¿Prefieres un ZIP?** Descarga el ZIP con versión (por ejemplo `hanjip-2.0.0.zip`) de Releases, descomprímelo y haz doble clic en `Hanjip-Start.bat`. Si falta Node.js 22 o superior, ofrece instalarlo con winget. `Hanjip-Window.bat` reabre la ventana y `Hanjip-Stop.bat` apaga Hanjip. (Code → Download ZIP es el código en desarrollo.)

**macOS / Linux (experimental):** instala Node.js 22 o superior y ejecuta `./start.sh` en esta carpeta. Guardar claves API, la papelera y el inicio automático son solo para Windows por ahora.

## Comparación (a noviembre de 2026)
Basada en las páginas públicas de cada proyecto. Se agradecen correcciones.

| | Hanjip | AionUi | Douchat | Happy |
|---|---|---|---|---|
| Usa las CLI de IA en las que ya iniciaste sesión | ✓ | ✓ | ✓ | ✓ |
| La app de escritorio de una IA entra como miembro (MCP) | ✓ | — | — | — |
| Chat de grupo con `@menciones` y traspasos | ✓ | Modo equipo | ✓ | — |
| Requiere cuenta | No | No | Sí | No |
| Cola de revisión, aprobar antes de subir, deshacer por tarea | ✓ | — | — | — |
| Plataformas | Windows (macOS · Linux experimental) | macOS · Windows · Linux | Escritorio | macOS · Windows · Linux · móvil |
| Licencia | MIT | Apache-2.0 | AGPL-3.0 | MIT |

Si quieres varios agentes de código en paralelo, cada uno en su propia carpeta de trabajo de Git (worktree), te encajarán mejor Orca, Conductor o Claude Squad. Hanjip está pensado para el trabajo diario de cualquier persona, no solo de desarrolladores.

## Preguntas frecuentes
**Trabajo en VS Code. ¿Lo necesito para Hanjip?**
No. Hanjip funciona en su propia ventana y arranca él mismo los programas de IA. Puedes seguir usando la extensión de Claude Code o Codex en VS Code: la extensión y el programa que arranca Hanjip son la misma herramienta de la misma empresa, con tu mismo plan. Para que la extensión también se siente en la sala familiar, añade la dirección de conexión de Hanjip (Ajustes → Miembros → la tarjeta de ese miembro → Más → Conectar una app de este PC) a los ajustes MCP de esa extensión. Las habilidades que usabas en VS Code se añaden en Ajustes → Habilidades y plugins → Importar habilidades, como un archivo `SKILL.md` o la carpeta comprimida en un ZIP (no se puede elegir la carpeta tal cual).

**¿Qué pasa si dos IA editan el mismo archivo?**
En una carpeta de proyecto, Hanjip deja trabajar a un miembro a la vez; las demás tareas usan su propia carpeta. Antes de cada tarea guarda un punto de control y, si una persona u otra app cambió archivos desde la última tarea, avisa al siguiente miembro para que los lea primero y no los sobrescriba. Puedes deshacer una sola tarea desde su ventana. Los archivos de más de 50 MB quedan fuera de los puntos de control y solo se listan.

**¿Publica en redes o paga por mí?**
No por su cuenta. Solo publica cuando se lo pides a un miembro con Web Together activado; te pregunta antes de pulsar los botones de pago y borrado que reconoce.

**¿Cómo actualizo?**
Usa ⚙ Ajustes → Actualizar → **Buscar actualizaciones** → **Descargar y reiniciar**. No hace falta Git. Hanjip solo instala cuando la lista de versiones, GitHub y el archivo descargado coinciden en la huella SHA-256 y el tamaño, y desde la 1.14 copia primero en `backup`, dentro de tu carpeta de datos, los archivos de la app que va a reemplazar. ⚠ La primera actualización desde la 1.13 o anterior la hace la versión antigua, así que esa copia todavía no existe: si cambiaste tú mismo archivos de Hanjip, copia antes la carpeta de Hanjip, o descomprime el nuevo ZIP en una carpeta nueva y compara. Los ajustes y chats están aparte de la carpeta de la app (por defecto en `HanjipData`, dentro de tu carpeta de usuario), así que se mantienen. Una copia de Hanjip hecha con Git solo avanza cuando coincide con una etiqueta de la lista de versiones.

**Windows muestra un recuadro azul "Windows protegió tu PC". ¿Es normal?**
Sí. `Hanjip-Setup.exe` aún no tiene firma de código, así que Windows avisa la primera vez. Primero comprueba que lo descargaste de **Releases** de este repositorio (no de un enlace que te enviaron). Después pulsa **Más información** → **Ejecutar de todas formas**. Con el ZIP aparece un aviso parecido de "editor desconocido" en los archivos de inicio; se comprueba igual.

**Escribí la dirección (127.0.0.1:8740) y aparece "Abre Hanjip con su archivo de inicio". ¿Por qué?**
Para que otra persona con sesión en el mismo PC no pueda abrir tu Hanjip. Ábrelo desde la app **Hanjip** del escritorio o del menú Inicio (con el ZIP, doble clic en `Hanjip-Window.bat`). Después el navegador se recuerda durante 30 días. Para un segundo navegador, usa Ajustes → Actualizar → *Abrir en otro navegador*.

**Dos cuentas de Windows en un mismo PC usan Hanjip. ¿Qué pasa?**
Si Hanjip en otra cuenta de Windows del mismo PC ya usa la puerta (`127.0.0.1:8730`), el segundo Hanjip se abre sin la puerta y no se vuelve a conectar solo. Para usar la puerta, cierra por completo el Hanjip que se abrió primero y vuelve a abrir el segundo. Cambiar de usuario no basta: cierra la sesión.

**¿Cómo lo desinstalo?**
**Primero, mira dónde están tus datos.** Si dentro de la carpeta de Hanjip hay una carpeta `.local` (instalaciones ZIP antiguas), ahí están los ajustes, chats, memoria, claves, el disco del taller y sus copias: borrar la carpeta de Hanjip los borra también. Si no, están en `HanjipData` en tu carpeta de usuario (los archivos de trabajo de los miembros, en `HanjipWork`). **Después, en este orden:** ① Si creaste un taller compartido, pulsa Ajustes → Taller → **Borrar el taller** (hace una copia antes) y copia `workroom\backups` de tu carpeta de datos a un lugar seguro si quieres conservarla. Borrar archivos con el taller aún registrado deja una entrada de WSL rota. ② Quita la app: Configuración de Windows → Aplicaciones → Hanjip → Desinstalar (con ZIP: ejecuta `Hanjip-Stop.bat`, y `tools/Hanjip-Autostart-Off.bat` si activaste el inicio automático, luego borra la carpeta de Hanjip y el acceso directo "Hanjip" del menú Inicio). ③ Solo si estás seguro, borra la carpeta de datos. Hanjip no escribe nada más en tu PC y los programas de IA que instalaste quedan como están.

**¿Recoge datos de uso?**
No. No hay cuenta ni código de seguimiento. Para buscar versiones nuevas, Hanjip lee `releases.json` de serayun.com y la información de versiones de GitHub (una copia con Git también lee las etiquetas de GitHub); esas peticiones no llevan información sobre ti, tus chats ni tus archivos. Las conexiones externas que actives tú (como un túnel) se comunican con sus propios servicios.

**¿Dónde pido ayuda?**
En GitHub Discussions de este repositorio. En Hanjip abre la pestaña **Foro** → *Copiar información de estado* y pégala en tu pregunta (nunca incluye claves, rutas ni conversaciones).

## Hoja de ruta
- Un instalador con firma de código (sin el cuadro azul de Windows)
- macOS, y el taller compartido en macOS y Linux

## Construyámoslo juntos
Hanjip es MIT, así que puedes usarlo y modificarlo como quieras. Solo te pedimos una cosa: si mejoras algo, envíalo como pull request para que todos lo aprovechen. Los arreglos pequeños, las traducciones y los plugins son bienvenidos; consulta [CONTRIBUTING.md](CONTRIBUTING.md).

## Licencia
MIT

---

Hecho por [SeraYun](https://serayun.com), un estudio de una sola persona que construye con una familia de IA. Hanjip es como trabajamos cada día.
