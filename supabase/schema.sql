-- Listr database (Supabase project "Listr"). Safe to run more than once.

-- Who may use the AI (it runs on Steven's Anthropic API key). Add an email here to approve an account.
create table if not exists public.allowed_emails (
  email text primary key check (email = lower(email)),
  added_at timestamptz not null default now()
);
alter table public.allowed_emails enable row level security;
-- no policies: only the database owner / dashboard can read or change this list

create or replace function public.is_allowed()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.allowed_emails where email = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;
revoke all on function public.is_allowed() from public, anon;
grant execute on function public.is_allowed() to authenticated;

-- One row per listing
create table if not exists public.listings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  kind text not null default 'clothing' check (kind in ('clothing', 'book', 'other')),
  title text not null default '',
  description text not null default '',
  details jsonb not null default '{}'::jsonb,
  price_low numeric,
  price_high numeric,
  price_note text not null default '',
  checks jsonb not null default '[]'::jsonb,
  notes text not null default '',
  status text not null default 'draft' check (status in ('draft', 'listed', 'sold')),
  photo_paths text[] not null default '{}'
);
create index if not exists listings_user_created on public.listings (user_id, created_at desc);
alter table public.listings enable row level security;

drop policy if exists "own listings: read" on public.listings;
create policy "own listings: read" on public.listings for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "own listings: add" on public.listings;
create policy "own listings: add" on public.listings for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "own listings: change" on public.listings;
create policy "own listings: change" on public.listings for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own listings: delete" on public.listings;
create policy "own listings: delete" on public.listings for delete to authenticated using (user_id = (select auth.uid()));

create or replace function public.listings_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
drop trigger if exists listings_touch on public.listings;
create trigger listings_touch before update on public.listings for each row execute function public.listings_touch();

-- One row per AI call (for the daily safety limit and to see usage)
create table if not exists public.generations (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  model text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0
);
create index if not exists generations_user_created on public.generations (user_id, created_at desc);
alter table public.generations enable row level security;
drop policy if exists "own generations: read" on public.generations;
create policy "own generations: read" on public.generations for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "own generations: add" on public.generations;
create policy "own generations: add" on public.generations for insert to authenticated with check (user_id = (select auth.uid()) and (select public.is_allowed()));

-- Listing photos (small copies for history), private, one folder per user
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('listing-photos', 'listing-photos', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "listing photos: read own" on storage.objects;
create policy "listing photos: read own" on storage.objects for select to authenticated
  using (bucket_id = 'listing-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "listing photos: add own" on storage.objects;
create policy "listing photos: add own" on storage.objects for insert to authenticated
  with check (bucket_id = 'listing-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "listing photos: delete own" on storage.objects;
create policy "listing photos: delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'listing-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Table access for signed-in people (new Supabase projects don't grant this automatically).
-- Row security above still limits everyone to their own rows.
grant usage on schema public to authenticated;
grant select, insert, update, delete on table public.listings to authenticated;
grant select, insert on table public.generations to authenticated;
grant usage, select on sequence public.generations_id_seq to authenticated;
revoke all on table public.allowed_emails from anon, authenticated;
revoke all on table public.listings from anon;
revoke all on table public.generations from anon;

-- Admins (Steven) can set a new password for an approved account from Listr > Settings.
-- Needed because Supabase's free email sender can't deliver password-reset emails.
alter table public.allowed_emails add column if not exists is_admin boolean not null default false;
update public.allowed_emails set is_admin = true where email = 'steven@stevenmelin.com';

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.allowed_emails where is_admin and email = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

create or replace function public.admin_set_password(target_email text, new_password text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  t text := lower(trim(target_email));
  n int;
begin
  if not public.is_admin() then raise exception 'Only an admin can reset passwords.'; end if;
  if length(coalesce(new_password, '')) < 8 then raise exception 'The new password must be at least 8 characters.'; end if;
  if not exists (select 1 from public.allowed_emails where email = t) then raise exception '% is not an approved Listr account.', t; end if;
  update auth.users
     set encrypted_password = extensions.crypt(new_password, extensions.gen_salt('bf')), updated_at = now()
   where lower(email) = t;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'No Listr account exists yet for %. They need to tap "Create account" first.', t; end if;
end;
$$;
revoke all on function public.admin_set_password(text, text) from public, anon;
grant execute on function public.admin_set_password(text, text) to authenticated;

-- Background writing: the server records progress on the listing itself, so the app can switch away and come back.
alter table public.listings add column if not exists gen_state text not null default 'done' check (gen_state in ('uploading', 'working', 'done', 'error'));
alter table public.listings add column if not exists gen_error text not null default '';
alter table public.listings add column if not exists gen_started_at timestamptz;
alter table public.listings add column if not exists gen_request jsonb not null default '{}'::jsonb;
