create table if not exists public.aeroam_user_data (
  user_id uuid primary key references auth.users (id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.aeroam_user_data enable row level security;

grant select, insert, update on public.aeroam_user_data to authenticated;

drop policy if exists "Users can read their own AeroAM data" on public.aeroam_user_data;
drop policy if exists "Users can insert their own AeroAM data" on public.aeroam_user_data;
drop policy if exists "Users can update their own AeroAM data" on public.aeroam_user_data;

create policy "Users can read their own AeroAM data"
  on public.aeroam_user_data for select
  using (auth.uid() = user_id);

create policy "Users can insert their own AeroAM data"
  on public.aeroam_user_data for insert
  with check (auth.uid() = user_id);

create policy "Users can update their own AeroAM data"
  on public.aeroam_user_data for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
