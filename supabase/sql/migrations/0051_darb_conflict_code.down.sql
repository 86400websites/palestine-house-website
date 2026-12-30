-- Rollback of 0051: restores the 40001 code, and with it the endless retry
-- described there. Use it only to return to the exact earlier functions; the
-- application understands both codes. Run it before 0050, 0049 and 0047 down.
begin;
do $$
declare f record;
begin
  for f in
    select pg_get_functiondef(p.oid) as def from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
      and p.proname like 'planning\_%' and p.prosrc like '%''PT409''%'
  loop
    execute replace(f.def, '''PT409''', '''40001''');
  end loop;
end;
$$;
commit;
