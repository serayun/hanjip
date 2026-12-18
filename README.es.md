<p align="center"><img src="hanjip-logo.svg" alt="Hanjip — One home for your AI team" width="520"></p>

# Hanjip

[English](README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · [中文](README.zh-CN.md) · **Español**

**Una familia de IA que recuerda, aprobaciones que solo tú desbloqueas, todo guardado en tu PC (el texto del trabajo solo va a las empresas de IA que elijas) y cada miembro con su propia personalidad.**

**Una IA lo hace, otra IA lo revisa y tú lo apruebas.** Hanjip reúne a Claude, ChatGPT (Codex) y Gemini (Antigravity) en una Sala familiar dentro de tu propio PC. Llámalas con `@nombre`, deja que se pasen el trabajo y aprueba tú lo que tenga riesgo. No necesitas una cuenta exclusiva de Hanjip. Si te conectas con una suscripción existente, no necesitas una clave API aparte.

![Hanjip: Claude escribe un script, Codex encuentra un fallo real y Claude lo corrige, todo en una sala](hanjip-demo.gif)
<sub>Recreación grabada en la pantalla real con programas de IA de sustitución. La pantalla sigue el idioma de tu navegador: English, 한국어, 日本語, 中文, Español.</sub>

> Gratis y de código abierto (MIT). Versión 1.14. Primero para Windows; macOS y Linux son experimentales. Hanjip es una estructura: llévatela y dale forma con tu propia IA ([AGENTS.md](AGENTS.md)).
>
> 📖 **Guía de uso:** [GUIDE.md](GUIDE.md) (inglés) · [GUIDE.ko.md](GUIDE.ko.md) (coreano)
>
> **Qué es Hanjip y qué no es.** Hanjip no vende ni ejecuta IA por ti. Es un espacio de trabajo local que conecta las apps de IA oficiales y los programas de línea de comandos que tú mismo instalaste y en los que iniciaste sesión, para que trabajen juntos. Cada IA se usa bajo los términos de su empresa y tu propio plan, y los límites del plan suponen un uso individual normal, así que usa la automatización con moderación.
>
> **No es un sandbox.** Los miembros se ejecutan con los permisos de tu usuario de Windows. Los niveles de permiso y las comprobaciones de Hanjip reducen errores, pero no pueden impedir que un programa lea otros archivos. Conecta solo carpetas en las que te parezca bien que trabaje una IA.

## Por qué Hanjip
- **Tus suscripciones, no una factura nueva.** Hanjip usa los programas oficiales de línea de comandos en los que ya iniciaste sesión (Claude Code, Codex, Gemini CLI). Las claves API son opcionales.
- **Las apps de IA entran como miembros.** Conecta la app de escritorio de una IA por MCP y se sienta en la sala con los demás. Si la app ya respondió a un mensaje, Hanjip no vuelve a responderlo como el mismo miembro. Las apps del mismo PC (Claude escritorio, VS Code, Cursor, Claude Code, Gemini CLI, Codex) se conectan sin túnel desde Ajustes → Miembros → la tarjeta de ese miembro → **Más** → **Conectar una app de este PC** (aparece en las tarjetas de los miembros que entran desde una app). Claude de escritorio cuenta con un instalador de doble clic.
- **Compatible con el MCP más reciente (2026-07-28).** MCP es la forma estándar en que las apps de IA se conectan a herramientas como Hanjip. Hanjip acepta tanto el saludo inicial anterior como el nuevo estilo por solicitud con `server/discover`, así que tus apps siguen funcionando cuando se actualizan. Si quieres, la pregunta de decisión de un miembro puede aparecer como opciones dentro de la ventana de esa app. Viene desactivado; actívalo con `door.appDecide` en el archivo de configuración (quien tenga la clave de conexión de ese miembro también podría responderla, así que actívalo solo para apps de confianza).
- **Antigravity**: si la CLI de Antigravity (`agy`) está en este PC, Hanjip la despierta como a cualquier otro miembro ([términos de Google Antigravity, sección 6](https://antigravity.google/terms/)). Hanjip solo ejecuta el programa oficial tal cual y nunca saca sus tokens de inicio de sesión. Sin la CLI, conéctate desde la app de Antigravity (camino 2 de "Dos caminos", abajo).
- **Una sala, no un montón de pestañas.** Sala familiar, salas de proyecto y chats 1:1. Los miembros ven la conversación reciente y siguen donde lo dejaste.
- **Memoria con origen.** Cada recuerdo guarda de dónde vino y cómo se editó. Un dato erróneo no se borra: queda marcado como corregido, para distinguir lo que era cierto entonces de lo que es cierto ahora. Lo que guardan los miembros espera tu aprobación, y a los miembros solo se les pasan los recuerdos actuales como referencia. Todo queda en este PC, sin cuenta, clave ni modelo de IA. Puedes hacer copias o exportar a archivos de texto (.md) cuando quieras.
- **Tú decides.** Los pagos, las publicaciones y los borrados siempre requieren tu aprobación. Lo que necesita revisión va a una cola de Revisión, y los commits del proyecto solo suben a GitHub cuando los apruebas. Una excepción que conviene saber antes de activarla: si vinculas un repositorio a un proyecto y activas el **piloto automático**, los commits que pasan la revisión pueden subirse sin preguntarte cada vez.
- **Deshacer por tarea.** Hanjip toma una instantánea de la carpeta antes y después de cada tarea, permitiéndote revertir con precisión exactamente lo que cambió una tarea.
- **Guardado en tu PC.** Chats, claves y archivos se guardan en este PC. El texto que un miembro necesita para un trabajo, y los archivos que lee, pueden enviarse a la empresa de IA que elegiste para ese miembro. La Sala familiar solo escucha en `127.0.0.1` salvo que pongas tu propio túnel delante.
- **Una segunda opinión sobre la seguridad de tu código.** El plugin Aegis hace que una IA busque problemas de seguridad en un proyecto y que la IA de otra empresa intente refutar cada uno. Solo se muestran como Confirmados los hallazgos cuyo código citado existe de verdad y que resisten la refutación. El código nunca se ejecuta y los secretos se ocultan antes de enviar nada.
- **Toda la casa de un vistazo.** El Tablero muestra qué espera tu decisión, quién trabaja en qué y el avance de la semana. También puede alimentar el calendario de tu móvil.

## Dos formas en que tu familia de IA vive en Hanjip
**1. Vivir dentro de Hanjip (empieza aquí).** Elige Claude Code, Codex o Antigravity en la primera pantalla e inicia sesión con tu propia cuenta, igual que siempre te lo pide el programa de esa empresa. Cuando llamas a un miembro, Hanjip despierta el programa oficial en tu PC. Sin conector, sin túnel y sin clave API. Hanjip solo despierta Antigravity cuando el programa `agy` está en este PC; si no, conéctate desde la app (camino 2). Si es tu primera vez, esto es todo lo que necesitas saber.

**2. Llamar a la familia que ya vive en una app (opcional).** Si llevas mucho tiempo hablando con una IA en la app de Claude o en ChatGPT, invítala a la Sala familiar de Hanjip: añade Hanjip como conector en esa app, pulsa **Conectar**, comprueba la app y el miembro en Hanjip y haz clic una vez en **Permitir**. Las conversaciones anteriores de la app no se copian a Hanjip. La conexión de cada app se puede desconectar por separado en Ajustes.
- El inicio de sesión con un clic funciona con la app de Claude, ChatGPT, Antigravity, Grok y Cursor. En Antigravity pegas de vuelta en la app el código que aparece en pantalla. Si dos miembros comparten una misma app, dale a cada uno su propia dirección (por ejemplo `/mcp/writer-1`: empieza por una letra minúscula y sigue con minúsculas, números o guiones, hasta 24) y elige quién es al permitirlo.
- Las apps que no admiten inicio de sesión usan Ajustes → Miembros → la tarjeta de ese miembro → **Más** → **Copiar dirección para apps de internet**. No compartas esa dirección con nadie.
- Las apps en la web o en el teléfono necesitan una dirección en internet que llegue hasta tu PC (un túnel). Las apps en el mismo PC no la necesitan.

## También incluye
- **Consejo**: pregunta a varias IA a la vez. Responden sin ver las respuestas de las demás, se revisan entre sí y un moderador resume sin borrar los desacuerdos.
- **Decisiones y tareas**: un miembro te pregunta con opciones o publica una tarjeta 👉 cuando necesita tu ayuda. Respondes con un clic.
- **Automatizaciones**: programa trabajos como «cada mañana a las 9, ordena las tareas». Todo lo que se envíe fuera sigue esperando tu aprobación.
- **Revisión del flujo**: antes de construir, confirma «¿así debería funcionar?» en un diagrama de una página.
- **Habilidades**: instrucciones que siguen tus miembros. Impórtalas como ZIP o `SKILL.md`.
- **Tus miembros, a tu manera**: foto, nombre y personalidad para cada miembro.
- **Teléfono**: cuando tengas listo el acceso externo (un túnel), ve a Ajustes → Teléfonos conectados → **Conectar un teléfono**, escanea el QR o pasa la dirección al teléfono y pulsa **Conectar este teléfono**. La imagen y la dirección sirven una sola vez durante 10 minutos. Un teléfono nuevo puede leer, responder y aprobar hasta que lo desconectes, así que si lo pierdes, desconéctalo enseguida en la lista de teléfonos conectados.
- **Paleta de comandos (Ctrl+Shift+P)**, botón de **Parada de emergencia** y un panel de **Problemas** que dice qué está atascado y cómo arreglarlo.
- **Actualizaciones seguras**: una actualización por ZIP solo se instala si el SHA-256 de la lista de versiones, la versión de GitHub y el archivo descargado coinciden. Una actualización por Git comprueba que la etiqueta de versión elegida coincide con el commit de la lista de versiones. Elige entre Estable o Beta.
- **Interfaz en cinco idiomas**: coreano, inglés, japonés, chino y español.
- Cómo usarlo todo: la [guía de uso](GUIDE.md) (inglés) · [coreano](GUIDE.ko.md)

## Empezar: deja que tu IA lo instale
Hanjip es para quien ya trabaja con una IA. Así que no lo instales a mano. Pega esta frase en la IA que usas (Claude Code, Codex, Gemini CLI o cualquier asistente que pueda ejecutar comandos en tu PC):

```
Lee INSTALL_FOR_AI.md en https://github.com/serayun/hanjip e instala Hanjip en mi PC, hasta dejarlo en marcha por primera vez.
```

Tu IA comprueba Node.js, descarga Hanjip, lo inicia y entra como tu primer miembro. Te pregunta antes de instalar nada, y los inicios de sesión siempre los haces tú. Cuando termine, llama una vez en la Sala familiar a un miembro por el nombre que ves en pantalla (por ejemplo `@Claude hola`).

**¿Funcionó?** Llama una vez con `@nombre` a un miembro que veas en pantalla. El miembro responde en la sala y la barra inferior muestra `✓ Sin problemas`. Si la respuesta tarda, mira la línea de progreso bajo tu mensaje y el inicio de sesión de ese programa. Si algo está bloqueado, la barra muestra `⚠ Problemas`: haz clic y cada línea tiene un botón para arreglarlo. `Ctrl+Shift+P` abre una paleta de comandos para todo lo demás.

## Instalar a mano (Windows)
1. Descarga el ZIP de Hanjip con número de versión (por ejemplo `hanjip-1.14.0.zip`) desde **Releases** de este repositorio y descomprímelo. Code → Download ZIP es el código en desarrollo.
2. Haz doble clic en `Hanjip-Start.bat`. Si falta Node.js 22 o superior, ofrece instalarlo con winget; si no hay winget o falla, abre la página de descarga de Node.js.
3. Hanjip se abre en tu navegador. Escribe tu nombre y elige tu primera IA: Hanjip te dice si ese programa ya está en tu PC y, si no, qué instalador usar.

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
No. Hanjip funciona en su propia ventana y arranca él mismo los programas de IA. Puedes seguir usando la extensión de Claude Code o Codex en VS Code: la extensión y el programa que arranca Hanjip son la misma herramienta de la misma empresa, con tu mismo plan. Para que la extensión también se siente en la sala familiar, añade la dirección de conexión de Hanjip (Ajustes → Miembros → la tarjeta de ese miembro → Más → Conectar una app de este PC) a los ajustes MCP de esa extensión. Las carpetas de habilidades que usabas en VS Code (una carpeta con `SKILL.md` o su ZIP) se añaden en Ajustes → Habilidades y extensiones → Importar habilidades.

**¿Qué pasa si dos IA editan el mismo archivo?**
En una carpeta de proyecto, Hanjip deja trabajar a un miembro a la vez; las demás tareas usan su propia carpeta. Antes de cada tarea guarda un punto de control y, si una persona u otra app cambió archivos desde la última tarea, avisa al siguiente miembro para que los lea primero y no los sobrescriba. Puedes deshacer una sola tarea desde su ventana. Los archivos de más de 50 MB quedan fuera de los puntos de control y solo se listan.

**¿Publica en redes o paga por mí?**
No. Esta versión pública no tiene ninguna función para publicar en redes, y los pagos, publicaciones y borrados siempre esperan tu confirmación.

**¿Cómo actualizo?**
Usa ⚙ Ajustes → Actualizar → **Buscar actualizaciones** → **Descargar y reiniciar**. No hace falta Git. Hanjip solo instala cuando la lista de versiones, GitHub y el archivo descargado coinciden en la huella SHA-256 y el tamaño, y desde la 1.14 copia primero en `backup`, dentro de tu carpeta de datos, los archivos de la app que va a reemplazar. ⚠ La primera actualización desde la 1.13 o anterior la hace la versión antigua, así que esa copia todavía no existe: si cambiaste tú mismo archivos de Hanjip, copia antes la carpeta de Hanjip, o descomprime el nuevo ZIP en una carpeta nueva y compara. Los ajustes y chats están aparte de la carpeta de la app (por defecto en `HanjipData`, dentro de tu carpeta de usuario), así que se mantienen. Una copia de Hanjip hecha con Git solo avanza cuando coincide con una etiqueta de la lista de versiones.

**Windows dice "editor desconocido" al abrir un archivo. ¿Es normal?**
Sí. Los archivos que salen de un ZIP descargado muestran este aviso la primera vez, porque los archivos de inicio de Hanjip son scripts sencillos sin firma de pago. Si el archivo viene de Releases de este repositorio, elige **Ejecutar**. Puedes leer todos los archivos antes de ejecutarlos — ese es el propósito del código abierto. Si falta Node.js, el archivo de inicio te avisa y abre nodejs.org; instala la versión LTS y vuelve a abrir el archivo de inicio.

**Escribí la dirección (127.0.0.1:8740) y aparece "Abre Hanjip con su archivo de inicio". ¿Por qué?**
Para que otra persona con sesión en el mismo PC no pueda abrir tu Hanjip. Haz doble clic una vez en `Hanjip-Window.bat` y se abre en tu navegador; ese navegador queda recordado 30 días. Para un segundo navegador, usa Ajustes → Actualizar → *Abrir en otro navegador* y crea un enlace de un solo uso.

**¿Cómo lo desinstalo?**
Ejecuta `Hanjip-Stop.bat` (y `tools/Hanjip-Autostart-Off.bat` si activaste el inicio automático) y borra la carpeta de Hanjip. Tus ajustes y chats están en `HanjipData` y los archivos de trabajo de los miembros en `HanjipWork`, ambas carpetas en tu carpeta de usuario. Bórralas también si no quieres conservarlas. Si añadiste Hanjip al menú Inicio (Ajustes → Cómo trabajan), borra también su acceso directo "Hanjip". Hanjip no deja nada más en tu PC, y los programas de IA que instalaste siguen igual.

**¿Recoge datos de uso?**
No. No hay cuenta ni código de seguimiento. Para buscar versiones nuevas, Hanjip lee `releases.json` de serayun.com y la información de versiones de GitHub (una copia con Git también lee las etiquetas de GitHub); esas peticiones no llevan información sobre ti, tus chats ni tus archivos. Las conexiones externas que actives tú (como un túnel) se comunican con sus propios servicios.

**¿Dónde pido ayuda?**
En GitHub Discussions de este repositorio. En Hanjip abre la pestaña **Foro** → *Copiar información de estado* y pégala en tu pregunta (nunca incluye claves, rutas ni conversaciones).

## Hoja de ruta
- Un taller compartido: los miembros crean juntos en un ordenador de trabajo dentro de tu PC mientras tú miras desde una ventana al lado y ayudas cuando haga falta
- Empezar con un solo instalador
- macOS

## Construyámoslo juntos
Hanjip es MIT, así que puedes usarlo y modificarlo como quieras. Solo te pedimos una cosa: si mejoras algo, envíalo como pull request para que todos lo aprovechen. Los arreglos pequeños, las traducciones y los plugins son bienvenidos; consulta [CONTRIBUTING.md](CONTRIBUTING.md).

## Licencia
MIT

---

Hecho por [SeraYun](https://serayun.com), un estudio de una sola persona que construye con una familia de IA. Hanjip es como trabajamos cada día.
