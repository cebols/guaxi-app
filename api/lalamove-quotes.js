import { createClient } from '@supabase/supabase-js'
import { lalamove, lalamoveConfigured, stopOf, despachoSandbox } from './_lalamove.js'
import { usuarioLogado } from './_auth.js'

// Cota um envio em VÁRIAS categorias de veículo (pros parâmetros reais do envio:
// loja + paradas). Usado no modal de despacho pra você escolher a categoria.
//
// Body: { envioId } — exige login (Authorization: Bearer <token do Supabase>)  →  { quotes: [{ veiculo, total, currency } | { veiculo, erro }] }

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY
const CATEGORIAS   = ['LALAGO', 'HATCHBACK', 'CAR', 'VAN']

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return }
  if (!SUPABASE_URL || !SERVICE_KEY) { res.status(500).json({ error: 'Supabase service role não configurado' }); return }

  try {
    const sb = createClient(SUPABASE_URL, SERVICE_KEY)
    const user = await usuarioLogado(req, sb)
    if (!user) { res.status(401).json({ error: 'Sessão expirada — entre de novo no app' }); return }
    const userId = user.id
    const { envioId } = req.body || {}
    // opções extras da Lalamove (ex.: prioridade) escolhidas pra cotar um veículo
    const extrasPedidas = Array.isArray(req.body?.extras) ? req.body.extras.filter(x => typeof x === 'string').slice(0, 5) : []
    const soVeiculo = CATEGORIAS.includes(req.body?.veiculo) ? req.body.veiculo : null
    if (!envioId) { res.status(400).json({ error: 'envioId obrigatório' }); return }
    const { data: envio } = await sb.from('envios').select('id, user_id').eq('id', envioId).eq('user_id', userId).single()
    if (!envio) { res.status(404).json({ error: 'Envio não encontrado' }); return }

    const { data: pedidos } = await sb
      .from('encomendas').select('endereco, entrega_lat, entrega_lng')
      .eq('envio_id', envioId).eq('user_id', userId).not('entrega_lat', 'is', null)
    if (!pedidos || pedidos.length === 0) { res.status(400).json({ error: 'Envio sem pedidos com coordenadas' }); return }

    const { data: cfgRow } = await sb.from('user_config').select('config').eq('user_id', userId).single()
    const delivery = cfgRow?.config?.delivery || {}
    if (!delivery.lojaLat || !delivery.lojaLng) { res.status(400).json({ error: 'Loja sem coordenadas' }); return }
    const SANDBOX = despachoSandbox(delivery)
    if (!lalamoveConfigured(SANDBOX)) { res.status(500).json({ error: `Lalamove ${SANDBOX ? 'sandbox' : 'produção'} não configurado` }); return }

    const stops = [
      stopOf(delivery.lojaLat, delivery.lojaLng, delivery.lojaEndereco || 'Loja'),
      ...pedidos.map(p => stopOf(p.entrega_lat, p.entrega_lng, p.endereco || 'Cliente')),
    ]

    // Opções extras por veículo (specialRequests da cidade da loja): o que a Lalamove oferece aqui
    const extras = {}
    try {
      const c = await lalamove('GET', '/v3/cities', null, { sandbox: SANDBOX })
      const cidades = c.json?.data || []
      const cidade = cidades.find(x => /rio de janeiro/i.test(x.name || '') || /RIO/.test(x.locode || '')) || cidades[0]
      for (const s of (cidade?.services || [])) {
        const k = s.key
        const lista = (s.specialRequests || []).map(r => ({ nome: r.name, descricao: r.description || r.name, max: r.max_selection ?? r.maxSelection ?? null, grupo: r.parent_type ?? r.parentType ?? null }))
        if (lista.length) extras[k] = lista
      }
    } catch { /* sem a lista: segue sem extras */ }

    const quotes = []
    for (const veiculo of (soVeiculo ? [soVeiculo] : CATEGORIAS)) {
      const comExtras = soVeiculo && extrasPedidas.length ? { specialRequests: extrasPedidas } : {}
      const r = await lalamove('POST', '/v3/quotations', { data: { serviceType: veiculo, ...comExtras, language: 'pt_BR', stops } }, { sandbox: SANDBOX })
      if (r.ok) {
        const pb = r.json.data?.priceBreakdown
        quotes.push({ veiculo, total: Number(pb?.total), currency: pb?.currency, distancia: Number(r.json.data?.distance?.value) || null })
      } else {
        quotes.push({ veiculo, erro: r.json?.errors?.[0]?.message || 'indisponível' })
      }
    }

    res.status(200).json({ paradas: pedidos.length, quotes, extras, sandbox: SANDBOX })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
}
