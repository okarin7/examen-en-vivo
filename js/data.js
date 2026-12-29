/**
 * AulaViva — Data Store, Sample Exams, Grading, JSON & CSV/Excel Export
 */

const STORAGE_KEY = 'aulaviva_exams_v1';

export const OPTION_LETTERS = ['A', 'B', 'C', 'D'];

export const OPTION_SHAPES_SVG = [
  // 0: Triangle
  `<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 4L21 20H3L12 4Z"/></svg>`,
  // 1: Diamond
  `<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3L21 12L12 21L3 12L12 3Z"/></svg>`,
  // 2: Circle
  `<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/></svg>`,
  // 3: Square
  `<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2.5"/></svg>`
];

export const AVATAR_COLORS = [
  '#1D4ED8', '#D92D20', '#059669', '#D97706',
  '#0E7490', '#BE185D', '#4338CA', '#047857',
  '#B45309', '#1E40AF', '#9F1239', '#0F766E'
];

export function pickAvatarColor(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = ((hash << 5) - hash) + name.charCodeAt(i);
    hash |= 0;
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

export function getInitials(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function getDefaultExams() {
  return [
    {
      id: 'exam_cultura_general',
      title: 'Cultura General y Ciencia',
      subject: 'Ciencias y Humanidades',
      description: 'Evaluación diagnóstica rápida de 5 preguntas para probar la dinámica en clase.',
      gradeScale: 20,
      updatedAt: Date.now(),
      questions: [
        {
          id: 'q1',
          text: '¿Cuál es el planeta más grande del sistema solar?',
          options: ['Saturno', 'Júpiter', 'Neptuno', 'Urano'],
          correctIndex: 1,
          timeLimit: 20,
          points: 1000
        },
        {
          id: 'q2',
          text: '¿Qué órgano del cuerpo humano produce la insulina?',
          options: ['Hígado', 'Riñón', 'Páncreas', 'Estómago'],
          correctIndex: 2,
          timeLimit: 20,
          points: 1000
        },
        {
          id: 'q3',
          text: '¿Cuál es el símbolo químico del oro en la tabla periódica?',
          options: ['Ag', 'Gd', 'Or', 'Au'],
          correctIndex: 3,
          timeLimit: 15,
          points: 1000
        },
        {
          id: 'q4',
          text: '¿En qué continente se encuentra la cordillera de los Andes?',
          options: ['América del Sur', 'Asia', 'Europa', 'África'],
          correctIndex: 0,
          timeLimit: 15,
          points: 1000
        },
        {
          id: 'q5',
          text: 'Si un triángulo tiene todos sus lados iguales, se llama:',
          options: ['Isósceles', 'Escaleno', 'Equilátero', 'Rectángulo'],
          correctIndex: 2,
          timeLimit: 20,
          points: 1000
        }
      ]
    },
    {
      id: 'exam_historia_peru',
      title: 'Historia y Geografía del Perú',
      subject: 'Ciencias Sociales',
      description: 'Repaso rápido sobre culturas preíncas, independencia y geografía nacional.',
      gradeScale: 20,
      updatedAt: Date.now() - 10000,
      questions: [
        {
          id: 'p1',
          text: '¿En qué año se proclamó la Independencia del Perú en Lima?',
          options: ['1810', '1821', '1824', '1836'],
          correctIndex: 1,
          timeLimit: 20,
          points: 1000
        },
        {
          id: 'p2',
          text: '¿Qué cultura preínca destacó por las Líneas de Nasca?',
          options: ['Mochica', 'Chavín', 'Nasca', 'Tiahuanaco'],
          correctIndex: 2,
          timeLimit: 20,
          points: 1000
        },
        {
          id: 'p3',
          text: '¿Cuál es el nevado más alto del Perú?',
          options: ['Huascarán', 'Alpamayo', 'Ausangate', 'Misti'],
          correctIndex: 0,
          timeLimit: 20,
          points: 1000
        },
        {
          id: 'p4',
          text: '¿Qué lago navegable más alto del mundo comparten Perú y Bolivia?',
          options: ['Lago Junín', 'Lago Sandoval', 'Lago Llanganuco', 'Lago Titicaca'],
          correctIndex: 3,
          timeLimit: 15,
          points: 1000
        }
      ]
    }
  ];
}

export function loadExams() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const defaults = getDefaultExams();
      saveExams(defaults);
      return defaults;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      const defaults = getDefaultExams();
      saveExams(defaults);
      return defaults;
    }
    return parsed;
  } catch {
    return getDefaultExams();
  }
}

export function saveExams(exams) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(exams));
  } catch (err) {
    console.warn('No se pudo guardar en localStorage:', err);
  }
}

export function createBlankExam() {
  return {
    id: uid('exam'),
    title: 'Nuevo Examen',
    subject: 'Curso general',
    description: '',
    gradeScale: 20,
    updatedAt: Date.now(),
    questions: [
      createBlankQuestion()
    ]
  };
}

export function createBlankQuestion() {
  return {
    id: uid('q'),
    text: '',
    options: ['', '', '', ''],
    correctIndex: 0,
    timeLimit: 20,
    points: 1000
  };
}

export function normalizeExam(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('El archivo no tiene un formato de examen válido.');
  }
  const title = String(raw.title || '').trim() || 'Examen importado';
  const subject = String(raw.subject || '').trim() || 'General';
  const description = String(raw.description || '').trim();
  const gradeScale = [10, 20, 100].includes(Number(raw.gradeScale)) ? Number(raw.gradeScale) : 20;

  if (!Array.isArray(raw.questions) || raw.questions.length === 0) {
    throw new Error('El examen debe incluir al menos una pregunta.');
  }

  const questions = raw.questions.map((q, idx) => {
    const text = String(q?.text || '').trim();
    if (!text) throw new Error(`La pregunta #${idx + 1} está vacía.`);
    const opts = Array.isArray(q.options) ? q.options.map(o => String(o ?? '').trim()).filter(Boolean) : [];
    if (opts.length < 2) {
      throw new Error(`La pregunta #${idx + 1} necesita al menos 2 opciones con texto.`);
    }
    const cleanOpts = opts.slice(0, 4);
    const correctIndex = Math.min(Math.max(0, Number(q.correctIndex) || 0), cleanOpts.length - 1);
    const timeLimit = Math.min(120, Math.max(5, Number(q.timeLimit) || 20));
    const points = [500, 1000, 2000].includes(Number(q.points)) ? Number(q.points) : 1000;

    return {
      id: q.id || uid('q'),
      text,
      options: cleanOpts,
      correctIndex,
      timeLimit,
      points
    };
  });

  return {
    id: raw.id || uid('exam'),
    title,
    subject,
    description,
    gradeScale,
    updatedAt: Date.now(),
    questions
  };
}

export function validateExamForLaunch(exam) {
  if (!exam || !exam.title.trim()) {
    return 'El examen necesita un título antes de iniciar.';
  }
  if (!exam.questions || exam.questions.length === 0) {
    return 'Agrega al menos una pregunta antes de iniciar.';
  }
  for (let i = 0; i < exam.questions.length; i++) {
    const q = exam.questions[i];
    if (!q.text || !q.text.trim()) {
      return `La pregunta ${i + 1} no tiene enunciado.`;
    }
    const nonEmpty = q.options.filter(o => o && o.trim());
    if (nonEmpty.length < 2) {
      return `La pregunta ${i + 1} debe tener al menos 2 opciones completas.`;
    }
    if (!q.options[q.correctIndex] || !q.options[q.correctIndex].trim()) {
      return `La opción correcta marcada en la pregunta ${i + 1} está vacía.`;
    }
  }
  return null;
}

export function computeGrade(correctCount, totalQuestions, scale = 20) {
  if (!totalQuestions) return 0;
  const raw = (correctCount / totalQuestions) * scale;
  return Math.round(raw * 10) / 10;
}

export function formatGradeClass(correctCount, totalQuestions) {
  if (!totalQuestions) return 'grade-mid';
  const ratio = correctCount / totalQuestions;
  if (ratio >= 0.7) return 'grade-pass';
  if (ratio >= 0.525) return 'grade-mid';
  return 'grade-fail';
}

function slugify(str, fallback = 'archivo') {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || fallback;
}

export function exportExamJson(exam) {
  const clean = {
    title: exam.title,
    subject: exam.subject,
    description: exam.description,
    gradeScale: exam.gradeScale || 20,
    questions: exam.questions.map(q => ({
      text: q.text,
      options: q.options.filter(o => o.trim() !== ''),
      correctIndex: q.correctIndex,
      timeLimit: q.timeLimit,
      points: q.points
    }))
  };
  const blob = new Blob([JSON.stringify(clean, null, 2)], { type: 'application/json;charset=utf-8' });
  triggerDownload(blob, `${slugify(exam.title, 'examen')}.json`);
}

function csvCell(val) {
  const str = String(val ?? '');
  if (/[",\n\r;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportResultsCsv(exam, rankedStudents) {
  const scale = exam.gradeScale || 20;
  const totalQ = exam.questions.length;

  const headers = [
    'Posicion',
    'Nombre Completo',
    'Correctas',
    'Total Preguntas',
    'Porcentaje (%)',
    `Nota (0-${scale})`,
    'Puntaje Kahoot',
    'Tiempo Promedio (s)',
    ...exam.questions.map((_, i) => `P${i + 1}`)
  ];

  const rows = rankedStudents.map((st, idx) => {
    const pct = totalQ ? Math.round((st.correctCount / totalQ) * 100) : 0;
    const grade = computeGrade(st.correctCount, totalQ, scale);
    const avgSec = st.answeredCount > 0 ? (st.totalResponseMs / st.answeredCount / 1000).toFixed(2) : '0.00';

    const perQ = exam.questions.map((q, qi) => {
      const rec = st.answers?.[qi];
      if (!rec) return 'Sin respuesta';
      const letter = OPTION_LETTERS[rec.optionIndex] || '?';
      return `${letter} (${rec.correct ? 'OK' : 'X'})`;
    });

    return [
      idx + 1,
      st.name,
      st.correctCount,
      totalQ,
      `${pct}%`,
      grade,
      st.score,
      avgSec,
      ...perQ
    ];
  });

  // UTF-8 BOM ensures Excel opens Spanish accents (á, é, í, ó, ú, ñ) cleanly
  const csvBody = [headers, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob(['\uFEFF' + csvBody], { type: 'text/csv;charset=utf-8' });
  const dateStr = new Date().toISOString().slice(0, 10);
  triggerDownload(blob, `resultados-${slugify(exam.title, 'resultados')}-${dateStr}.csv`);
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 200);
}
