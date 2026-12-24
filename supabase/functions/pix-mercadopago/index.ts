// ── Pix automático (Mercado Pago) ────────────────────────────────────────────
// Cada pedido ganha um Pix com o valor que falta. Quando o Mercado Pago avisa que
// caiu, o pedido vira Pago sozinho, a dona recebe um aviso no celular e o cliente
// recebe "Pix recebido" no WhatsApp (se a conversa estiver aberta).
//
//   POST ?acao=criar     { pedido, chave? }  → { codigo, qr, expira_em, valor } | { pago: true }
//   POST ?acao=conferir  { pedido, chave? }  → { pago, status }   (a página do cliente pergunta de tempos em tempos)
//   POST ?acao=aviso                          ← webhook do Mercado Pago
//   POST ?acao=vencidos                       ← o banco, a cada 5 min (segredo do Vault)
//
// Pedido do cardápio: o Pix vale 2h (aguarda_pix_ate). Sem pagar até lá, o pedido é
// cancelado sozinho e o estoque volta. Pedidos que a dona anota no app não têm prazo.
//
// Quem pode criar/conferir: o cliente com o segredo do pedido (chave_cliente, guardado
// no aparelho dele), a dona logada ou a GuaxiMina (chave de serviço, no recibo do WhatsApp). O aviso do Mercado Pago não é confiado: a função
// sempre consulta o pagamento direto no Mercado Pago antes de marcar como pago.
// verify_jwt: false (o cliente não tem login e o Mercado Pago chama sem JWT).
// Segredo: MERCADOPAGO_ACCESS_TOKEN (Edge Function Secrets).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

const MP = 'https://api.mercadopago.com'
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
}
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const fmtR = (v: number) => `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`
const centavos = (v: number) => Math.round(Number(v || 0) * 100)
const soDigitos = (s: string) => String(s || '').replace(/\D/g, '')

interface Pedido {
  id: string; user_id: string; cliente: string; contato: string; valor: number; sinal: number
  pgto: string; status: string; chave_cliente: string | null
  pix_mp_id: string | null; pix_codigo: string | null; pix_valor: number | null; pix_expira_em: string | null
  canal: string | null; created_at: string; aguarda_pix_ate: string | null; obs: string | null; forma_pgto?: string | null
}
interface Pagamento {
  id: number; status: string; external_reference?: string; transaction_amount?: number; date_of_expiration?: string
  point_of_interaction?: { transaction_data?: { qr_code?: string; qr_code_base64?: string } }
}

const CAMPOS = 'id, user_id, cliente, contato, valor, sinal, pgto, status, chave_cliente, pix_mp_id, pix_codigo, pix_valor, pix_expira_em, canal, created_at, aguarda_pix_ate, obs, forma_pgto'
const PRAZO_CARDAPIO_MS = 2 * 3600e3
const horaBR = (iso: string) => new Date(new Date(iso).getTime() - 3 * 3600e3).toISOString().slice(11, 16)

// Prazo pra pagar: só pedido do cardápio, contado de quando foi feito. Pedido antigo
// (de antes do Pix automático) ou anotado pela dona não tem prazo.
function prazoDe(p: Pedido): number | null {
  if (p.aguarda_pix_ate) return new Date(p.aguarda_pix_ate).getTime()
  if (p.canal !== 'FormExterno' || p.forma_pgto === 'cartao') return null   // cartão na retirada: sem prazo
  const fim = new Date(p.created_at).getTime() + PRAZO_CARDAPIO_MS
  return fim > Date.now() ? fim : null
}

// Mensagem pro cliente pelo WhatsApp da Guaxí, se a conversa estiver aberta (janela de 24h)
async function whatsCliente(sb: SupabaseClient, contato: string, userId: string, texto: string): Promise<boolean> {
  const fim = soDigitos(contato).slice(-8)
  if (fim.length !== 8) return false
  const { data: ats } = await sb.from('atendimentos').select('telefone, ultima_msg_cliente_em').like('telefone', `%${fim}`)
  const at = (ats || []).find(a => a.ultima_msg_cliente_em && Date.now() - new Date(a.ultima_msg_cliente_em).getTime() < 24 * 3600e3)
  if (!at) return false
  const r = await fetch(`https://graph.facebook.com/v19.0/${Deno.env.get('META_PHONE_NUMBER_ID')}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${Deno.env.get('META_ACCESS_TOKEN')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to: at.telefone, type: 'text', text: { body: texto } }),
  }).catch(() => null)
  if (r?.ok) {
    await sb.from('agent_conversas').insert({ telefone: at.telefone, role: 'assistant', conteudo: texto, user_id: userId })
    await sb.from('atendimentos').update({ ultima_msg_em: new Date().toISOString() }).eq('telefone', at.telefone)
  }
  return !!r?.ok
}

// Link do cardápio com o código da pessoa (aparece com nome em Vendas › Visitas)
async function linkCardapio(sb: SupabaseClient, userId: string, tel: string, nome: string | null, extra = '') {
  const { data: cod } = await sb.rpc('codigo_link_cliente', { p_user_id: userId, p_tel: tel, p_nome: nome })
  const qs = [extra, cod ? `c=${cod}` : ''].filter(Boolean).join('&')
  return `https://guaxi-app.vercel.app/pedido/${userId}${qs ? `?${qs}` : ''}`
}
const falta = (p: Pedido) => Math.max(0, Math.round((Number(p.valor) - Number(p.sinal || 0)) * 100) / 100)

function mp(path: string, init: RequestInit = {}) {
  return fetch(`${MP}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${Deno.env.get('MERCADOPAGO_ACCESS_TOKEN')}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  })
}
async function lerPagamento(id: string | number): Promise<Pagamento | null> {
  const r = await mp(`/v1/payments/${encodeURIComponent(String(id))}`)
  if (!r.ok) return null
  return await r.json() as Pagamento
}

// Data no fuso de Brasília no formato que o Mercado Pago aceita (…-03:00)
function emBrasilia(ms: number) {
  return new Date(ms - 3 * 3600e3).toISOString().replace('Z', '-03:00')
}
const hojeBR = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10)

// Quem está pedindo: o cliente (segredo do pedido) ou a dona logada
async function acharPedido(sb: SupabaseClient, req: Request, body: { pedido?: string; chave?: string }): Promise<Pedido | null> {
  const id = String(body.pedido || '').trim()
  if (!/^PED-\d{1,6}$/.test(id)) return null
  const { data: p } = await sb.from('encomendas').select(CAMPOS).eq('id', id).maybeSingle()
  if (!p) return null
  const chave = String(body.chave || '')
  if (chave.length >= 20 && p.chave_cliente && chave === p.chave_cliente) return p as Pedido
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '')
  if (token && token === Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')) return p as Pedido
  if (token) {
    const { data: auth } = await sb.auth.getUser(token)
    if (auth?.user && auth.user.id === p.user_id) return p as Pedido
  }
  return null
}

// Caiu: marca Pago (uma vez só), avisa a dona e o cliente
async function marcarPago(sb: SupabaseClient, pedidoId: string, pag: Pagamento) {
  const agora = new Date().toISOString()
  const { data: upd } = await sb.from('encomendas')
    .update({ pgto: 'Pago', data_pago: hojeBR(), pix_pago_em: agora, pago_com: 'pix' })
    .eq('id', pedidoId).neq('pgto', 'Pago')
    .select('id, user_id, cliente, contato, valor')
  const p = upd?.[0]
  if (!p) return false   // já estava pago (aviso repetido)

  const nome = String(p.cliente || '').trim().split(/\s+/)[0]
  const { error } = await sb.rpc('avisar_dono', {
    p_user_id: p.user_id, p_titulo: `💸 Pix recebido · ${p.id}`,
    p_corpo: `${nome || 'Cliente'} pagou ${fmtR(Number(pag.transaction_amount || p.valor))}. O pedido tá confirmado.`,
    p_url: `/pedidos?pedido=${p.id}`, p_tag: `pix-${p.id}`,
  })
  if (error) console.error('avisar_dono', error.message)

  await whatsCliente(sb, p.contato, p.user_id,
    `Recebi seu Pix do pedido *${p.id}* ✅ Tá confirmadíssimo${nome ? `, ${nome}` : ''}! Qualquer coisa é só me chamar aqui 💛`)
  return true
}

async function criar(sb: SupabaseClient, p: Pedido) {
  if (p.status === 'Cancelado') return json({ error: 'Pedido cancelado' }, 409)
  const valor = falta(p)
  if (p.pgto === 'Pago' || valor <= 0) return json({ pago: true })
  const prazo = prazoDe(p)
  if (prazo && prazo <= Date.now()) return json({ vencido: true, error: 'O prazo pra pagar esse pedido acabou' }, 410)
  const pagueAte = prazo ? new Date(prazo).toISOString() : null

  // Já tem um Pix desse valor ainda valendo: reaproveita
  const folga = prazo ? 60e3 : 10 * 60e3
  const valendo = p.pix_mp_id && p.pix_codigo && centavos(Number(p.pix_valor)) === centavos(valor)
    && p.pix_expira_em && new Date(p.pix_expira_em).getTime() > Date.now() + folga
  if (valendo) {
    const pag = await lerPagamento(p.pix_mp_id!)
    if (pag?.status === 'approved' && pag.external_reference === p.id) { await marcarPago(sb, p.id, pag); return json({ pago: true }) }
    if (pag && ['pending', 'in_process'].includes(pag.status)) {
      return json({ codigo: p.pix_codigo, qr: pag.point_of_interaction?.transaction_data?.qr_code_base64 || null, expira_em: p.pix_expira_em, pague_ate: pagueAte, valor })
    }
  }
  // O Pix antigo (outro valor ou vencendo) não vale mais
  if (p.pix_mp_id) {
    const velho = await lerPagamento(p.pix_mp_id)
    if (velho?.status === 'approved' && velho.external_reference === p.id) { await marcarPago(sb, p.id, velho); return json({ pago: true }) }
    if (velho && velho.status === 'pending') await mp(`/v1/payments/${p.pix_mp_id}`, { method: 'PUT', body: JSON.stringify({ status: 'cancelled' }) }).catch(() => null)
  }

  const nome = String(p.cliente || '').trim().split(/\s+/)[0] || 'Cliente'
  // Cardápio: vence no prazo do pedido (o Mercado Pago pede no mínimo ~30 min; o cancelamento segue o prazo)
  const expiraMs = prazo ? Math.max(prazo, Date.now() + 31 * 60e3) : Date.now() + 24 * 3600e3
  const r = await mp('/v1/payments', {
    method: 'POST',
    // mesma chave em 10 min = mesmo Pix (duas abas abertas não geram duas cobranças)
    headers: { 'X-Idempotency-Key': `${p.id}-${centavos(valor)}-${Math.floor(Date.now() / 600e3)}` },
    body: JSON.stringify({
      transaction_amount: valor,
      description: `Guaxí Pâtisserie · ${p.id}`,
      payment_method_id: 'pix',
      external_reference: p.id,
      notification_url: `${Deno.env.get('SUPABASE_URL')}/functions/v1/pix-mercadopago?acao=aviso`,
      date_of_expiration: emBrasilia(expiraMs),
      // o Mercado Pago exige um e-mail; o cliente não informa, então vai um do pedido
      payer: { email: `pedido-${p.id.toLowerCase()}@guaxi-app.vercel.app`, first_name: nome },
    }),
  })
  const pag = await r.json().catch(() => null) as (Pagamento & { message?: string }) | null
  const codigo = pag?.point_of_interaction?.transaction_data?.qr_code
  if (!r.ok || !pag?.id || !codigo) {
    console.error('mercado pago criar', r.status, JSON.stringify(pag).slice(0, 400))
    return json({ error: 'Não deu pra gerar o Pix agora', detalhe: pag?.message || r.status }, 502)
  }
  const expira = pag.date_of_expiration ? new Date(pag.date_of_expiration).toISOString() : new Date(expiraMs).toISOString()
  await sb.from('encomendas').update({ pix_mp_id: String(pag.id), pix_codigo: codigo, pix_valor: valor, pix_expira_em: expira, aguarda_pix_ate: pagueAte }).eq('id', p.id)
  return json({ codigo, qr: pag.point_of_interaction?.transaction_data?.qr_code_base64 || null, expira_em: expira, pague_ate: pagueAte, valor })
}

async function conferir(sb: SupabaseClient, p: Pedido) {
  if (p.pgto === 'Pago') return json({ pago: true })
  if (p.status === 'Cancelado') return json({ pago: false, cancelado: true, status: 'cancelled' })
  if (!p.pix_mp_id) return json({ pago: false, status: 'sem_pix' })
  const pag = await lerPagamento(p.pix_mp_id)
  if (pag?.status === 'approved' && pag.external_reference === p.id) { await marcarPago(sb, p.id, pag); return json({ pago: true }) }
  return json({ pago: false, status: pag?.status || 'desconhecido' })
}

// Webhook: o Mercado Pago manda só o id; a gente consulta o pagamento de verdade
async function aviso(sb: SupabaseClient, req: Request) {
  const url = new URL(req.url)
  let body: { type?: string; action?: string; data?: { id?: string | number } } = {}
  try { body = await req.json() } catch { /* aviso antigo vem só na URL */ }
  const tipo = body.type || url.searchParams.get('type') || url.searchParams.get('topic') || ''
  const id = body.data?.id ?? url.searchParams.get('data.id') ?? url.searchParams.get('id')
  if (tipo !== 'payment' || !id) return json({ ok: true, ignorado: tipo || 'sem tipo' })
  const pag = await lerPagamento(id)
  if (!pag) return json({ error: 'não achei o pagamento' }, 500)   // 500 = o Mercado Pago tenta de novo
  const ref = String(pag.external_reference || '')
  if (pag.status !== 'approved' || !/^PED-\d+$/.test(ref)) return json({ ok: true, status: pag.status })
  const { data: p } = await sb.from('encomendas').select(CAMPOS).eq('id', ref).maybeSingle()
  if (!p) return json({ ok: true, ignorado: 'pedido não existe' })
  const marcou = await marcarPago(sb, ref, pag)
  return json({ ok: true, marcou })
}

// Pedidos do cardápio que passaram do prazo sem pagar: confere no Mercado Pago (se caiu,
// marca pago), senão cancela o Pix e o pedido, devolve o estoque e avisa a dona e o cliente
async function vencidos(sb: SupabaseClient, req: Request) {
  const { data: ok } = await sb.rpc('conferir_segredo_guaxi', { p_segredo: req.headers.get('x-guaxi-segredo') || '' })
  if (ok !== true) return json({ error: 'Forbidden' }, 403)
  const { data: lista } = await sb.from('encomendas').select(CAMPOS)
    .lt('aguarda_pix_ate', new Date().toISOString()).neq('pgto', 'Pago').eq('status', 'Pendente').limit(20)
  const feitos: string[] = []
  for (const p of (lista || []) as Pedido[]) {
    if (Number(p.sinal) > 0) { await sb.from('encomendas').update({ aguarda_pix_ate: null }).eq('id', p.id); continue }   // já pagou parte: nunca cancela sozinho
    if (p.pix_mp_id) {
      let pag = await lerPagamento(p.pix_mp_id)
      if (pag?.status === 'approved' && pag.external_reference === p.id) { await marcarPago(sb, p.id, pag); continue }
      if (pag?.status === 'pending') {
        const r = await mp(`/v1/payments/${p.pix_mp_id}`, { method: 'PUT', body: JSON.stringify({ status: 'cancelled' }) })
        if (!r.ok) {   // pode ter caído agora mesmo
          pag = await lerPagamento(p.pix_mp_id)
          if (pag?.status === 'approved' && pag.external_reference === p.id) { await marcarPago(sb, p.id, pag); continue }
          if (!pag || pag.status === 'pending') continue   // tenta de novo na próxima rodada
        }
      } else if (!pag) continue   // Mercado Pago fora do ar: tenta de novo depois
    }
    const nota = `⌛ Cancelado sozinho: o Pix não foi pago até ${horaBR(p.aguarda_pix_ate!)}.`
    const { data: upd } = await sb.from('encomendas')
      .update({ status: 'Cancelado', obs: p.obs ? `${nota}\n${p.obs}` : nota })
      .eq('id', p.id).eq('status', 'Pendente').neq('pgto', 'Pago').select('id')
    if (!upd?.length) continue
    feitos.push(p.id)
    const nome = String(p.cliente || '').trim().split(/\s+/)[0]
    const { error } = await sb.rpc('avisar_dono', {
      p_user_id: p.user_id, p_titulo: `⌛ ${p.id} cancelado`,
      p_corpo: `${nome || 'O cliente'} não pagou o Pix em 2h. O estoque voltou pro cardápio.`,
      p_url: `/pedidos?pedido=${p.id}`, p_tag: `pix-${p.id}`,
    })
    if (error) console.error('avisar_dono', error.message)
    await whatsCliente(sb, p.contato, p.user_id,
      `Oi${nome ? `, ${nome}` : ''}! O Pix do pedido *${p.id}* venceu e o pedido foi cancelado. Se ainda quiser, é só fazer de novo pelo cardápio 💛 ${await linkCardapio(sb, p.user_id, p.contato, p.cliente)}`)
  }
  return json({ cancelados: feitos })
}

// Devolução parcial do Pix (frete que ficou mais barato, sobra de pedido editado).
// Só a dona logada ou o próprio sistema (service role) — nunca pelo segredo do cliente.
// Body: { pedido, valor, motivo, chave_idem? } → { devolvido, total_devolvido }
async function devolver(sb: SupabaseClient, req: Request, body: { pedido?: string; valor?: number; motivo?: string; chave_idem?: string }) {
  const id = String(body.pedido || '').trim()
  if (!/^PED-\d{1,6}$/.test(id)) return json({ error: 'Pedido inválido' }, 400)
  const { data: p } = await sb.from('encomendas').select('id, user_id, cliente, contato, pgto, status, pix_mp_id, devolvido, devolucoes').eq('id', id).maybeSingle()
  if (!p) return json({ error: 'Pedido não encontrado' }, 404)
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '')
  let ok = !!token && token === Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!ok && token) { const { data: auth } = await sb.auth.getUser(token); ok = !!auth?.user && auth.user.id === p.user_id }
  if (!ok) return json({ error: 'Sem permissão' }, 403)
  if (p.pgto !== 'Pago' || !p.pix_mp_id) return json({ error: 'Só dá pra devolver pedido pago no Pix automático (Mercado Pago)' }, 409)
  const valor = Math.round(Number(body.valor) * 100) / 100
  if (!(valor > 0)) return json({ error: 'Valor inválido' }, 400)
  const pag = await lerPagamento(p.pix_mp_id)
  if (!pag || pag.status !== 'approved' && pag.status !== 'refunded') return json({ error: 'Não achei o pagamento no Mercado Pago' }, 502)
  const pago = Number(pag.transaction_amount) || 0
  const jaDevolvido = Number(p.devolvido) || 0
  if (valor > Math.round((pago - jaDevolvido) * 100) / 100 + 0.001) return json({ error: `Dá pra devolver no máximo ${fmtR(pago - jaDevolvido)}` }, 400)
  const r = await mp(`/v1/payments/${encodeURIComponent(String(p.pix_mp_id))}/refunds`, {
    method: 'POST',
    headers: { 'X-Idempotency-Key': String(body.chave_idem || `dev-${id}-${Math.round(valor * 100)}-${jaDevolvido}`).slice(0, 64) },
    body: JSON.stringify({ amount: valor }),
  })
  const j = await r.json().catch(() => null) as { id?: number; status?: string; message?: string; cause?: { description?: string }[] } | null
  if (!r.ok) return json({ error: `Mercado Pago recusou a devolução: ${j?.message || j?.cause?.[0]?.description || r.status}` }, 502)
  const motivo = String(body.motivo || 'devolução').slice(0, 60)
  const lista = Array.isArray(p.devolucoes) ? p.devolucoes : []
  if (j?.id && lista.some((d: { id?: string }) => String(d.id) === String(j.id))) return json({ devolvido: valor, total_devolvido: jaDevolvido, repetido: true })
  const total = Math.round((jaDevolvido + valor) * 100) / 100
  await sb.from('encomendas').update({
    devolvido: total, devolucoes: [...lista, { valor, motivo, em: new Date().toISOString(), id: j?.id ? String(j.id) : null, status: j?.status || null }],
  }).eq('id', id)
  return json({ devolvido: valor, total_devolvido: total, status: j?.status })
}

// Carrinho esquecido (cron a cada 10 min): cliente conhecido parou no carrinho/checkout há
// 40 min–3 h, não comprou depois e conversou com a GuaxiMina nas últimas 24 h → ela lembra.
// Só se a dona ligou (Vendas › Visitas). Uma vez por pessoa por dia.
interface Visita { id: string; user_id: string; tel8: string; telefone: string | null; nome: string | null; carrinho: { id: number; nome: string; qtd: number }[] | null; valor: number; inicio: string }
async function carrinhos(sb: SupabaseClient, req: Request) {
  const { data: ok } = await sb.rpc('conferir_segredo_guaxi', { p_segredo: req.headers.get('x-guaxi-segredo') || '' })
  if (ok !== true) return json({ error: 'Forbidden' }, 403)
  const agora = Date.now()
  const { data: lista } = await sb.from('visitas').select('id, user_id, tel8, telefone, nome, carrinho, valor, inicio')
    .in('etapa', ['carrinho', 'checkout']).not('tel8', 'is', null).is('pedido_id', null).is('lembrado_em', null).is('chamado_em', null)
    .gte('ultimo', new Date(agora - 3 * 3600e3).toISOString()).lte('ultimo', new Date(agora - 40 * 60e3).toISOString())
    .order('ultimo', { ascending: false }).limit(30)
  const ligado: Record<string, boolean> = {}
  const feitos: string[] = [], jaFoi = new Set<string>()
  for (const v of (lista || []) as Visita[]) {
    const itens = Array.isArray(v.carrinho) ? v.carrinho.filter(i => i && i.qtd > 0) : []
    if (!itens.length || jaFoi.has(`${v.user_id}|${v.tel8}`)) continue
    jaFoi.add(`${v.user_id}|${v.tel8}`)
    if (ligado[v.user_id] === undefined) {
      const { data: c } = await sb.from('user_config').select('config').eq('user_id', v.user_id).maybeSingle()
      ligado[v.user_id] = (c?.config as { visitas?: { lembrete?: boolean } } | null)?.visitas?.lembrete === true
    }
    if (!ligado[v.user_id]) continue
    // já lembrou essa pessoa hoje?
    const { count: lembrou } = await sb.from('visitas').select('id', { count: 'exact', head: true })
      .eq('user_id', v.user_id).eq('tel8', v.tel8).gte('lembrado_em', new Date(agora - 24 * 3600e3).toISOString())
    if (lembrou) continue
    // comprou depois (por qualquer canal)?
    const { data: peds } = await sb.from('encomendas').select('id').eq('user_id', v.user_id).neq('status', 'Cancelado')
      .gte('created_at', v.inicio).like('contato', `%${v.tel8.slice(0, 4)}%${v.tel8.slice(4)}`).limit(1)
    if (peds?.length) continue
    const primeiro = String(v.nome || '').trim().split(/\s+/)[0]
    const resumo = itens.map(i => `${i.qtd}× ${i.nome}`).join(', ')
    const link = await linkCardapio(sb, v.user_id, v.telefone || v.tel8, v.nome, `carrinho=${itens.map(i => `${i.id}.${i.qtd}`).join(',')}`)
    const texto = `Oi${primeiro ? `, ${primeiro}` : ''}! Aqui é a GuaxiMina 🦝 Vi que você deixou ${resumo} no carrinho do cardápio. Quer finalizar? Seu carrinho continua aqui: ${link}`
    const foi = await whatsCliente(sb, v.telefone || v.tel8, v.user_id, texto)
    if (!foi) continue
    await sb.from('visitas').update({ lembrado_em: new Date().toISOString() }).eq('id', v.id)
    feitos.push(v.id)
    const { error } = await sb.rpc('avisar_dono', {
      p_user_id: v.user_id, p_titulo: `🛒 GuaxiMina lembrou ${primeiro || 'um cliente'} do carrinho`,
      p_corpo: `${resumo} · ${fmtR(Number(v.valor))}. Se responder, a conversa tá no Atendimento.`,
      p_url: '/vendas?aba=visitas', p_tag: `carrinho-${v.id}`,
    })
    if (error) console.error('avisar_dono', error.message)
  }
  return json({ lembrados: feitos })
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (!Deno.env.get('MERCADOPAGO_ACCESS_TOKEN')) return json({ error: 'Mercado Pago não configurado' }, 503)
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const acao = new URL(req.url).searchParams.get('acao')
  try {
    if (acao === 'aviso') return await aviso(sb, req)
    if (acao === 'vencidos') return await vencidos(sb, req)
    if (acao === 'carrinhos') return await carrinhos(sb, req)
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
    let body: { pedido?: string; chave?: string; acao?: string } = {}
    try { body = await req.json() } catch { return json({ error: 'Corpo inválido' }, 400) }
    const qual = acao || body.acao
    if (qual === 'devolver') return await devolver(sb, req, body as { pedido?: string; valor?: number; motivo?: string; chave_idem?: string })
    const p = await acharPedido(sb, req, body)
    if (!p) return json({ error: 'Pedido não encontrado' }, 404)
    if (qual === 'criar') return await criar(sb, p)
    if (qual === 'conferir') return await conferir(sb, p)
    return json({ error: 'Ação inválida' }, 400)
  } catch (e) {
    console.error('pix-mercadopago', e)
    return json({ error: 'Erro interno' }, 500)
  }
})
