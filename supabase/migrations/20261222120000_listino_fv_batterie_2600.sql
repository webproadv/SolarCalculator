-- Prezzo di vendita batterie: 2.600 €/modulo (prima 2.300). Costo interno PPA invariato: 2.000 €/modulo.
alter table listini_fv alter column batteria_prezzo_vendita_modulo set default 2600;
update listini_fv set batteria_prezzo_vendita_modulo = 2600, batteria_costo_ppa_modulo = 2000 where attivo = true;
