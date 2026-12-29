/**
 * AulaViva — Crisp Vector SVG QR Code Generator
 * Uses vendored qrcode-generator (window.qrcode) for zero external API dependency.
 */

export function renderQrSvg(text, margin = 2) {
  if (typeof window.qrcode !== 'function') {
    return `<div style="padding:16px;color:#DC2626;font-size:13px;">Librería QR no disponible</div>`;
  }
  const qr = window.qrcode(0, 'M');
  qr.addData(text);
  qr.make();

  const count = qr.getModuleCount();
  const size = count + margin * 2;
  let path = '';

  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) {
        const x = c + margin;
        const y = r + margin;
        path += `M${x},${y}h1v1h-1z`;
      }
    }
  }

  return `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="Código QR para ingresar al examen">
      <rect width="${size}" height="${size}" fill="#FFFFFF"/>
      <path d="${path}" fill="#141923"/>
    </svg>
  `;
}
