# AulaViva — Exámenes en Tiempo Real con Código QR

Aplicativo web estilo Kahoot pensado para tomar exámenes en vivo en el aula: el docente proyecta su pantalla con un **código QR**, y los estudiantes se conectan desde su celular ingresando únicamente su **nombre completo** (sin registro ni contraseñas).

Publicado como web estática 100% gratuita en **GitHub Pages**:
👉 **https://okarin7.github.io/examen-en-vivo/**

---

## Características principales

- **Ingreso instantáneo por código QR**: Al escanear el QR proyectado en pantalla, el estudiante va directo a la sala con el PIN prellenado y solo escribe su nombre completo.
- **Sincronización en tiempo real sin servidor propio**: Conecta la pantalla del docente con los celulares de los estudiantes vía WebSockets seguros (MQTT over WSS con conmutación automática entre HiveMQ y EMQX) + espejo local (`BroadcastChannel`) para pruebas en el mismo navegador.
- **Editor de exámenes completo**:
  - Crea, edita, duplica y elimina exámenes guardados automáticamente en el navegador.
  - Configura entre 2 y 4 alternativas (opción múltiple o Verdadero/Falso), tiempo límite por pregunta (10s a 90s) y puntaje base.
  - Importa y exporta exámenes en formato **JSON** para compartir o respaldar.
- **Dinámica en vivo estilo Kahoot**:
  - Sala de espera en tiempo real con lista de estudiantes conectados y botón para retirar duplicados.
  - Opción de mostrar u ocultar el enunciado en los celulares.
  - Temporizador visual con alerta de últimos 5 segundos y efectos de sonido silenciables.
  - Gráfico de barras con distribución de respuestas, ranking en vivo con rachas y podio final.
- **Calificaciones y exportación a Excel/CSV**:
  - Escala de calificación configurable (0–20 vigesimal, 0–10 o 0–100%).
  - Descarga un archivo `.csv` con codificación UTF-8 (BOM) listo para abrir en Microsoft Excel con tildes y detalle por pregunta.

## Cómo usarlo en clase

1. Abre **https://okarin7.github.io/examen-en-vivo/** en la laptop conectada al proyector.
2. Haz clic en **Panel Docente**, elige un examen de ejemplo o crea el tuyo, y presiona **Iniciar en Vivo**.
3. Proyecta el **código QR** (puedes usar **Ampliar QR** o **Pantalla completa**).
4. Tus estudiantes escanean el QR con la cámara de su celular, escriben su **nombre completo** y tocan **Unirme al Examen**.
5. Cuando todos aparezcan en la sala, haz clic en **Iniciar Examen** y controla el avance pregunta por pregunta.
6. Al finalizar el podio, presiona **Descargar Excel / CSV** para guardar las notas.

## Estructura del proyecto

```text
examen-en-vivo/
├── index.html          # Punto de entrada SPA
├── css/
│   └── styles.css      # Sistema de diseño para proyector y móvil
└── js/
    ├── app.js          # Enrutador y detección automática de ?pin=
    ├── data.js         # Exámenes de ejemplo, notas, JSON y exportación CSV
    ├── editor.js       # Biblioteca y editor interactivo de exámenes
    ├── host.js         # Controlador de sala en vivo del docente
    ├── student.js      # Interfaz móvil para el estudiante
    ├── realtime.js     # Motor en tiempo real (MQTT WSS + BroadcastChannel)
    ├── qr.js           # Generador SVG de códigos QR
    ├── sound.js        # Efectos de sonido con Web Audio API
    └── vendor/         # Librerías locales (mqtt.min.js y qrcode.js)
```
