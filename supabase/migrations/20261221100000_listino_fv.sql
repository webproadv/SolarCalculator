-- SolarCalculator — listino fotovoltaico 3G Trade (solo prezzi, nessuna componente).
--
-- Il listino è versionato: per cambiare i prezzi si inserisce un nuovo listino e
-- lo si attiva (un solo listino attivo alla volta), senza toccare quelli vecchi.
-- Ogni progetto salvato copia nei suoi dati i prezzi realmente usati, quindi
-- cambiare listino non altera i preventivi già fatti.
-- Importi imponibili (IVA esclusa). Come le altre tabelle: accesso solo dalle
-- API route server-side con la service role key (RLS attiva, nessuna policy).

create table if not exists public.listini_fv (
  id bigint generated always as identity primary key,
  versione text not null unique,
  valido_dal date not null default current_date,
  attivo boolean not null default false,
  batteria_kwh_modulo numeric(6,2) not null default 6.4,
  batteria_prezzo_vendita_modulo numeric(12,2) not null default 2300,
  batteria_costo_ppa_modulo numeric(12,2) not null default 2000,
  note text,
  created_at timestamptz not null default now()
);

create unique index if not exists listini_fv_un_solo_attivo
  on public.listini_fv (attivo) where attivo;

create table if not exists public.listino_fv_righe (
  listino_id bigint not null references public.listini_fv(id) on delete cascade,
  kwp numeric(8,2) not null check (kwp > 0),
  prezzo_vendita numeric(12,2) not null check (prezzo_vendita >= 0),
  costo_ppa numeric(12,2) not null check (costo_ppa >= 0),
  assicurazione_annua numeric(12,2) not null check (assicurazione_annua >= 0),
  primary key (listino_id, kwp)
);

comment on table public.listini_fv is
  'Listini fotovoltaici 3G Trade versionati (un solo attivo). Batterie: prezzo vendita e costo PPA per modulo.';
comment on column public.listino_fv_righe.costo_ppa is
  'Costo interno impianto per la PPA, imponibile, assicurazione ESCLUSA (voce separata).';

alter table public.listini_fv enable row level security;
alter table public.listino_fv_righe enable row level security;

grant select, insert, update, delete on public.listini_fv to service_role;
grant select, insert, update, delete on public.listino_fv_righe to service_role;

-- ===== Listino 3G Trade, dicembre 2026 =====
insert into public.listini_fv (versione, valido_dal, attivo, note)
values ('2026-12', date '2026-12-21', true, 'Prezzo di vendita e costo interno PPA, 20-100 kWp a passi di 5 kWp')
on conflict (versione) do nothing;

insert into public.listino_fv_righe (listino_id, kwp, prezzo_vendita, costo_ppa, assicurazione_annua)
select l.id, v.kwp, v.prezzo_vendita, v.costo_ppa, v.assicurazione_annua
from public.listini_fv l
cross join (values
  ( 20, 19500.00, 14805.00,  296.10),
  ( 25, 23000.00, 17070.00,  341.40),
  ( 30, 27500.00, 20575.00,  411.50),
  ( 35, 31500.00, 23485.00,  469.70),
  ( 40, 36000.00, 26940.00,  538.80),
  ( 45, 39500.00, 29805.00,  596.10),
  ( 50, 44000.00, 33460.00,  669.20),
  ( 55, 48000.00, 36120.00,  722.40),
  ( 60, 52500.00, 40475.00,  809.50),
  ( 65, 57000.00, 45130.00,  902.60),
  ( 70, 61000.00, 48090.00,  961.80),
  ( 75, 66000.00, 51540.00, 1030.80),
  ( 80, 70000.00, 54300.00, 1086.00),
  ( 85, 74000.00, 57260.00, 1145.20),
  ( 90, 77000.00, 59630.00, 1192.60),
  ( 95, 83000.00, 64770.00, 1295.40),
  (100, 85000.00, 66150.00, 1323.00)
) as v(kwp, prezzo_vendita, costo_ppa, assicurazione_annua)
where l.versione = '2026-12'
on conflict (listino_id, kwp) do nothing;
