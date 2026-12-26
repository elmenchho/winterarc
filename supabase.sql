-- Einmal im Supabase SQL-Editor ausführen. Jeder Nutzer sieht nur seine eigene Zeile.
create table if not exists public.app_state (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  rev integer not null default 1,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.app_state enable row level security;
revoke all on public.app_state from anon;
grant select, insert, update on public.app_state to authenticated;
drop policy if exists "eigene lesen" on public.app_state;
drop policy if exists "eigene anlegen" on public.app_state;
drop policy if exists "eigene aendern" on public.app_state;
create policy "eigene lesen" on public.app_state for select to authenticated using ((select auth.uid()) = user_id);
create policy "eigene anlegen" on public.app_state for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "eigene aendern" on public.app_state for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
