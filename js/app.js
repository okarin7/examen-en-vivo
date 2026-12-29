/**
 * AulaViva — Application Entrypoint & View Router
 */

import { escapeHtml, loadExams } from './data.js';
import { renderTeacherStudio } from './editor.js';
import { startHostSession } from './host.js';
import { formatPin } from './realtime.js';
import { startStudentFlow } from './student.js';

const viewRoot = document.getElementById('view-root');
const topbar = document.getElementById('topbar');
const topbarActions = document.getElementById('topbar-actions');
const brandHomeLink = document.getElementById('brand-home-link');
const toastContainer = document.getElementById('toast-container');
const modalRoot = document.getElementById('modal-root');

let exams = loadExams();
let activeController = null;

function notify(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type === 'error' ? 'error' : type === 'success' ? 'success' : ''}`;
  el.textContent = message;
  toastContainer.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 3600);
}

function openModal(innerHtml) {
  modalRoot.innerHTML = `<div class="modal-box" role="dialog" aria-modal="true">${innerHtml}</div>`;
  modalRoot.hidden = false;
  modalRoot.querySelector('#modal-close-btn')?.addEventListener('click', closeModal);
}

function closeModal() {
  modalRoot.hidden = true;
  modalRoot.innerHTML = '';
}

modalRoot.addEventListener('click', (e) => {
  if (e.target === modalRoot) closeModal();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !modalRoot.hidden) closeModal();
});

function unmountCurrent() {
  closeModal();
  if (activeController && typeof activeController.destroy === 'function') {
    activeController.destroy();
  }
  activeController = null;
}

function setUrlQuery(params) {
  const url = new URL(window.location.href);
  url.search = params ? new URLSearchParams(params).toString() : '';
  window.history.replaceState({}, '', url.toString());
}

function showHome() {
  unmountCurrent();
  setUrlQuery(null);
  topbar.hidden = false;
  topbarActions.innerHTML = `
    <button id="nav-student-btn" class="btn btn-secondary btn-sm">Ingresar con PIN</button>
    <button id="nav-teacher-btn" class="btn btn-primary btn-sm">Panel Docente</button>
  `;

  topbarActions.querySelector('#nav-student-btn')?.addEventListener('click', () => showStudent(''));
  topbarActions.querySelector('#nav-teacher-btn')?.addEventListener('click', () => showTeacherStudio());

  viewRoot.innerHTML = `
    <section class="home-hero">
      <div class="hero-header">
        <h1 class="hero-title">Exámenes en vivo desde tu pantalla al celular de cada estudiante</h1>
        <p class="hero-subtitle">
          Proyecta un código QR en clase, tus estudiantes escanean, escriben su nombre completo sin registrarse y responden en tiempo real estilo Kahoot.
        </p>
      </div>

      <div class="role-grid">
        <!-- Student Role Card -->
        <article class="role-card">
          <div>
            <div class="role-icon student" aria-hidden="true">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <rect x="5" y="2" width="14" height="20" rx="2"/>
                <line x1="12" y1="18" x2="12.01" y2="18"/>
              </svg>
            </div>
            <h2>Soy Estudiante</h2>
            <p>¿Tienes el PIN en la pantalla del docente? Escríbelo aquí o escanea directamente el código QR con tu celular.</p>
          </div>

          <form id="home-pin-form" class="quick-join-form">
            <div class="quick-join-row">
              <input
                id="home-pin-input"
                class="input"
                type="tel"
                inputmode="numeric"
                maxlength="7"
                placeholder="PIN: 000 000"
                aria-label="PIN de sala de 6 dígitos"
              >
              <button type="submit" class="btn btn-primary btn-lg">Entrar</button>
            </div>
          </form>
        </article>

        <!-- Teacher Role Card -->
        <article class="role-card role-card-teacher">
          <div>
            <div class="role-icon teacher" aria-hidden="true">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <rect x="2" y="3" width="20" height="14" rx="2"/>
                <line x1="8" y1="21" x2="16" y2="21"/>
                <line x1="12" y1="17" x2="12" y2="21"/>
              </svg>
            </div>
            <h2>Soy Docente</h2>
            <p>Crea o importa tus exámenes, proyecta el código QR en tiempo real, sigue el ranking en vivo y descarga las notas en Excel/CSV.</p>
          </div>

          <div style="display:flex;gap:10px;flex-wrap:wrap;">
            <button id="home-open-teacher" class="btn btn-primary btn-lg" style="flex:1;">
              Abrir Panel Docente →
            </button>
          </div>
        </article>
      </div>

      <div class="feature-strip">
        <div class="feature-item">
          <span class="feature-num">1</span>
          <div>
            <h3>Escaneo QR sin registro</h3>
            <p>Cada alumno solo ingresa su nombre completo desde el navegador de su celular.</p>
          </div>
        </div>
        <div class="feature-item">
          <span class="feature-num">2</span>
          <div>
            <h3>Sincronizado en tiempo real</h3>
            <p>Temporizador en pantalla, conteo de respuestas en vivo, gráficos y podio final.</p>
          </div>
        </div>
        <div class="feature-item">
          <span class="feature-num">3</span>
          <div>
            <h3>Notas listas para Excel</h3>
            <p>Exporta un reporte CSV con puntaje, porcentaje, nota (0–20) y detalle por pregunta.</p>
          </div>
        </div>
      </div>
    </section>
  `;

  const pinInp = viewRoot.querySelector('#home-pin-input');
  pinInp?.addEventListener('input', (e) => {
    const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
    e.target.value = formatPin(digits);
  });

  viewRoot.querySelector('#home-pin-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const digits = (pinInp?.value || '').replace(/\D/g, '');
    if (digits.length > 0 && digits.length !== 6) {
      notify('El PIN debe tener exactamente 6 dígitos.', 'error');
      pinInp?.focus();
      return;
    }
    showStudent(digits);
  });

  viewRoot.querySelector('#home-open-teacher')?.addEventListener('click', () => {
    showTeacherStudio();
  });
}

function showTeacherStudio() {
  unmountCurrent();
  setUrlQuery(null);
  topbar.hidden = false;
  topbarActions.innerHTML = `
    <button id="nav-back-home" class="btn btn-ghost btn-sm">Inicio</button>
  `;
  topbarActions.querySelector('#nav-back-home')?.addEventListener('click', showHome);

  activeController = renderTeacherStudio({
    root: viewRoot,
    exams,
    onExamsChange: (updated) => { exams = updated; },
    onStartLive: (exam) => showHostLive(exam),
    onNotify: notify
  });
}

function showHostLive(exam) {
  unmountCurrent();
  setUrlQuery(null);
  // Hide main topbar in live presenter mode for maximum projector space
  topbar.hidden = true;

  activeController = startHostSession({
    root: viewRoot,
    exam,
    onExit: () => showTeacherStudio(),
    onNotify: notify,
    onOpenModal: openModal,
    onCloseModal: closeModal
  });
}

function showStudent(initialPin = '', brokerHint = 0) {
  unmountCurrent();
  topbar.hidden = false;
  topbarActions.innerHTML = `
    <span class="meta-tag" style="font-size:0.8rem;">Modo Estudiante</span>
  `;

  activeController = startStudentFlow({
    root: viewRoot,
    initialPin,
    brokerHint,
    onExit: showHome,
    onNotify: notify
  });
}

// Brand logo click returns home safely
brandHomeLink?.addEventListener('click', (e) => {
  e.preventDefault();
  showHome();
});

// Boot: check if student arrived directly by scanning a QR code (?pin=XXXXXX)
(function init() {
  const params = new URLSearchParams(window.location.search);
  const pinParam = (params.get('pin') || '').replace(/\D/g, '').slice(0, 6);
  const brokerParam = Number(params.get('b') || 0);

  if (pinParam.length === 6) {
    showStudent(pinParam, Number.isFinite(brokerParam) ? brokerParam : 0);
  } else {
    showHome();
  }
})();
