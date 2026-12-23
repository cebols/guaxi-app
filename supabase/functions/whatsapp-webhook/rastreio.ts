// ── Rastreio automático da entrega ───────────────────────────────────────────
// Quando o motorista da Lalamove sai com os pedidos (envio vira PICKED_UP), o
// banco chama esta função (gatilho em envios). Cada cliente do envio recebe o
// link de rastreio pelo WhatsApp da Guaxí:
// - conversa aberta (cliente falou nas últimas 24h): mensagem normal, de graça;
// - fechada: modelo aprovado pela Meta, se WHATSAPP_TEMPLATE_RASTREIO existir;
// - sem como mandar: avisa a dona no celular pra mandar pelo app.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { OWNER_USER_ID } from './cardapio.ts'
import { sendMetaMessage } from './providers.ts'

const JANELA_MS = 24 * 3600e3
const soDigitos = (s: string) => String(s || '').replace(/\D/g, '')

interface Cfg { phoneNumberId: string; accessToken: string }

async function enviarModelo(to: string, nome: string, pedido: string, link: string, cfg: Cfg, qual = 'WHATSAPP_TEMPLATE_RASTREIO'): Promise<boolean> {
  const modelo = Deno.env.get(qual)
  if (!modelo) return false
  const r = await fetch(`https://graph.facebook.com/v19.0/${cfg.phoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp', to, type: 'template',
      template: {
        name: modelo, language: { code: Deno.env.get('WHATSAPP_TEMPLATE_IDIOMA') || 'pt_BR' },
        components: [{ type: 'body', parameters: [nome || 'cliente', pedido, link].map(text => ({ type: 'text', text })) }],
      },
    }),
  })
  if (!r.ok) console.error('modelo rastreio', r.status, await r.text().catch(() => ''))
  return r.ok
}

export async function avisarRastreio(sb: SupabaseClient, envioId: number, cfg: Cfg) {
  const { data: envio } = await sb.from('envios').select('id, status, share_link').eq('id', envioId).maybeSingle()
  const link = String(envio?.share_link || '')
  if (!envio || !link) return { enviados: 0, pendentes: [] as string[], motivo: 'sem link' }

  const [{ data: peds }, { data: ats }] = await Promise.all([
    sb.from('encomendas').select('id, cliente, contato, status, rastreio_auto, rastreio_enviado_em, frete, devolucoes').eq('envio_id', envioId),
    sb.from('atendimentos').select('telefone, ultima_msg_cliente_em'),
  ])
  const agora = new Date().toISOString()
  let enviados = 0
  const pendentes: string[] = []

  for (const p of (peds || []) as Record<string, unknown>[]) {
    if (p.status === 'Cancelado' || p.rastreio_auto === false || p.rastreio_enviado_em) continue
    const nome = String(p.cliente || '').trim().split(/\s+/)[0]
    const fim = soDigitos(String(p.contato || '')).slice(-8)
    const at = fim.length === 8 ? ((ats || []) as Record<string, unknown>[]).find(a => String(a.telefone).endsWith(fim)) : null
    const destino = at ? String(at.telefone) : (soDigitos(String(p.contato || '')).length >= 10 ? (s => s.startsWith('55') ? s : `55${s}`)(soDigitos(String(p.contato))) : '')
    if (!destino) { pendentes.push(nome || String(p.id)); continue }

    const aberta = at?.ultima_msg_cliente_em && Date.now() - new Date(String(at.ultima_msg_cliente_em)).getTime() < JANELA_MS
    // frete que ficou mais barato (rota compartilhada) e já voltou pro Pix no despacho
    const devFrete = (Array.isArray(p.devolucoes) ? p.devolucoes as { valor?: number; motivo?: string }[] : [])
      .filter(d => String(d.motivo || '').startsWith('frete')).reduce((t, d) => t + (Number(d.valor) || 0), 0)
    const brl = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`
    const extraDev = devFrete > 0 ? `\n\nE como teve mais entregas na sua região, seu frete ficou ${brl(Number(p.frete) || 0)}: devolvemos ${brl(devFrete)} no seu Pix 💛` : ''
    const texto = `Oi${nome ? `, ${nome}` : ''}! Seu pedido ${p.id} saiu pra entrega 🛵 Dá pra acompanhar o motorista por aqui: ${link}${extraDev}`
    let ok = false
    try {
      if (aberta) { await sendMetaMessage(destino, texto, cfg); ok = true }
      else {
        ok = await enviarModelo(destino, nome, String(p.id), link, cfg)
        // conversa fechada: a devolução vai num modelo à parte (se existir)
        if (ok && devFrete > 0) await enviarModelo(destino, nome, brl(devFrete), brl(Number(p.frete) || 0), cfg, 'WHATSAPP_TEMPLATE_DEVOLUCAO')
      }
    } catch (e) { console.error('rastreio', p.id, e) }

    if (!ok) { pendentes.push(nome || String(p.id)); continue }
    enviados++
    await sb.from('encomendas').update({ rastreio_enviado_em: agora }).eq('id', p.id)
    if (at) {
      await sb.from('agent_conversas').insert({ telefone: destino, role: 'assistant', conteudo: texto, user_id: OWNER_USER_ID })
      await sb.from('atendimentos').update({ ultima_msg_em: agora }).eq('telefone', destino)
    }
  }

  if (pendentes.length) {
    const { error } = await sb.rpc('avisar_dono', {
      p_user_id: OWNER_USER_ID, p_titulo: '🛵 Saiu pra entrega',
      p_corpo: `Manda o link de rastreio pra ${pendentes.join(', ')} — a conversa no WhatsApp da Guaxí tá fechada.`,
      p_url: '/envios', p_tag: `rastreio-${envioId}`,
    })
    if (error) console.error('avisar_dono', error.message)
  }
  return { enviados, pendentes }
}

// ── Aviso do dia (cron de manhã) ─────────────────────────────────────────────
// Pedido marcado pra hoje (entrega ou retirada) recebe "é hoje" pelo WhatsApp da Guaxí:
// conversa aberta → mensagem normal; fechada → modelo WHATSAPP_TEMPLATE_HOJE (se existir);
// sem como mandar → avisa a dona. Liga/desliga: Configurações › Entrega (avisoDoDia).
// teste=true só devolve o que mandaria, sem mandar nada.
const PER: Record<string, string> = { manha: 'de manhã (9–12h)', tarde: 'à tarde (12–18h)', noite: 'à noite (18–22h)' }
export async function avisarDoDia(sb: SupabaseClient, cfg: Cfg, teste = false) {
  const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10)   // dia em Brasília
  const { data: conf } = await sb.from('user_config').select('config').eq('user_id', OWNER_USER_ID).maybeSingle()
  const config = (conf?.config || {}) as { avisoDoDia?: boolean; delivery?: { lojaEndereco?: string } }
  if (config.avisoDoDia === false && !teste) return { desligado: true }
  const endereco = String(config.delivery?.lojaEndereco || '').trim()
  const [{ data: peds }, { data: ats }] = await Promise.all([
    sb.from('encomendas').select('id, cliente, contato, status, pgto, tipo_entrega, periodo, aguarda_pix_ate, aviso_dia_em')
      .eq('user_id', OWNER_USER_ID).eq('data_entrega', hoje).in('status', ['Pendente', 'Pronto']).is('aviso_dia_em', null),
    sb.from('atendimentos').select('telefone, ultima_msg_cliente_em'),
  ])
  const agora = new Date().toISOString()
  const plano: { pedido: string; cliente: string; como: string; texto: string }[] = []
  const pendentes: string[] = []
  for (const p of (peds || []) as Record<string, unknown>[]) {
    if (p.aguarda_pix_ate && p.pgto !== 'Pago') continue     // ainda esperando o Pix: não é pedido confirmado
    const nome = String(p.cliente || '').trim().split(/\s+/)[0]
    const fim = soDigitos(String(p.contato || '')).slice(-8)
    const at = fim.length === 8 ? ((ats || []) as Record<string, unknown>[]).find(a => String(a.telefone).endsWith(fim)) : null
    const destino = at ? String(at.telefone) : (soDigitos(String(p.contato || '')).length >= 10 ? (s => s.startsWith('55') ? s : `55${s}`)(soDigitos(String(p.contato))) : '')
    const entrega = p.tipo_entrega === 'Entrega'
    const quando = entrega
      ? `a entrega sai ${PER[String(p.periodo || '')] || 'hoje (o horário eu confirmo por aqui)'} e eu te mando o link do motorista por aqui`
      : `é só vir buscar${endereco ? ` na ${endereco}` : ' aqui na Guaxí'} (o horário a gente combina por aqui)`
    const texto = `Oi${nome ? `, ${nome}` : ''}! Seu pedido ${p.id} da Guaxí é hoje 💛 ${quando[0].toUpperCase()}${quando.slice(1)}. Qualquer coisa, é só responder aqui.`
    const aberta = !!at?.ultima_msg_cliente_em && Date.now() - new Date(String(at.ultima_msg_cliente_em)).getTime() < JANELA_MS
    const como = !destino ? 'sem WhatsApp' : aberta ? 'conversa aberta' : Deno.env.get('WHATSAPP_TEMPLATE_HOJE') ? 'modelo da Meta' : 'sem como mandar'
    plano.push({ pedido: String(p.id), cliente: nome, como, texto })
    if (teste) continue
    let ok = false
    try {
      if (destino && aberta) { await sendMetaMessage(destino, texto, cfg); ok = true }
      else if (destino) ok = await enviarModelo(destino, nome, String(p.id), quando, cfg, 'WHATSAPP_TEMPLATE_HOJE')
    } catch (e) { console.error('aviso do dia', p.id, e) }
    if (!ok) { pendentes.push(nome || String(p.id)); continue }
    await sb.from('encomendas').update({ aviso_dia_em: agora }).eq('id', p.id)
    if (at) {
      await sb.from('agent_conversas').insert({ telefone: destino, role: 'assistant', conteudo: texto, user_id: OWNER_USER_ID })
      await sb.from('atendimentos').update({ ultima_msg_em: agora }).eq('telefone', destino)
    }
  }
  if (!teste && pendentes.length) {
    const { error } = await sb.rpc('avisar_dono', {
      p_user_id: OWNER_USER_ID, p_titulo: '📅 Pedidos de hoje',
      p_corpo: `Avisa ${pendentes.join(', ')} que o pedido é hoje — a conversa no WhatsApp da Guaxí tá fechada.`,
      p_url: '/pedidos', p_tag: `hoje-${hoje}`,
    })
    if (error) console.error('avisar_dono', error.message)
  }
  return { hoje, plano, pendentes }
}
