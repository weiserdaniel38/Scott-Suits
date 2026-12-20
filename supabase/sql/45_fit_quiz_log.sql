-- Fit questionnaire answers (Daniel, 2026-12-20: save every questionnaire
-- with the client it's compared to, so the estimate can be tuned on real
-- answers). Written only by the order-measurements edge function
-- (action save_fit_quiz, shop admin only). Applied 2026-12-20.
create table if not exists public.fit_quiz_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  client_id uuid,
  client_name text,
  answers jsonb not null,
  estimate jsonb,
  saved jsonb
);
alter table public.fit_quiz_log enable row level security;
revoke all on public.fit_quiz_log from public, anon, authenticated;
