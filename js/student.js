/**
 * AulaViva — Student Mobile Controller
 * Zero registration: scan QR -> enter Full Name -> answer in real time.
 */

import {
  OPTION_LETTERS,
  OPTION_SHAPES_SVG,
  escapeHtml,
  getInitials,
  pickAvatarColor,
  uid
} from './data.js';
import { createStudentTransport, formatPin } from './realtime.js';
import { sound } from './sound.js';

function sessionKey(pin) {
  return `aulaviva_student_${pin}`;
}

export function startStudentFlow({ root, initialPin = '', brokerHint = 0, onExit, onNotify }) {
  let pin = String(initialPin || '').replace(/\D/g, '').slice(0, 6);
  let studentId = '';
  let fullName = '';
  let avatarColor = '#1D4ED8';
  let examTitle = '';
  let totalQuestions = 0;
  let score = 0;
  let streak = 0;
  let phase = 'join'; // join | connecting | lobby | ready | question | answered | reveal | leaderboard | finished | kicked

  let currentQuestion = null;
  let selectedOption = null;
  let answerAcked = false;
  let lastReveal = null;
  let lastRank = null;
  let totalStudents = 0;
  let finalSummary = null;
  let connStatus = { state: 'connecting', label: 'Conectando...' };

  let transport = null;
  let joinTimeout = null;
  let joinRetryInterval = null;
  let answerRetryTimer = null;
  let localTimerInterval = null;
  let triedAltBroker = false;
  let destroyed = false;

  // Check if student was already in this room (auto-rejoin after accidental phone refresh)
  if (pin.length === 6) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(sessionKey(pin)) || 'null');
      if (saved && saved.studentId && saved.fullName) {
        studentId = saved.studentId;
        fullName = saved.fullName;
        avatarColor = saved.avatarColor || pickAvatarColor(fullName);
      }
    } catch {}
  }

  function saveSession() {
    if (!pin || !studentId || !fullName) return;
    try {
      sessionStorage.setItem(sessionKey(pin), JSON.stringify({
        studentId,
        fullName,
        avatarColor
      }));
    } catch {}
  }

  function clearSession() {
    if (!pin) return;
    try { sessionStorage.removeItem(sessionKey(pin)); } catch {}
  }

  function clearTimers() {
    if (joinTimeout) { clearTimeout(joinTimeout); joinTimeout = null; }
    if (joinRetryInterval) { clearInterval(joinRetryInterval); joinRetryInterval = null; }
    if (answerRetryTimer) { clearTimeout(answerRetryTimer); answerRetryTimer = null; }
    if (localTimerInterval) { clearInterval(localTimerInterval); localTimerInterval = null; }
  }

  function connectAndJoin() {
    clearTimers();
    if (transport) {
      transport.close();
      transport = null;
    }

    if (!studentId) studentId = uid('st');
    avatarColor = pickAvatarColor(fullName);
    saveSession();

    phase = 'connecting';
    triedAltBroker = false;
    render();

    const sendJoinPacket = () => {
      transport?.send({
        type: 'join',
        studentId,
        name: fullName,
        avatarColor
      });
    };

    transport = createStudentTransport(
      pin,
      brokerHint,
      handleHostMessage,
      (status) => {
        connStatus = status;
        updateConnPill();
        if (status.state === 'online') {
          if (phase === 'connecting') {
            sendJoinPacket();
          } else if (phase !== 'join' && phase !== 'kicked') {
            transport?.send({ type: 'sync_request', studentId });
          }
        }
      }
    );

    // Send immediately too (for BroadcastChannel local mirror!)
    setTimeout(sendJoinPacket, 120);

    // Retry join every 1.4s while connecting
    joinRetryInterval = setInterval(() => {
      if (phase === 'connecting' && !destroyed) {
        sendJoinPacket();
      } else {
        clearInterval(joinRetryInterval);
        joinRetryInterval = null;
      }
    }, 1400);

    // Failover check if host didn't reply on first broker
    joinTimeout = setTimeout(() => {
      if (phase !== 'connecting' || destroyed) return;
      if (!triedAltBroker) {
        triedAltBroker = true;
        transport?.switchToNextBroker();
        joinTimeout = setTimeout(() => {
          if (phase === 'connecting' && !destroyed) {
            clearTimers();
            transport?.close();
            transport = null;
            phase = 'join';
            onNotify(`No se encontró una sala activa con el PIN ${formatPin(pin)}. Verifica el código en pantalla.`, 'error');
            render();
          }
        }, 5000);
      }
    }, 4500);
  }

  function handleHostMessage(msg) {
    if (destroyed || !msg || !msg.type) return;

    // Ignore targeted messages meant for another student
    if (msg.targetId && msg.targetId !== studentId) return;

    if (msg.type === 'kicked') {
      clearTimers();
      clearSession();
      transport?.close();
      transport = null;
      phase = 'kicked';
      render();
      return;
    }

    if (msg.type === 'state_sync') {
      clearTimers();
      examTitle = msg.examTitle || examTitle;
      totalQuestions = msg.totalQuestions || totalQuestions;
      if (typeof msg.score === 'number') score = msg.score;
      if (typeof msg.streak === 'number') streak = msg.streak;
      if (typeof msg.totalStudents === 'number') totalStudents = msg.totalStudents;

      if (msg.phase === 'lobby') {
        phase = 'lobby';
        render();
      } else if (msg.phase === 'ready') {
        phase = 'ready';
        currentQuestion = { questionIndex: msg.questionIndex, totalQuestions: msg.totalQuestions };
        render();
      } else if (msg.phase === 'question') {
        currentQuestion = {
          questionIndex: msg.questionIndex,
          totalQuestions: msg.totalQuestions,
          text: msg.text,
          options: msg.options,
          timeLimit: msg.timeLimit,
          showTextOnPhone: msg.showTextOnPhone,
          endsAt: Date.now() + (msg.remainingMs ?? msg.timeLimit * 1000)
        };
        if (msg.alreadyAnswered) {
          phase = 'answered';
          answerAcked = true;
        } else {
          phase = 'question';
          selectedOption = null;
          answerAcked = false;
        }
        render();
        if (phase === 'question') startLocalCountdown();
      } else if (msg.phase === 'reveal') {
        lastReveal = {
          correctIndex: msg.correctIndex,
          correctText: msg.correctText,
          feedback: msg.feedback
        };
        phase = 'reveal';
        render();
      } else if (msg.phase === 'leaderboard') {
        lastRank = msg.rank;
        phase = 'leaderboard';
        render();
      } else if (msg.phase === 'finished') {
        finalSummary = msg.summary;
        phase = 'finished';
        render();
      }
      return;
    }

    if (phase === 'connecting' || phase === 'join') return;

    if (msg.type === 'ready') {
      stopLocalCountdown();
      examTitle = msg.examTitle || examTitle;
      totalQuestions = msg.totalQuestions || totalQuestions;
      currentQuestion = {
        questionIndex: msg.questionIndex,
        totalQuestions: msg.totalQuestions
      };
      selectedOption = null;
      answerAcked = false;
      phase = 'ready';
      render();
      return;
    }

    if (msg.type === 'question') {
      stopLocalCountdown();
      currentQuestion = {
        questionIndex: msg.questionIndex,
        totalQuestions: msg.totalQuestions,
        text: msg.text,
        options: msg.options,
        timeLimit: msg.timeLimit,
        showTextOnPhone: msg.showTextOnPhone,
        endsAt: Date.now() + msg.timeLimit * 1000
      };
      selectedOption = null;
      answerAcked = false;
      phase = 'question';
      render();
      startLocalCountdown();
      return;
    }

    if (msg.type === 'answer_ack') {
      if (currentQuestion && msg.questionIndex === currentQuestion.questionIndex) {
        answerAcked = true;
        if (answerRetryTimer) { clearTimeout(answerRetryTimer); answerRetryTimer = null; }
        const ackEl = root.querySelector('#student-ack-label');
        if (ackEl) ackEl.textContent = '✓ Respuesta recibida por el docente';
      }
      return;
    }

    if (msg.type === 'reveal') {
      stopLocalCountdown();
      if (answerRetryTimer) { clearTimeout(answerRetryTimer); answerRetryTimer = null; }
      const myFeedback = msg.feedbackByStudent?.[studentId] || {
        status: 'timeout',
        correct: false,
        earned: 0,
        streak: 0,
        score
      };
      score = myFeedback.score ?? score;
      streak = myFeedback.streak ?? 0;
      totalStudents = msg.totalStudents || totalStudents;
      lastReveal = {
        correctIndex: msg.correctIndex,
        correctText: msg.correctText,
        feedback: myFeedback
      };
      phase = 'reveal';
      if (myFeedback.correct) {
        sound.playCorrect();
      } else {
        sound.playWrong();
      }
      render();
      return;
    }

    if (msg.type === 'leaderboard') {
      stopLocalCountdown();
      lastRank = msg.ranksByStudent?.[studentId] || null;
      totalStudents = msg.totalStudents || totalStudents;
      phase = 'leaderboard';
      render();
      return;
    }

    if (msg.type === 'finished') {
      stopLocalCountdown();
      totalStudents = msg.totalStudents || totalStudents;
      finalSummary = msg.summaryByStudent?.[studentId] || {
        rank: lastRank || 1,
        score,
        correctCount: 0,
        totalQuestions: msg.totalQuestions || totalQuestions,
        grade: 0,
        gradeScale: msg.gradeScale || 20,
        percent: 0
      };
      phase = 'finished';
      sound.playPodium();
      render();
    }
  }

  function submitAnswer(optionIndex) {
    if (phase !== 'question' || !currentQuestion) return;
    selectedOption = optionIndex;
    answerAcked = false;
    phase = 'answered';
    sound.playAnswerLock();
    render();

    const sendPacket = () => {
      transport?.send({
        type: 'answer',
        studentId,
        questionIndex: currentQuestion.questionIndex,
        optionIndex
      });
    };

    sendPacket();
    // Retry once if ACK didn't arrive within 1.2s
    answerRetryTimer = setTimeout(() => {
      if (phase === 'answered' && !answerAcked && !destroyed) {
        sendPacket();
      }
    }, 1200);
  }

  function stopLocalCountdown() {
    if (localTimerInterval) {
      clearInterval(localTimerInterval);
      localTimerInterval = null;
    }
  }

  function startLocalCountdown() {
    stopLocalCountdown();
    if (!currentQuestion) return;
    const totalMs = currentQuestion.timeLimit * 1000;

    const tick = () => {
      if (destroyed || phase !== 'question' || !currentQuestion) {
        stopLocalCountdown();
        return;
      }
      const remMs = Math.max(0, currentQuestion.endsAt - Date.now());
      const ratio = Math.max(0, Math.min(1, remMs / totalMs));
      const sec = Math.ceil(remMs / 1000);

      const bar = root.querySelector('#student-timer-fill');
      const lbl = root.querySelector('#student-timer-sec');
      if (bar) {
        bar.style.width = `${ratio * 100}%`;
        bar.classList.remove('warning', 'urgent');
        if (sec <= 5) bar.classList.add('urgent');
        else if (ratio <= 0.4) bar.classList.add('warning');
      }
      if (lbl) lbl.textContent = `${sec}s`;

      if (remMs <= 0) stopLocalCountdown();
    };

    tick();
    localTimerInterval = setInterval(tick, 150);
  }

  function updateConnPill() {
    const el = root.querySelector('#student-conn-dot');
    if (el) {
      el.style.background = connStatus.state === 'online' ? 'var(--success)' : 'var(--gold)';
      el.title = connStatus.label;
    }
  }

  /* ======================= RENDERING ======================= */

  function renderStudentHeader() {
    return `
      <div class="student-topbar">
        <div class="student-id-chip">
          <span class="student-avatar" style="width:30px;height:30px;font-size:0.78rem;background:${escapeHtml(avatarColor)}">${escapeHtml(getInitials(fullName))}</span>
          <span>${escapeHtml(fullName)}</span>
          <span id="student-conn-dot" class="status-dot" style="background:${connStatus.state === 'online' ? 'var(--success)' : 'var(--gold)'};flex-shrink:0;" title="${escapeHtml(connStatus.label)}"></span>
        </div>
        <div class="student-score-chip">${score.toLocaleString('es-PE')} pts</div>
      </div>
    `;
  }

  function render() {
    if (phase === 'join') {
      const hasLockedPin = initialPin && initialPin.length === 6 && pin === initialPin;
      root.innerHTML = `
        <div class="student-shell">
          <form id="student-join-form" class="student-join-card" novalidate>
            ${hasLockedPin ? `
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
                <span class="student-pin-pill">Sala #${formatPin(pin)}</span>
                <button type="button" id="btn-change-pin" class="btn btn-ghost btn-sm">Cambiar PIN</button>
              </div>
            ` : ''}

            <div>
              <h1 style="margin:0 0 6px;font-size:1.65rem;font-weight:800;letter-spacing:-0.03em;">
                Ingresar al Examen
              </h1>
              <p style="margin:0;color:var(--ink-secondary);font-size:0.94rem;">
                Sin registro ni contraseña. Escribe tu nombre completo para entrar.
              </p>
            </div>

            ${!hasLockedPin ? `
              <div class="field">
                <label for="st-pin-input">PIN de Sala (6 dígitos)</label>
                <input
                  id="st-pin-input"
                  class="input input-pin"
                  type="tel"
                  inputmode="numeric"
                  maxlength="7"
                  autocomplete="off"
                  placeholder="000 000"
                  value="${escapeHtml(formatPin(pin))}"
                  required
                >
              </div>
            ` : ''}

            <div class="field">
              <label for="st-name-input">Nombre completo</label>
              <input
                id="st-name-input"
                class="input"
                type="text"
                maxlength="60"
                autocomplete="name"
                placeholder="Ej. María Fernanda López Quispe"
                value="${escapeHtml(fullName)}"
                required
                autofocus
              >
            </div>

            <button id="btn-student-enter" type="submit" class="btn btn-primary btn-xl" style="width:100%;">
              Unirme al Examen →
            </button>

            <button type="button" id="btn-student-home" class="btn btn-ghost btn-sm" style="align-self:center;">
              Volver al inicio
            </button>
          </form>
        </div>
      `;

      const pinInput = root.querySelector('#st-pin-input');
      if (pinInput) {
        pinInput.addEventListener('input', (e) => {
          const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
          pin = digits;
          e.target.value = formatPin(digits);
        });
      }

      root.querySelector('#btn-change-pin')?.addEventListener('click', () => {
        initialPin = '';
        pin = '';
        render();
      });

      root.querySelector('#btn-student-home')?.addEventListener('click', () => {
        cleanup();
        onExit();
      });

      root.querySelector('#student-join-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const nameVal = (root.querySelector('#st-name-input')?.value || '').trim().replace(/\s+/g, ' ');
        if (pin.length !== 6) {
          onNotify('Ingresa un PIN de sala válido de 6 dígitos.', 'error');
          root.querySelector('#st-pin-input')?.focus();
          return;
        }
        if (nameVal.length < 3) {
          onNotify('Por favor escribe tu nombre completo (mínimo 3 letras).', 'error');
          root.querySelector('#st-name-input')?.focus();
          return;
        }
        fullName = nameVal;
        connectAndJoin();
      });
      return;
    }

    if (phase === 'connecting') {
      root.innerHTML = `
        <div class="student-shell">
          <div class="student-status-card">
            <div class="feedback-icon wait">⏳</div>
            <h1 style="margin:0;font-size:1.45rem;font-weight:800;">Conectando a la sala ${formatPin(pin)}...</h1>
            <p style="margin:0;color:var(--ink-secondary);">Verificando con la pantalla del docente</p>
            <button id="btn-cancel-connect" class="btn btn-secondary btn-sm" style="margin-top:8px;">Cancelar</button>
          </div>
        </div>
      `;
      root.querySelector('#btn-cancel-connect')?.addEventListener('click', () => {
        clearTimers();
        transport?.close();
        transport = null;
        phase = 'join';
        render();
      });
      return;
    }

    if (phase === 'lobby') {
      root.innerHTML = `
        <div class="student-shell">
          ${renderStudentHeader()}
          <div class="student-status-card">
            <div class="feedback-icon ok">✓</div>
            <span class="student-pin-pill">Sala #${formatPin(pin)}</span>
            <h1 style="margin:0;font-size:1.55rem;font-weight:800;">¡Ya estás dentro!</h1>
            <p style="margin:0;color:var(--ink-secondary);max-width:340px;">
              <strong>${escapeHtml(examTitle || 'Examen en vivo')}</strong><br>
              ¿Ves tu nombre en la pantalla del docente? Espera un momento a que inicie el examen.
            </p>
          </div>
        </div>
      `;
      return;
    }

    if (phase === 'ready') {
      const qNum = (currentQuestion?.questionIndex ?? 0) + 1;
      const tot = currentQuestion?.totalQuestions || totalQuestions;
      root.innerHTML = `
        <div class="student-shell">
          ${renderStudentHeader()}
          <div class="student-status-card">
            <span class="progress-pill">Pregunta ${qNum} de ${tot}</span>
            <h1 style="margin:0;font-size:1.8rem;font-weight:800;">¡Atento a la pantalla!</h1>
            <p style="margin:0;color:var(--ink-secondary);">La pregunta está por aparecer...</p>
          </div>
        </div>
      `;
      return;
    }

    if (phase === 'question' && currentQuestion) {
      const qNum = currentQuestion.questionIndex + 1;
      const tot = currentQuestion.totalQuestions;
      root.innerHTML = `
        <div class="student-shell">
          ${renderStudentHeader()}

          <div style="display:flex;align-items:center;gap:12px;">
            <div class="student-timer-bar" style="flex:1;">
              <div id="student-timer-fill" class="student-timer-fill" style="width:100%;"></div>
            </div>
            <span id="student-timer-sec" style="font-family:var(--font-mono);font-weight:800;font-size:0.95rem;min-width:34px;text-align:right;">
              ${currentQuestion.timeLimit}s
            </span>
          </div>

          <div class="student-question-box">
            <div class="student-question-meta">Pregunta ${qNum} de ${tot}</div>
            <h1 class="student-question-text">
              ${currentQuestion.showTextOnPhone
                ? escapeHtml(currentQuestion.text)
                : 'Mira la pantalla del docente y elige tu respuesta'}
            </h1>
          </div>

          <div class="student-answers-grid">
            ${currentQuestion.options.map((optText, oi) => `
              <button type="button" class="student-ans-btn opt-${oi}" data-ans-idx="${oi}">
                <span class="shape-badge">${OPTION_SHAPES_SVG[oi]}</span>
                <span class="student-ans-label">
                  ${currentQuestion.showTextOnPhone ? escapeHtml(optText) : `Opción ${OPTION_LETTERS[oi]}`}
                </span>
              </button>
            `).join('')}
          </div>
        </div>
      `;

      root.querySelectorAll('[data-ans-idx]').forEach(btn => {
        btn.addEventListener('click', () => {
          submitAnswer(Number(btn.dataset.ansIdx));
        });
      });
      return;
    }

    if (phase === 'answered') {
      const chosenLetter = selectedOption !== null ? OPTION_LETTERS[selectedOption] : '';
      root.innerHTML = `
        <div class="student-shell">
          ${renderStudentHeader()}
          <div class="student-status-card">
            <div class="feedback-icon wait">🔒</div>
            <h1 style="margin:0;font-size:1.55rem;font-weight:800;">¡Respuesta enviada!</h1>
            ${chosenLetter ? `<span class="meta-tag" style="font-size:0.95rem;padding:6px 14px;">Marcaste la opción ${chosenLetter}</span>` : ''}
            <p id="student-ack-label" style="margin:0;color:var(--ink-secondary);font-weight:600;">
              ${answerAcked ? '✓ Respuesta recibida por el docente' : 'Confirmando envío con el docente...'}
            </p>
            <p style="margin:0;color:var(--ink-muted);font-size:0.88rem;">
              Esperando a que termine el tiempo para ver el resultado.
            </p>
          </div>
        </div>
      `;
      return;
    }

    if (phase === 'reveal' && lastReveal) {
      const fb = lastReveal.feedback || { status: 'timeout', correct: false, earned: 0, streak: 0 };
      const isCorrect = fb.correct;
      const isTimeout = fb.status === 'timeout';
      root.innerHTML = `
        <div class="student-shell">
          ${renderStudentHeader()}
          <div class="student-status-card ${isCorrect ? 'correct' : 'wrong'}">
            <div class="feedback-icon ${isCorrect ? 'ok' : 'no'}">${isCorrect ? '✓' : (isTimeout ? '⏱' : '✕')}</div>
            <h1 style="margin:0;font-size:1.75rem;font-weight:800;">
              ${isCorrect ? '¡Correcto!' : (isTimeout ? '¡Se acabó el tiempo!' : 'Respuesta incorrecta')}
            </h1>
            ${isCorrect ? `
              <div class="points-earned-pill">+${(fb.earned || 0).toLocaleString('es-PE')} pts</div>
              ${fb.streak >= 2 ? `<span class="lb-streak">🔥 Racha de ${fb.streak} seguidas</span>` : ''}
            ` : `
              <p style="margin:0;color:var(--ink-secondary);max-width:340px;">
                La respuesta correcta era:<br>
                <strong style="color:var(--ink-primary);font-size:1.05rem;">${escapeHtml(lastReveal.correctText || '')}</strong>
              </p>
            `}
            ${fb.rank ? `
              <div style="margin-top:8px;font-weight:700;color:var(--ink-secondary);">
                Tu posición actual: <strong style="color:var(--ink-primary);">#${fb.rank}</strong>${totalStudents ? ` de ${totalStudents}` : ''}
              </div>
            ` : ''}
          </div>
        </div>
      `;
      return;
    }

    if (phase === 'leaderboard') {
      root.innerHTML = `
        <div class="student-shell">
          ${renderStudentHeader()}
          <div class="student-status-card">
            <div style="font-size:2.4rem;">📊</div>
            <h1 style="margin:0;font-size:1.6rem;font-weight:800;">Mira el ranking en pantalla</h1>
            ${lastRank ? `
              <div class="points-earned-pill" style="background:var(--brand-soft);color:var(--brand);">
                Posición #${lastRank}${totalStudents ? ` de ${totalStudents}` : ''}
              </div>
            ` : ''}
            <p style="margin:0;color:var(--ink-secondary);">Prepárate para la siguiente pregunta...</p>
          </div>
        </div>
      `;
      return;
    }

    if (phase === 'finished') {
      const s = finalSummary || { rank: 1, score, correctCount: 0, totalQuestions, grade: 0, gradeScale: 20, percent: 0 };
      const medal = s.rank === 1 ? '🥇' : s.rank === 2 ? '🥈' : s.rank === 3 ? '🥉' : '🎓';
      root.innerHTML = `
        <div class="student-shell">
          ${renderStudentHeader()}
          <div class="student-status-card" style="gap:16px;">
            <div style="font-size:3.2rem;">${medal}</div>
            <span class="progress-pill">Examen finalizado</span>
            <h1 style="margin:0;font-size:1.65rem;font-weight:800;">¡Buen trabajo, ${escapeHtml(fullName.split(' ')[0])}!</h1>
            <p style="margin:0;color:var(--ink-secondary);">${escapeHtml(examTitle)}</p>

            <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:12px;width:100%;max-width:360px;margin-top:6px;">
              <div style="background:var(--bg-canvas);border:1px solid var(--border-hairline);border-radius:14px;padding:14px;">
                <div style="font-size:0.78rem;font-weight:700;color:var(--ink-muted);text-transform:uppercase;">Posición</div>
                <div style="font-family:var(--font-mono);font-size:1.65rem;font-weight:800;">#${s.rank}</div>
              </div>
              <div style="background:var(--bg-canvas);border:1px solid var(--border-hairline);border-radius:14px;padding:14px;">
                <div style="font-size:0.78rem;font-weight:700;color:var(--ink-muted);text-transform:uppercase;">Nota (0–${s.gradeScale})</div>
                <div style="font-family:var(--font-mono);font-size:1.65rem;font-weight:800;color:var(--brand);">${s.grade}</div>
              </div>
              <div style="background:var(--bg-canvas);border:1px solid var(--border-hairline);border-radius:14px;padding:14px;">
                <div style="font-size:0.78rem;font-weight:700;color:var(--ink-muted);text-transform:uppercase;">Aciertos</div>
                <div style="font-family:var(--font-mono);font-size:1.4rem;font-weight:800;">${s.correctCount}/${s.totalQuestions} (${s.percent}%)</div>
              </div>
              <div style="background:var(--bg-canvas);border:1px solid var(--border-hairline);border-radius:14px;padding:14px;">
                <div style="font-size:0.78rem;font-weight:700;color:var(--ink-muted);text-transform:uppercase;">Puntaje</div>
                <div style="font-family:var(--font-mono);font-size:1.4rem;font-weight:800;">${(s.score || 0).toLocaleString('es-PE')}</div>
              </div>
            </div>

            <button id="btn-student-done" class="btn btn-secondary" style="margin-top:8px;">Salir al inicio</button>
          </div>
        </div>
      `;

      root.querySelector('#btn-student-done')?.addEventListener('click', () => {
        clearSession();
        cleanup();
        onExit();
      });
      return;
    }

    if (phase === 'kicked') {
      root.innerHTML = `
        <div class="student-shell">
          <div class="student-status-card wrong">
            <div class="feedback-icon no">!</div>
            <h1 style="margin:0;font-size:1.45rem;font-weight:800;">Has sido retirado de la sala</h1>
            <p style="margin:0;color:var(--ink-secondary);">El docente cerró tu acceso a esta sesión. Si fue un error, vuelve a ingresar.</p>
            <button id="btn-rejoin-after-kick" class="btn btn-primary" style="margin-top:8px;">Volver a ingresar</button>
          </div>
        </div>
      `;
      root.querySelector('#btn-rejoin-after-kick')?.addEventListener('click', () => {
        studentId = '';
        phase = 'join';
        render();
      });
    }
  }

  function cleanup() {
    if (destroyed) return;
    destroyed = true;
    clearTimers();
    if (transport) {
      transport.close();
      transport = null;
    }
  }

  // If returning from an accidental refresh in the same room, reconnect immediately!
  if (pin.length === 6 && studentId && fullName) {
    connectAndJoin();
  } else {
    render();
  }

  return {
    destroy: cleanup
  };
}
