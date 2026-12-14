# Vitra CSS — Auditoría Visual/UX

**Fecha**: 2026-07-23
**Versión auditada**: 1.12.1
**Método**: screenshots headless (CDP/Edge) del demo en vivo (`desvosoft.github.io/Vitra/`) y `docs/index.html`, en desktop (1600px), mobile (390px), y los 7 temas reales (`light, dark, auto, pastel, neon, ocean, emerald`).
**Fuera de alcance**: performance/Lighthouse, arquitectura CSS, accesibilidad WCAG exhaustiva (solo mención si salta a la vista).

> **Corrección de fuente**: `CLAUDE.md` y una memoria de sesión previa afirmaban 8 temas incluyendo `earth`, `mono`, `midnight`. Verificado contra código: esos 3 no existen en `src/00-themes.css` ni en `VALID_THEMES` (`src/vitra.js:15`). El tema real por defecto cae silenciosamente a `dark` cuando se pide un nombre inválido (sin warning visible al usuario final, solo console.warn). Total real: 7 temas.

---

## 1. Resumen ejecutivo

Hero pega fuerte — cielo nocturno, luna con halo, siluetas de montaña, estrellas, todo cohesivo, "wow" real en 3 segundos. Pero es la única pieza memorable. Bajando del hero, todo colapsa en tarjetas gris-oscuro idénticas con acento cian repetido sin variación — parece un catálogo de demos técnicas, no un design system pulido. Sistema de temas funciona pero es más débil de lo que promete: `emerald` es el único que rompe la paleta teal/cian por defecto; el resto son variaciones tonales menores del mismo esquema. Docs es genérico total, sin ninguna huella visual del hero.

## 2. Top 5 fortalezas visuales

1. **Hero cinematográfico** — luna con glow radial suave, degradado de cielo a horizonte, capas de montaña con profundidad real. Mejor pieza del framework.
2. **Estrellas sin artefactos** — fix reciente (`e0b61c1`) funcionó: no hay rings ni seams visibles, parpadeo orgánico.
3. **Botón primario con gradiente** (cian→azul) — consistente, buen contraste, hover legible.
4. **Detalle "shooting star" en tema `ocean`** — sorpresa agradable, cuidado en el detalle.
5. **Progressive enhancement real** — CSS funciona sin JS (confirmado en docs), fallbacks de glass declarados vía `@supports`.

## 3. Top puntos débiles

1. **Todo después del hero es la misma tarjeta** — fondo gris-oscuro plano, borde sutil, texto blanco, acento cian, repetido ~15+ veces sin variación de tono/superficie/jerarquía. Sin ritmo visual el scroll se vuelve monótono.
2. **Glassmorphism casi invisible fuera del hero** — sin gradiente/textura detrás, el backdrop-filter no tiene nada que "desenfocar" y el efecto se pierde visualmente.
3. **Sección "Design Tokens" es la menos atractiva del sitio** para un framework que se vende por sus tokens — swatches chicos, spacing-scale reducido a barras casi imperceptibles.
4. **Los temas oscuros (`dark`, `ocean`) apenas se distinguen entre sí** salvo el acento — mismo verde-azulado con leve shift de hue. Solo `emerald` aporta paleta realmente distinta.
5. **Docs (`docs/index.html`) no comparte ADN visual con el demo** — layout genérico de sidebar + badges cian, indistinguible de cualquier doc-site con acento cian. *(Nota: tras discusión, esto NO se resuelve llevando escenografía a docs — ver Recomendación 2. El hallazgo queda como observación, no como acción pendiente sobre scenery.)*
6. **Code blocks monocromáticos** — sin syntax highlighting, se ve como placeholder.
7. **Documentación interna desalineada del código** (CLAUDE.md declara temas inexistentes) — riesgo de confundir a futuros colaboradores/IA.
8. **Mobile**: headline pegada a la siguiente sección, poco aire vertical en 390px.

## 4. Novedad / diferenciación

**Real:** la escenografía animada completa (cielo + estrellas parpadeantes + paralaje de montañas + halo lunar + drift configurable vía CSS custom properties) no tiene equivalente directo en Tailwind UI, shadcn/ui, Material 3, Tremor o Aceternity. Exponerla como sistema *configurable* (`--vitra-scenery-speed`, `--vitra-scenery-hue`, full-moon/crescent) es un ángulo de producto único.

**Genérico:** el glassmorphism en sí, el layout de docs, los badges cian, el toggle de tema en dropdown — patrones ya vistos en cientos de dev-tool kits desde 2022. El cian/teal como acento default es el color "de facto" de casi todo starter kit developer-oriented (Vercel/Supabase/Linear-adjacent), se siente seguro pero no memorable.

**Veredicto**: la escenografía es diferenciador real, no gimmick — pero vive aislada en el hero cuando podría ser el hilo conductor del sitio entero (incluida la doc).

## 5. Calificación

| Criterio | Nota | Justificación |
|---|---|---|
| Impacto visual | 7/10 | Hero es un 9; el resto cae a 5-6 monótono. |
| Consistencia | 7/10 | Consistente al punto de repetitivo — mismo patrón de tarjeta sin variación intencional. |
| Novedad | 6/10 | Escenografía original; el resto (glass, layout, paleta) es genérico de época. |
| Pulido | 6/10 | Detalle fino en el hero (estrellas, shooting star); se cae en jerarquía (tokens section, code blocks planos). |

---

## 6. Recomendaciones — con lente de performance

Contexto de partida: `dist/vitra.min.css` pesa **180 KB minificado** (263 KB sin minificar) para un framework "CSS-only, zero dependencies". Ya existe `motionGuard` (`src/vitra.js:1301`) que pausa animaciones de `.vitra-scenery`, `.vitra-glow-orb`, `.vitra-aurora-*` vía `IntersectionObserver` cuando salen de viewport — buena base, pero **solo pausa animación, no elimina el elemento del DOM ni su costo de paint/compositing cuando está visible**. Cualquier recomendación que multiplique instancias de escenografía multiplica ese costo, no lo diluye.

Por eso las recomendaciones abajo están ordenadas por **impacto visual ÷ costo de render**, no solo por impacto visual puro.

### Recomendación 1 — Romper la monotonía sin agregar peso: variar la *superficie* existente, no crear nuevas

**Qué NO hacer**: agregar `.vitra-scenery-inline` a cada sección (tentador, pero cada instancia es otra capa de gradientes + blur + posibles estrellas — coste de paint que se acumula incluso con motionGuard, porque mientras la sección está en el viewport el paint sigue activo).

**Qué hacer en su lugar**: Vitra ya tiene 3 niveles de glass (`standard/strong/subtle`, vistos en la sección Glassmorphism del propio demo) sin usar para dar variedad. Alternar esos 3 niveles entre secciones consecutivas es **gratis en runtime** — son solo clases CSS distintas, mismo costo de compositing que ya se paga hoy. Cero JS nuevo, cero elementos nuevos, cero animación nueva.

**Costo**: ~0 (reordenar clases existentes).
**Impacto**: alto — rompe la monotonía reportada en punto 3.1 sin tocar el bundle.

### Recomendación 2 — Docs deliberadamente sin scenery: el contraste ES la identidad

Descartada la idea de llevar `.vitra-scenery-inline` a docs (feedback del usuario: repetir la escena fuera del hero le quita protagonismo — deja de ser "el momento" del framework y pasa a ser un fondo genérico reciclado). Decisión: **docs se queda plano, a propósito**.

El punto 3.5 original ("docs no comparte ADN visual con el demo") se reformula: no es un defecto a corregir con más escenografía, es una jerarquía intencional. El hero es el único lugar donde vive la escena completa — eso es lo que la hace memorable. Docs como referencia técnica seria, sin cielo/luna/montañas, refuerza el contraste "esto es el show, esto es el manual".

**Costo**: nulo — no se toca nada.
**Impacto**: resuelve el punto 3.5 sin gastar presupuesto de diseño ni de render, y protege el valor del hero en vez de diluirlo.

### Recomendación 3 — Syntax highlighting sin librería

En vez de sumar una dependencia (Prism, Shiki, highlight.js — rompería "zero dependencies" y suma KB de JS/CSS), usar un preprocesado en build-time: `scripts/build-css.js` ya concatena; se puede pre-tokenizar los bloques de código conocidos (son estáticos, viven en el HTML de docs/demo) a `<span>` con clases `.vitra-tok-*` mapeadas a 3-4 colores en CSS. Cero runtime JS, cero dependencia externa, el highlighting queda "horneado" en el HTML.

**Costo**: bajo — trabajo de build-time una sola vez, no repetible en runtime, no agrega peso al framework en sí (vive en el HTML de la doc/demo, no en `dist/vitra.css`).
**Impacto**: medio — mejora percepción de madurez (punto 3.6) sin tocar el peso del framework distribuido.

### Recomendación 4 (opcional, mayor esfuerzo) — Diferenciar paleta de `dark`/`ocean`

Mover uno de los dos a una familia de color distinta (ámbar, violeta) en vez de variación de hue sobre el mismo verde-azul. Como los tokens ya están centralizados en `00-themes.css`, es cambio de *valores* de variables existentes, no de arquitectura ni de bundle size — impacto en peso final: nulo (incluso podría reducir si se eliminan tokens duplicados entre temas casi idénticos).

**Costo**: nulo en runtime/bundle; costo real es de diseño (elegir paleta) y QA visual (memoria `scenery-mountain-caution`: usuario es protector de las siluetas — requiere aprobación visual antes de tocar nada relacionado).
**Impacto**: medio — resuelve punto 3.4.

### Explícitamente descartado por costo/beneficio

- **Agregar más capas de scenery/parallax/orbs por sección** — cada capa nueva es blur + gradiente + potencialmente animación; el ahorro de motionGuard es pausar, no eliminar, así que "más secciones con scenery" = más trabajo de compositor mientras el usuario scrollea, aunque no se note en un click aislado. Bueno para 1-2 puntos de anclaje (hero, quizá footer), malo como patrón repetido.
- **Rediseñar Design Tokens section con más elementos visuales** (punto 3.3) — se puede resolver con mejor *layout* (grid más grande, swatches más grandes, mejor espaciado) sin agregar elementos nuevos ni JS. Es un problema de CSS existente mal aprovechado, no de faltante.

---

## 7. Screenshots de referencia

Capturados en sesión de auditoría, no versionados en el repo (viven en scratchpad de la sesión): hero en 7 temas, scroll completo del demo (6 tramos), docs page, mobile hero (390px).
