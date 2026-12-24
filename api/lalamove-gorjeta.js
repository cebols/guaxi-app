import { createClient } from '@supabase/supabase-js'
import { lalamove, lalamoveConfigured, envioSandbox } from './_lalamove.js'
import { usuarioLogado } from './_auth.js'

// Gorjeta (taxa de prioridade) num envio que ainda está procurando motorista:
// o pedido ganha destaque e os motoristas aceitam mais rápido. Cobra da carteira Lalamove.
//
// Body: { envioId, valor } — exige login (Authorization: Bearer <token do Supabase>)

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return }
  if (!SUPABASE_URL || !SERVICE_KEY) { res.status(500).json({ error: 'Supabase service role não configurado' }); return }
  try {
    const sb = createClient(SUPABASE_URL, SERVICE_KEY)
    const user = await usuarioLogado(req, sb)
    if (!user) { res.status(401).json({ error: 'Sessão expirada — entre de novo no app' }); return }
    const { envioId } = req.body || {}
    const valor = Math.round(Number(req.body?.valor) * 100) / 100
    if (!envioId || !(valor > 0) || valor > 100) { res.status(400).json({ error: 'Gorjeta entre R$ 1 e R$ 100' }); return }
    const { data: envio } = await sb.from('envios').select('*').eq('id', envioId).eq('user_id', user.id).single()
    if (!envio?.order_id) { res.status(404).json({ error: 'Envio ainda não foi despachado' }); return }
    if (envio.status !== 'ASSIGNING_DRIVER') { res.status(409).json({ error: 'Gorjeta só enquanto procura motorista' }); return }
    const SANDBOX = envioSandbox(envio)
    if (!lalamoveConfigured(SANDBOX)) { res.status(500).json({ error: 'Lalamove não configurado' }); return }
    const r = await lalamove('POST', `/v3/orders/${envio.order_id}/priority-fee`, { data: { priorityFee: String(valor) } }, { sandbox: SANDBOX })
    if (!r.ok) { res.status(r.status || 502).json({ error: r.json?.errors?.[0]?.message || `A Lalamove recusou a gorjeta (${r.status})` }); return }
    const total = Math.round(((Number(envio.gorjeta) || 0) + valor) * 100) / 100
    await sb.from('envios').update({ gorjeta: total }).eq('id', envioId)
    res.status(200).json({ ok: true, gorjeta: total, sandbox: SANDBOX })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
}
