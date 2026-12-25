# Pozos — PWA de Superposición Fotográfica y Marcado de Pozos

Aplicación Web Progresiva (**PWA**) offline-first diseñada para subir fotografías (aéreas, de dron, planos, mapas históricos o fotos del terreno), **identificar zonas similares automáticamente**, **proponer una superposición calculando rotación, escala y desplazamiento**, y **marcar puntos identificados como pozos** sobre la composición unificada.

Funciona en **macOS**, **Windows**, **Linux**, **iPhone/iPad** y **Android**, sin depender de servidores externos: todo el procesamiento de visión por computador y el almacenamiento de fotos ocurren en tu navegador.

## Características principales

- **Subida múltiple y gestión de capas**: Arrastra y suelta fotos o selecciónalas desde disco. Controla visibilidad, bloqueo, orden, opacidad y modos de fusión (`Normal`, `Diferencia`, `Multiplicar`, `Trama`, `Superponer`).
- **Identificación y superposición automática (Visión por Computador en el navegador)**:
  - Motor multiescala en Web Worker (pirámide Gaussiana + esquinas Shi-Tomasi + descriptores SIFT-lite invariantes a rotación e iluminación + **RANSAC** + refinamiento **Procrustes** + verificación NCC en gradiente).
  - Calcula automáticamente la **rotación (0°–360°)**, **escala** y **posición** de cada foto respecto a la foto base.
  - Muestra una **propuesta interactiva** con las zonas coincidentes resaltadas, nivel de confianza, botón de **modo Diferencia** para verificar el encaje píxel a píxel y cambio entre hipótesis alternativas antes de aceptar.
  - Extrae huellas visuales (`dHash`), histograma y metadatos **EXIF** (fecha, cámara y coordenadas GPS si existen).
- **Alineación manual asistida y ajuste fino**:
  - **Puntos guía (2+ pares)**: marca 2 o más puntos reconocibles en la foto base y su equivalente en la foto superpuesta para encajar planos antiguos o fotos de distinta época donde los píxeles no coinciden directamente.
  - **Cortina deslizable (Split Compare)** para comparar el antes y el después arrastrando el divisor.
  - Manipulación directa en el lienzo: arrastrar, rotar (mantén `Shift` para ajustar cada 15°) y escalar desde las esquinas.
- **Marcado y gestión de Pozos**:
  - Marca puntos anclados al sistema de coordenadas unificado de todas las fotos superpuestas.
  - Ficha por pozo: código (`P-01`, `P-02`...), nombre, estado (`Confirmado`, `En uso / Activo`, `Indicio / Posible`, `Seco / Tapado`), profundidad, diámetro y notas.
  - Búsqueda, filtrado y centrado rápido de la cámara en cualquier pozo.
- **Persistencia local y exportación portable**:
  - Guardado automático en **IndexedDB** (soporta fotos grandes sin perder el trabajo al recargar o sin internet).
  - Exporta la **imagen compuesta (.PNG)** con los pozos dibujados, listado de pozos en **.CSV** o **.GeoJSON**, y el proyecto completo en **.pozos.json** para abrirlo en otro ordenador (por ejemplo, pasar de Windows a Mac).

---

## Cómo ejecutarlo en macOS

### Opción 1: Terminal en Mac (recomendada)

1. Instala Node.js (si no lo tienes):
   ```bash
   brew install node
   ```
   *(o descárgalo desde [nodejs.org](https://nodejs.org/))*
2. Clona el repositorio y arranca la aplicación:
   ```bash
   git clone https://github.com/GAsinPrieto/pozos.git
   cd pozos
   npm install
   npm run dev
   ```
3. Abre `http://localhost:5173` en **Safari** o **Chrome**.

### Opción 2: Doble clic en macOS (`start-mac.command`)

Tras clonar el repo en tu Mac, da permisos de ejecución una sola vez:

```bash
chmod +x start-mac.command
```

Después podrás hacer doble clic en `start-mac.command` desde el Finder para instalar dependencias (la primera vez), arrancar la app y abrirla automáticamente en el navegador.

### Instalar como app nativa (PWA) en Mac o iPhone/iPad

- **En macOS Safari (Sonoma o superior)**: abre la app (en GitHub Pages o en `npm run preview`) → menú **Archivo → Añadir al Dock**.
- **En macOS Chrome / Edge / Brave**: haz clic en el botón **Instalar app** en la barra superior de la aplicación o en el icono de instalación de la barra de direcciones.
- **En iPhone / iPad (Safari)**: botón **Compartir → Añadir a pantalla de inicio**.

---

## Cómo ejecutarlo en Windows

```powershell
git clone https://github.com/GAsinPrieto/pozos.git
cd pozos
npm install
npm run dev
```

## Scripts disponibles

- `npm run dev`: arranca el servidor de desarrollo accesible también desde móvil en la misma red local (`--host`).
- `npm run build`: compila TypeScript y genera el paquete PWA listo para producción en `dist/`.
- `npm run preview`: previsualiza la build PWA de producción con Service Worker activo.
- `npm test`: ejecuta los tests unitarios del motor de visión por computador (Vitest).

## Despliegue automático en GitHub Pages

El repositorio incluye `.github/workflows/deploy.yml`. Al activar **Settings → Pages → Source: GitHub Actions** en GitHub, cada push a `main` compilará y publicará automáticamente la PWA lista para instalar desde cualquier Mac, PC o móvil.
