'use strict';

// Лабораторные работы по паролю.
//
// PDF лежат в ПРИВАТНОМ репозитории GitHub. Сервер читает их токеном «только
// чтение» и отдаёт студенту после проверки пароля. Токен GitHub и пароль живут
// только в переменных окружения Render — ни в странице, ни в публичном
// репозитории их нет.
//
// Переменные окружения:
//   LABS_PASSWORD        общий пароль для студентов (обязательно; лучше 12+ символов)
//   LABS_GITHUB_REPO     «владелец/репозиторий» с лабораторными, например ramazanovavs/ict-labs
//   LABS_GITHUB_TOKEN    fine-grained токен GitHub, доступ Contents: Read-only к этому репозиторию
//   LABS_GITHUB_PATH     папка внутри репозитория (по умолчанию — корень)
//   LABS_GITHUB_BRANCH   ветка (по умолчанию — основная ветка репозитория)
//   LABS_SESSION_HOURS   сколько часов действует вход (по умолчанию 12)
//   LABS_MAX_FAILS       неверных паролей с одного IP за 15 минут до блокировки (по умолчанию 20)
//   LABS_LIST_TTL_SECONDS как часто (сек.) перечитывать список файлов из GitHub (по умолчанию 120)
//
// Имя файла начинается с номера недели курса: 01_Системы_счисления.pdf,
// lab3.pdf, «Лаб 12 — Презентации.pdf». На одну неделю можно положить несколько файлов.
//
// Казахские версии лежат рядом, в подпапке kk/ (имя тоже начинается с номера недели).
// GET /api/labs?lang=kk отдаёт их; для недель без казахского файла — русский.

const crypto = require('crypto');

const WEEK_MIN = 1;
const WEEK_MAX = 15;
const KK_DIR = 'kk';
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const FILE_CACHE_MAX_FILES = 8;
const FILE_CACHE_MAX_BYTES = 40 * 1024 * 1024;
const MAX_PDF_BYTES = 25 * 1024 * 1024;
const GITHUB_TIMEOUT_MS = 20000;

function sha256(s) {
  return crypto.createHash('sha256').update(String(s)).digest();
}

// Сравнение за постоянное время: хэшируем обе строки, поэтому длина пароля не утекает.
function safeEqual(a, b) {
  return crypto.timingSafeEqual(sha256(a), sha256(b));
}

function readConfig(env) {
  const hours = Number(env.LABS_SESSION_HOURS);
  const maxFails = parseInt(env.LABS_MAX_FAILS, 10);
  const delay = Number(env.LABS_FAIL_DELAY_MS);
  const ttl = env.LABS_LIST_TTL_SECONDS === undefined || env.LABS_LIST_TTL_SECONDS === '' ? 120 : Number(env.LABS_LIST_TTL_SECONDS);
  return {
    password: env.LABS_PASSWORD || '',
    repo: (env.LABS_GITHUB_REPO || '').trim(),
    token: env.LABS_GITHUB_TOKEN || '',
    dir: (env.LABS_GITHUB_PATH || '').replace(/^\/+|\/+$/g, ''),
    branch: (env.LABS_GITHUB_BRANCH || '').trim(),
    apiBase: (env.LABS_GITHUB_API || 'https://api.github.com').replace(/\/+$/, ''),
    hours: hours > 0 ? hours : 12,
    maxFails: maxFails > 0 ? maxFails : 20,
    failDelayMs: Number.isFinite(delay) && delay >= 0 ? delay : 600,
    listTtlMs: Number.isFinite(ttl) && ttl >= 0 ? ttl * 1000 : 120000
  };
}

function isConfigured(c) {
  return !!(c.password && c.token && /^[\w.-]+\/[\w.-]+$/.test(c.repo));
}

// Токен сессии: «<время окончания, мс>.<подпись HMAC>». Ключ подписи выводится из
// пароля, поэтому смена LABS_PASSWORD сразу отзывает все выданные токены.
function sign(c, exp) {
  const key = sha256('ict-labs-session|' + c.password);
  return crypto.createHmac('sha256', key).update('exp:' + exp).digest('base64url');
}

function issueToken(c, now) {
  const exp = Math.floor(now + c.hours * 3600 * 1000);
  return { token: `${exp}.${sign(c, exp)}`, expiresAt: exp };
}

function checkToken(c, token) {
  const m = /^(\d{10,16})\.([A-Za-z0-9_-]{43})$/.exec(typeof token === 'string' ? token : '');
  if (!m) return false;
  const exp = Number(m[1]);
  if (!(exp > Date.now())) return false;
  const given = Buffer.from(m[2]);
  const good = Buffer.from(sign(c, exp));
  return given.length === good.length && crypto.timingSafeEqual(given, good);
}

// Номер недели — первое число в начале имени файла (после возможных букв/пробелов).
function weekOf(name) {
  const m = /^\D{0,30}?(\d{1,2})(?!\d)/.exec(name);
  if (!m) return null;
  const w = Number(m[1]);
  return w >= WEEK_MIN && w <= WEEK_MAX ? w : null;
}

class UpstreamError extends Error {
  constructor(kind, status) {
    super(kind);
    this.kind = kind;
    this.status = status;
  }
}

const UPSTREAM_MESSAGES = {
  auth: 'Сервер не смог войти в репозиторий с лабораторными (проверьте токен GitHub)',
  not_found: 'Репозиторий или папка с лабораторными не найдены',
  network: 'Нет связи с GitHub',
  too_big: 'Файл слишком большой',
  bad_file: 'Файл в репозитории не является PDF',
  http: 'GitHub вернул ошибку'
};

function contentsUrl(c, path) {
  const p = path ? '/' + path.split('/').map(encodeURIComponent).join('/') : '';
  const ref = c.branch ? `?ref=${encodeURIComponent(c.branch)}` : '';
  return `${c.apiBase}/repos/${c.repo}/contents${p}${ref}`;
}

async function githubGet(c, path, accept) {
  let resp;
  try {
    resp = await fetch(contentsUrl(c, path), {
      headers: {
        Authorization: `Bearer ${c.token}`,
        Accept: accept,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'ict-quiz-backend'
      },
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS)
    });
  } catch (e) {
    throw new UpstreamError('network', 0);
  }
  if (resp.status === 401 || resp.status === 403) throw new UpstreamError('auth', resp.status);
  if (resp.status === 404) throw new UpstreamError('not_found', 404);
  if (!resp.ok) throw new UpstreamError('http', resp.status);
  return resp;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = function registerLabs(app, env = process.env) {
  const listCache = new Map(); // «репозиторий|папка|ветка» -> { at, items }
  const fileCache = new Map(); // sha -> Buffer (порядок вставки = порядок давности)
  const inflight = new Map(); // sha -> Promise<Buffer>
  const fails = new Map(); // ip -> { n, since }

  function noStore(res) {
    res.set('Cache-Control', 'no-store');
  }

  function lockedFor(c, ip, now) {
    const f = fails.get(ip);
    if (!f) return 0;
    if (now - f.since > FAIL_WINDOW_MS) {
      fails.delete(ip);
      return 0;
    }
    return f.n >= c.maxFails ? Math.ceil((f.since + FAIL_WINDOW_MS - now) / 1000) : 0;
  }

  function noteFail(ip, now) {
    const f = fails.get(ip);
    if (!f || now - f.since > FAIL_WINDOW_MS) fails.set(ip, { n: 1, since: now });
    else f.n += 1;
    if (fails.size > 5000) {
      for (const [k, v] of fails) if (now - v.since > FAIL_WINDOW_MS) fails.delete(k);
    }
  }

  async function listDir(c, dir) {
    const key = [c.repo, dir, c.branch].join('|');
    const now = Date.now();
    const cached = listCache.get(key);
    if (cached && now - cached.at < c.listTtlMs) return cached.items;
    try {
      const resp = await githubGet(c, dir, 'application/vnd.github+json');
      const data = await resp.json();
      if (!Array.isArray(data)) throw new UpstreamError('not_found', 200);
      const items = [];
      for (const e of data) {
        if (!e || e.type !== 'file' || typeof e.name !== 'string' || !/\.pdf$/i.test(e.name)) continue;
        if (typeof e.size === 'number' && e.size > MAX_PDF_BYTES) continue;
        const week = weekOf(e.name);
        if (week === null) continue;
        items.push({
          week,
          name: e.name,
          path: (dir ? dir + '/' : '') + e.name,
          title: e.name.replace(/\.pdf$/i, ''),
          size: e.size || 0,
          sha: String(e.sha || e.name)
        });
      }
      // Внутри недели — по названию без «.pdf», чтобы «03_Сети» шло раньше «03_Сети_доп».
      items.sort((a, b) => a.week - b.week || a.title.localeCompare(b.title, 'ru', { numeric: true }));
      listCache.set(key, { at: now, items });
      return items;
    } catch (e) {
      // GitHub временно недоступен — отдаём последний удачный список, если он есть.
      if (cached) {
        console.warn('[labs] GitHub недоступен, использую прошлый список:', e.message);
        return cached.items;
      }
      throw e;
    }
  }

  const listFiles = (c) => listDir(c, c.dir);

  // Казахские файлы. Нет папки или GitHub не ответил — пустой список: студент получит русский файл.
  async function listKk(c) {
    try {
      return await listDir(c, (c.dir ? c.dir + '/' : '') + KK_DIR);
    } catch (e) {
      if (!(e instanceof UpstreamError)) throw e;
      if (e.kind !== 'not_found') console.warn('[labs] казахские файлы недоступны:', e.message);
      return [];
    }
  }

  async function listFor(c, lang) {
    const [ru, kk] = await Promise.all([listFiles(c), lang === 'kk' ? listKk(c) : []]);
    const have = new Set(kk.map((f) => f.week));
    return kk.concat(ru.filter((f) => !have.has(f.week))).sort((a, b) => a.week - b.week);
  }

  function getPdf(c, item) {
    const hit = fileCache.get(item.sha);
    if (hit) {
      fileCache.delete(item.sha);
      fileCache.set(item.sha, hit);
      return Promise.resolve(hit);
    }
    if (inflight.has(item.sha)) return inflight.get(item.sha);
    const p = (async () => {
      const resp = await githubGet(c, item.path, 'application/vnd.github.raw+json');
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length > MAX_PDF_BYTES) throw new UpstreamError('too_big', 413);
      if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new UpstreamError('bad_file', 200);
      fileCache.set(item.sha, buf);
      let total = 0;
      for (const b of fileCache.values()) total += b.length;
      while (fileCache.size > FILE_CACHE_MAX_FILES || (total > FILE_CACHE_MAX_BYTES && fileCache.size > 1)) {
        const oldest = fileCache.keys().next().value;
        total -= fileCache.get(oldest).length;
        fileCache.delete(oldest);
      }
      return buf;
    })().finally(() => inflight.delete(item.sha));
    inflight.set(item.sha, p);
    return p;
  }

  function fail(res, err) {
    if (err instanceof UpstreamError) {
      console.error('[labs] ошибка GitHub:', err.kind, err.status);
      return res.status(502).json({
        error: 'upstream_error',
        reason: err.kind,
        message: UPSTREAM_MESSAGES[err.kind] || UPSTREAM_MESSAGES.http
      });
    }
    console.error('[labs]', err);
    return res.status(500).json({ error: 'server_error', message: 'Внутренняя ошибка сервера' });
  }

  function requireSession(req, res, next) {
    const c = readConfig(env);
    noStore(res);
    if (!isConfigured(c)) {
      return res.status(503).json({ error: 'not_configured', message: 'Лабораторные не настроены на сервере' });
    }
    const m = /^Bearer\s+(\S+)$/i.exec(req.get('authorization') || '');
    if (!m || !checkToken(c, m[1])) {
      return res.status(401).json({ error: 'unauthorized' });
    }
    req.labs = c;
    return next();
  }

  app.post('/api/labs/login', async (req, res) => {
    const c = readConfig(env);
    noStore(res);
    if (!isConfigured(c)) {
      return res.status(503).json({ error: 'not_configured', message: 'Лабораторные не настроены на сервере' });
    }
    const ip = req.ip || 'unknown';
    const now = Date.now();
    const wait = lockedFor(c, ip, now);
    if (wait > 0) {
      res.set('Retry-After', String(wait));
      return res.status(429).json({ error: 'too_many_attempts', retryAfter: wait });
    }
    const pw = req.body && typeof req.body.password === 'string' ? req.body.password : '';
    if (pw && pw.length <= 200 && safeEqual(pw, c.password)) {
      fails.delete(ip);
      return res.json(issueToken(c, now));
    }
    noteFail(ip, now);
    await sleep(c.failDelayMs); // замедляем подбор
    return res.status(401).json({ error: 'wrong_password' });
  });

  app.get('/api/labs', requireSession, async (req, res) => {
    try {
      const items = await listFor(req.labs, req.query.lang);
      res.json({
        files: items.map((f) => ({ week: f.week, name: f.name, title: f.title, size: f.size, v: f.sha.slice(0, 8) }))
      });
    } catch (err) {
      fail(res, err);
    }
  });

  app.get('/api/labs/file', requireSession, async (req, res) => {
    try {
      const name = typeof req.query.name === 'string' ? req.query.name : '';
      // Отдаём только то, что есть в списке репозитория: произвольные пути исключены.
      const item = (await listFor(req.labs, req.query.lang)).find((f) => f.name === name);
      if (!item) return res.status(404).json({ error: 'not_found' });
      const buf = await getPdf(req.labs, item);
      const ascii = item.name.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(item.name)}`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      return res.send(buf);
    } catch (err) {
      return fail(res, err);
    }
  });
};

module.exports.weekOf = weekOf;
