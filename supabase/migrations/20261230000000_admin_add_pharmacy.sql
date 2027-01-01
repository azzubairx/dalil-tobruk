-- Admin-created pharmacies for دليل طبرق.
-- Adds pharmacy_overrides.is_addition, an admin_create_pharmacy RPC that stores a
-- complete pharmacy record as an addition, and re-creates the override read/write
-- RPCs so they return is_addition. Apply after 20261225000000_reports_admin_overrides.sql.
--
-- Additions live beside ordinary overrides and are merged client-side into the
-- public directory by public/app.js. Existing table privileges and RLS stay in place;
-- all access remains through the SECURITY DEFINER RPCs below.

alter table public.pharmacy_overrides
  add column if not exists is_addition boolean not null default false;

-- Public: visible overrides and additions applied over the static dataset at runtime.
drop function if exists public.get_pharmacy_overrides();
create function public.get_pharmacy_overrides()
returns table (
  pharmacy_id text,
  patch jsonb,
  hidden boolean,
  updated_at timestamptz,
  is_addition boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select o.pharmacy_id, o.patch, o.hidden, o.updated_at, o.is_addition
  from public.pharmacy_overrides o
  order by o.pharmacy_id;
$$;

-- Admin: list every override and addition.
drop function if exists public.admin_list_overrides();
create function public.admin_list_overrides()
returns table (
  pharmacy_id text,
  patch jsonb,
  hidden boolean,
  updated_at timestamptz,
  is_addition boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_admin uuid := public.require_pharmacy_admin();
begin
  return query
  select o.pharmacy_id, o.patch, o.hidden, o.updated_at, o.is_addition
  from public.pharmacy_overrides o
  order by o.updated_at desc;
end;
$$;

-- Admin: create a new pharmacy as a complete record. The client sends the full
-- patch (without hidden) and the server generates the ph-xxxxxxxx identifier.
drop function if exists public.admin_create_pharmacy(jsonb, boolean);
create function public.admin_create_pharmacy(
  p_patch jsonb,
  p_hidden boolean default false
)
returns table (
  pharmacy_id text,
  patch jsonb,
  hidden boolean,
  updated_at timestamptz,
  is_addition boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin uuid := public.require_pharmacy_admin();
  v_patch jsonb := coalesce(p_patch, '{}'::jsonb);
  v_name text;
  v_id text;
  v_attempt integer := 0;
begin
  if jsonb_typeof(v_patch) is distinct from 'object' then
    raise exception 'invalid_patch' using errcode = '22023';
  end if;

  if jsonb_typeof(v_patch->'name') is distinct from 'string'
     or jsonb_typeof(v_patch->'area') is distinct from 'string'
     or jsonb_typeof(v_patch->'address') is distinct from 'string'
     or btrim(v_patch->>'name') = ''
     or btrim(v_patch->>'area') = ''
     or btrim(v_patch->>'address') = '' then
    raise exception 'missing_required_fields' using errcode = '22023';
  end if;

  perform public.validate_pharmacy_patch(v_patch);
  v_name := btrim(v_patch->>'name');

  if exists (
    select 1
    from public.pharmacy_overrides o
    where o.is_addition
      and lower(btrim(o.patch->>'name')) = lower(v_name)
  ) then
    raise exception 'duplicate_pharmacy_name' using errcode = '23505';
  end if;

  loop
    v_attempt := v_attempt + 1;
    if v_attempt > 20 then
      raise exception 'id_generation_failed' using errcode = '55000';
    end if;
    v_id := 'ph-' || substr(
      md5(random()::text || clock_timestamp()::text || v_attempt::text || v_name),
      1,
      8
    );
    exit when not exists (
      select 1 from public.pharmacy_overrides o where o.pharmacy_id = v_id
    );
  end loop;

  return query
  insert into public.pharmacy_overrides as o
    (pharmacy_id, patch, hidden, is_addition, updated_by, updated_at)
  values
    (v_id, v_patch, coalesce(p_hidden, false), true, v_admin, now())
  returning o.pharmacy_id, o.patch, o.hidden, o.updated_at, o.is_addition;
end;
$$;

-- Admin: update an override or an addition. is_addition is preserved on conflict.
drop function if exists public.admin_upsert_pharmacy_override(text, jsonb, boolean);
create function public.admin_upsert_pharmacy_override(
  p_pharmacy_id text,
  p_patch jsonb,
  p_hidden boolean default false
)
returns table (
  pharmacy_id text,
  patch jsonb,
  hidden boolean,
  updated_at timestamptz,
  is_addition boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin uuid := public.require_pharmacy_admin();
  v_pharmacy text := btrim(coalesce(p_pharmacy_id, ''));
  v_patch jsonb := coalesce(p_patch, '{}'::jsonb);
begin
  if char_length(v_pharmacy) < 2 or char_length(v_pharmacy) > 80 then
    raise exception 'invalid_pharmacy_id' using errcode = '22023';
  end if;
  perform public.validate_pharmacy_patch(v_patch);

  return query
  insert into public.pharmacy_overrides as o
    (pharmacy_id, patch, hidden, updated_by, updated_at)
  values
    (v_pharmacy, v_patch, coalesce(p_hidden, false), v_admin, now())
  on conflict on constraint pharmacy_overrides_pkey do update
    set patch = excluded.patch,
        hidden = excluded.hidden,
        updated_by = excluded.updated_by,
        updated_at = now()
  returning o.pharmacy_id, o.patch, o.hidden, o.updated_at, o.is_addition;
end;
$$;

-- Function privileges for re-created and new RPCs.
revoke all on function public.get_pharmacy_overrides() from public, anon, authenticated;
revoke all on function public.admin_list_overrides() from public, anon, authenticated;
revoke all on function public.admin_upsert_pharmacy_override(text, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.admin_create_pharmacy(jsonb, boolean) from public, anon, authenticated;

grant execute on function public.get_pharmacy_overrides() to authenticated;
grant execute on function public.admin_list_overrides() to authenticated;
grant execute on function public.admin_upsert_pharmacy_override(text, jsonb, boolean) to authenticated;
grant execute on function public.admin_create_pharmacy(jsonb, boolean) to authenticated;
