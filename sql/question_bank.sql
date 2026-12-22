-- Банк вопросов и сессии рубежного контроля. Выполнить один раз:
-- Supabase → SQL Editor → New query → вставить → Run. Повторный запуск безопасен.

create table if not exists public.ict_questions (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  week smallint not null check (week between 1 and 15),
  lang text not null check (lang in ('ru','kk','en')),
  difficulty text not null check (difficulty in ('easy','medium','hard')),
  question text not null,
  options jsonb not null,
  correct_index smallint not null check (correct_index between 0 and 3),
  explanation text not null default '',
  status text not null default 'new' check (status in ('new','approved','rejected')),
  source text not null default 'model' check (source in ('model','calc')),
  hash text not null unique
);
create index if not exists ict_questions_pick on public.ict_questions (lang, week, status, difficulty);

create table if not exists public.ict_exam_sessions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  student_name text not null,
  mode text not null check (mode in ('rk1','rk2')),
  lang text not null,
  questions jsonb not null,
  answers jsonb,
  finished_at timestamptz,
  result jsonb
);

-- Доступ только у сервера (ключ service_role); из браузера таблицы закрыты.
alter table public.ict_questions enable row level security;
alter table public.ict_exam_sessions enable row level security;
revoke all on public.ict_questions, public.ict_exam_sessions from anon, authenticated;
grant all on public.ict_questions, public.ict_exam_sessions to service_role;
