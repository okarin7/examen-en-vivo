/**
 * AulaViva — Live Host Projector Controller
 * Manages QR Lobby, Real-Time Question Engine, Distribution Charts, Leaderboard, Podium & CSV Export.
 */

import {
  OPTION_LETTERS,
  OPTION_SHAPES_SVG,
  computeGrade,
  escapeHtml,
  exportResultsCsv,
  formatGradeClass,
  getInitials,
  pickAvatarColor
} from './data.js';
import { renderQrSvg } from './qr.js';
import { createHostTransport, formatPin, generatePin } from './realtime.js';
import { sound } from './sound.js';

export function startHostSession({ root, exam, onExit, onNotify, onOpenModal, onCloseModal }) {
  // Prepare clean snapshot of exam questions (strip empty trailing options while remapping correctIndex)
  const cleanQuestions = exam.questions.map(q => {
    const pairs = q.options
      .map((text, origIdx) => ({ text: String(text || '').trim(), origIdx }))
      .filter(p => p.text.length > 0);
    const mappedCorrect = Math.max(0, pairs.findIndex(p => p.origIdx === q.correctIndex));
    return {
      id: q.id,
      text: q.text.trim(),
      options: pairs.map(p => p.text),
      correctIndex: mappedCorrect,
      timeLimit: Number(q.timeLimit) || 20,
      points: Number(q.points) || 1000
    };
  });

  const sessionExam = {
    ...exam,
    questions: cleanQuestions
  };

  const pin = generatePin();
  let phase = 'lobby'; // lobby | ready | question | reveal | leaderboard | finished
  let currentQIdx = 0;
  let readyStep = 3;
  let questionStartedAt = 0;
  let remainingSec = 0;
  let showTextOnPhone = true;
  let speedBonus = true;
  let connectionStatus = { state: 'connecting', label: 'Conectando...', brokerIndex: 0 };

  // Map<studentId, StudentState>
  const students = new Map();
  // Map<studentId, { optionIndex, elapsedMs }> for active question
  let currentAnswers = new Map();
  // Last reveal payload for mid-phase rejoin sync
  let lastRevealPayload = null;
  let lastLeaderboardPayload = null;
  let lastFinishedPayload = null;

  let countdownInterval = null;
  let questionTimerInterval = null;
  let autoRevealTimeout = null;
  let destroyed = false;
  let transport = null;

  transport = createHostTransport(
    pin,
    handleStudentMessage,
    (status) => {
      connectionStatus = status;
      updateConnectionBadge();
      if (phase === 'lobby') {
        updateJoinUrlAndQr();
      }
    }
  );

  function getJoinUrl() {
    const base = `${window.location.origin}${window.location.pathname}`;
    const bIdx = typeof connectionStatus.brokerIndex === 'number'
      ? connectionStatus.brokerIndex
      : (transport ? transport.getBrokerIndex() : 0);
    return bIdx > 0 ? `${base}?pin=${pin}&b=${bIdx}` : `${base}?pin=${pin}`;
  }

  function getRankedStudents() {
    return Array.from(students.values()).sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.correctCount !== a.correctCount) return b.correctCount - a.correctCount;
      return a.totalResponseMs - b.totalResponseMs;
    });
  }

  function buildStudentSyncPayload(studentId) {
    const st = students.get(studentId);
    const base = {
      type: 'state_sync',
      targetId: studentId,
      phase,
      examTitle: sessionExam.title,
      totalQuestions: sessionExam.questions.length,
      gradeScale: sessionExam.gradeScale || 20,
      score: st ? st.score : 0,
      streak: st ? st.streak : 0,
      correctCount: st ? st.correctCount : 0
    };

    if (phase === 'ready') {
      return { ...base, questionIndex: currentQIdx, readyStep };
    }
    if (phase === 'question') {
      const q = sessionExam.questions[currentQIdx];
      const elapsed = Date.now() - questionStartedAt;
      const remMs = Math.max(0, q.timeLimit * 1000 - elapsed);
      return {
        ...base,
        questionIndex: currentQIdx,
        text: q.text,
        options: q.options,
        timeLimit: q.timeLimit,
        remainingMs: remMs,
        showTextOnPhone,
        alreadyAnswered: currentAnswers.has(studentId)
      };
    }
    if (phase === 'reveal' && lastRevealPayload) {
      return {
        ...base,
        questionIndex: currentQIdx,
        correctIndex: lastRevealPayload.correctIndex,
        correctText: lastRevealPayload.correctText,
        feedback: lastRevealPayload.feedbackByStudent[studentId] || null,
        totalStudents: students.size
      };
    }
    if (phase === 'leaderboard' && lastLeaderboardPayload) {
      return {
        ...base,
        questionIndex: currentQIdx,
        rank: lastLeaderboardPayload.ranksByStudent[studentId] || null,
        totalStudents: students.size
      };
    }
    if (phase === 'finished' && lastFinishedPayload) {
      return {
        ...base,
        summary: lastFinishedPayload.summaryByStudent[studentId] || null,
        totalStudents: students.size
      };
    }
    return base;
  }

  function handleStudentMessage(msg) {
    if (destroyed || !msg || !msg.type) return;

    if (msg.type === 'ping') {
      transport.send({
        type: 'pong',
        targetId: msg.studentId,
        examTitle: sessionExam.title,
        phase
      });
      return;
    }

    if (msg.type === 'join') {
      const studentId = String(msg.studentId || '').trim();
      const rawName = String(msg.name || '').trim().replace(/\s+/g, ' ').slice(0, 60);
      if (!studentId || !rawName) return;

      const existing = students.get(studentId);
      if (existing) {
        existing.name = rawName;
        existing.connected = true;
      } else {
        students.set(studentId, {
          id: studentId,
          name: rawName,
          avatarColor: msg.avatarColor || pickAvatarColor(rawName),
          score: 0,
          lastDelta: 0,
          streak: 0,
          correctCount: 0,
          answeredCount: 0,
          totalResponseMs: 0,
          answers: {},
          joinedAt: Date.now(),
          connected: true
        });
        sound.playJoin();
      }

      transport.send(buildStudentSyncPayload(studentId));

      if (phase === 'lobby') {
        renderLobbyRosterOnly();
      } else if (phase === 'question') {
        updateAnswerCounterDom();
      }
      return;
    }

    if (msg.type === 'sync_request') {
      const studentId = String(msg.studentId || '');
      if (studentId && students.has(studentId)) {
        transport.send(buildStudentSyncPayload(studentId));
      }
      return;
    }

    if (msg.type === 'answer') {
      if (phase !== 'question') return;
      const studentId = String(msg.studentId || '');
      const qIdx = Number(msg.questionIndex);
      const optionIndex = Number(msg.optionIndex);
      if (qIdx !== currentQIdx || !students.has(studentId)) return;
      if (currentAnswers.has(studentId)) {
        // Re-send ACK in case student missed it
        transport.send({ type: 'answer_ack', targetId: studentId, questionIndex: currentQIdx });
        return;
      }

      const q = sessionExam.questions[currentQIdx];
      if (optionIndex < 0 || optionIndex >= q.options.length) return;

      const elapsedMs = Math.min(
        q.timeLimit * 1000,
        Math.max(50, Date.now() - questionStartedAt)
      );
      currentAnswers.set(studentId, { optionIndex, elapsedMs });

      transport.send({
        type: 'answer_ack',
        targetId: studentId,
        questionIndex: currentQIdx
      });

      sound.playAnswerLock();
      updateAnswerCounterDom();

      // Auto-reveal once all joined students have answered!
      if (students.size > 0 && currentAnswers.size >= students.size) {
        clearTimers();
        autoRevealTimeout = setTimeout(() => {
          if (phase === 'question' && !destroyed) {
            revealQuestion();
          }
        }, 650);
      }
    }
  }

  function clearTimers() {
    if (countdownInterval) { clearInterval(countdownInterval); countdownInterval = null; }
    if (questionTimerInterval) { clearInterval(questionTimerInterval); questionTimerInterval = null; }
    if (autoRevealTimeout) { clearTimeout(autoRevealTimeout); autoRevealTimeout = null; }
  }

  function startQuestionCountdown(qIndex) {
    clearTimers();
    currentQIdx = qIndex;
    currentAnswers = new Map();
    lastRevealPayload = null;
    phase = 'ready';
    readyStep = 3;

    transport.send({
      type: 'ready',
      questionIndex: currentQIdx,
      totalQuestions: sessionExam.questions.length,
      examTitle: sessionExam.title,
      readyStep
    });

    renderReady();
    sound.playTick(false);

    countdownInterval = setInterval(() => {
      if (destroyed) return;
      readyStep--;
      if (readyStep <= 0) {
        clearTimers();
        launchQuestion(currentQIdx);
      } else {
        sound.playTick(false);
        const numEl = root.querySelector('#ready-num');
        if (numEl) {
          numEl.textContent = String(readyStep);
          numEl.style.animation = 'none';
          void numEl.offsetWidth;
          numEl.style.animation = '';
        }
      }
    }, 800);
  }

  function launchQuestion(qIndex) {
    clearTimers();
    const q = sessionExam.questions[qIndex];
    phase = 'question';
    questionStartedAt = Date.now();
    remainingSec = q.timeLimit;

    // Broadcast question WITHOUT correctIndex
    transport.send({
      type: 'question',
      questionIndex: qIndex,
      totalQuestions: sessionExam.questions.length,
      text: q.text,
      options: q.options,
      timeLimit: q.timeLimit,
      points: q.points,
      showTextOnPhone
    });

    renderQuestion();

    let lastWholeSec = q.timeLimit;
    questionTimerInterval = setInterval(() => {
      if (destroyed || phase !== 'question') return;
      const elapsedMs = Date.now() - questionStartedAt;
      const remMs = Math.max(0, q.timeLimit * 1000 - elapsedMs);
      const wholeSec = Math.ceil(remMs / 1000);
      remainingSec = wholeSec;

      updateTimerRingDom(remMs, q.timeLimit * 1000, wholeSec);

      if (wholeSec < lastWholeSec && wholeSec > 0 && wholeSec <= 5) {
        sound.playTick(true);
      }
      lastWholeSec = wholeSec;

      if (remMs <= 0) {
        clearTimers();
        revealQuestion();
      }
    }, 150);
  }

  function revealQuestion() {
    clearTimers();
    phase = 'reveal';
    const q = sessionExam.questions[currentQIdx];
    const totalMs = q.timeLimit * 1000;
    const distribution = new Array(q.options.length).fill(0);
    const feedbackByStudent = {};

    students.forEach((st) => {
      const ans = currentAnswers.get(st.id);
      if (!ans) {
        st.streak = 0;
        st.lastDelta = 0;
        st.answers[currentQIdx] = null;
        feedbackByStudent[st.id] = {
          status: 'timeout',
          correct: false,
          earned: 0,
          streak: 0,
          score: st.score
        };
        return;
      }

      distribution[ans.optionIndex] = (distribution[ans.optionIndex] || 0) + 1;
      const isCorrect = ans.optionIndex === q.correctIndex;
      st.answeredCount += 1;
      st.totalResponseMs += ans.elapsedMs;
      st.answers[currentQIdx] = {
        optionIndex: ans.optionIndex,
        correct: isCorrect,
        elapsedMs: ans.elapsedMs
      };

      if (isCorrect) {
        st.correctCount += 1;
        st.streak += 1;
        const speedFactor = speedBonus
          ? 0.5 + 0.5 * Math.max(0, (totalMs - ans.elapsedMs) / totalMs)
          : 1;
        const baseEarned = Math.round(q.points * speedFactor);
        const streakBonus = speedBonus && st.streak >= 2 ? Math.min(500, (st.streak - 1) * 100) : 0;
        const earned = baseEarned + streakBonus;
        st.score += earned;
        st.lastDelta = earned;
        feedbackByStudent[st.id] = {
          status: 'correct',
          correct: true,
          earned,
          streak: st.streak,
          score: st.score
        };
      } else {
        st.streak = 0;
        st.lastDelta = 0;
        feedbackByStudent[st.id] = {
          status: 'wrong',
          correct: false,
          earned: 0,
          streak: 0,
          score: st.score
        };
      }
    });

    // Attach live ranks to feedback
    const ranked = getRankedStudents();
    ranked.forEach((st, idx) => {
      if (feedbackByStudent[st.id]) {
        feedbackByStudent[st.id].rank = idx + 1;
      }
    });

    lastRevealPayload = {
      type: 'reveal',
      questionIndex: currentQIdx,
      correctIndex: q.correctIndex,
      correctText: q.options[q.correctIndex],
      distribution,
      feedbackByStudent,
      totalStudents: students.size
    };

    transport.send(lastRevealPayload);
    sound.playReveal();
    renderReveal(distribution);
  }

  function showLeaderboard() {
    phase = 'leaderboard';
    const ranked = getRankedStudents();
    const ranksByStudent = {};
    ranked.forEach((st, idx) => {
      ranksByStudent[st.id] = idx + 1;
    });

    lastLeaderboardPayload = {
      type: 'leaderboard',
      questionIndex: currentQIdx,
      ranksByStudent,
      totalStudents: students.size
    };

    transport.send(lastLeaderboardPayload);
    renderLeaderboard(ranked);
  }

  function showFinished() {
    clearTimers();
    phase = 'finished';
    const ranked = getRankedStudents();
    const totalQ = sessionExam.questions.length;
    const scale = sessionExam.gradeScale || 20;
    const summaryByStudent = {};

    ranked.forEach((st, idx) => {
      summaryByStudent[st.id] = {
        rank: idx + 1,
        score: st.score,
        correctCount: st.correctCount,
        totalQuestions: totalQ,
        grade: computeGrade(st.correctCount, totalQ, scale),
        gradeScale: scale,
        percent: totalQ ? Math.round((st.correctCount / totalQ) * 100) : 0
      };
    });

    lastFinishedPayload = {
      type: 'finished',
      examTitle: sessionExam.title,
      totalQuestions: totalQ,
      gradeScale: scale,
      summaryByStudent,
      totalStudents: students.size
    };

    transport.send(lastFinishedPayload);
    sound.playPodium();
    renderFinished(ranked);
    spawnConfetti();
  }

  function kickStudent(studentId) {
    if (!students.has(studentId)) return;
    students.delete(studentId);
    transport.send({ type: 'kicked', targetId: studentId });
    renderLobbyRosterOnly();
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  /* ======================= RENDERING HELPERS ======================= */

  function renderHostControlsBar() {
    const muted = sound.isMuted();
    return `
      <div class="presenter-topbar">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <span class="progress-pill">PIN: ${formatPin(pin)}</span>
          <span id="host-conn-badge" class="status-badge ${connectionStatus.state}">
            <span class="status-dot"></span>
            <span id="host-conn-label">${escapeHtml(connectionStatus.label)}</span>
          </span>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <button id="btn-host-mute" class="btn btn-secondary btn-sm" title="Activar/silenciar sonido">
            ${muted ? '🔇 Silencio' : '🔊 Sonido'}
          </button>
          <button id="btn-host-fs" class="btn btn-secondary btn-sm" title="Pantalla completa para proyector">
            Pantalla completa
          </button>
          <button id="btn-host-exit" class="btn btn-danger-ghost btn-sm">Salir de sala</button>
        </div>
      </div>
    `;
  }

  function bindHostControlsBar() {
    root.querySelector('#btn-host-mute')?.addEventListener('click', () => {
      const nowMuted = sound.toggleMute();
      const btn = root.querySelector('#btn-host-mute');
      if (btn) btn.textContent = nowMuted ? '🔇 Silencio' : '🔊 Sonido';
    });
    root.querySelector('#btn-host-fs')?.addEventListener('click', toggleFullscreen);
    root.querySelector('#btn-host-exit')?.addEventListener('click', () => {
      if (phase === 'finished' || students.size === 0 || confirm('¿Cerrar la sala en vivo actual?')) {
        cleanup();
        onExit();
      }
    });
  }

  function updateConnectionBadge() {
    const badge = root.querySelector('#host-conn-badge');
    const label = root.querySelector('#host-conn-label');
    if (badge) badge.className = `status-badge ${connectionStatus.state}`;
    if (label) label.textContent = connectionStatus.label;
  }

  function updateJoinUrlAndQr() {
    const joinUrl = getJoinUrl();
    const qrBox = root.querySelector('#host-qr-box');
    const urlText = root.querySelector('#host-join-url');
    if (qrBox) qrBox.innerHTML = renderQrSvg(joinUrl);
    if (urlText) urlText.textContent = joinUrl;
  }

  function renderLobby() {
    const joinUrl = getJoinUrl();
    root.innerHTML = `
      <div class="host-stage">
        ${renderHostControlsBar()}

        <div class="lobby-grid">
          <!-- Left: QR & PIN Panel -->
          <section class="qr-panel">
            <div>
              <div style="font-size:0.86rem;font-weight:800;color:var(--brand);text-transform:uppercase;letter-spacing:0.06em;">
                Escanea con tu celular
              </div>
              <h2 style="margin:4px 0 0;font-size:1.3rem;font-weight:800;">Únete al examen</h2>
            </div>

            <div id="host-qr-box" class="qr-frame" title="Haz clic para ampliar el código QR">
              ${renderQrSvg(joinUrl)}
            </div>

            <div class="pin-box">
              <div class="pin-label">PIN de Sala</div>
              <div class="pin-code">${formatPin(pin)}</div>
            </div>

            <div id="host-join-url" class="join-url-pill">${escapeHtml(joinUrl)}</div>

            <div style="display:flex;gap:8px;width:100%;flex-wrap:wrap;">
              <button id="btn-zoom-qr" class="btn btn-secondary btn-sm" style="flex:1;">Ampliar QR</button>
              <button id="btn-copy-link" class="btn btn-secondary btn-sm" style="flex:1;">Copiar enlace</button>
            </div>
            <button id="btn-open-test-student" class="btn btn-ghost btn-sm" style="width:100%;">
              Abrir estudiante de prueba en nueva pestaña ↗
            </button>
          </section>

          <!-- Right: Live Roster & Start Controls -->
          <section class="lobby-roster-panel">
            <div class="lobby-roster-head">
              <div class="lobby-title-block">
                <h1>${escapeHtml(sessionExam.title)}</h1>
                <p>${sessionExam.questions.length} preguntas · Solo deben ingresar su nombre completo</p>
              </div>
              <div id="lobby-count-pill" class="student-count-pill">
                <span id="lobby-student-count">${students.size}</span>
                <span>${students.size === 1 ? 'estudiante' : 'estudiantes'}</span>
              </div>
            </div>

            <div class="lobby-options-bar">
              <label class="toggle-label">
                <input id="opt-show-phone" type="checkbox" ${showTextOnPhone ? 'checked' : ''}>
                Mostrar pregunta y alternativas en el celular
              </label>
              <label class="toggle-label">
                <input id="opt-speed-bonus" type="checkbox" ${speedBonus ? 'checked' : ''}>
                Puntaje extra por rapidez (estilo Kahoot)
              </label>
            </div>

            <div id="lobby-roster-grid" class="roster-grid"></div>

            <div style="display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;padding-top:16px;border-top:1px solid var(--border-hairline);">
              <span style="font-size:0.88rem;color:var(--ink-secondary);">
                Cuando todos aparezcan en pantalla, inicia el examen.
              </span>
              <button id="btn-start-exam" class="btn btn-success btn-xl">
                Iniciar Examen (${sessionExam.questions.length} preguntas) →
              </button>
            </div>
          </section>
        </div>
      </div>
    `;

    bindHostControlsBar();
    renderLobbyRosterOnly();

    const openQrModal = () => {
      const currentUrl = getJoinUrl();
      onOpenModal(`
        <h2 style="margin:0 0 6px;font-size:1.5rem;font-weight:800;">Escanea para ingresar</h2>
        <p style="margin:0;color:var(--ink-secondary);">PIN de sala: <strong style="font-family:var(--font-mono);color:var(--ink-primary);font-size:1.2rem;">${formatPin(pin)}</strong></p>
        <div class="modal-qr-big">${renderQrSvg(currentUrl)}</div>
        <button id="modal-close-btn" class="btn btn-primary">Cerrar</button>
      `);
    };

    root.querySelector('#host-qr-box')?.addEventListener('click', openQrModal);
    root.querySelector('#btn-zoom-qr')?.addEventListener('click', openQrModal);

    root.querySelector('#btn-copy-link')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(getJoinUrl());
        onNotify('Enlace copiado al portapapeles.', 'success');
      } catch {
        onNotify('Copia el enlace mostrado debajo del QR.');
      }
    });

    root.querySelector('#btn-open-test-student')?.addEventListener('click', () => {
      window.open(getJoinUrl(), '_blank', 'noopener');
    });

    root.querySelector('#opt-show-phone')?.addEventListener('change', (e) => {
      showTextOnPhone = e.target.checked;
    });

    root.querySelector('#opt-speed-bonus')?.addEventListener('change', (e) => {
      speedBonus = e.target.checked;
    });

    root.querySelector('#btn-start-exam')?.addEventListener('click', () => {
      onCloseModal();
      if (students.size === 0) {
        onNotify('Iniciando examen sin estudiantes aún (pueden unirse en vivo con el QR).');
      }
      startQuestionCountdown(0);
    });
  }

  function renderLobbyRosterOnly() {
    const grid = root.querySelector('#lobby-roster-grid');
    const pill = root.querySelector('#lobby-count-pill');
    if (pill) {
      pill.innerHTML = `<span id="lobby-student-count">${students.size}</span><span>${students.size === 1 ? 'estudiante' : 'estudiantes'}</span>`;
    }
    if (!grid) return;

    if (students.size === 0) {
      grid.innerHTML = `
        <div class="roster-empty">
          <div style="font-size:2rem;">📱</div>
          <strong style="color:var(--ink-primary);font-size:1.05rem;">Esperando a tus estudiantes...</strong>
          <p style="margin:0;max-width:400px;font-size:0.92rem;">
            Pídeles que escaneen el código QR con la cámara de su celular e ingresen su nombre completo.
          </p>
        </div>
      `;
      return;
    }

    const list = Array.from(students.values());
    grid.innerHTML = list.map(st => `
      <div class="student-chip" data-sid="${escapeHtml(st.id)}">
        <span class="student-avatar" style="background:${escapeHtml(st.avatarColor)}">${escapeHtml(getInitials(st.name))}</span>
        <span>${escapeHtml(st.name)}</span>
        <button class="student-kick" data-kick="${escapeHtml(st.id)}" title="Retirar estudiante" aria-label="Retirar a ${escapeHtml(st.name)}">×</button>
      </div>
    `).join('');

    grid.querySelectorAll('[data-kick]').forEach(btn => {
      btn.addEventListener('click', () => kickStudent(btn.dataset.kick));
    });
  }

  function renderReady() {
    root.innerHTML = `
      <div class="host-stage">
        ${renderHostControlsBar()}
        <div class="countdown-stage">
          <div class="progress-pill">Pregunta ${currentQIdx + 1} de ${sessionExam.questions.length}</div>
          <h1 style="margin:0;font-size:clamp(1.6rem,3vw,2.4rem);font-weight:800;">¡Prepárense!</h1>
          <div id="ready-num" class="countdown-big-num">${readyStep}</div>
          <p style="margin:0;color:var(--ink-secondary);font-size:1.05rem;">Mira la pantalla y responde desde tu celular</p>
        </div>
      </div>
    `;
    bindHostControlsBar();
  }

  function renderQuestion() {
    const q = sessionExam.questions[currentQIdx];
    const radius = 38;
    const circumference = 2 * Math.PI * radius;

    root.innerHTML = `
      <div class="host-stage">
        ${renderHostControlsBar()}

        <div class="question-hero-card">
          <div class="presenter-hud">
            <div class="progress-pill">Pregunta ${currentQIdx + 1} de ${sessionExam.questions.length}</div>

            <div id="timer-ring-wrap" class="timer-ring-wrap">
              <svg width="92" height="92" viewBox="0 0 92 92">
                <circle class="timer-ring-bg" cx="46" cy="46" r="${radius}"></circle>
                <circle id="timer-ring-fg" class="timer-ring-fg" cx="46" cy="46" r="${radius}"
                  stroke-dasharray="${circumference}" stroke-dashoffset="0"></circle>
              </svg>
              <span id="timer-number" class="timer-number">${q.timeLimit}</span>
            </div>

            <div style="display:flex;align-items:center;gap:12px;">
              <div class="answer-counter-box">
                <div>
                  <div id="answer-counter-num" class="answer-counter-num">${currentAnswers.size} / ${students.size}</div>
                  <div class="answer-counter-label">Respuestas</div>
                </div>
              </div>
              <button id="btn-end-question" class="btn btn-secondary">Mostrar respuesta</button>
            </div>
          </div>

          <h1 class="question-text-lg">${escapeHtml(q.text)}</h1>
        </div>

        <div class="presenter-options-grid">
          ${q.options.map((optText, oi) => `
            <div class="presenter-option-card opt-${oi}">
              <span class="shape-badge">${OPTION_SHAPES_SVG[oi]}</span>
              <span class="presenter-option-text">${escapeHtml(optText)}</span>
            </div>
          `).join('')}
        </div>
      </div>
    `;

    bindHostControlsBar();
    root.querySelector('#btn-end-question')?.addEventListener('click', () => {
      revealQuestion();
    });
  }

  function updateTimerRingDom(remMs, totalMs, wholeSec) {
    const wrap = root.querySelector('#timer-ring-wrap');
    const fg = root.querySelector('#timer-ring-fg');
    const num = root.querySelector('#timer-number');
    if (!wrap || !fg || !num) return;

    const radius = 38;
    const circumference = 2 * Math.PI * radius;
    const ratio = Math.max(0, Math.min(1, remMs / totalMs));
    fg.style.strokeDashoffset = String(circumference * (1 - ratio));
    num.textContent = String(wholeSec);

    wrap.classList.remove('warning', 'urgent');
    if (wholeSec <= 5) {
      wrap.classList.add('urgent');
    } else if (ratio <= 0.4) {
      wrap.classList.add('warning');
    }
  }

  function updateAnswerCounterDom() {
    const el = root.querySelector('#answer-counter-num');
    if (el) el.textContent = `${currentAnswers.size} / ${students.size}`;
  }

  function renderReveal(distribution) {
    const q = sessionExam.questions[currentQIdx];
    const maxCount = Math.max(1, ...distribution);
    const totalAnswered = distribution.reduce((a, b) => a + b, 0);
    const correctCount = distribution[q.correctIndex] || 0;
    const accuracyPct = totalAnswered > 0 ? Math.round((correctCount / totalAnswered) * 100) : 0;
    const isLast = currentQIdx >= sessionExam.questions.length - 1;

    root.innerHTML = `
      <div class="host-stage">
        ${renderHostControlsBar()}

        <div class="question-hero-card">
          <div style="width:100%;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <span class="progress-pill">Resultados · Pregunta ${currentQIdx + 1} de ${sessionExam.questions.length}</span>
            <span class="meta-tag" style="font-size:0.9rem;padding:6px 14px;">
              Aciertos: ${correctCount} de ${totalAnswered} (${accuracyPct}%)
            </span>
            <button id="btn-after-reveal" class="btn btn-primary btn-lg">
              ${isLast ? 'Ver Podio Final →' : 'Ver Ranking en Vivo →'}
            </button>
          </div>

          <h1 class="question-text-lg" style="font-size:clamp(1.3rem,2.4vw,1.95rem);">${escapeHtml(q.text)}</h1>

          <div class="distribution-chart" aria-label="Distribución de respuestas">
            ${q.options.map((_, oi) => {
              const count = distribution[oi] || 0;
              const isCorrect = oi === q.correctIndex;
              const heightPct = count > 0 ? Math.max(16, Math.round((count / maxCount) * 100)) : 8;
              return `
                <div class="dist-col">
                  <div class="dist-count" style="color:${isCorrect ? 'var(--success-ink)' : 'var(--ink-secondary)'}">
                    ${isCorrect ? '✓ ' : ''}${count}
                  </div>
                  <div class="dist-bar opt-bg-${oi} ${isCorrect ? '' : 'dimmed'}" style="height:${heightPct}%;"></div>
                  <span class="dist-label opt-bg-${oi}">${OPTION_SHAPES_SVG[oi]}</span>
                </div>
              `;
            }).join('')}
          </div>
        </div>

        <div class="presenter-options-grid">
          ${q.options.map((optText, oi) => {
            const isCorrect = oi === q.correctIndex;
            return `
              <div class="presenter-option-card opt-${oi} ${isCorrect ? 'revealed-correct' : 'dimmed'}">
                <span class="shape-badge">${OPTION_SHAPES_SVG[oi]}</span>
                <span class="presenter-option-text">${escapeHtml(optText)}</span>
                ${isCorrect ? `<span class="correct-check-pill">✓ Correcta</span>` : ''}
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

    bindHostControlsBar();
    root.querySelector('#btn-after-reveal')?.addEventListener('click', () => {
      if (isLast) {
        showFinished();
      } else {
        showLeaderboard();
      }
    });
  }

  function renderLeaderboard(ranked) {
    const top = ranked.slice(0, 8);
    root.innerHTML = `
      <div class="host-stage">
        ${renderHostControlsBar()}

        <div style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;max-width:820px;width:100%;margin:0 auto;">
          <div>
            <div class="progress-pill" style="display:inline-block;margin-bottom:8px;">
              Tras pregunta ${currentQIdx + 1} de ${sessionExam.questions.length}
            </div>
            <h1 style="margin:0;font-size:clamp(1.7rem,3vw,2.3rem);font-weight:800;">Ranking en Vivo</h1>
          </div>
          <button id="btn-next-question" class="btn btn-primary btn-xl">
            Siguiente Pregunta →
          </button>
        </div>

        <div class="leaderboard-list">
          ${top.length === 0 ? `
            <div class="card" style="text-align:center;color:var(--ink-secondary);">
              Aún no hay puntajes registrados.
            </div>
          ` : top.map((st, idx) => `
            <div class="lb-row rank-${idx + 1}" style="animation-delay:${idx * 55}ms;">
              <span class="lb-rank">${idx + 1}</span>
              <span class="student-avatar" style="background:${escapeHtml(st.avatarColor)}">${escapeHtml(getInitials(st.name))}</span>
              <span class="lb-name">${escapeHtml(st.name)}</span>
              ${st.streak >= 2 ? `<span class="lb-streak">🔥 ${st.streak}</span>` : ''}
              ${st.lastDelta > 0 ? `<span class="lb-delta">+${st.lastDelta}</span>` : ''}
              <span class="lb-score">${st.score.toLocaleString('es-PE')}</span>
            </div>
          `).join('')}
        </div>
      </div>
    `;

    bindHostControlsBar();
    root.querySelector('#btn-next-question')?.addEventListener('click', () => {
      startQuestionCountdown(currentQIdx + 1);
    });
  }

  function renderFinished(ranked) {
    const totalQ = sessionExam.questions.length;
    const scale = sessionExam.gradeScale || 20;
    const top1 = ranked[0];
    const top2 = ranked[1];
    const top3 = ranked[2];

    const avgCorrect = ranked.length > 0
      ? (ranked.reduce((sum, s) => sum + s.correctCount, 0) / ranked.length)
      : 0;
    const classAvgPct = totalQ > 0 ? Math.round((avgCorrect / totalQ) * 100) : 0;

    root.innerHTML = `
      <div class="host-stage">
        ${renderHostControlsBar()}

        <div style="text-align:center;max-width:780px;margin:0 auto;">
          <div class="progress-pill" style="display:inline-block;margin-bottom:8px;">Examen finalizado</div>
          <h1 style="margin:0 0 6px;font-size:clamp(1.8rem,3.4vw,2.6rem);font-weight:800;">Podio Final · ${escapeHtml(sessionExam.title)}</h1>
          <p style="margin:0;color:var(--ink-secondary);">
            ${ranked.length} ${ranked.length === 1 ? 'participante' : 'participantes'} · Promedio de aciertos del aula: <strong>${classAvgPct}%</strong>
          </p>
        </div>

        ${ranked.length > 0 ? `
          <div class="podium-wrap">
            ${top2 ? `
              <div class="podium-slot podium-2" style="animation-delay:140ms;">
                <div class="podium-name">${escapeHtml(top2.name)}</div>
                <div class="podium-pts">${top2.score.toLocaleString('es-PE')} pts · ${top2.correctCount}/${totalQ}</div>
                <div class="podium-pedestal">2°</div>
              </div>
            ` : ''}
            ${top1 ? `
              <div class="podium-slot podium-1" style="animation-delay:280ms;">
                <div style="font-size:1.8rem;margin-bottom:4px;">🏆</div>
                <div class="podium-name">${escapeHtml(top1.name)}</div>
                <div class="podium-pts">${top1.score.toLocaleString('es-PE')} pts · ${top1.correctCount}/${totalQ}</div>
                <div class="podium-pedestal">1°</div>
              </div>
            ` : ''}
            ${top3 ? `
              <div class="podium-slot podium-3" style="animation-delay:60ms;">
                <div class="podium-name">${escapeHtml(top3.name)}</div>
                <div class="podium-pts">${top3.score.toLocaleString('es-PE')} pts · ${top3.correctCount}/${totalQ}</div>
                <div class="podium-pedestal">3°</div>
              </div>
            ` : ''}
          </div>
        ` : ''}

        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <h2 style="margin:0;font-size:1.3rem;font-weight:800;">Calificaciones y Resultados</h2>
          <div style="display:flex;gap:10px;flex-wrap:wrap;">
            <button id="btn-export-csv" class="btn btn-success" ${ranked.length === 0 ? 'disabled' : ''}>
              Descargar Excel / CSV
            </button>
            <button id="btn-finish-back" class="btn btn-secondary">
              Volver al Panel Docente
            </button>
          </div>
        </div>

        <div class="results-table-wrap">
          <table class="results-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Nombre Completo</th>
                <th>Correctas</th>
                <th>Porcentaje</th>
                <th>Nota (0–${scale})</th>
                <th>Puntaje</th>
                <th>Tiempo prom.</th>
              </tr>
            </thead>
            <tbody>
              ${ranked.length === 0 ? `
                <tr><td colspan="7" style="text-align:center;color:var(--ink-muted);padding:32px;">No participaron estudiantes en esta sesión.</td></tr>
              ` : ranked.map((st, idx) => {
                const pct = totalQ ? Math.round((st.correctCount / totalQ) * 100) : 0;
                const grade = computeGrade(st.correctCount, totalQ, scale);
                const gClass = formatGradeClass(st.correctCount, totalQ);
                const avgSec = st.answeredCount > 0 ? (st.totalResponseMs / st.answeredCount / 1000).toFixed(1) + 's' : '—';
                return `
                  <tr>
                    <td style="font-family:var(--font-mono);font-weight:800;">${idx + 1}</td>
                    <td style="font-weight:700;">${escapeHtml(st.name)}</td>
                    <td style="font-family:var(--font-mono);">${st.correctCount} / ${totalQ}</td>
                    <td style="font-family:var(--font-mono);">${pct}%</td>
                    <td><span class="grade-pill ${gClass}">${grade}</span></td>
                    <td style="font-family:var(--font-mono);font-weight:700;">${st.score.toLocaleString('es-PE')}</td>
                    <td style="font-family:var(--font-mono);color:var(--ink-secondary);">${avgSec}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    bindHostControlsBar();
    root.querySelector('#btn-export-csv')?.addEventListener('click', () => {
      exportResultsCsv(sessionExam, ranked);
      onNotify('Archivo CSV descargado (compatible con Excel).', 'success');
    });
    root.querySelector('#btn-finish-back')?.addEventListener('click', () => {
      cleanup();
      onExit();
    });
  }

  function spawnConfetti() {
    const layer = document.createElement('div');
    layer.className = 'confetti-layer';
    const colors = ['#D92D20', '#1D4ED8', '#F59E0B', '#059669', '#0EA5E9'];
    for (let i = 0; i < 42; i++) {
      const piece = document.createElement('div');
      piece.className = 'confetti-piece';
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.background = colors[i % colors.length];
      piece.style.animationDelay = `${Math.random() * 0.9}s`;
      piece.style.animationDuration = `${2.2 + Math.random() * 1.4}s`;
      layer.appendChild(piece);
    }
    document.body.appendChild(layer);
    setTimeout(() => layer.remove(), 4200);
  }

  function cleanup() {
    if (destroyed) return;
    destroyed = true;
    clearTimers();
    transport.close();
  }

  // Initial render
  renderLobby();

  return {
    destroy: cleanup
  };
}
