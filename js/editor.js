/**
 * AulaViva — Teacher Studio (Exam Library & Interactive Question Editor)
 */

import {
  OPTION_LETTERS,
  OPTION_SHAPES_SVG,
  createBlankExam,
  createBlankQuestion,
  escapeHtml,
  exportExamJson,
  normalizeExam,
  saveExams,
  uid,
  validateExamForLaunch
} from './data.js';

export function renderTeacherStudio({ root, exams, onExamsChange, onStartLive, onNotify }) {
  let editingExamId = null;
  let activeQuestionIdx = 0;

  function getExam(id) {
    return exams.find(e => e.id === id) || null;
  }

  function persist() {
    saveExams(exams);
    onExamsChange(exams);
  }

  function render() {
    if (editingExamId) {
      renderEditor();
    } else {
      renderLibrary();
    }
  }

  function renderLibrary() {
    root.innerHTML = `
      <div class="container">
        <div class="studio-header">
          <div>
            <h1>Panel Docente</h1>
            <p>Crea o edita tus exámenes y lánzalos en vivo con código QR para tus estudiantes.</p>
          </div>
          <div class="studio-actions">
            <label class="btn btn-secondary" for="import-exam-input">
              Importar JSON
              <input id="import-exam-input" type="file" accept=".json,application/json" hidden>
            </label>
            <button id="btn-new-exam" class="btn btn-primary">+ Crear Examen</button>
          </div>
        </div>

        <div class="exam-grid">
          ${exams.map(exam => {
            const totalTime = exam.questions.reduce((acc, q) => acc + (Number(q.timeLimit) || 20), 0);
            const mins = Math.max(1, Math.ceil(totalTime / 60));
            return `
              <article class="exam-card" data-exam-id="${escapeHtml(exam.id)}">
                <div>
                  <div class="exam-meta">
                    <span class="meta-tag">${escapeHtml(exam.subject || 'General')}</span>
                    <span class="meta-tag">${exam.questions.length} ${exam.questions.length === 1 ? 'pregunta' : 'preguntas'}</span>
                    <span class="meta-tag">~${mins} min · Escala 0–${exam.gradeScale || 20}</span>
                  </div>
                  <h2>${escapeHtml(exam.title)}</h2>
                  <p class="exam-card-desc">${escapeHtml(exam.description || 'Listo para proyectar en clase y responder desde el celular.')}</p>
                </div>
                <div class="exam-card-footer">
                  <button class="btn btn-primary btn-sm" data-action="launch" data-id="${escapeHtml(exam.id)}">
                    Iniciar en Vivo
                  </button>
                  <div class="exam-card-tools">
                    <button class="btn btn-ghost btn-sm" data-action="edit" data-id="${escapeHtml(exam.id)}" title="Editar examen">Editar</button>
                    <button class="btn btn-ghost btn-sm" data-action="duplicate" data-id="${escapeHtml(exam.id)}" title="Duplicar">Duplicar</button>
                    <button class="btn btn-ghost btn-sm" data-action="export" data-id="${escapeHtml(exam.id)}" title="Exportar JSON">JSON</button>
                    ${exams.length > 1 ? `<button class="btn btn-danger-ghost btn-sm" data-action="delete" data-id="${escapeHtml(exam.id)}" title="Eliminar">Eliminar</button>` : ''}
                  </div>
                </div>
              </article>
            `;
          }).join('')}
        </div>
      </div>
    `;

    root.querySelector('#btn-new-exam')?.addEventListener('click', () => {
      const fresh = createBlankExam();
      exams.unshift(fresh);
      persist();
      editingExamId = fresh.id;
      activeQuestionIdx = 0;
      render();
    });

    root.querySelector('#import-exam-input')?.addEventListener('change', async (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const imported = normalizeExam(parsed);
        imported.id = uid('exam');
        exams.unshift(imported);
        persist();
        onNotify(`Examen "${imported.title}" importado con ${imported.questions.length} preguntas.`, 'success');
        render();
      } catch (err) {
        onNotify(err.message || 'No se pudo leer el archivo JSON.', 'error');
      } finally {
        ev.target.value = '';
      }
    });

    root.querySelectorAll('[data-action]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        const action = btn.dataset.action;
        const exam = getExam(id);
        if (!exam) return;

        if (action === 'launch') {
          const err = validateExamForLaunch(exam);
          if (err) {
            onNotify(err, 'error');
            editingExamId = exam.id;
            activeQuestionIdx = 0;
            render();
            return;
          }
          onStartLive(exam);
        } else if (action === 'edit') {
          editingExamId = exam.id;
          activeQuestionIdx = 0;
          render();
        } else if (action === 'duplicate') {
          const copy = JSON.parse(JSON.stringify(exam));
          copy.id = uid('exam');
          copy.title = `${exam.title} (Copia)`;
          copy.updatedAt = Date.now();
          exams.unshift(copy);
          persist();
          onNotify('Examen duplicado.', 'success');
          render();
        } else if (action === 'export') {
          exportExamJson(exam);
          onNotify('Archivo JSON descargado.', 'success');
        } else if (action === 'delete') {
          if (confirm(`¿Eliminar el examen "${exam.title}"?`)) {
            const idx = exams.findIndex(e => e.id === id);
            if (idx !== -1) {
              exams.splice(idx, 1);
              persist();
              onNotify('Examen eliminado.');
              render();
            }
          }
        }
      });
    });
  }

  function renderEditor() {
    const exam = getExam(editingExamId);
    if (!exam) {
      editingExamId = null;
      renderLibrary();
      return;
    }

    if (activeQuestionIdx >= exam.questions.length) {
      activeQuestionIdx = Math.max(0, exam.questions.length - 1);
    }
    const q = exam.questions[activeQuestionIdx];
    // Ensure always 4 slots in editor for convenience (empty trailing ones are omitted when played)
    while (q.options.length < 4) q.options.push('');

    root.innerHTML = `
      <div class="container">
        <div class="studio-header">
          <div>
            <button id="btn-back-library" class="btn btn-ghost btn-sm" style="margin-bottom:8px;padding-left:0;">
              ← Volver a mis exámenes
            </button>
            <h1>Editor de Examen</h1>
          </div>
          <div class="studio-actions">
            <button id="btn-export-current" class="btn btn-secondary">Exportar JSON</button>
            <button id="btn-launch-current" class="btn btn-primary">Guardar e Iniciar en Vivo</button>
          </div>
        </div>

        <div class="editor-layout">
          <!-- Sidebar: Questions List -->
          <aside class="editor-sidebar">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <strong>Preguntas (${exam.questions.length})</strong>
              <button id="btn-add-question" class="btn btn-primary btn-sm">+ Pregunta</button>
            </div>
            <div class="question-nav-list">
              ${exam.questions.map((item, idx) => `
                <button class="q-nav-item ${idx === activeQuestionIdx ? 'active' : ''}" data-qidx="${idx}">
                  <span class="q-nav-num">${idx + 1}</span>
                  <span class="q-nav-text">${escapeHtml(item.text.trim() || 'Pregunta sin texto...')}</span>
                </button>
              `).join('')}
            </div>
          </aside>

          <!-- Main Editor -->
          <div class="editor-main">
            <!-- Exam Metadata Card -->
            <section class="card" style="padding:22px;">
              <div class="editor-meta-grid">
                <div class="field">
                  <label for="ed-title">Título del examen</label>
                  <input id="ed-title" class="input" type="text" value="${escapeHtml(exam.title)}" placeholder="Ej. Evaluación Parcial de Biología">
                </div>
                <div class="field">
                  <label for="ed-subject">Curso / Materia</label>
                  <input id="ed-subject" class="input" type="text" value="${escapeHtml(exam.subject || '')}" placeholder="Ej. Biología 4°">
                </div>
                <div class="field">
                  <label for="ed-scale">Escala de nota (CSV)</label>
                  <select id="ed-scale" class="select">
                    <option value="20" ${Number(exam.gradeScale || 20) === 20 ? 'selected' : ''}>0 a 20 (Vigesimal)</option>
                    <option value="10" ${Number(exam.gradeScale) === 10 ? 'selected' : ''}>0 a 10</option>
                    <option value="100" ${Number(exam.gradeScale) === 100 ? 'selected' : ''}>0 a 100 (%)</option>
                  </select>
                </div>
              </div>
              <div class="field" style="margin-top:14px;">
                <label for="ed-desc">Descripción breve (opcional)</label>
                <input id="ed-desc" class="input" type="text" value="${escapeHtml(exam.description || '')}" placeholder="Instrucciones o tema del examen">
              </div>
            </section>

            <!-- Active Question Card -->
            <section class="card">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:18px;">
                <h2 style="margin:0;font-size:1.2rem;font-weight:800;">Pregunta ${activeQuestionIdx + 1} de ${exam.questions.length}</h2>
                <div style="display:flex;gap:6px;">
                  <button id="btn-q-up" class="btn btn-secondary btn-sm" ${activeQuestionIdx === 0 ? 'disabled' : ''}>Subir</button>
                  <button id="btn-q-down" class="btn btn-secondary btn-sm" ${activeQuestionIdx === exam.questions.length - 1 ? 'disabled' : ''}>Bajar</button>
                  <button id="btn-q-delete" class="btn btn-danger-ghost btn-sm" ${exam.questions.length <= 1 ? 'disabled' : ''}>Eliminar</button>
                </div>
              </div>

              <div class="field" style="margin-bottom:18px;">
                <label for="ed-q-text">Enunciado de la pregunta</label>
                <textarea id="ed-q-text" class="textarea" placeholder="Escribe aquí la pregunta que verán tus estudiantes...">${escapeHtml(q.text)}</textarea>
              </div>

              <div class="q-settings-row" style="margin-bottom:20px;">
                <div class="field">
                  <label for="ed-q-time">Tiempo límite</label>
                  <select id="ed-q-time" class="select">
                    ${[10, 15, 20, 30, 45, 60, 90].map(sec => `
                      <option value="${sec}" ${Number(q.timeLimit) === sec ? 'selected' : ''}>${sec} segundos</option>
                    `).join('')}
                  </select>
                </div>
                <div class="field">
                  <label for="ed-q-points">Puntaje base</label>
                  <select id="ed-q-points" class="select">
                    <option value="500" ${Number(q.points) === 500 ? 'selected' : ''}>500 pts (Básico)</option>
                    <option value="1000" ${Number(q.points) === 1000 ? 'selected' : ''}>1000 pts (Estándar)</option>
                    <option value="2000" ${Number(q.points) === 2000 ? 'selected' : ''}>2000 pts (Doble)</option>
                  </select>
                </div>
              </div>

              <div>
                <label style="display:block;font-size:0.88rem;font-weight:700;color:var(--ink-secondary);margin-bottom:6px;">
                  Alternativas (marca cuál es la correcta; deja vacías C y D si deseas Verdadero/Falso)
                </label>
                <div class="options-editor-grid">
                  ${[0, 1, 2, 3].map(oi => {
                    const isCorrect = q.correctIndex === oi;
                    return `
                      <div class="option-editor-box ${isCorrect ? 'is-correct' : ''}">
                        <div class="option-editor-head">
                          <span class="option-chip opt-bg-${oi}">
                            ${OPTION_SHAPES_SVG[oi]}
                            Opción ${OPTION_LETTERS[oi]}
                          </span>
                          <button type="button" class="correct-toggle ${isCorrect ? 'checked' : ''}" data-set-correct="${oi}">
                            ${isCorrect ? '✓ Correcta' : 'Marcar correcta'}
                          </button>
                        </div>
                        <input
                          type="text"
                          class="input"
                          data-opt-input="${oi}"
                          value="${escapeHtml(q.options[oi] || '')}"
                          placeholder="${oi < 2 ? `Escribe la opción ${OPTION_LETTERS[oi]} (obligatoria)` : `Opción ${OPTION_LETTERS[oi]} (opcional)`}"
                        >
                      </div>
                    `;
                  }).join('')}
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    `;

    // Bind navigation
    root.querySelector('#btn-back-library')?.addEventListener('click', () => {
      editingExamId = null;
      persist();
      render();
    });

    root.querySelector('#btn-export-current')?.addEventListener('click', () => {
      exportExamJson(exam);
      onNotify('Examen exportado a JSON.', 'success');
    });

    root.querySelector('#btn-launch-current')?.addEventListener('click', () => {
      persist();
      const err = validateExamForLaunch(exam);
      if (err) {
        onNotify(err, 'error');
        return;
      }
      onStartLive(exam);
    });

    root.querySelector('#btn-add-question')?.addEventListener('click', () => {
      exam.questions.push(createBlankQuestion());
      activeQuestionIdx = exam.questions.length - 1;
      exam.updatedAt = Date.now();
      persist();
      render();
    });

    root.querySelectorAll('[data-qidx]').forEach(btn => {
      btn.addEventListener('click', () => {
        activeQuestionIdx = Number(btn.dataset.qidx);
        render();
      });
    });

    // Metadata inputs
    root.querySelector('#ed-title')?.addEventListener('input', (e) => {
      exam.title = e.target.value;
      exam.updatedAt = Date.now();
      persist();
    });
    root.querySelector('#ed-subject')?.addEventListener('input', (e) => {
      exam.subject = e.target.value;
      exam.updatedAt = Date.now();
      persist();
    });
    root.querySelector('#ed-desc')?.addEventListener('input', (e) => {
      exam.description = e.target.value;
      exam.updatedAt = Date.now();
      persist();
    });
    root.querySelector('#ed-scale')?.addEventListener('change', (e) => {
      exam.gradeScale = Number(e.target.value);
      exam.updatedAt = Date.now();
      persist();
    });

    // Question fields
    root.querySelector('#ed-q-text')?.addEventListener('input', (e) => {
      q.text = e.target.value;
      exam.updatedAt = Date.now();
      persist();
      const navText = root.querySelector(`.q-nav-item[data-qidx="${activeQuestionIdx}"] .q-nav-text`);
      if (navText) navText.textContent = q.text.trim() || 'Pregunta sin texto...';
    });

    root.querySelector('#ed-q-time')?.addEventListener('change', (e) => {
      q.timeLimit = Number(e.target.value);
      persist();
    });

    root.querySelector('#ed-q-points')?.addEventListener('change', (e) => {
      q.points = Number(e.target.value);
      persist();
    });

    root.querySelectorAll('[data-opt-input]').forEach(inp => {
      inp.addEventListener('input', (e) => {
        const oi = Number(inp.dataset.optInput);
        q.options[oi] = e.target.value;
        persist();
      });
    });

    root.querySelectorAll('[data-set-correct]').forEach(btn => {
      btn.addEventListener('click', () => {
        q.correctIndex = Number(btn.dataset.setCorrect);
        persist();
        render();
      });
    });

    root.querySelector('#btn-q-up')?.addEventListener('click', () => {
      if (activeQuestionIdx <= 0) return;
      const [moved] = exam.questions.splice(activeQuestionIdx, 1);
      exam.questions.splice(activeQuestionIdx - 1, 0, moved);
      activeQuestionIdx--;
      persist();
      render();
    });

    root.querySelector('#btn-q-down')?.addEventListener('click', () => {
      if (activeQuestionIdx >= exam.questions.length - 1) return;
      const [moved] = exam.questions.splice(activeQuestionIdx, 1);
      exam.questions.splice(activeQuestionIdx + 1, 0, moved);
      activeQuestionIdx++;
      persist();
      render();
    });

    root.querySelector('#btn-q-delete')?.addEventListener('click', () => {
      if (exam.questions.length <= 1) return;
      exam.questions.splice(activeQuestionIdx, 1);
      activeQuestionIdx = Math.max(0, activeQuestionIdx - 1);
      persist();
      render();
    });
  }

  render();

  return {
    destroy() {}
  };
}
