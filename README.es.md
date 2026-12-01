<p align="center"><img src="hanjip-logo.svg" alt="Hanjip — One home for your AI team" width="520"></p>

# Hanjip

[English](README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · [中文](README.zh-CN.md) · **Español**

**Una familia de IA que recuerda, aprobaciones que solo tú desbloqueas, ningún dato enviado al exterior por Hanjip (cada IA solo se comunica con su propia empresa) y cada miembro con su propia personalidad.**

**Una IA lo hace, otra IA lo revisa y tú lo apruebas.** Hanjip reúne a Claude, ChatGPT (Codex) y Gemini (Antigravity) en una Sala familiar dentro de tu propio PC. Llámalas con `@nombre`, deja que se pasen el trabajo y aprueba tú lo que tenga riesgo. No necesitas una cuenta exclusiva de Hanjip. Si te conectas con una suscripción existente, no necesitas una clave API aparte.

![Hanjip: Claude escribe un script, Codex encuentra un fallo real y Claude lo corrige, todo en una sala](hanjip-demo.gif)
<sub>Recreación grabada en la pantalla real con programas de IA de sustitución. La pantalla sigue el idioma de tu navegador: English, 한국어, 日本語, 中文, Español.</sub>

> Gratis y de código abierto (MIT). Versión 1.10. Primero para Windows; macOS y Linux son experimentales. Hanjip es una estructura: llévatela y dale forma con tu propia IA ([AGENTS.md](AGENTS.md)).
>
> 📖 **Guía de uso:** [GUIDE.md](GUIDE.md) (inglés) · [GUIDE.ko.md](GUIDE.ko.md) (coreano)
>
> **Qué es Hanjip y qué no es.** Hanjip no vende ni ejecuta IA por ti. Es un espacio de trabajo local que conecta las apps de IA oficiales y los programas de línea de comandos que tú mismo instalaste y en los que iniciaste sesión, para que trabajen juntos. Cada IA se usa bajo los términos de su empresa y tu propio plan, y los límites del plan suponen un uso individual normal, así que usa la automatización con moderación.
>
> **No es un sandbox.** Los miembros se ejecutan con los permisos de tu usuario de Windows. Los niveles de permiso y las comprobaciones de Hanjip reducen errores, pero no pueden impedir que un programa lea otros archivos. Conecta solo carpetas en las que te parezca bien que trabaje una IA.

## Por qué Hanjip
- **Tus suscripciones, no una factura nueva.** Hanjip usa los programas oficiales de línea de comandos en los que ya iniciaste sesión (Claude Code, Codex, Gemini CLI). Las claves API son opcionales.
- **Las apps de IA entran como miembros.** Conecta la app de escritorio de una IA por MCP y se sienta en la sala con los demás. Hanjip nunca despierta una segunda copia de un miembro que ya está escuchando. Las apps del mismo PC (Claude escritorio, VS Code, Cursor, Claude Code, Gemini CLI, Codex) se conectan con un botón, **Conectar una app de este PC**, sin túnel; Claude de escritorio cuenta con un instalador de doble clic.
- **Compatible con el MCP más reciente (2026-07-28).** MCP es la forma estándar en que las apps de IA se conectan a herramientas como Hanjip. Hanjip acepta tanto el saludo inicial anterior como el nuevo estilo por solicitud con `server/discover`, así que tus apps siguen funcionando cuando se actualizan. Si quieres, la pregunta de decisión de un miembro puede aparecer como opciones dentro de la ventana de esa app. Viene desactivado; actívalo con `door.appDecide` en el archivo de configuración (quien tenga la clave de conexión de ese miembro también podría responderla, así que actívalo solo para apps de confianza).
- **Antigravity entra solo por su app.** Hanjip nunca ejecuta Antigravity (`agy`) por su cuenta. Según los términos de Google, que otro programa ejecute Antigravity sin una persona presente puede llevar a la suspensión de la cuenta; conecta la app de Antigravity por MCP (Ajustes → Miembros que entran por app → Copiar enlace).
- **Una sala, no un montón de pestañas.** Sala familiar, salas de proyecto y chats 1:1. Los miembros ven la conversación reciente y siguen donde lo dejaste.
- **Memoria con origen.** Cada recuerdo guarda de dónde vino y cómo se editó. Un dato erróneo no se borra: queda marcado como corregido, para distinguir lo que era cierto entonces de lo que es cierto ahora. Lo que guardan los miembros espera tu aprobación, y a los miembros solo se les pasan los recuerdos actuales como referencia. Todo queda en este PC, sin cuenta, clave ni modelo de IA. Puedes hacer copias o exportar a archivos de texto (.md) cuando quieras.
- **Tú decides.** Los pagos, las publicaciones y los borrados siempre requieren tu aprobación. Lo que necesita revisión va a una cola de Revisión, y los commits del proyecto solo suben a GitHub cuando los apruebas.
- **Deshacer por tarea.** Hanjip toma una instantánea de la carpeta antes y después de cada tarea, permitiéndote revertir con precisión exactamente lo que cambió una tarea.
- **Se queda en tu PC.** Chats, claves y archivos son locales. La Sala familiar solo escucha en `127.0.0.1` salvo que pongas tu propio túnel delante.
- **Una segunda opinión sobre la seguridad de tu código.** El plugin Aegis hace que una IA busque problemas de seguridad en un proyecto y que la IA de otra empresa intente refutar cada uno. Solo se muestran como Confirmados los hallazgos cuyo código citado existe de verdad y que resisten la refutación. El código nunca se ejecuta y los secretos se ocultan antes de enviar nada.
- **Toda la casa de un vistazo.** El Tablero muestra qué espera tu decisión, quién trabaja en qué y el avance de la semana. También puede alimentar el calendario de tu móvil.

## También incluye
- **Consejo**: pregunta a varias IA a la vez. Responden sin ver las respuestas de las demás, se revisan entre sí y un moderador resume sin borrar los desacuerdos.
- **Decisiones y tareas**: un miembro te pregunta con opciones o publica una tarjeta 👉 cuando necesita tu ayuda. Respondes con un clic.
- **Automatizaciones**: programa trabajos como «cada mañana a las 9, ordena las tareas». Todo lo que se envíe fuera sigue esperando tu aprobación.
- **Revisión del flujo**: antes de construir, confirma «¿así debería funcionar?» en un diagrama de una página.
- **Habilidades**: instrucciones que siguen tus miembros. Impórtalas como ZIP o `SKILL.md`.
- **Tus miembros, a tu manera**: foto, nombre y personalidad para cada miembro.
- **Teléfono**: un enlace de un solo uso, válido durante 10 minutos, conecta un teléfono. El primer navegador que lo use podrá leer, responder y aprobar durante hasta 30 días, así que no compartas el enlace. El túnel lo configuras tú.
- **Paleta de comandos (Ctrl+Shift+P)**, botón de **Parada de emergencia** y un panel de **Problemas** que dice qué está atascado y cómo arreglarlo.
- **Actualizaciones seguras**: una actualización por ZIP solo se instala si el SHA-256 de la lista de versiones, la versión de GitHub y el archivo descargado coinciden. Una actualización por Git comprueba que la etiqueta de versión elegida coincide con el commit de la lista de versiones. Elige entre Estable o Beta.
- **Interfaz en cinco idiomas**: coreano, inglés, japonés, chino y español.
- Cómo usarlo todo: la [guía de uso](GUIDE.md) (inglés) · [coreano](GUIDE.ko.md)

## Empezar: deja que tu IA lo instale
Hanjip es para quien ya trabaja con una IA. Así que no lo instales a mano. Pega esta frase en la IA que usas (Claude Code, Codex, Gemini CLI o cualquier asistente que pueda ejecutar comandos en tu PC):

```
Lee INSTALL_FOR_AI.md en https://github.com/serayun/hanjip e instala Hanjip en mi PC, hasta dejarlo en marcha por primera vez.
```

Tu IA comprueba Node.js, descarga Hanjip, lo inicia y entra como tu primer miembro. Te pregunta antes de instalar nada, y los inicios de sesión siempre los haces tú. Cuando termine, escribe `@Claude hola` en la Sala familiar.

**¿Funcionó?** Escribe `@Claude hola` en la sala familiar. En menos de un minuto el miembro responde y la barra inferior muestra `✓ Sin problemas`. Si algo está bloqueado, la barra muestra `⚠ Problemas`: haz clic y cada línea tiene un botón para arreglarlo. `Ctrl+Shift+P` abre una paleta de comandos para todo lo demás.

## Instalar a mano (Windows)
1. Descarga este repositorio (Code → Download ZIP) y descomprímelo.
2. Haz doble clic en `Hanjip-Start.bat`. Si falta Node.js 22 o superior, ofrece instalarlo con winget.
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
No. Hanjip funciona en su propia ventana y arranca él mismo los programas de IA. Puedes seguir usando la extensión de Claude Code o Codex en VS Code: la extensión y el programa que arranca Hanjip son la misma herramienta de la misma empresa, con tu mismo plan. Para que la extensión también se siente en la sala familiar, añade la dirección de conexión de Hanjip (Ajustes → Miembros que entran por app → Copiar enlace) a los ajustes MCP de esa extensión. Las carpetas de habilidades que usabas en VS Code (una carpeta con `SKILL.md` o su ZIP) se añaden en Ajustes → Habilidades y extensiones → Importar habilidades.

**¿Qué pasa si dos IA editan el mismo archivo?**
En una carpeta de proyecto, Hanjip deja trabajar a un miembro a la vez; las demás tareas usan su propia carpeta. Antes de cada tarea guarda un punto de control y, si una persona u otra app cambió archivos desde la última tarea, avisa al siguiente miembro para que los lea primero y no los sobrescriba. Puedes deshacer una sola tarea desde su ventana. Los archivos de más de 50 MB quedan fuera de los puntos de control y solo se listan.

**¿Publica en redes o paga por mí?**
No. Esta versión pública no tiene ninguna función para publicar en redes, y los pagos, publicaciones y borrados siempre esperan tu confirmación.

**¿Cómo actualizo?**
Descarga el nuevo ZIP y descomprímelo donde quieras (conserva la carpeta antigua y cualquier copia de seguridad hasta comprobar que la nueva versión muestra tus ajustes y chats). Tus ajustes y chats están aparte, en la carpeta `HanjipData` de tu usuario, así que se mantienen. Si instalaste Git y ejecutaste `tools/Hanjip-Update-Setup.bat`, usa ⚙ Ajustes → Actualizar. ⚙ Actualizar solo instala versiones oficiales etiquetadas, y únicamente cuando su huella digital SHA-256 coincide tanto en GitHub como en serayun.com.

**Windows dice "editor desconocido" al abrir un archivo. ¿Es normal?**
Sí. Los archivos que salen de un ZIP descargado muestran este aviso la primera vez, porque los archivos de inicio de Hanjip son scripts sencillos sin firma de pago. Elige **Ejecutar**. Puedes leer todos los archivos antes de ejecutarlos — ese es el propósito del código abierto. Si falta Node.js, el archivo de inicio te avisa y abre nodejs.org; instala la versión LTS y vuelve a abrir el archivo de inicio.

**Escribí la dirección (127.0.0.1:8740) y aparece "Abre Hanjip con su archivo de inicio". ¿Por qué?**
Para que otra persona con sesión en el mismo PC no pueda abrir tu Hanjip. Haz doble clic una vez en `Hanjip-Window.bat` y se abre en tu navegador; ese navegador queda recordado 30 días. Para un segundo navegador, usa Ajustes → Actualizar → *Abrir en otro navegador* y crea un enlace de un solo uso.

**¿Cómo lo desinstalo?**
Ejecuta `Hanjip-Stop.bat` (y `tools/Hanjip-Autostart-Off.bat` si activaste el inicio automático) y borra la carpeta de Hanjip. Tus ajustes y chats están en `HanjipData` y los archivos de trabajo de los miembros en `HanjipWork`, ambas carpetas en tu carpeta de usuario. Bórralas también si no quieres conservarlas. Si añadiste Hanjip al menú Inicio (Ajustes → Cómo trabajan), borra también su acceso directo "Hanjip". Hanjip no deja nada más en tu PC, y los programas de IA que instalaste siguen igual.

**¿Recoge datos de uso?**
No. No hay cuenta ni código de seguimiento. Al abrir la ventana, Hanjip pide a serayun.com un archivo pequeño (`releases.json`) para ver si hay una versión nueva; esa petición no lleva información sobre ti, tus chats ni tus archivos.

**¿Dónde pido ayuda?**
En GitHub Discussions de este repositorio. En Hanjip abre la pestaña **Foro** → *Copiar información de estado* y pégala en tu pregunta (nunca incluye claves, rutas ni conversaciones).

## Hoja de ruta
- macOS y Linux
- Acceso desde el móvil sin montar tu propio túnel
- Árabe (diseño de derecha a izquierda)

## Construyámoslo juntos
Hanjip es MIT, así que puedes usarlo y modificarlo como quieras. Solo te pedimos una cosa: si mejoras algo, envíalo como pull request para que todos lo aprovechen. Los arreglos pequeños, las traducciones y los plugins son bienvenidos; consulta [CONTRIBUTING.md](CONTRIBUTING.md).

## Licencia
MIT

---

Hecho por [SeraYun](https://serayun.com), un estudio de una sola persona que construye con una familia de IA. Hanjip es como trabajamos cada día.
