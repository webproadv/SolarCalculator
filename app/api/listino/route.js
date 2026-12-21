import { NextResponse } from "next/server";
import { supabaseAdmin } from "../../../lib/supabaseAdmin";
import { requireAuthorizedUser } from "../../../lib/authz";
import { LISTINO_FALLBACK } from "../../../lib/listino";

// Listino fotovoltaico 3G Trade attivo (prezzi di vendita, costo interno PPA,
// assicurazione annua, parametri delle batterie). Se la tabella non esiste
// ancora (migrazione non applicata) o Supabase non risponde, si restituisce la
// copia integrata in lib/listino.js con `fallback: true`, così l'app non si
// ferma; la UI lo segnala.
export async function GET() {
  const ctx = await requireAuthorizedUser();
  if (ctx.error) return ctx.error;

  try {
    const { data: l, error } = await supabaseAdmin()
      .from("listini_fv")
      .select("id, versione, valido_dal, batteria_kwh_modulo, batteria_prezzo_vendita_modulo, batteria_costo_ppa_modulo")
      .eq("attivo", true)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!l) throw new Error("Nessun listino attivo.");

    const { data: righe, error: e2 } = await supabaseAdmin()
      .from("listino_fv_righe")
      .select("kwp, prezzo_vendita, costo_ppa, assicurazione_annua")
      .eq("listino_id", l.id)
      .order("kwp", { ascending: true });
    if (e2) throw new Error(e2.message);
    if (!righe || righe.length < 2) throw new Error("Listino attivo senza righe.");

    return NextResponse.json({
      listino: {
        versione: l.versione,
        validoDal: l.valido_dal,
        fallback: false,
        batteria: {
          kwhModulo: Number(l.batteria_kwh_modulo),
          prezzoVenditaModulo: Number(l.batteria_prezzo_vendita_modulo),
          costoPpaModulo: Number(l.batteria_costo_ppa_modulo),
        },
        righe: righe.map((r) => ({
          kwp: Number(r.kwp),
          prezzoVendita: Number(r.prezzo_vendita),
          costoPpa: Number(r.costo_ppa),
          assicurazioneAnnua: Number(r.assicurazione_annua),
        })),
      },
    });
  } catch (err) {
    console.error("Listino da Supabase non disponibile, uso la copia integrata:", err.message);
    return NextResponse.json({ listino: LISTINO_FALLBACK });
  }
}
