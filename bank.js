'use strict';
// Банк проверенных вопросов и рубежный контроль на оценку.
//
// Преподаватель (пароль TEACHER_PASSWORD) заполняет банк на странице bank.html:
// модель создаёт вопросы, отдельный запрос решает их, НЕ видя ключа, и при
// расхождении вопрос отбрасывается. На рубежный попадают только вопросы,
// которые преподаватель одобрил. Правильные ответы студенту не отправляются:
// сервер хранит их в ict_exam_sessions и сам считает результат.

const crypto = require('crypto');
const { makeCalc } = require('./calc');

const LEVELS = ['easy', 'medium', 'hard'];
const TARGET = { easy: 8, medium: 20, hard: 12 }; // на одну неделю и язык
const CALC_TARGET = { easy: 4, medium: 8, hard: 4 }; // из них расчётных в неделе 1
const READY = { easy: 2, medium: 4, hard: 3 }; // минимум одобренных на неделю
const BATCH = 8;
const EXAMS = { rk1: [1, 8], rk2: [9, 15] };
const EXAM_QUESTIONS = 30;
const EXAM_HOURS = 3;
const LOGIN_HOURS = 8;
const MAX_FAILS = 10;
const FAIL_WINDOW_MS = 15 * 60 * 1000;

const SCALE = [[95, 'A'], [90, 'A-'], [85, 'B+'], [80, 'B'], [75, 'B-'], [70, 'C+'], [65, 'C'], [60, 'C-'], [55, 'D+'], [50, 'D'], [25, 'FX'], [0, 'F']];
const letterFor = (p) => SCALE.find(([min]) => p >= min)[1];
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();

// Верный вариант заметно длиннее всех остальных — подсказка для угадывания.
function longestGivesAway(q) {
  const right = q.options[q.correct_index].length;
  const other = Math.max(...q.options.filter((_, i) => i !== q.correct_index).map((o) => o.length));
  return right - other > 12 && right > other * 1.25;
}

module.exports = function registerBank(app, h) {
  const teacherPw = () => process.env.TEACHER_PASSWORD || '';
  const enabled = () => !!(teacherPw() && process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY);

  // ---------- Supabase ----------
  async function sb(path, opts = {}) {
    const key = process.env.SUPABASE_SERVICE_KEY;
    const resp = await fetch(`${process.env.SUPABASE_URL}/rest/v1/${path}`, {
      method: opts.method || 'GET',
      headers: Object.assign({ apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, opts.prefer ? { Prefer: opts.prefer } : {}),
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
    });
    const text = await resp.text();
    if (!resp.ok) {
      console.error('[bank] Supabase', resp.status, text.slice(0, 500));
      const e = new Error('supabase');
      e.missing = resp.status === 404;
      throw e;
    }
    return text ? JSON.parse(text) : null;
  }
  async function sbAll(path) { // Supabase отдаёт не больше 1000 строк за раз
    const out = [];
    for (;;) {
      const page = await sb(`${path}&order=id&limit=1000&offset=${out.length}`);
      out.push(...page);
      if (page.length < 1000) return out;
    }
  }

  const wrap = (fn) => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      await fn(req, res);
    } catch (e) {
      console.error('[bank]', e.message);
      if (res.headersSent) return;
      if (e.message === 'supabase') {
        return res.status(502).json({ error: e.missing ? 'no_tables' : 'db_error', message: e.missing ? 'В Supabase нет таблиц банка: выполните sql/question_bank.sql' : 'Ошибка базы данных' });
      }
      res.status(e.status || 500).json({ error: e.code || 'server_error', message: e.status ? e.message : 'Внутренняя ошибка сервера' });
    }
  };
  const fail = (status, code, message) => Object.assign(new Error(message || code), { status, code });

  // ---------- Вход преподавателя ----------
  const fails = new Map();
  const sign = (exp) => crypto.createHmac('sha256', sha('ict-teacher|' + teacherPw())).update('exp:' + exp).digest();
  function tokenOk(token) {
    const m = /^(\d{10,16})\.([A-Za-z0-9_-]{43})$/.exec(token || '');
    return !!m && Number(m[1]) > Date.now() && crypto.timingSafeEqual(Buffer.from(m[2], 'base64url'), sign(m[1]));
  }
  const teacher = (fn) => wrap(async (req, res) => {
    if (!enabled()) throw fail(503, 'not_configured', 'Не заданы TEACHER_PASSWORD или Supabase');
    if (!tokenOk((/^Bearer (\S+)$/.exec(req.get('authorization') || '') || [])[1])) throw fail(401, 'unauthorized');
    return fn(req, res);
  });

  app.post('/api/bank/login', wrap(async (req, res) => {
    if (!enabled()) throw fail(503, 'not_configured', 'На сервере не заданы TEACHER_PASSWORD или Supabase');
    const now = Date.now();
    for (const [k, v] of fails) if (now - v.since > FAIL_WINDOW_MS) fails.delete(k);
    const f = fails.get(req.ip) || { n: 0, since: now };
    if (f.n >= MAX_FAILS) throw fail(429, 'too_many_attempts', 'Слишком много попыток, подождите 15 минут');
    const pw = req.body && typeof req.body.password === 'string' ? req.body.password : '';
    if (!pw || !crypto.timingSafeEqual(sha(pw), sha(teacherPw()))) {
      f.n += 1;
      fails.set(req.ip, f);
      throw fail(401, 'wrong_password', 'Неверный пароль');
    }
    fails.delete(req.ip);
    const exp = now + LOGIN_HOURS * 3600 * 1000;
    res.json({ token: `${exp}.${sign(String(exp)).toString('base64url')}` });
  }));

  // ---------- Состояние банка ----------
  const langOf = (v) => (h.LANGS.includes(v) ? v : 'ru');
  const weekOf = (v) => {
    const w = Number(v);
    if (!Number.isInteger(w) || w < 1 || w > 15) throw fail(400, 'bad_week', 'Неверный номер недели');
    return w;
  };
  const weeksOf = (mode) => h.WEEK_TOPICS.map((w) => w.week).filter((w) => w >= EXAMS[mode][0] && w <= EXAMS[mode][1]);

  function tally(rows) {
    const t = {};
    h.WEEK_TOPICS.forEach((w) => { t[w.week] = { new: { easy: 0, medium: 0, hard: 0 }, approved: { easy: 0, medium: 0, hard: 0 } }; });
    rows.forEach((r) => { if (t[r.week][r.status]) t[r.week][r.status][r.difficulty] += 1; });
    return t;
  }
  const isReady = (t, mode) => weeksOf(mode).every((w) => LEVELS.every((l) => t[w].approved[l] >= READY[l]));

  async function examReady(mode, lang) {
    if (!enabled() || !EXAMS[mode]) return false;
    const [a, b] = EXAMS[mode];
    const rows = await sbAll(`ict_questions?select=id,week,difficulty,status&lang=eq.${lang}&status=eq.approved&week=gte.${a}&week=lte.${b}`);
    return isReady(tally(rows), mode) ? rows : false;
  }

  app.get('/api/bank', teacher(async (req, res) => {
    const lang = langOf(req.query.lang);
    const t = tally(await sbAll(`ict_questions?select=id,week,difficulty,status&lang=eq.${lang}`));
    res.json({
      lang, target: TARGET, minimum: READY,
      ready: { rk1: isReady(t, 'rk1'), rk2: isReady(t, 'rk2') },
      weeks: h.WEEK_TOPICS.map((w) => ({ week: w.week, topic: w.topic[lang], new: t[w.week].new, approved: t[w.week].approved }))
    });
  }));

  app.get('/api/bank/questions', teacher(async (req, res) => {
    res.json(await sbAll(`ict_questions?select=id,week,difficulty,question,options,correct_index,explanation,status,source&lang=eq.${langOf(req.query.lang)}&week=eq.${weekOf(req.query.week)}&status=neq.rejected`));
  }));

  app.post('/api/bank/status', teacher(async (req, res) => {
    const { ids, status } = req.body || {};
    if (!Array.isArray(ids) || !ids.length || ids.length > 200 || !ids.every(Number.isInteger) || !['new', 'approved', 'rejected'].includes(status)) throw fail(400, 'bad_request', 'Неверный запрос');
    await sb(`ict_questions?id=in.(${ids.join(',')})`, { method: 'PATCH', body: { status }, prefer: 'return=minimal' });
    res.json({ ok: true });
  }));

  // ---------- Пополнение ----------
  async function askModel(prompt) {
    const key = process.env.OPENAI_API_KEY;
    if (!key) throw fail(503, 'no_openai', 'OPENAI_API_KEY не задан на сервере');
    const model = (process.env.OPENAI_MODEL || '').trim() || 'gpt-4o-mini';
    const resp = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(h.buildModelRequest(model, prompt))
    });
    if (!resp.ok) {
      console.error('OpenAI error:', resp.status, (await resp.text()).slice(0, 500));
      throw fail(502, 'openai', `OpenAI вернул ошибку ${resp.status}`);
    }
    const d = await resp.json();
    try {
      const out = h.extractJson(d.choices[0].message.content);
      return Array.isArray(out) ? out : [];
    } catch (e) {
      return []; // испорченный ответ — просто пустая партия, страница повторит
    }
  }

  function checkPrompt(qs, lang) {
    const list = qs.map((q, i) => ({ n: i, question: q.question, options: q.options }));
    return `Ты — придирчивый эксперт по дисциплине «Информационно-коммуникационные технологии». Ниже тестовые вопросы без ключа. Язык вопросов: ${h.LANG_NAMES[lang]}.

Реши каждый вопрос самостоятельно (расчёты выполни по шагам и перепроверь) и оцени его:
- "answer": индекс верного варианта (0-3) или -1, если верного варианта нет либо условие противоречиво;
- "ambiguous": true, если верными можно считать два варианта или больше, либо не хватает данных;
- "absurd": true, если два или три неверных варианта нелепы и отбрасываются без знания предмета;
- "language_ok": false, если в тексте есть грубые ошибки или слова другого языка (принятые технические термины и команды не считаются).

Верни ТОЛЬКО JSON-массив: [{"n":0,"answer":2,"ambiguous":false,"absurd":false,"language_ok":true}]

${JSON.stringify(list)}`;
  }

  async function createBatch(week, lang, need, existing) {
    const topic = h.WEEK_TOPICS.find((w) => w.week === week);
    const count = need.easy + need.medium + need.hard;
    const notes = ['Эти вопросы войдут в общий банк, поэтому возьми разные стороны темы.'];
    if (week === 1) notes.push('НЕ создавай вопросы на перевод чисел и арифметику в системах счисления: их добавляет программа. Правило о «Подтеме» здесь не действует.');
    if (existing.length) notes.push('В банке уже есть вопросы ниже. Не повторяй ни их, ни проверяемые в них понятия и ситуации:\n' + existing.map((q) => '- ' + q.slice(0, 160)).join('\n'));
    const raw = await askModel(h.buildPrompt([Object.assign({}, topic, { count, difficulty: need })], lang, notes.join('\n\n')));
    const made = h.validateQuestions(raw, [topic], lang);
    const good = made.filter((q) => new Set(q.options.map((o) => o.trim().toLowerCase())).size === 4 && !longestGivesAway(q));
    if (!good.length) return { good: [], dropped: made.length };
    const verdicts = new Map((await askModel(checkPrompt(good, lang))).filter(Boolean).map((v) => [v.n, v]));
    const passed = good.filter((q, i) => {
      const v = verdicts.get(i);
      return v && v.answer === q.correct_index && v.ambiguous === false && v.absurd === false && v.language_ok === true;
    });
    return { good: passed.map((q) => Object.assign(q, { source: 'model' })), dropped: made.length - passed.length };
  }

  app.post('/api/bank/fill', teacher(async (req, res) => {
    const lang = langOf(req.body && req.body.lang);
    const week = weekOf(req.body && req.body.week);
    const rows = await sbAll(`ict_questions?select=id,difficulty,question,source,status&lang=eq.${lang}&week=eq.${week}`);
    const live = rows.filter((r) => r.status !== 'rejected');
    const count = (l, src) => live.filter((r) => r.difficulty === l && (!src || r.source === src)).length;
    const add = [];

    const missing = {};
    LEVELS.forEach((l) => {
      let calc = 0;
      if (week === 1) {
        const known = new Set(rows.map((r) => r.question));
        calc = Math.max(0, CALC_TARGET[l] - count(l, 'calc'));
        for (let tries = 0, made = 0; made < calc && tries < 200; tries++) {
          const q = makeCalc(lang, l);
          if (known.has(q.question)) continue;
          known.add(q.question);
          add.push(q);
          made += 1;
        }
      }
      missing[l] = Math.max(0, TARGET[l] - count(l) - calc);
    });

    // в партию берём уровни, которых не хватает сильнее всего
    const need = { easy: 0, medium: 0, hard: 0 };
    const left = Object.assign({}, missing);
    for (let i = 0; i < BATCH; i++) {
      const l = LEVELS.slice().sort((a, b) => left[b] - left[a])[0];
      if (!left[l]) break;
      left[l] -= 1;
      need[l] += 1;
    }
    let dropped = 0;
    if (need.easy + need.medium + need.hard) {
      const b = await createBatch(week, lang, need, rows.map((r) => r.question).slice(-80));
      dropped = b.dropped;
      const got = { easy: 0, medium: 0, hard: 0 };
      b.good.forEach((q) => { if (got[q.difficulty] < missing[q.difficulty]) { got[q.difficulty] += 1; add.push(q); } });
    }

    let added = [];
    if (add.length) {
      added = await sb('ict_questions?on_conflict=hash&select=id,difficulty', {
        method: 'POST', prefer: 'resolution=ignore-duplicates,return=representation',
        body: add.map((q) => ({
          week, lang, difficulty: q.difficulty, question: q.question, options: q.options,
          correct_index: q.correct_index, explanation: q.explanation, source: q.source,
          hash: sha(lang + '|' + q.question.trim().toLowerCase()).toString('hex')
        }))
      }) || [];
    }
    const remaining = LEVELS.reduce((s, l) => s + Math.max(0, TARGET[l] - count(l) - added.filter((a) => a.difficulty === l).length), 0);
    res.json({ added: added.length, dropped, remaining });
  }));

  app.get('/api/bank/export', teacher(async (req, res) => {
    const lang = langOf(req.query.lang);
    const rows = await sbAll(`ict_questions?select=*&lang=eq.${lang}&status=neq.rejected`);
    rows.sort((a, b) => a.week - b.week || LEVELS.indexOf(a.difficulty) - LEVELS.indexOf(b.difficulty) || a.id - b.id);
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Банк вопросов', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = [['№', 8], ['Неделя', 9], ['Уровень', 11], ['Вопрос', 60], ['А', 32], ['Б', 32], ['В', 32], ['Г', 32], ['Верный', 9], ['Объяснение', 50], ['Статус', 13], ['Источник', 11]].map(([header, width]) => ({ header, width }));
    const L = { easy: 'лёгкий', medium: 'средний', hard: 'сложный' };
    rows.forEach((r) => ws.addRow([r.id, r.week, L[r.difficulty], r.question, ...r.options, 'АБВГ'[r.correct_index], r.explanation, r.status === 'approved' ? 'одобрен' : 'не проверен', r.source === 'calc' ? 'расчёт' : 'модель']));
    ws.eachRow((row, n) => {
      row.alignment = { vertical: 'top', wrapText: true };
      if (n === 1) row.font = { bold: true };
      else row.getCell(5 + rows[n - 2].correct_index).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE4F5EC' } };
    });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 12 } };
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.set('Content-Disposition', 'attachment; filename="question-bank.xlsx"');
    res.send(Buffer.from(await wb.xlsx.writeBuffer()));
  }));

  // ---------- Рубежный контроль ----------
  function pick(rows, weeks) {
    const counts = h.shuffled(h.distributeCounts(weeks.length, EXAM_QUESTIONS));
    const pools = {};
    h.shuffled(rows).forEach((r) => { (pools[r.week + r.difficulty] = pools[r.week + r.difficulty] || []).push(r.id); });
    for (let i = 0; i < 300; i++) {
      const levels = h.distributeDifficulty(counts);
      if (weeks.every((w, k) => LEVELS.every((l) => (pools[w + l] || []).length >= levels[k][l]))) {
        return weeks.flatMap((w, k) => LEVELS.flatMap((l) => pools[w + l].slice(0, levels[k][l])));
      }
    }
    return null;
  }

  app.post('/api/exam/start', wrap(async (req, res) => {
    const b = req.body || {};
    if (!Object.prototype.hasOwnProperty.call(EXAMS, b.mode)) throw fail(400, 'bad_mode', 'Неверный режим');
    const lang = langOf(b.lang);
    const name = typeof b.studentName === 'string' ? b.studentName.trim().slice(0, 200) : '';
    if (!name) throw fail(400, 'no_name', 'Не указано ФИО');
    // банк ещё не готов → страница создаёт тест по-старому
    let rows = false;
    try { rows = await examReady(b.mode, lang); } catch (e) { if (!e.missing) throw e; }
    const ids = rows && pick(rows, weeksOf(b.mode));
    if (!ids) return res.json({ ready: false });

    const full = await sb(`ict_questions?select=id,week,difficulty,question,options,correct_index&id=in.(${ids.join(',')})`);
    const questions = h.shuffled(full).map((q) => {
      const order = h.shuffled([0, 1, 2, 3]);
      return { id: q.id, week: q.week, difficulty: q.difficulty, question: q.question, options: order.map((i) => q.options[i]), correct_index: order.indexOf(q.correct_index) };
    });
    const [s] = await sb('ict_exam_sessions?select=id', {
      method: 'POST', prefer: 'return=representation',
      body: { student_name: name, mode: b.mode, lang, questions, expires_at: new Date(Date.now() + EXAM_HOURS * 3600 * 1000).toISOString() }
    });
    res.json({ ready: true, sessionId: s.id, questions: questions.map((q) => ({ week: q.week, difficulty: q.difficulty, question: q.question, options: q.options })) });
  }));

  function grade(questions, answers) {
    const by = {};
    let correct = 0;
    questions.forEach((q, i) => {
      const w = by[q.week] || (by[q.week] = { week: q.week, correct: 0, total: 0 });
      w.total += 1;
      if (answers[i] === q.correct_index) { w.correct += 1; correct += 1; }
    });
    const percent = Math.round(correct / questions.length * 100);
    return {
      total: questions.length, correct, percent, letter: letterFor(percent),
      byWeek: Object.values(by).map((w) => Object.assign(w, { percent: Math.round(w.correct / w.total * 100) }))
    };
  }

  app.post('/api/exam/finish', wrap(async (req, res) => {
    const { sessionId, answers } = req.body || {};
    if (!/^[0-9a-f-]{36}$/i.test(sessionId || '')) throw fail(400, 'bad_session', 'Неверная сессия');
    const [s] = await sb(`ict_exam_sessions?select=*&id=eq.${sessionId}`);
    if (!s) throw fail(404, 'bad_session', 'Сессия не найдена');
    if (s.finished_at) return res.json(s.result); // повторная отправка ничего не меняет
    if (Date.parse(s.expires_at) < Date.now()) throw fail(410, 'expired', 'Время теста истекло');
    if (!Array.isArray(answers) || answers.length !== s.questions.length || !answers.every((a) => a === null || (Number.isInteger(a) && a >= 0 && a <= 3))) throw fail(400, 'bad_answers', 'Неверный формат ответов');
    const result = grade(s.questions, answers);
    const saved = await sb(`ict_exam_sessions?id=eq.${s.id}&finished_at=is.null&select=id`, {
      method: 'PATCH', prefer: 'return=representation', body: { answers, result, finished_at: new Date().toISOString() }
    });
    if (!saved.length) { // параллельный запрос успел раньше
      const [again] = await sb(`ict_exam_sessions?select=result&id=eq.${s.id}`);
      return res.json(again.result);
    }
    await h.logResult({
      student_name: s.student_name, mode: s.mode, week: null, lang: s.lang,
      total_questions: result.total, correct_answers: result.correct, percent: result.percent, grade_letter: result.letter,
      weak_weeks: result.byWeek.filter((w) => w.percent < 70).map((w) => ({ week: w.week, percent: w.percent }))
    });
    res.json(result);
  }));

  return { examReady };
};
