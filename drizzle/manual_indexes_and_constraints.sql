-- ============================================================================
-- Índices, UNIQUEs e Foreign Keys (Lote 5) — script idempotente para o Supabase.
-- Reflete o que está declarado em drizzle/schema.ts.
--
-- Seguro para reexecutar: índices usam IF NOT EXISTS; constraints só são criadas
-- se ainda não existirem em pg_constraint. Se houver dados que violem uma
-- constraint (duplicatas / órfãos), ela é PULADA com um NOTICE (sem abortar o
-- script) — corrija os dados indicados e rode novamente.
-- ============================================================================

-- ---------------------------------------------------------------- Índices --
CREATE INDEX IF NOT EXISTS idx_events_user_date
  ON events (userid, date);

CREATE INDEX IF NOT EXISTS idx_events_user_workplace_date
  ON events (userid, workplaceid, date);

-- -------------------------------------------------------- UNIQUE constraints --
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT * FROM (VALUES
      ('diary_entries',      'uq_diary_entries_user_date',
       'userid, date'),
      ('monthly_adjustments','uq_monthly_adjustments_user_workplace_year_month',
       'userid, workplaceid, year, month'),
      ('agenda_managers',    'uq_agenda_managers_user_owner',
       'user_id, owner_id')
    ) AS t(tbl, cname, cols)
  LOOP
    IF to_regclass('public.' || c.tbl) IS NULL THEN
      RAISE NOTICE 'Tabela % não existe — % ignorada', c.tbl, c.cname;
    ELSIF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.cname) THEN
      RAISE NOTICE 'Constraint % já existe — ignorada', c.cname;
    ELSE
      BEGIN
        EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I UNIQUE (%s)', c.tbl, c.cname, c.cols);
        RAISE NOTICE 'Constraint % criada', c.cname;
      EXCEPTION WHEN unique_violation THEN
        RAISE NOTICE 'Constraint % NÃO criada: existem duplicatas em % (%). Remova-as e rode novamente.',
          c.cname, c.tbl, c.cols;
      END;
    END IF;
  END LOOP;
END $$;

-- ------------------------------------------------------------ Foreign Keys --
-- Criadas como NOT VALID (passam a valer para novas linhas) e depois validadas;
-- se houver linhas órfãs, a validação é pulada com NOTICE e a FK segue ativa
-- apenas para novos dados.
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT * FROM (VALUES
      ('events',             'events_userid_users_id_fk',               'userid',       'users',      'CASCADE'),
      ('events',             'events_workplaceid_workplaces_id_fk',     'workplaceid',  'workplaces', 'SET NULL'),
      ('expenses',           'expenses_userid_users_id_fk',             'userid',       'users',      'CASCADE'),
      ('medications',        'medications_userid_users_id_fk',          'userid',       'users',      'CASCADE'),
      ('medication_logs',    'medication_logs_userid_users_id_fk',      'userid',       'users',      'CASCADE'),
      ('user_preferences',   'user_preferences_userid_users_id_fk',     'userid',       'users',      'CASCADE'),
      ('diary_entries',      'diary_entries_userid_users_id_fk',        'userid',       'users',      'CASCADE'),
      ('categories',         'categories_userid_users_id_fk',           'userid',       'users',      'CASCADE'),
      ('monthly_adjustments','monthly_adjustments_userid_users_id_fk',  'userid',       'users',      'CASCADE'),
      ('workplaces',         'workplaces_userid_users_id_fk',           'userid',       'users',      'CASCADE'),
      ('unlinked_rates',     'unlinked_rates_user_id_users_id_fk',      'user_id',      'users',      'CASCADE'),
      ('finance_items',      'finance_items_user_id_users_id_fk',       'user_id',      'users',      'CASCADE'),
      ('app_users',          'app_users_user_id_users_id_fk',           'user_id',      'users',      'CASCADE')
    ) AS t(tbl, cname, col, ref_tbl, on_delete)
  LOOP
    IF to_regclass('public.' || c.tbl) IS NULL THEN
      RAISE NOTICE 'Tabela % não existe — FK % ignorada', c.tbl, c.cname;
    ELSIF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.cname) THEN
      RAISE NOTICE 'FK % já existe — ignorada', c.cname;
    ELSE
      EXECUTE format(
        'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I (id) ON DELETE %s NOT VALID',
        c.tbl, c.cname, c.col, c.ref_tbl, c.on_delete);
      BEGIN
        EXECUTE format('ALTER TABLE %I VALIDATE CONSTRAINT %I', c.tbl, c.cname);
        RAISE NOTICE 'FK % criada e validada', c.cname;
      EXCEPTION WHEN foreign_key_violation THEN
        RAISE NOTICE 'FK % criada NOT VALID: há linhas órfãs em %.%. Corrija e execute VALIDATE CONSTRAINT.',
          c.cname, c.tbl, c.col;
      END;
    END IF;
  END LOOP;
END $$;
