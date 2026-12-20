-- ----------------------------------------------------------------
-- Trove – DMs: objectionable-content filter (#97)
-- Run in: Dashboard → SQL Editor → New query → Run
-- Needs 035_dm_threads.sql and 048_dm_report_block.sql first.
-- ----------------------------------------------------------------

-- App Review guideline 1.2: user-to-user messages need a filter for
-- objectionable content. This one runs in the database, as BEFORE
-- INSERT/UPDATE triggers on both places a DM can be written:
--
--   * public.shares   (what the app sends through today)
--   * public.messages (035, once #92/#93 move the app over)
--
-- A trigger fires for every write, whether it comes from the app, a
-- modified client or the REST API, so there's no way around it short of
-- the service role.
--
-- Flagged messages are REJECTED, not masked or held:
--   * The sender finds out at once and can reword. Nothing is stored, so
--     nothing objectionable is ever delivered or kept.
--   * Masking (f***) still delivers the intent of a slur or a threat, and
--     it changes someone's words without telling them.
--   * Holding a message for review would add a second queue for one
--     person to clear, and conversations would stall while it waits.
--     Reports (048) already cover what the filter misses.
--
-- The list is a table, content_filter_terms. Add, edit or disable rows
-- in Table Editor and they apply to the next message, with no migration.
-- It targets slurs, threats and self-harm encouragement, not everyday
-- swearing between friends. The seed list is deliberately short.

do $$
begin
  if to_regclass('public.messages') is null or to_regclass('public.reports') is null then
    raise exception 'Run 035_dm_threads.sql and 048_dm_report_block.sql before 049_dm_content_filter.sql';
  end if;
end;
$$;

create table if not exists public.content_filter_terms (
  id         bigint generated always as identity primary key,
  -- kind = 'word': a whole word or phrase, matched case-insensitively at
  --   word boundaries, plus common endings (s, es, z, ed, er, ers, ing).
  --   "ass" doesn't match "class".
  -- kind = 'pattern': a Postgres regular expression (~* syntax) for
  --   spellings a word can't catch. Test one first in the SQL editor:
  --   select public.content_filter_match('some text');
  term       text not null check (char_length(btrim(term)) > 0),
  kind       text not null default 'word' check (kind in ('word', 'pattern')),
  category   text not null default 'other'
             check (category in ('slur', 'threat', 'self_harm', 'sexual', 'other')),
  enabled    boolean not null default true,
  note       text,
  created_at timestamptz not null default now(),
  unique (kind, term)
);

-- No client policies: the app can't read the list, so it can't be used
-- as a guide to getting around it.
alter table public.content_filter_terms enable row level security;

-- Lower-cases the text and undoes common character swaps (0→o, 1→i,
-- 3→e, 4→a, 5→s, 7→t, @→a, $→s, !→i, and a curly ’ to '), so "n1gg3r" reads as the word it
-- spells. Word matches run on this; patterns run on both this and the
-- original lower-cased text.
create or replace function public.content_filter_normalize(p_text text)
returns text
language sql
immutable
as $$
  select translate(lower(coalesce(p_text, '')), '013457@$!’', 'oieastasi''');
$$;

-- The first enabled term the text matches, or null if it's clean.
-- SECURITY DEFINER so it can read content_filter_terms, which clients can't.
create or replace function public.content_filter_match(p_text text)
returns public.content_filter_terms
language sql
security definer
set search_path = public
stable
as $$
  select t.*
  from public.content_filter_terms t
  where t.enabled
    and coalesce(p_text, '') <> ''
    and (
      (t.kind = 'word'
        and public.content_filter_normalize(p_text)
            ~* ('\m' || regexp_replace(lower(btrim(t.term)), '([.^$*+?()\[\]{}|\\])', '\\\1', 'g')
                || '(s|es|z|ed|er|ers|ing)?\M'))
      or (t.kind = 'pattern'
        and (lower(p_text) ~* t.term or public.content_filter_normalize(p_text) ~* t.term))
    )
  order by t.id
  limit 1;
$$;

revoke execute on function public.content_filter_match(text) from public, anon, authenticated;

-- Raised to the client as SQLSTATE TR001 with this message. The app
-- recognizes the code (mobile/src/lib/moderation.ts), never the term.
create or replace function public.content_filter_check(p_text text)
returns void
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  if (public.content_filter_match(p_text)).id is not null then
    raise exception 'objectionable content'
      using errcode = 'TR001',
            hint = 'This message contains language that isn''t allowed on Trove.';
  end if;
end;
$$;

revoke execute on function public.content_filter_check(text) from public, anon, authenticated;

-- What to check in a row: the text, plus the product snapshot's name and
-- brand, which the client also writes and the recipient sees.
create or replace function public.dm_filter_shares()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.content_filter_check(concat_ws(' ',
    new.message, new.product_data->>'name', new.product_data->>'brand'));
  return new;
end;
$$;

create or replace function public.dm_filter_messages()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.content_filter_check(concat_ws(' ',
    new.body, new.product_data->>'name', new.product_data->>'brand'));
  return new;
end;
$$;

-- UPDATE too: shares_update (003) lets the recipient update their rows,
-- and that policy doesn't restrict which columns.
drop trigger if exists dm_filter_shares on public.shares;
create trigger dm_filter_shares
  before insert or update of message, product_data on public.shares
  for each row execute function public.dm_filter_shares();

drop trigger if exists dm_filter_messages on public.messages;
create trigger dm_filter_messages
  before insert or update of body, product_data on public.messages
  for each row execute function public.dm_filter_messages();

-- ----------------------------------------------------------------
-- Seed list. Slurs, threats and self-harm encouragement. Sam: add to it
-- in Table Editor → content_filter_terms. Set enabled = false to switch a
-- row off (for example a false positive) without losing it.
-- ----------------------------------------------------------------
insert into public.content_filter_terms (term, kind, category) values
  -- Racial and ethnic slurs
  -- Left out on purpose, too many innocent uses: "chink" (in the armor),
  -- "coon" (raccoon). Add them if they turn up in reports.
  ('nigger', 'word', 'slur'), ('nigga', 'word', 'slur'),
  ('gook', 'word', 'slur'), ('spic', 'word', 'slur'), ('wetback', 'word', 'slur'),
  ('kike', 'word', 'slur'), ('raghead', 'word', 'slur'), ('towelhead', 'word', 'slur'),
  ('sand nigger', 'word', 'slur'), ('beaner', 'word', 'slur'),
  ('paki', 'word', 'slur'), ('gyppo', 'word', 'slur'), ('jigaboo', 'word', 'slur'),
  -- Anti-LGBTQ slurs
  ('faggot', 'word', 'slur'), ('fag', 'word', 'slur'), ('dyke', 'word', 'slur'),
  ('tranny', 'word', 'slur'),
  -- Ableist slurs
  ('retard', 'word', 'slur'), ('retarded', 'word', 'slur'),
  -- Threats and self-harm encouragement
  ('kill yourself', 'word', 'self_harm'), ('kys', 'word', 'self_harm'),
  ('go die', 'word', 'self_harm'), ('hang yourself', 'word', 'self_harm'),
  ('i will kill you', 'word', 'threat'), ('i''ll kill you', 'word', 'threat'),
  ('i will rape you', 'word', 'threat'), ('i''ll rape you', 'word', 'threat'),
  -- Spaced or dotted spellings of the worst terms ("k y s", "n.i.g.g.e.r")
  ('\mk[\s._-]+y[\s._-]+s\M', 'pattern', 'self_harm'),
  ('\mn[\s._-]*[i1!][\s._-]*g[\s._-]*g[\s._-]*(e[\s._-]*r|a)[sz]?\M', 'pattern', 'slur'),
  ('\mf[\s._-]*[a@4][\s._-]*g[\s._-]*g[\s._-]*[o0][\s._-]*t[sz]?\M', 'pattern', 'slur')
on conflict do nothing;
