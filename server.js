require('dotenv').config();
const express = require('express');
const cors = require('cors');

const app = express();

// В проде укажи ALLOWED_ORIGIN = адрес твоей страницы, чтобы запросы принимались только с него.
app.use(cors({ origin: process.env.ALLOWED_ORIGIN || '*' }));
app.use(express.json());

// Render ставит перед приложением свои прокси и только ДОПИСЫВАЕТ адрес в
// X-Forwarded-For, не очищая то, что прислал клиент. Поэтому доверяем строго
// заданному числу прокси (по умолчанию 2), иначе IP в лимите попыток ввода пароля
// к лабораторным можно подделать. Если лимит срабатывает на всех сразу или не
// срабатывает вовсе — подберите TRUST_PROXY (1, 2 или 3) в переменных Render.
function parseTrustProxy(v) {
  if (v === undefined || v === '') return 2;
  if (/^\d+$/.test(v)) return Number(v);
  if (v === 'true') return true;
  if (v === 'false') return false;
  return v;
}
app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));

const LANGS = ['ru', 'kk', 'en'];
const LANG_NAMES = { ru: 'русском', kk: 'казахском', en: 'английском' };

// Сколько последних тестирований показывает страница статистики и сколько
// попадает в выгрузку Excel.
const RECENT_LIMIT = 50;
const EXPORT_LIMIT = 500;

// 15 недель курса «Информационно-коммуникационные технологии» — из силлабуса
// ЗКУ им. М. Утемисова (раздел «4 Структура и содержание дисциплины» + СРСП/СРС).
// material — источник на русском (из самого силлабуса), отправная точка для
// модели, не исчерпывающий список: она вправе расширять и усложнять вопросы
// в рамках темы недели. topic — название темы в трёх языках; при генерации на
// казахском/английском заголовок темы уходит в промпт уже переведённым, а
// material остаётся на русском как справочный материал — модель сама
// переносит смысл на нужный язык вывода.
const WEEK_TOPICS = [
  { week: 1,
    topic: { ru: 'Роль ИКТ в развитии общества, стандарты ИКТ', kk: 'ААТ-ның қоғам дамуындағы рөлі, ААТ стандарттары', en: "The role of ICT in society's development, ICT standards" },
    material: 'Текущие возможности и виды ИКТ; этапы информационного развития общества; связь целей развития и ИКТ; стандарты ИКТ. Подтема (практическое занятие №2-3): системы счисления — перевод чисел между двоичной, восьмеричной, десятичной и шестнадцатеричной системами; арифметические операции (сложение, вычитание, умножение, деление) с числами в этих системах.' },
  { week: 2,
    topic: { ru: 'Архитектура компьютерных систем', kk: 'Компьютерлік жүйелер архитектурасы', en: 'Computer systems architecture' },
    material: 'Архитектура и компоненты компьютерных систем; использование компьютерных систем. Подтема: комплектация устройств ПК, подключение внешних (периферийных) устройств.' },
  { week: 3,
    topic: { ru: 'Операционные системы: функции, права доступа, аутентификация', kk: 'Операциялық жүйелер: функциялары, қатынау құқықтары, аутентификация', en: 'Operating systems: functions, access rights, authentication' },
    material: 'Функции ОС; роль ОС в управлении ресурсами; взаимодействие приложений; сравнение ОС (Windows, macOS, Linux); настройка прав доступа; методы аутентификации (пароли, биометрия).' },
  { week: 4,
    topic: { ru: 'Взаимодействие человека и компьютера: интерфейсы (CLI, GUI)', kk: 'Адам мен компьютердің өзара әрекеттесуі: интерфейстер (CLI, GUI)', en: 'Human-computer interaction: interfaces (CLI, GUI)' },
    material: 'Интерфейсы командной строки, их параметры; меню, звуковой и речевой интерфейс; графический интерфейс (WIMP/GUI, Post-WIMP). Подтема: практическая работа с текстовым редактором как пример прикладного интерфейса.' },
  { week: 5,
    topic: { ru: 'Системы баз данных: архитектура, нормализация', kk: 'Дерекқор жүйелері: архитектурасы, нормалануы', en: 'Database systems: architecture, normalization' },
    material: 'Три уровня архитектуры БД и их функции; стек БД; нормализация базы данных; нормальные формы 1НФ, 2НФ, 3НФ.' },
  { week: 6,
    topic: { ru: 'Анализ и управление данными, работа в MS Excel', kk: 'Деректерді талдау және басқару, MS Excel-де жұмыс', en: 'Data analysis and management, working in MS Excel' },
    material: 'Методы анализа, сбора, классификации и прогнозирования данных; формулы и графические возможности табличного редактора MS Excel; обработка числовой информации.' },
  { week: 7,
    topic: { ru: 'Сети и телекоммуникации, IP-адресация, маршрутизация', kk: 'Желілер және телекоммуникациялар, IP-адрестеу, маршруттау', en: 'Networks and telecommunications, IP addressing, routing' },
    material: 'Устройства и средства передачи данных, виды сетей; IP-адрес и настройка маршрутизации; преимущества LAN и WAN; сравнение технологий FDDI, Ethernet, Token Ring. Подтема: сетевые топологии (звезда, кольцо, шина); устройства связи и проектирование сети крупной организации.' },
  { week: 8,
    topic: { ru: 'Кибербезопасность: вирусы, пароли, ЭЦП', kk: 'Киберқауіпсіздік: вирустар, парольдер, ЭЦҚ', en: 'Cybersecurity: viruses, passwords, digital signatures' },
    material: 'Компьютерные вирусы и способы защиты от них, пути распространения; надёжность пароля; электронная цифровая подпись. Подтема: принципы криптографической защиты информации; установка пароля на компьютер и на документ.' },
  { week: 9,
    topic: { ru: 'Интернет-технологии и CMS (WordPress)', kk: 'Интернет-технологиялар және CMS (WordPress)', en: 'Internet technologies and CMS (WordPress)' },
    material: 'Виды CMS и их особенности; платформа WordPress: установка, настройка, шаблоны, плагины; компоненты CMS (обучающий ресурс, магазин, электронная форма).' },
  { week: 10,
    topic: { ru: 'Облачные и мобильные технологии', kk: 'Бұлтты және мобильді технологиялар', en: 'Cloud and mobile technologies' },
    material: 'Поиск информации в интернете; облачные сервисы для обработки и хранения данных; облачные технологии. Подтема: практическое использование Google Docs и Microsoft Office Web Apps.' },
  { week: 11,
    topic: { ru: 'Мультимедийные технологии, MS PowerPoint', kk: 'Мультимедиа технологиялары, MS PowerPoint', en: 'Multimedia technologies, MS PowerPoint' },
    material: 'Работа с MS PowerPoint; медиа в контексте HCI — текст, изображение, аудио, видео, компьютерная графика. Подтема: технология обработки мультимедийной информации (презентации); сервис Canva и его основные возможности.' },
  { week: 12,
    topic: { ru: 'Умные технологии (Smart TV, умный дом)', kk: 'Ақылды технологиялар (Smart TV, ақылды үй)', en: 'Smart technologies (Smart TV, smart home)' },
    material: 'Smart TV технологии (Apple TV, Google TV, Opera TV); умный дом, автоматизация и мониторинг, SMART-устройства.' },
  { week: 13,
    topic: { ru: 'Электронный бизнес, обучение и правительство', kk: 'Электрондық бизнес, оқыту және үкімет', en: 'E-business, e-learning and e-government' },
    material: 'Модели электронного бизнеса, правовое регулирование; архитектура и платформы электронного обучения; концепция и сервисы электронного правительства.' },
  { week: 14,
    topic: { ru: 'ИКТ в профессиональной сфере', kk: 'Кәсіби саладағы ААТ', en: 'ICT in the professional sphere' },
    material: 'Программные решения для профессиональной сферы; безопасность индустриальных ИТ; применение ИКТ в медицине, энергетике и других отраслях.' },
  { week: 15,
    topic: { ru: 'Перспективы развития ИКТ, стартапы', kk: 'ААТ дамуының перспективалары, стартаптар', en: 'Prospects for ICT development, startups' },
    material: 'Экосистема ИТ-предпринимательства, поддержка стартапов; программы акселерации и инкубации; перспективы развития электронных технологий. Подтема: инновационное образование.' }
];

function distributeCounts(n, total) {
  // Делит total вопросов между n неделями как можно равномернее:
  // часть недель получает на один вопрос больше, если total не делится нацело.
  const base = Math.floor(total / n);
  const remainder = total % n;
  const counts = new Array(n).fill(base);
  for (let i = 0; i < remainder; i++) counts[i] += 1;
  return counts;
}

function splitDifficulty(n) {
  // 40% лёгких / 40% средних / 20% сложных на n вопросов одной недели.
  // Округление: easy и hard — обычное округление, medium добирает остаток,
  // так итог всегда точно равен n даже при небольших n (2-5 вопросов).
  const easy = Math.round(n * 0.4);
  const hard = Math.round(n * 0.2);
  const medium = Math.max(0, n - easy - hard);
  return { easy, medium, hard };
}

// Рубежные контроли и тест на весь курс: уровни считаются на ВЕСЬ тест, а не по
// неделям (иначе при 2 вопросах на неделю сложные пропадают из-за округления).
// 20% лёгких / 50% средних / 30% сложных: для 30 вопросов это 6 / 15 / 9.
const EXAM_MIX = { easy: 0.2, medium: 0.5, hard: 0.3 };

function shuffled(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Возвращает для каждой недели { easy, medium, hard }; сумма по неделе равна
// counts[i], сумма по тесту — EXAM_MIX. Уровни раскладываются вперемежку, а недели
// обходятся в случайном порядке, чтобы сложные доставались каждый раз разным темам.
function distributeDifficulty(counts) {
  if (counts.length === 1) return [splitDifficulty(counts[0])];
  const total = counts.reduce((a, b) => a + b, 0);
  const easy = Math.round(total * EXAM_MIX.easy);
  const hard = Math.round(total * EXAM_MIX.hard);
  const target = { easy, medium: total - easy - hard, hard };
  const used = { easy: 0, medium: 0, hard: 0 };
  const result = counts.map(() => ({ easy: 0, medium: 0, hard: 0 }));
  const order = shuffled(counts.map((_, i) => i));
  let placed = 0;
  for (let round = 0; placed < total; round++) {
    for (const i of order) {
      if (round >= counts[i]) continue;
      placed += 1;
      // берём уровень, который сильнее всего отстаёт от своей доли
      const level = ['medium', 'hard', 'easy']
        .filter((l) => used[l] < target[l])
        .sort((a, b) => (target[b] * placed / total - used[b]) - (target[a] * placed / total - used[a]))[0];
      used[level] += 1;
      result[i][level] += 1;
    }
  }
  return result;
}

function buildPrompt(weeksWithCounts, lang, notes) {
  const total = weeksWithCounts.reduce((s, w) => s + w.count, 0);
  const langName = LANG_NAMES[lang] || LANG_NAMES.ru;
  const weeksBlock = weeksWithCounts
    .map((w) => `Неделя ${w.week} — «${w.topic[lang] || w.topic.ru}» (сгенерировать ровно ${w.count} вопрос(а/ов): ${w.difficulty.easy} лёгких, ${w.difficulty.medium} средних, ${w.difficulty.hard} сложных)\nМатериал из силлабуса (источник на русском языке): ${w.material}`)
    .join('\n\n');
  const langRule = lang === 'ru'
    ? '1. Вопросы, варианты ответов и объяснения — на русском языке.'
    : `1. Материал из силлабуса ниже приведён на русском языке только как справочный источник смысла — сами вопросы, варианты ответов ("options") и объяснения ("explanation") должны быть написаны ЦЕЛИКОМ на ${langName} языке. Поле "topic" тоже верни на ${langName} языке — так, как оно дано в заголовке недели ниже.`;
  return `Ты — генератор тестовых вопросов по дисциплине «Информационно-коммуникационные технологии» (ИКТ), составленный по силлабусу курса (учебные недели, Западно-Казахстанский университет им. М. Утемисова).

Ниже перечислены недели курса, для каждой указано ровно сколько вопросов нужно сгенерировать и с каким распределением по сложности. Всего по всем неделям вместе — ровно ${total} вопросов с одним правильным ответом из четырёх вариантов:

${weeksBlock}

Аудитория — студенты вуза. Тест должен проверять понимание, а не угадывание: вопрос, на который можно ответить без изучения курса, не подходит ни для одного уровня.

Уровни сложности (соблюдай строго):
- "easy" (лёгкий) — знание термина, факта или назначения из материала, но не общеизвестное. Нельзя спрашивать очевидное («Для чего нужен пароль?», «Что такое компьютер?»).
- "medium" (средний) — применение знания: короткая ситуация, расчёт в 1–2 действия, выбор подходящего средства, определение причины неполадки.
- "hard" (сложный) — рассуждение в 2–3 шага: ситуация с несколькими условиями, расчёт в несколько действий, поиск ошибки в решении или настройке, сравнение вариантов по нескольким критериям, исключение из правила. Ответ нельзя найти, просто вспомнив определение.

Примеры уровня (это образцы сложности и стиля; не копируй их и не переделывай):
- easy: «Какая нормальная форма требует, чтобы в каждой ячейке таблицы хранилось одно неделимое значение?» — 1НФ / 2НФ / 3НФ / НФ Бойса — Кодда. Верно: 1НФ.
- medium: «Сотрудник открывает общий документ на сервере, но сохранить изменения не может; у коллег с тем же документом всё сохраняется. Какая причина наиболее вероятна?» — у его учётной записи есть право чтения, но нет права записи / на сервере закончилось место / документ повреждён / у сервера сменился IP-адрес. Верно: первый вариант.
- hard: «Компьютеры с адресами 192.168.1.70 и 192.168.1.130 и маской 255.255.255.192 подключены к одному коммутатору без маршрутизатора и не видят друг друга. Почему?» — адреса принадлежат разным подсетям / адреса зарезервированы / маска недопустима для сети 192.168.1.0 / коммутатор не передаёт IP-пакеты. Верно: первый вариант (подсети .64 и .128).

Требования к качеству:
- Вопросы "medium" и "hard" НЕ начинай с «Что такое…», «Что означает…», «Для чего используется…», «Какая функция…». Начинай с ситуации, данных или задачи.
- Не выдавай лёгкий вопрос за сложный: длинная формулировка сама по себе не делает вопрос сложным.
- Неверные варианты должны быть правдоподобными и отражать типичные ошибки студентов (перепутанные понятия, пропущенный шаг расчёта, частично верный ответ). Никаких шуточных или явно лишних вариантов.
- Все 4 варианта — одного типа, близкие по длине и подробности. Верный вариант не должен быть самым длинным или самым точным на вид: если он вышел длиннее, сократи его или уточни неверные.
- Каждый неверный вариант должен относиться к той же ситуации и теме, чтобы его мог выбрать студент с пробелом в знаниях. Недопустимы варианты вроде «подключить принтер к видеовыходу».
- Вопрос не должен решаться одним здравым смыслом («собрать отзывы пользователей», «проверить источник»): нужен конкретный термин, механизм, настройка или различие между технологиями.
- Пиши только на языке теста, без слов другого языка (кроме принятых технических терминов и команд).
- Не используй варианты «Все перечисленные», «Ни один из вариантов», «А и Б»: порядок вариантов может меняться. По той же причине не ссылайся в объяснении на букву или номер варианта.
- Не используй подсказки в тексте вопроса и слова «всегда», «никогда», выдающие неверный вариант.
- Каждый вопрос проверяет отдельное понятие: не повторяй одно и то же понятие или одну и ту же ситуацию в тесте.
- Не спрашивай о том, что зависит от версии программы, текущих цен или дат, и о спорных фактах.
- Для расчётных вопросов сначала реши задачу сам и проверь результат обратным действием; в "explanation" покажи ход решения.

${notes ? `Дополнительно:\n${notes}\n\n` : ''}Правила:
${langRule}
2. Указанный материал из силлабуса — отправная точка, а не жёсткая граница: можно расширять его смежными понятиями по теме недели, но не уходи в тему другой недели.
3. Если у недели указана «Подтема» — обязательно распредели вопросы этой недели между заглавной темой и подтемой (не задавай все вопросы недели только по заглавной теме, игнорируя подтему).
4. У каждого вопроса ровно 4 варианта в поле "options" и ровно один правильный.
5. "correct_index" — индекс правильного варианта (0-3), точно соответствующий содержимому options.
6. "week" — номер недели (целое число), к которой относится вопрос, точно как указано выше.
7. "difficulty" — строго одно из трёх значений: "easy", "medium" или "hard" (латиницей, независимо от языка вопроса) — ровно по числу, указанному для этой недели.
8. Прежде чем вернуть ответ, проверь для каждого вопроса, что среди 4 вариантов есть ровно один верный и он указан в correct_index, и что число вопросов по каждой неделе и по каждому уровню сложности точно совпадает с указанным.

Верни ТОЛЬКО JSON-массив (без markdown, без пояснений вне JSON) из объектов строго такого вида:
{"week": 1, "topic": "название темы недели", "difficulty": "easy", "question": "текст вопроса", "options": ["вариант1","вариант2","вариант3","вариант4"], "correct_index": 0, "explanation": "краткое объяснение правильного ответа в 1-3 предложениях"}`;
}

// Сервер сам перепроверяет форму ответа модели и подставляет канонический топик
// по номеру недели и языку — фронтенд доверяет только этому, а не тому, что
// скажет модель при последующей проверке.
function validateQuestions(data, weeks, lang) {
  if (!Array.isArray(data)) return [];
  const byWeek = new Map(weeks.map((w) => [w.week, w.topic[lang] || w.topic.ru]));
  const ALLOWED_DIFFICULTY = ['easy', 'medium', 'hard'];
  return data
    .filter(
      (q) =>
        q &&
        typeof q.question === 'string' &&
        q.question.trim() &&
        Array.isArray(q.options) &&
        q.options.length === 4 &&
        q.options.every((o) => typeof o === 'string' && o.trim()) &&
        Number.isInteger(q.correct_index) &&
        q.correct_index >= 0 &&
        q.correct_index <= 3 &&
        Number.isInteger(q.week) &&
        byWeek.has(q.week) &&
        ALLOWED_DIFFICULTY.includes(q.difficulty) &&
        typeof q.explanation === 'string'
    )
    .map((q) => {
      // модель часто ставит верный ответ на одно и то же место — перемешиваем сами
      const order = shuffled([0, 1, 2, 3]);
      return {
        week: q.week,
        topic: byWeek.get(q.week), // канонический топик из WEEK_TOPICS на нужном языке, не от модели
        difficulty: q.difficulty,
        question: q.question,
        options: order.map((k) => q.options[k]),
        correct_index: order.indexOf(q.correct_index),
        explanation: q.explanation
      };
    });
}

function extractJson(text) {
  let t = String(text || '').trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  try {
    return JSON.parse(t);
  } catch (e) {
    // falls through
  }
  const start = t.indexOf('[');
  const end = t.lastIndexOf(']');
  if (start !== -1 && end !== -1) {
    return JSON.parse(t.slice(start, end + 1));
  }
  throw new Error('Модель вернула невалидный JSON');
}

// Рассуждающие модели (gpt-5*, gpt-6*, o-серия) не принимают max_tokens и
// temperature, а их скрытые рассуждения входят в лимит ответа — поэтому он выше.
function buildModelRequest(model, prompt) {
  const body = { model, messages: [{ role: 'user', content: prompt }] };
  if (/^(gpt-[5-9]|o\d)/i.test(model)) {
    body.max_completion_tokens = 40000;
    body.reasoning_effort = process.env.OPENAI_REASONING_EFFORT || 'medium';
  } else {
    body.max_completion_tokens = 16000;
    body.temperature = 0.7;
  }
  return body;
}

app.post('/api/generate-questions', async (req, res) => {
  try {
    const lang = LANGS.includes(req.body && req.body.lang) ? req.body.lang : 'ru';
    const requestedWeeks =
      Array.isArray(req.body && req.body.weeks) && req.body.weeks.length
        ? WEEK_TOPICS.filter((w) => req.body.weeks.includes(w.week))
        : WEEK_TOPICS;
    const totalQuestions = Number(req.body && req.body.totalQuestions)
      || requestedWeeks.length * (Number(req.body && req.body.perWeek) || 2);
    const counts = distributeCounts(requestedWeeks.length, totalQuestions);
    const levels = distributeDifficulty(counts);
    const weeksWithCounts = requestedWeeks
      .map((w, i) => Object.assign({}, w, { count: counts[i], difficulty: levels[i] }))
      .filter((w) => w.count > 0);

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return res
        .status(500)
        .json({ error: 'server_misconfigured', message: 'OPENAI_API_KEY не задан на сервере (.env)' });
    }
    const model = (process.env.OPENAI_MODEL || '').trim() || 'gpt-4o-mini';
    const prompt = buildPrompt(weeksWithCounts, lang);

    const upstream = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(buildModelRequest(model, prompt))
    });

    if (!upstream.ok) {
      const errText = await upstream.text();
      console.error('OpenAI error:', upstream.status, errText);
      return res.status(502).json({ error: 'upstream_error', message: `OpenAI вернул ${upstream.status}` });
    }

    const data = await upstream.json();
    const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    const parsed = extractJson(content);
    const cleaned = validateQuestions(parsed, requestedWeeks, lang);

    if (cleaned.length === 0) {
      return res.status(502).json({ error: 'invalid_json', message: 'Не удалось получить валидные вопросы от модели' });
    }

    res.json(cleaned);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'server_error', message: err.message });
  }
});

// Статистика использования: пишем в Supabase (сервер сам ничего не хранит,
// диск на бесплатном Render не постоянный). Если переменные окружения не
// заданы — просто не пишем, само прохождение теста при этом не ломается.
async function logResult(payload) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) {
    console.warn('Supabase не настроен — статистика не записана');
    return;
  }
  try {
    const resp = await fetch(`${url}/rest/v1/ict_test_results`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal'
      },
      body: JSON.stringify(payload)
    });
    if (!resp.ok) {
      console.error('Supabase insert failed:', resp.status, await resp.text());
    }
  } catch (err) {
    console.error('Supabase insert error:', err.message);
  }
}

app.post('/api/track-result', async (req, res) => {
  const b = req.body || {};
  // Когда рубежный идёт из банка, результат пишет только сам сервер
  // (/api/exam/finish): присланные браузером проценты не принимаем.
  if (b.mode === 'rk1' || b.mode === 'rk2') {
    let ready = true; // при сбое базы безопаснее не записать
    try { ready = await bank.examReady(b.mode, LANGS.includes(b.lang) ? b.lang : 'ru'); } catch (e) { ready = !e.missing; }
    if (ready) return res.status(409).json({ error: 'exam_server_only' });
  }
  const payload = {
    student_name: typeof b.studentName === 'string' ? b.studentName.trim().slice(0, 200) || null : null,
    mode: typeof b.mode === 'string' ? b.mode : 'unknown',
    week: Number.isInteger(b.week) ? b.week : null,
    lang: LANGS.includes(b.lang) ? b.lang : 'ru',
    total_questions: Number.isInteger(b.totalQuestions) ? b.totalQuestions : null,
    correct_answers: Number.isInteger(b.correctAnswers) ? b.correctAnswers : null,
    percent: Number.isInteger(b.percent) ? b.percent : null,
    grade_letter: typeof b.gradeLetter === 'string' ? b.gradeLetter : null,
    weak_weeks: Array.isArray(b.weakWeeks) ? b.weakWeeks : []
  };
  // Не блокируем ответ пользователю ошибкой статистики — если запись не
  // удалась, тест всё равно считается пройденным.
  await logResult(payload);
  res.json({ ok: true });
});

app.get('/api/stats', async (req, res) => {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) {
    return res.status(503).json({ error: 'not_configured', message: 'Supabase не настроен на сервере' });
  }
  try {
    const resp = await fetch(`${url}/rest/v1/ict_test_results?select=*&order=created_at.desc&limit=2000`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` }
    });
    if (!resp.ok) {
      const errText = await resp.text();
      console.error('Supabase fetch failed:', resp.status, errText);
      return res.status(502).json({ error: 'upstream_error', message: `Supabase вернул ${resp.status}` });
    }
    const rows = await resp.json();

    const total = rows.length;
    const avgPercent = total ? Math.round(rows.reduce((s, r) => s + (r.percent || 0), 0) / total) : 0;

    const byMode = {};
    const byLang = {};
    const byGrade = {};
    const weekCounts = {};

    rows.forEach((r) => {
      const mode = r.mode || 'unknown';
      if (!byMode[mode]) byMode[mode] = { count: 0, sumPercent: 0 };
      byMode[mode].count += 1;
      byMode[mode].sumPercent += r.percent || 0;

      const lang = r.lang || 'ru';
      byLang[lang] = (byLang[lang] || 0) + 1;

      const grade = r.grade_letter || 'unknown';
      byGrade[grade] = (byGrade[grade] || 0) + 1;

      const weak = Array.isArray(r.weak_weeks) ? r.weak_weeks : [];
      weak.forEach((w) => {
        if (w && Number.isInteger(w.week)) {
          weekCounts[w.week] = (weekCounts[w.week] || 0) + 1;
        }
      });
    });

    const byModeArr = Object.keys(byMode).map((m) => ({
      mode: m,
      count: byMode[m].count,
      avgPercent: Math.round(byMode[m].sumPercent / byMode[m].count)
    }));

    const weakWeeksRanked = Object.keys(weekCounts)
      .map((w) => ({ week: Number(w), count: weekCounts[w] }))
      .sort((a, b) => b.count - a.count || a.week - b.week);

    const recent = rows.slice(0, RECENT_LIMIT).map((r) => ({
      createdAt: r.created_at,
      studentName: r.student_name,
      mode: r.mode,
      week: r.week,
      lang: r.lang,
      percent: r.percent,
      gradeLetter: r.grade_letter
    }));

    res.json({ total, avgPercent, byMode: byModeArr, byLang, byGrade, weakWeeksRanked, recent });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'server_error', message: err.message });
  }
});

// ---------- Выгрузка последних тестирований в Excel ----------
// Заголовки и названия режимов — на языке интерфейса (параметр lang).
const EXPORT_I18N = {
  ru: {
    sheet: 'Результаты',
    headers: ['Дата и время', 'ФИО', 'Режим', 'Неделя', 'Язык', 'Вопросов', 'Верных ответов', 'Результат, %', 'Оценка', 'Слабые недели (<70%)'],
    modes: { full: 'Весь курс', rk1: '1 рубежный контроль', rk2: '2 рубежный контроль', week: 'По одной неделе' }
  },
  kk: {
    sheet: 'Нәтижелер',
    headers: ['Күні мен уақыты', 'Аты-жөні', 'Режим', 'Апта', 'Тіл', 'Сұрақ саны', 'Дұрыс жауаптар', 'Нәтиже, %', 'Баға', 'Әлсіз апталар (<70%)'],
    modes: { full: 'Барлық курс', rk1: '1-аралық бақылау', rk2: '2-аралық бақылау', week: 'Бір апта бойынша' }
  },
  en: {
    sheet: 'Results',
    headers: ['Date and time', 'Full name', 'Mode', 'Week', 'Language', 'Questions', 'Correct answers', 'Score, %', 'Grade', 'Weak weeks (<70%)'],
    modes: { full: 'Full course', rk1: 'Midterm check 1', rk2: 'Midterm check 2', week: 'Single week' }
  }
};
const LANG_LABELS = { ru: 'РУС', kk: 'ҚАЗ', en: 'ENG' };

// Excel хранит дату без часового пояса. Переводим UTC-время записи в пояс
// пользователя (страница передаёт его в параметре tz) и записываем «настенное»
// время в ячейку, чтобы в Excel стояло то же время, что видел студент.
function toLocalNaive(date, tz) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).formatToParts(date);
    const g = (type) => Number(parts.find((p) => p.type === type).value);
    return new Date(Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')));
  } catch (e) {
    return date; // неизвестный пояс — оставляем UTC
  }
}

app.get('/api/export', async (req, res) => {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) {
    return res.status(503).json({ error: 'not_configured', message: 'Supabase не настроен на сервере' });
  }
  // exceljs подключаем только здесь: если пакет ещё не установлен, остальные
  // функции сервиса (тест, статистика) продолжают работать.
  let ExcelJS;
  try {
    ExcelJS = require('exceljs');
  } catch (e) {
    console.error('exceljs не установлен:', e.message);
    return res.status(500).json({ error: 'server_misconfigured', message: 'На сервере не установлен пакет exceljs (выполните npm install)' });
  }
  try {
    const lang = LANGS.includes(req.query.lang) ? req.query.lang : 'ru';
    const tz = typeof req.query.tz === 'string' && req.query.tz ? req.query.tz.slice(0, 64) : 'UTC';
    const t = EXPORT_I18N[lang];

    const resp = await fetch(`${url}/rest/v1/ict_test_results?select=*&order=created_at.desc&limit=${EXPORT_LIMIT}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` }
    });
    if (!resp.ok) {
      console.error('Supabase export fetch failed:', resp.status, await resp.text());
      return res.status(502).json({ error: 'upstream_error', message: `Supabase вернул ${resp.status}` });
    }
    const rows = await resp.json();

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Makhambet AI ICT Test';
    wb.created = new Date();
    const ws = wb.addWorksheet(t.sheet, { views: [{ state: 'frozen', ySplit: 1 }] });
    const widths = [18, 34, 22, 9, 8, 11, 15, 14, 9, 28];
    ws.columns = t.headers.map((h, i) => ({ header: h, key: 'c' + i, width: widths[i] }));

    const headRow = ws.getRow(1);
    headRow.height = 32;
    headRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FF1D4A41' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD6E7E2' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
    });

    rows.forEach((r) => {
      const weak = (Array.isArray(r.weak_weeks) ? r.weak_weeks : [])
        .filter((w) => w && Number.isInteger(w.week))
        .sort((a, b) => a.week - b.week)
        .map((w) => (w.percent != null ? `${w.week} (${w.percent}%)` : String(w.week)))
        .join(', ');
      const created = r.created_at ? new Date(r.created_at) : null;
      ws.addRow([
        created && !isNaN(created) ? toLocalNaive(created, tz) : null,
        r.student_name || '',
        t.modes[r.mode] || r.mode || '',
        r.week != null ? r.week : null,
        LANG_LABELS[r.lang] || r.lang || '',
        r.total_questions != null ? r.total_questions : null,
        r.correct_answers != null ? r.correct_answers : null,
        r.percent != null ? r.percent : null,
        r.grade_letter || '',
        weak
      ]);
    });

    ws.getColumn(1).numFmt = 'dd.mm.yyyy hh:mm';
    [4, 5, 6, 7, 8, 9].forEach((c) => { ws.getColumn(c).alignment = { horizontal: 'center' }; });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: t.headers.length } };

    const buf = await wb.xlsx.writeBuffer();
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="ict-results.xlsx"',
      'Cache-Control': 'no-store'
    });
    res.send(Buffer.from(buf));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'server_error', message: err.message });
  }
});

// Лабораторные работы по паролю (PDF из приватного репозитория GitHub), см. labs.js
require('./labs')(app);

// Банк вопросов и рубежный контроль на оценку, см. bank.js
const bank = require('./bank')(app, {
  LANGS, LANG_NAMES, WEEK_TOPICS, buildPrompt, validateQuestions, extractJson, buildModelRequest,
  distributeCounts, distributeDifficulty, shuffled, logResult
});

app.get('/', (req, res) => {
  res.json({
    ok: true,
    service: 'ict-quiz-backend',
    endpoints: [
      'GET /health', 'POST /api/generate-questions', 'POST /api/track-result', 'GET /api/stats', 'GET /api/export',
      'POST /api/labs/login', 'GET /api/labs', 'GET /api/labs/file',
      'POST /api/exam/start', 'POST /api/exam/finish', 'POST /api/bank/login', 'GET /api/bank'
    ]
  });
});

app.get('/health', (req, res) => res.json({ ok: true }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`ICT quiz backend listening on port ${PORT}`));
