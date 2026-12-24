import { useState, useEffect, useMemo, useRef } from 'react'
import { useParams } from 'react-router-dom'
import { getPublicProdutos, submitPedidoExterno, getPublicDeliveryConfig, registrarInteresse, getPedidosDoCliente, pixDoPedido, conferirPix, conferirCupom, indicacaoDoCliente, visitaPing } from '../services/db'
import { precoTarte, faltaEscolher, opcoesAtivas, nomeTarte, resumoEscolhas, dataCurta, dataLonga, menorPreco, menorPrecoGeral } from '../lib/festas'
import { pixCopiaECola } from '../lib/pix'

const fmtR = (v) =>
  Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

// ── Animated check ────────────────────────────────────────────
function CheckAnim({ size = 72 }) {
  return (
    <svg viewBox="0 0 52 52" style={{ width: size, height: size }}>
      <style>{`
        @keyframes stroke { to { stroke-dashoffset: 0 } }
        @keyframes scale  { 0%,100%{transform:none} 50%{transform:scale3d(1.1,1.1,1)} }
        .check-circle {
          stroke-dasharray:166; stroke-dashoffset:166;
          animation: stroke .6s cubic-bezier(.65,0,.45,1) forwards;
        }
        .check-mark {
          stroke-dasharray:48; stroke-dashoffset:48;
          animation: stroke .3s cubic-bezier(.65,0,.45,1) .6s forwards;
        }
        .check-wrap { animation: scale .3s ease-in-out .9s both; }
      `}</style>
      <g className="check-wrap">
        <circle className="check-circle" cx="26" cy="26" r="25"
          fill="none" stroke="#185D9C" strokeWidth="2" />
        <path className="check-mark" fill="none" stroke="#185D9C"
          strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"
          d="M14 27l8 8 16-16" />
      </g>
    </svg>
  )
}

// ── Identidade Guaxí ──────────────────────────────────────────
const C = { rosa: '#FBDAE1', azul: '#185D9C', azulEsc: '#0E3C68', azulClaro: '#E3EDF7', creme: '#FFF9F7', tinta: '#1D2B3A', tinta2: '#5B6878', linha: '#EBCDD5' }
const FONTE = 'Figtree, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
const SERIF = '"Cormorant Garamond", Georgia, "Times New Roman", serif' // só no logo (GUAXÍ / PÂTISSERIE)
const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']

// Teclado do celular: quanto da parte de baixo da tela ele cobre. O Chrome do
// Android não sobe o que é position:fixed, então a folha do doce sobe na mão.
function useTeclado() {
  const [t, setT] = useState({ kb: 0, alt: 0 })
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const f = () => {
      const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))
      setT({ kb: kb > 80 ? kb : 0, alt: Math.round(vv.height) })
    }
    vv.addEventListener('resize', f); vv.addEventListener('scroll', f)
    return () => { vv.removeEventListener('resize', f); vv.removeEventListener('scroll', f) }
  }, [])
  return t
}

// Ao tocar num campo, espera o teclado abrir e rola até o campo ficar no meio da tela
function useRolarAoDigitar() {
  useEffect(() => {
    const vv = window.visualViewport
    let timer, altAntes = vv?.height || 0
    const campo = (el) => el && el.matches?.('input, textarea, select') && !['checkbox', 'radio', 'button', 'submit'].includes(el.type)
    const rolar = () => { const el = document.activeElement; if (campo(el)) el.scrollIntoView({ block: 'center', behavior: 'smooth' }) }
    const onFocus = (e) => { if (!campo(e.target)) return; clearTimeout(timer); timer = setTimeout(rolar, 350) }
    const onResize = () => {
      const encolheu = vv.height < altAntes - 80   // teclado abriu (não é só a barra do navegador)
      altAntes = vv.height
      if (encolheu && campo(document.activeElement)) { clearTimeout(timer); timer = setTimeout(rolar, 80) }
    }
    document.addEventListener('focusin', onFocus)
    vv?.addEventListener('resize', onResize)
    return () => { clearTimeout(timer); document.removeEventListener('focusin', onFocus); vv?.removeEventListener('resize', onResize) }
  }, [])
}

function useFontesMarca() {
  useEffect(() => {
    if (document.getElementById('fontes-guaxi')) return
    const l = document.createElement('link')
    l.id = 'fontes-guaxi'; l.rel = 'stylesheet'
    l.href = 'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600;700&family=Figtree:wght@400;500;600;700;800&display=swap'
    document.head.appendChild(l)
  }, [])
}

// Dados do cliente guardados só neste aparelho (não precisa digitar de novo)
const CHAVE_CLIENTE = 'guaxi_cliente'
export const lerCliente = () => { try { return JSON.parse(localStorage.getItem(CHAVE_CLIENTE) || '{}') } catch { return {} } }
export const salvarCliente = (d) => { try { localStorage.setItem(CHAVE_CLIENTE, JSON.stringify({ ...lerCliente(), ...d })) } catch {} }

// Pedidos feitos neste aparelho: cada um com um segredo aleatório (só quem tem vê o pedido)
const CHAVE_PEDIDOS = 'guaxi_pedidos'
const lerPedidosSalvos = () => {
  try {
    const l = JSON.parse(localStorage.getItem(CHAVE_PEDIDOS) || '[]')
    return Array.isArray(l) ? l.filter(x => x?.chave && Date.now() - (x.em || 0) < 60 * 864e5) : []
  } catch { return [] }
}
const guardarPedido = (id, chave) => { try { localStorage.setItem(CHAVE_PEDIDOS, JSON.stringify([{ id, chave, em: Date.now() }, ...lerPedidosSalvos()].slice(0, 10))) } catch {} }
const novaChave = () => {
  try { if (crypto.randomUUID) return crypto.randomUUID() } catch {}
  const b = new Uint8Array(16); crypto.getRandomValues(b); return Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
}

// ── Visita (analytics próprio, sem terceiros) ─────────────────────────────────
const uuid = () => {
  try { if (crypto.randomUUID) return crypto.randomUUID() } catch {}
  const b = new Uint8Array(16); crypto.getRandomValues(b); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
const guardado = (store, chave, criar) => {
  try { let v = store.getItem(chave); if (!v) { v = criar(); store.setItem(chave, v) } return v } catch { return criar() }
}
function origemDaVisita(params) {
  if (params.get('c')) return 'link'
  if (params.get('cupom')) return 'convite'
  const utm = (params.get('utm_source') || '').toLowerCase()
  if (utm) return utm.slice(0, 20)
  const ua = navigator.userAgent || '', ref = document.referrer || ''
  if (/Instagram/i.test(ua) || /instagram\./i.test(ref)) return 'instagram'
  if (/FBAN|FBAV/i.test(ua) || /facebook\.|fb\.me/i.test(ref)) return 'facebook'
  if (/WhatsApp/i.test(ua) || /wa\.me|whatsapp/i.test(ref)) return 'whatsapp'
  if (/google\./i.test(ref)) return 'google'
  if (ref && !ref.includes(window.location.host)) return 'outro'
  return 'direto'
}
// Carrinho fica guardado no aparelho por 3 dias (volta quando a pessoa abre de novo)
const CHAVE_CARRINHO = 'guaxi_carrinho'
const lerCarrinhoGuardado = () => {
  try { const x = JSON.parse(localStorage.getItem(CHAVE_CARRINHO) || 'null'); return x?.itens && Date.now() - (x.em || 0) < 3 * 864e5 ? x.itens : null } catch { return null }
}
const guardarCarrinho = (itens) => { try { Object.keys(itens || {}).length ? localStorage.setItem(CHAVE_CARRINHO, JSON.stringify({ itens, em: Date.now() })) : localStorage.removeItem(CHAVE_CARRINHO) } catch {} }

function useVisita(userId) {
  const base = useRef(null)
  if (!base.current) {
    const params = new URLSearchParams(window.location.search)
    const refLink = (params.get('c') || '').trim().toUpperCase().slice(0, 12)
    try { if (refLink) localStorage.setItem('guaxi_ref', refLink) } catch {}
    const ref = refLink || (() => { try { return localStorage.getItem('guaxi_ref') || '' } catch { return '' } })()
    const cli = lerCliente()
    base.current = {
      id: guardado(sessionStorage, 'guaxi_visita', uuid),
      dados: {
        visitante: guardado(localStorage, 'guaxi_visitante', uuid), origem: origemDaVisita(params), ref: ref || undefined,
        cupom: params.get('cupom') || undefined, aparelho: /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent || '') ? 'celular' : 'computador',
        tel: cli.telefone || undefined, nome: cli.nome || undefined,
      },
    }
  }
  const ping = useRef(() => {})
  ping.current = (extra = {}) => { if (userId) visitaPing(userId, base.current.id, { ...base.current.dados, ...extra }) }
  // entrou + "ainda aqui" a cada 25s (só com a aba na frente)
  useEffect(() => {
    if (!userId) return
    ping.current({ etapa: 'entrou' })
    const t = setInterval(() => { if (!document.hidden) ping.current() }, 25000)
    const onVis = () => { if (!document.hidden) ping.current() }
    document.addEventListener('visibilitychange', onVis)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis) }
  }, [userId])
  return {
    ping: (extra) => ping.current(extra),
    quemE: (tel, nome) => { base.current.dados = { ...base.current.dados, tel, nome } },
  }
}

// Cupom que veio pelo link (?cupom=) fica guardado até usar (30 dias)
const CHAVE_CUPOM = 'guaxi_cupom'
const lerCupomGuardado = () => {
  try { const x = JSON.parse(localStorage.getItem(CHAVE_CUPOM) || 'null'); return x?.codigo && Date.now() - (x.em || 0) < 30 * 864e5 ? x.codigo : '' } catch { return '' }
}
const guardarCupom = (codigo) => { try { codigo ? localStorage.setItem(CHAVE_CUPOM, JSON.stringify({ codigo, em: Date.now() })) : localStorage.removeItem(CHAVE_CUPOM) } catch {} }
// Desconto do cupom sobre os doces (nunca sobre o frete) — mesma conta do servidor
const descontoDe = (info, subtotal) => !info?.ok ? 0
  : info.regra_tipo === 'pct' ? Math.round(subtotal * Number(info.regra_valor || 0)) / 100
  : Math.min(Number(info.regra_valor || 0), subtotal)
const regraTxt = (tipo, valor) => tipo === 'pct' ? `${Number(valor || 0).toLocaleString('pt-BR')}%` : fmtR(valor)
const diaMes = (d) => d ? new Date(d + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : ''

async function copiarTexto(txt) {
  try { await navigator.clipboard.writeText(txt) } catch {
    const t = document.createElement('textarea')
    t.value = txt; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;opacity:0'
    document.body.appendChild(t); t.select()
    try { document.execCommand('copy') } catch { /* sem como copiar */ }
    t.remove()
  }
}

// Chegou pelo link de um amigo (ou de um cupom): avisa que o desconto já tá aplicado
function ConviteBanner({ info }) {
  if (!info?.ok) return null
  const amigo = info.tipo === 'indicacao'
  return (
    <section aria-label={amigo ? 'Presente de um amigo' : 'Cupom aplicado'} style={{
      margin: '14px 12px 0', padding: 14, borderRadius: 16, background: '#FFFFFF', border: `1.5px solid ${C.azul}`,
      boxShadow: '0 8px 20px rgba(14,60,104,.10)', display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 536, marginInline: 'auto',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span aria-hidden="true" style={{ width: 42, height: 42, flexShrink: 0, borderRadius: 21, background: C.azulClaro, color: C.azul, display: 'grid', placeItems: 'center' }}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="8" width="18" height="13" rx="2" /><path d="M12 8v13M3 12h18M12 8c-2-4-6-4-6-1.5S9 8 12 8zm0 0c2-4 6-4 6-1.5S15 8 12 8z" /></svg>
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: 16.5, color: C.azulEsc, lineHeight: 1.25 }}>
            {amigo ? `${info.dono ? `A ${info.dono}` : 'Um amigo'} te deu ${regraTxt(info.regra_tipo, info.regra_valor)} de desconto` : `Cupom ${info.codigo}: ${info.texto}`}
          </div>
          <div style={{ fontSize: 13.5, color: C.tinta2 }}>{amigo ? 'no seu primeiro pedido na Guaxí' : 'nos doces do seu pedido'}</div>
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 10, background: C.azulClaro, fontSize: 13, color: C.azulEsc }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
        <span>Código <b style={{ letterSpacing: '.04em' }}>{info.codigo}</b> já aplicado, é só escolher os doces</span>
      </div>
    </section>
  )
}

// Código pessoal do Indica e ganha (depois do primeiro pedido pago)
function IndiqueGanhe({ info, userId, style }) {
  const [ok, setOk] = useState(false)
  if (!info?.codigo || info.ativo === false) return null
  const regraAmigo = info.amigo_tipo === 'pct' ? `${Number(info.amigo_valor).toLocaleString('pt-BR')}%` : fmtR(info.amigo_valor)
  const link = `${window.location.origin}/pedido/${userId}?cupom=${info.codigo}`
  const msg = `Oi! Conhece a Guaxí Pâtisserie? Usa meu código ${info.codigo} e ganha ${regraAmigo} de desconto no primeiro pedido 🧁\n${link}`
  const credito = Number(info.credito || 0)
  const indicados = Number(info.indicados || 0)
  const resumo = [
    indicados ? `${indicados} ${indicados === 1 ? 'amigo indicado' : 'amigos indicados'}` : null,
    Number(info.pendentes || 0) ? `${info.pendentes} a caminho` : null,
    credito > 0 ? `${fmtR(credito)} pra usar` : null,
  ].filter(Boolean).join(' · ')
  return (
    <section aria-label="Indique e ganhe" style={{
      background: '#FFFFFF', borderRadius: 18, border: `1.5px solid ${C.azul}`, padding: '16px 16px', display: 'flex', flexDirection: 'column', gap: 10, ...style,
    }}>
      <div style={{ fontWeight: 800, fontSize: 17, color: C.azulEsc }}>Indique a Guaxí e ganhe {fmtR(info.premio)}</div>
      <div style={{ fontSize: 13.5, color: C.tinta2, lineHeight: 1.5 }}>
        Quem usar o seu código ganha {regraAmigo} no primeiro pedido. Quando o pedido chegar, você ganha {fmtR(info.premio)} de crédito pro próximo.
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ flex: 1, height: 50, display: 'grid', placeItems: 'center', borderRadius: 12, border: `2px dashed ${C.azul}`, color: C.azul, fontSize: 22, fontWeight: 800, letterSpacing: '.12em' }}>{info.codigo}</span>
        <button type="button" aria-label="Copiar código" title="Copiar código" onClick={async () => { await copiarTexto(info.codigo); setOk(true); setTimeout(() => setOk(false), 2500) }} style={{
          width: 50, height: 50, borderRadius: 12, border: `1.5px solid ${ok ? '#1F9D6B' : C.linha}`, background: ok ? '#E7F7EF' : '#FFFFFF', color: ok ? '#136B48' : C.azul, display: 'grid', placeItems: 'center', cursor: 'pointer',
        }}>
          {ok
            ? <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
            : <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15V5a2 2 0 012-2h10" /></svg>}
        </button>
      </div>
      <a href={`https://wa.me/?text=${encodeURIComponent(msg)}`} target="_blank" rel="noreferrer" style={{
        minHeight: 50, borderRadius: 14, background: '#25D366', color: '#073B1E', fontWeight: 800, fontSize: 15.5, textDecoration: 'none',
        display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: FONTE,
      }}>Mandar pros amigos no WhatsApp</a>
      <div style={{ fontSize: 12.5, color: C.tinta2, lineHeight: 1.45 }}>
        Vai com o link do cardápio e o código já dentro.
        {resumo ? <> <b style={{ color: C.tinta }}>{resumo}</b>.</> : null}
        {credito > 0 ? <> Usa até {fmtR(info.uso_max)} por pedido a partir de {fmtR(info.uso_min)}{info.expira ? `, até ${diaMes(info.expira)}` : ''}.</> : null}
      </div>
    </section>
  )
}

// Botão "Copiar Pix copia e cola" (o valor já vai dentro do código)
function PixCopiar({ codigo, valor }) {
  const [ok, setOk] = useState(false)
  if (!codigo) return null
  async function copiar() {
    await copiarTexto(codigo)
    setOk(true); setTimeout(() => setOk(false), 3000)
  }
  return (
    <button onClick={copiar} style={{
      width: '100%', minHeight: 46, borderRadius: 12, border: `1.5px solid ${ok ? '#1F9D6B' : C.azul}`, cursor: 'pointer', fontFamily: FONTE,
      background: ok ? '#E7F7EF' : C.azul, color: ok ? '#136B48' : '#fff', fontWeight: 800, fontSize: 14.5, padding: '8px 12px',
      transition: 'background .2s, color .2s',
    }}>
      {ok ? 'Copiado! Agora cola no app do seu banco ✓' : `Copiar Pix copia e cola · ${fmtR(valor)}`}
    </button>
  )
}

// Pix automático (Mercado Pago): pega o código do pedido e fica conferindo se caiu —
// a cada 5s nos primeiros 10 min, depois a cada 15s, e na hora que o cliente volta do app do banco
function usePixAutomatico(pedido, chave, ligado) {
  const [pix, setPix] = useState({ estado: 'carregando' })
  useEffect(() => {
    if (!ligado || !pedido || !chave) return
    let vivo = true
    setPix({ estado: 'carregando' })
    pixDoPedido(pedido, chave)
      .then(d => { if (vivo) setPix(d?.pago ? { estado: 'pago' } : d?.codigo ? { estado: 'aguardando', ...d } : { estado: 'erro' }) })
      .catch(e => { if (vivo) setPix({ estado: /prazo/i.test(e?.message || '') ? 'vencido' : 'erro' }) })
    return () => { vivo = false }
  }, [pedido, chave, ligado])
  useEffect(() => {
    if (pix.estado !== 'aguardando') return
    let parado = false, timer
    const inicio = Date.now()
    const checar = async () => {
      if (parado || document.hidden) return
      try {
        const d = await conferirPix(pedido, chave)
        if (!parado && d?.pago) setPix(x => ({ ...x, estado: 'pago' }))
        else if (!parado && d?.cancelado) setPix(x => ({ ...x, estado: 'vencido' }))
      } catch { /* tenta de novo */ }
    }
    const agendar = () => {
      if (Date.now() - inicio > 3 * 3600e3) return
      timer = setTimeout(async () => { await checar(); if (!parado) agendar() }, Date.now() - inicio < 600e3 ? 5000 : 15000)
    }
    agendar()
    const onVis = () => { if (!document.hidden) checar() }
    document.addEventListener('visibilitychange', onVis)
    return () => { parado = true; clearTimeout(timer); document.removeEventListener('visibilitychange', onVis) }
  }, [pix.estado, pedido, chave])
  return pix
}

const PIX_CSS = `@keyframes gx-pulsa { 0%, 100% { opacity: 1 } 50% { opacity: .35 } }`
// Bloco do pagamento: aguardando (código + QR) → confirmado. Sem Mercado Pago: copia e cola da chave.
function PagamentoPix({ pix, estatico, valor }) {
  const [verQr, setVerQr] = useState(false)
  if (pix.estado === 'pago') {
    return (
      <div role="status" style={{ marginTop: 8, padding: '12px 14px', borderRadius: 12, background: '#E7F7EF', border: '1px solid #B9E8D1', color: '#136B48' }}>
        <div style={{ fontWeight: 800, fontSize: 15 }}>✅ Pix recebido!</div>
        <div style={{ fontSize: 13.5, marginTop: 2 }}>Seu pedido tá confirmado. Obrigada 💛</div>
      </div>
    )
  }
  if (pix.estado === 'vencido') {
    return (
      <div role="status" style={{ marginTop: 8, padding: '12px 14px', borderRadius: 12, background: '#FFF1F1', border: '1px solid #F3C9C9', color: '#9B2C2C' }}>
        <div style={{ fontWeight: 800, fontSize: 15 }}>O prazo do Pix acabou</div>
        <div style={{ fontSize: 13.5, marginTop: 2 }}>O pedido foi cancelado. Se ainda quiser, é só fazer de novo pelo cardápio 💛</div>
      </div>
    )
  }
  if (pix.estado === 'carregando') {
    return <div style={{ marginTop: 10, height: 46, borderRadius: 12, background: 'linear-gradient(90deg, #F2E8EB 25%, #FFFFFF 50%, #F2E8EB 75%)', backgroundSize: '200% 100%', animation: 'gx-brilho 1.3s linear infinite' }} className="gx-anim" aria-label="Gerando seu Pix" />
  }
  if (pix.estado === 'aguardando') {
    return (
      <div style={{ marginTop: 8 }}>
        <style>{PIX_CSS}</style>
        <div role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 800, color: '#8A5A00', background: '#FFF4DC', borderRadius: 99, padding: '4px 10px' }}>
          <i className="gx-anim" style={{ width: 8, height: 8, borderRadius: '50%', background: '#E59A00', animation: 'gx-pulsa 1.4s ease-in-out infinite' }} /> Aguardando o Pix
        </div>
        <div style={{ color: C.tinta2, fontSize: 13, margin: '6px 0 10px', lineHeight: 1.45 }}>
          Copie o código e cole no app do seu banco. Assim que cair, o pedido se confirma sozinho — pode deixar esta tela aberta.
          {pix.pague_ate && <> <b style={{ color: C.tinta }}>Pague até {new Date(pix.pague_ate).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</b> pra garantir seu pedido.</>}
        </div>
        <PixCopiar codigo={pix.codigo} valor={pix.valor ?? valor} />
        {pix.qr && (
          <div style={{ textAlign: 'center', marginTop: 8 }}>
            {verQr
              ? <img src={`data:image/png;base64,${pix.qr}`} alt="QR Code do Pix" style={{ width: 210, height: 210, display: 'block', margin: '4px auto 0', imageRendering: 'pixelated' }} />
              : <button onClick={() => setVerQr(true)} style={{ background: 'none', border: 'none', color: C.azul, fontWeight: 700, fontSize: 13, cursor: 'pointer', padding: 8, fontFamily: FONTE }}>Pagar com outro celular? Mostrar QR Code</button>}
          </div>
        )}
      </div>
    )
  }
  // erro / sem Mercado Pago: copia e cola da chave (a Guaxí confere na mão)
  return estatico ? (
    <div style={{ marginTop: 8 }}>
      <div style={{ color: C.tinta2, fontSize: 13, marginBottom: 10 }}>Copie o código e cole no app do seu banco — o valor já vem certinho.</div>
      <PixCopiar codigo={estatico} valor={valor} />
    </div>
  ) : <div style={{ color: C.tinta2, fontSize: 13, marginTop: 1 }}>a chave vai pelo WhatsApp</div>
}

// "Seu pedido" no topo do cardápio: andamento, rastreio e Pix — sem login
const PASSOS_ENTREGA = ['Recebido', 'Pronto', 'A caminho', 'Entregue']
const PASSOS_RETIRADA = ['Recebido', 'Pronto', 'Retirado']
function SeusPedidos({ pedidos, pix, pixPor = {}, produtos, onPedirDeNovo }) {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0)
  const ativos = pedidos.filter(p => !['Entregue', 'Cancelado'].includes(p.status))
  const recente = pedidos.find(p => p.status === 'Entregue' && (p.data ? new Date(p.data + 'T12:00:00') >= new Date(hoje.getTime() - 3 * 864e5) : Date.now() - new Date(p.criado).getTime() < 5 * 864e5))
  if (!ativos.length && !recente) return null
  const resumo = (p) => (p.itens || []).map(i => `${Number(i.qtd)}× ${i.produto}`).join(', ')
  const quando = (p) => {
    if (!p.data) return p.tipo === 'Entrega' ? 'Entrega · a gente combina o dia' : 'Retirada · a gente combina o dia'
    const per = PERIODOS_PE[p.periodo]
    return `${p.tipo === 'Entrega' ? 'Entrega' : 'Retirada'} ${diaLongoPE(p.data).toLowerCase()}${per ? ` · ${per.nome.toLowerCase()} (${per.faixa})` : ''}`
  }
  const card = { background: '#FFFFFF', borderRadius: 16, border: `1px solid ${C.linha}`, boxShadow: '0 6px 16px rgba(14,60,104,.07)', padding: '14px 14px 12px' }
  return (
    <div style={{ padding: '14px 12px 2px', display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 560, margin: '0 auto' }}>
      {ativos.map(p => {
        const passos = p.tipo === 'Entrega' ? PASSOS_ENTREGA : PASSOS_RETIRADA
        const etapa = p.rastreio || ['ON_GOING', 'PICKED_UP'].includes(p.envio) ? 2 : p.status === 'Pronto' ? 1 : 0
        const falta = Math.max(0, (Number(p.valor) || 0) - (Number(p.sinal) || 0))
        const auto = pixPor[p.id]
        const pago = p.pgto === 'Pago' || auto?.estado === 'pago'
        const codigo = pago || falta <= 0 || p.forma_pgto === 'cartao' ? '' : auto?.estado === 'aguardando' ? auto.codigo : pix ? pixCopiaECola({ chave: pix, valor: falta, txid: p.id }) : ''
        return (
          <section key={p.id} aria-label={`Seu pedido ${p.id}`} style={card}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: '.06em', color: C.tinta2 }}>SEU PEDIDO</span>
              <span style={{ fontSize: 12, fontWeight: 800, color: C.azul, background: C.azulClaro, padding: '3px 9px', borderRadius: 99 }}>{p.id}</span>
              <b style={{ marginLeft: 'auto', fontSize: 15 }}>{fmtR(p.valor)}</b>
            </div>
            <div style={{ fontSize: 13, color: C.tinta2, marginTop: 6, lineHeight: 1.35 }}>{resumo(p)}</div>
            {/* andamento */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 12 }} aria-label={`Andamento: ${passos[etapa]}`}>
              {passos.map((nome, i) => (
                <div key={nome} style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <i style={{ height: 5, borderRadius: 3, background: i <= etapa ? C.azul : '#EADFE3' }} />
                  <span style={{ fontSize: 11, fontWeight: i === etapa ? 800 : 600, color: i <= etapa ? C.azulEsc : '#9AA3AE' }}>{nome}</span>
                </div>
              ))}
            </div>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: C.tinta, marginTop: 10 }}>
              {etapa === 2 ? '🛵 Saiu pra entrega!' : etapa === 1 && p.tipo !== 'Entrega' ? '🎉 Pronto pra retirar' : `${p.tipo === 'Entrega' ? '🛵' : '🏠'} ${quando(p)}`}
            </div>
            {p.rastreio && (
              <a href={p.rastreio} target="_blank" rel="noopener noreferrer" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 46, marginTop: 10, borderRadius: 12, background: C.azul, color: '#fff', fontWeight: 800, fontSize: 14.5, textDecoration: 'none' }}>
                Acompanhar o motorista ›
              </a>
            )}
            {Number(p.devolvido) > 0 && (
              <div style={{ fontSize: 13, color: '#136B48', background: '#E7F7EF', borderRadius: 10, padding: '7px 10px', marginTop: 8, lineHeight: 1.4 }}>
                💸 Seu frete ficou {fmtR(p.frete)}: devolvemos <b>{fmtR(p.devolvido)}</b> no seu Pix
              </div>
            )}
            {pago ? (
              <div style={{ fontSize: 13, fontWeight: 700, color: '#1F9D6B', marginTop: 8 }}>Pagamento confirmado ✓</div>
            ) : falta > 0 && p.forma_pgto === 'cartao' ? (
              <div style={{ fontSize: 13, color: C.tinta2, marginTop: 8 }}>💳 Paga <b style={{ color: C.tinta }}>{fmtR(falta)}</b> no cartão quando vier buscar</div>
            ) : falta > 0 && (
              <div style={{ marginTop: 10 }}>
                <div style={{ fontSize: 13, color: C.tinta2, marginBottom: 6 }}>
                  Falta pagar <b style={{ color: C.tinta }}>{fmtR(falta)}</b>{p.pague_ate ? <> até <b style={{ color: C.tinta }}>{new Date(p.pague_ate).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</b></> : ''}{codigo ? ' — é só copiar e colar no app do banco' : ''}{auto?.estado === 'aguardando' ? '. Confirma sozinho quando cair.' : codigo ? ':' : ''}
                </div>
                <PixCopiar codigo={codigo} valor={falta} />
              </div>
            )}
          </section>
        )
      })}
      {!ativos.length && recente && (
        <section aria-label="Seu último pedido" style={{ ...card, display: 'flex', alignItems: 'center', gap: 10, padding: '11px 12px' }}>
          <span style={{ width: 34, height: 34, borderRadius: '50%', background: '#E7F7EF', color: '#1F9D6B', display: 'grid', placeItems: 'center', fontWeight: 800, flexShrink: 0 }}>✓</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: 14 }}>{recente.id} entregue 💛</div>
            <div style={{ fontSize: 12.5, color: C.tinta2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{resumo(recente)}</div>
          </div>
          {(recente.itens || []).some(i => produtos.some(x => x.nome === i.produto && !x.esgotado)) && (
            <button onClick={() => onPedirDeNovo(recente)} style={{ flexShrink: 0, minHeight: 40, padding: '0 12px', borderRadius: 99, border: `1.5px solid ${C.azul}`, background: 'transparent', color: C.azul, fontWeight: 800, fontSize: 13, cursor: 'pointer', fontFamily: FONTE }}>Pedir de novo</button>
          )}
        </section>
      )}
    </div>
  )
}

const fmtTel = (v) => {
  const d = v.replace(/\D/g, '').slice(0, 11)
  if (d.length > 7) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
  if (d.length > 2) return `(${d.slice(0, 2)}) ${d.slice(2)}`
  return d
}

// Vídeo que só toca quando está na tela (economiza dado no 4G)
function VideoLoop({ src, poster, style, onMedida }) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) el.play().catch(() => {}); else el.pause() }, { threshold: 0.4 })
    io.observe(el)
    return () => io.disconnect()
  }, [src])
  return <video ref={ref} src={src} poster={poster || undefined} muted loop playsInline preload="metadata" style={style}
    onLoadedMetadata={onMedida ? e => onMedida(e.currentTarget.videoWidth, e.currentTarget.videoHeight) : undefined} />
}

// Carrossel de fotos/vídeos com bolinhas (arrasta pro lado).
// encaixar: mostra a foto inteira (sem cortar), na proporção da 1ª foto, com
// a própria foto borrada preenchendo as sobras.
function Midias({ midias, nome, aspect = '4 / 5', altura, radius = 0, onIndex, encaixar }) {
  const [idx, setIdx] = useState(0)
  const [prop, setProp] = useState(null) // largura/altura da 1ª foto
  const ref = useRef(null)
  const lista = midias?.length ? midias : [null]
  const onScroll = () => {
    const el = ref.current
    if (!el) return
    const i = Math.round(el.scrollLeft / el.clientWidth)
    if (i !== idx) { setIdx(i); onIndex?.(i) }
  }
  const medir = (w, h) => { if (w && h) setProp(Math.min(2, Math.max(0.7, w / h))) }
  const cover = { width: '100%', height: '100%', objectFit: 'cover', display: 'block' }
  const inteira = { position: 'relative', width: '100%', height: '100%', objectFit: 'contain', display: 'block' }
  const fundo = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', filter: 'blur(18px)', transform: 'scale(1.2)', opacity: 0.6 }
  // largura cheia (a folha tem até 560px); altura na proporção da foto, até 60% da tela
  const caixa = encaixar ? { width: '100%', height: `min(calc(min(100vw, 560px) / ${(prop || 1).toFixed(3)}), 60dvh)` } : altura ? { height: altura } : { aspectRatio: aspect }
  return (
    <div style={{ position: 'relative', ...caixa, background: C.rosa, borderRadius: radius, overflow: 'hidden' }}>
      <div ref={ref} onScroll={onScroll} style={{ display: 'flex', width: '100%', height: '100%', overflowX: lista.length > 1 ? 'auto' : 'hidden', scrollSnapType: 'x mandatory', scrollbarWidth: 'none' }}>
        {lista.map((m, i) => (
          <div key={i} style={{ position: 'relative', flex: '0 0 100%', height: '100%', scrollSnapAlign: 'start', overflow: 'hidden' }}>
            {!m ? (
              <div style={{ ...cover, display: 'grid', placeItems: 'center' }}><img src="/brand/guaxinim-v2.png" alt="" style={{ width: '45%', opacity: 0.35 }} /></div>
            ) : m.tipo === 'video' ? (
              encaixar ? (
                <>
                  {m.poster && <img src={m.poster} alt="" aria-hidden="true" style={fundo} />}
                  <VideoLoop src={m.url} poster={m.poster} style={inteira} onMedida={i === 0 ? medir : undefined} />
                </>
              ) : <VideoLoop src={m.url} poster={m.poster} style={cover} />
            ) : encaixar ? (
              <>
                <img src={m.url} alt="" aria-hidden="true" style={fundo} />
                <img src={m.url} alt={nome} style={inteira} onLoad={i === 0 ? e => medir(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight) : undefined} />
              </>
            ) : (
              <img src={m.url} alt={nome} loading="lazy" style={cover} />
            )}
          </div>
        ))}
      </div>
      {lista.some(m => m?.tipo === 'video') && (
        <span style={{ position: 'absolute', top: 8, left: 8, fontSize: 10.5, fontWeight: 800, padding: '3px 8px', borderRadius: 99, background: 'rgba(255,255,255,.92)', color: C.azulEsc }}>▶ vídeo</span>
      )}
      {/* setinhas discretas (só com mouse; no celular é arrastar) */}
      {lista.length > 1 && [[-1, '‹', 'Foto anterior', idx > 0], [1, '›', 'Próxima foto', idx < lista.length - 1]].map(([dir, sim, rot, mostra]) => mostra && (
        <button key={dir} type="button" className="gx-seta" aria-label={rot}
          onClick={e => { e.stopPropagation(); const el = ref.current; if (el) el.scrollBy({ left: dir * el.clientWidth, behavior: 'smooth' }) }}
          style={{
            position: 'absolute', top: '50%', [dir < 0 ? 'left' : 'right']: 6, transform: 'translateY(-50%)',
            width: encaixar ? 34 : 28, height: encaixar ? 34 : 28, borderRadius: '50%', border: 'none', cursor: 'pointer', placeItems: 'center',
            background: 'rgba(255,255,255,.82)', color: C.azulEsc, fontSize: encaixar ? 22 : 19, fontWeight: 700, lineHeight: 1, paddingBottom: 2,
            boxShadow: '0 2px 8px rgba(14,60,104,.18)',
          }}>{sim}</button>
      ))}
      {lista.length > 1 && (
        <div style={{ position: 'absolute', bottom: 7, left: 0, right: 0, display: 'flex', gap: 4, justifyContent: 'center', pointerEvents: 'none' }}>
          {lista.map((_, i) => <i key={i} style={{ width: i === idx ? 12 : 5, height: 5, borderRadius: 3, background: i === idx ? '#fff' : 'rgba(255,255,255,.6)', transition: 'width .2s' }} />)}
        </div>
      )}
    </div>
  )
}

function ProdutoCard({ produto, qtd, onAdd, onRemove, onAbrir }) {
  const esg = produto.esgotado
  return (
    <div style={{ background: '#fff', borderRadius: 16, overflow: 'hidden', boxShadow: `0 1px 0 ${C.linha}, 0 6px 14px rgba(14,60,104,.06)`, display: 'flex', flexDirection: 'column' }}>
      <div onClick={onAbrir} style={{ position: 'relative', cursor: 'pointer', opacity: esg ? 0.55 : 1, filter: esg ? 'grayscale(.35)' : 'none' }}>
        <Midias midias={produto.midias} nome={produto.nome} />
        {!esg && produto.estoqueAtual > 0 && produto.estoqueAtual <= 3 && (
          <span style={{ position: 'absolute', top: 8, right: 8, fontSize: 10.5, fontWeight: 800, padding: '3px 8px', borderRadius: 99, background: 'rgba(255,255,255,.92)', color: C.azulEsc }}>{produto.estoqueAtual === 1 ? 'Última unidade!' : `Últimas ${produto.estoqueAtual}`}</span>
        )}
        {esg && (
          <span style={{ position: 'absolute', left: 8, right: 8, bottom: 8, textAlign: 'center', fontSize: 11.5, fontWeight: 800, color: C.azulEsc, background: 'rgba(255,255,255,.94)', borderRadius: 8, padding: '4px' }}>
            {produto.aCaminho > 0 ? 'volta em breve' : 'esgotado'}
          </span>
        )}
      </div>
      <div style={{ padding: '9px 10px 10px', display: 'flex', flexDirection: 'column', flex: 1 }}>
        <div onClick={onAbrir} style={{ cursor: 'pointer', fontWeight: 800, fontSize: 14.5, lineHeight: 1.2, color: C.azulEsc }}>{produto.nome}</div>
        {produto.descricao && (
          <div style={{ fontSize: 11.5, color: C.tinta2, marginTop: 3, lineHeight: 1.35, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{produto.descricao}</div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 'auto', paddingTop: 8, gap: 6 }}>
          <b style={{ fontSize: 15, fontWeight: 800, color: C.tinta }}>{fmtR(produto.precoDireta)}</b>
          {esg ? (
            <button onClick={onAbrir} style={{ border: `1.5px solid ${C.azul}`, background: 'transparent', color: C.azul, borderRadius: 99, padding: '5px 10px', fontSize: 11.5, fontWeight: 800, cursor: 'pointer', fontFamily: FONTE }}>Avise-me</button>
          ) : qtd === 0 ? (
            <button onClick={onAdd} aria-label={`Adicionar ${produto.nome}`} style={{ width: 34, height: 34, borderRadius: '50%', border: 'none', background: C.azul, color: '#fff', fontSize: 21, fontWeight: 700, lineHeight: 1, cursor: 'pointer' }}>+</button>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', background: C.azulClaro, borderRadius: 99 }}>
              <button onClick={onRemove} style={{ width: 30, height: 32, border: 'none', background: 'none', color: C.azul, fontSize: 19, fontWeight: 800, cursor: 'pointer' }}>−</button>
              <span style={{ minWidth: 16, textAlign: 'center', fontWeight: 800, color: C.azul }}>{qtd}</span>
              <button onClick={onAdd} style={{ width: 30, height: 32, border: 'none', background: 'none', color: C.azul, fontSize: 19, fontWeight: 800, cursor: 'pointer' }}>+</button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// Página do doce: galeria grande, descrição inteira, quantidade — ou "Avise-me"
function ProdutoSheet({ produto, qtdNoCarrinho, onClose, onConfirmar, userId }) {
  const [qtd, setQtd] = useState(Math.max(1, qtdNoCarrinho || 1))
  const [idx, setIdx] = useState(0)
  const cli = lerCliente()
  const [nome, setNome] = useState(cli.nome || '')
  const [tel, setTel] = useState(cli.telefone || '')
  const [estado, setEstado] = useState(null) // null | 'enviando' | 'ok' | erro
  const max = produto.estoqueAtual > 0 ? produto.estoqueAtual : 99
  const esg = produto.esgotado
  const { kb, alt } = useTeclado()
  useEffect(() => {
    const h = document.documentElement, b = document.body
    const antes = [h.style.overflow, b.style.overflow]
    h.style.overflow = 'hidden'; b.style.overflow = 'hidden'
    return () => { h.style.overflow = antes[0]; b.style.overflow = antes[1] }
  }, [])

  async function avisar() {
    if (tel.replace(/\D/g, '').length < 10) { setEstado('Informe um WhatsApp com DDD'); return }
    setEstado('enviando')
    try {
      await registrarInteresse(userId, produto.id, nome.trim(), tel)
      salvarCliente({ nome: nome.trim(), telefone: tel })
      setEstado('ok')
    } catch (e) { setEstado('Não deu pra registrar agora. Tenta de novo?') }
  }

  return (
    <>
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(14,30,50,.55)', backdropFilter: 'blur(9px)', WebkitBackdropFilter: 'blur(9px)', zIndex: 40, touchAction: 'none' }} />
      <div style={{ position: 'fixed', left: 0, right: 0, bottom: kb, maxWidth: 560, margin: '0 auto', maxHeight: kb ? alt - 8 : '92dvh', display: 'flex', flexDirection: 'column', background: C.creme, borderRadius: kb ? 16 : '22px 22px 0 0', overflow: 'hidden', zIndex: 41, fontFamily: FONTE, color: C.tinta, boxShadow: '0 -8px 30px rgba(14,30,50,.25)' }}>
       <div style={{ overflowY: 'auto', overscrollBehavior: 'contain', flex: '0 1 auto', minHeight: 0 }}>
        <div style={{ position: 'relative' }}>
          <Midias midias={produto.midias} nome={produto.nome} encaixar onIndex={setIdx} />
          <button onClick={onClose} aria-label="Fechar" style={{ position: 'absolute', top: 10, right: 10, width: 34, height: 34, borderRadius: '50%', border: 'none', background: 'rgba(255,255,255,.92)', color: C.azulEsc, fontSize: 20, cursor: 'pointer' }}>×</button>
        </div>
        <div style={{ padding: '14px 18px 22px' }}>
          {produto.midias?.length > 1 && (
            <div style={{ display: 'flex', gap: 6, marginBottom: 10, overflowX: 'auto' }}>
              {produto.midias.map((m, i) => (
                <div key={i} style={{ width: 46, height: 46, flexShrink: 0, borderRadius: 9, overflow: 'hidden', border: `2px solid ${i === idx ? C.azul : 'transparent'}`, background: C.rosa }}>
                  {m.tipo === 'video'
                    ? (m.poster ? <img src={m.poster} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <div style={{ display: 'grid', placeItems: 'center', height: '100%', color: C.azul, fontSize: 14 }}>▶</div>)
                    : <img src={m.url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
                </div>
              ))}
            </div>
          )}
          <div style={{ fontWeight: 800, fontSize: 22, lineHeight: 1.18, color: C.azulEsc }}>{produto.nome}</div>
          {produto.descricao && <div style={{ fontSize: 14, color: C.tinta2, marginTop: 8, lineHeight: 1.5, whiteSpace: 'pre-line' }}>{produto.descricao}</div>}
          <div style={{ fontSize: 18, fontWeight: 800, marginTop: 10 }}>{fmtR(produto.precoDireta)}</div>

          {!esg ? null : estado === 'ok' ? (
            <div style={{ marginTop: 16, padding: '12px 14px', borderRadius: 12, background: C.azulClaro, color: C.azulEsc, fontWeight: 700, fontSize: 14 }}>
              Pronto! A gente te chama no WhatsApp quando voltar 💙
            </div>
          ) : (
            <div style={{ marginTop: 16, padding: '14px', borderRadius: 14, background: '#fff', border: `1px solid ${C.linha}` }}>
              <div style={{ fontWeight: 800, color: C.azulEsc, marginBottom: 2 }}>{produto.aCaminho > 0 ? 'Volta em breve' : 'Esgotado no momento'}</div>
              <div style={{ fontSize: 13, color: C.tinta2, marginBottom: 10 }}>Deixa seu WhatsApp que a gente avisa quando voltar.</div>
              <Field label="Nome"><Input placeholder="Seu nome" value={nome} onChange={e => setNome(e.target.value)} /></Field>
              <Field label="WhatsApp"><Input type="tel" inputMode="numeric" placeholder="(11) 99999-9999" value={tel} onChange={e => setTel(fmtTel(e.target.value))} /></Field>
              {estado && estado !== 'enviando' && <div style={{ fontSize: 12.5, color: '#c0392b', marginBottom: 8 }}>{estado}</div>}
              <button onClick={avisar} disabled={estado === 'enviando'} style={{ width: '100%', height: 46, borderRadius: 12, border: 'none', background: C.azul, color: '#fff', fontWeight: 800, fontSize: 15, cursor: 'pointer', fontFamily: FONTE }}>
                {estado === 'enviando' ? 'Enviando...' : 'Avisar quando voltar'}
              </button>
            </div>
          )}
        </div>
       </div>
        {!esg && (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '12px 18px calc(12px + env(safe-area-inset-bottom))', borderTop: `1px solid ${C.linha}`, background: C.creme, flexShrink: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', border: `1.5px solid ${C.linha}`, borderRadius: 12, background: '#fff' }}>
              <button onClick={() => setQtd(q => Math.max(1, q - 1))} style={{ width: 42, height: 46, border: 'none', background: 'none', color: C.azul, fontSize: 20, fontWeight: 800, cursor: 'pointer' }}>−</button>
              <b style={{ minWidth: 24, textAlign: 'center' }}>{qtd}</b>
              <button onClick={() => setQtd(q => Math.min(max, q + 1))} style={{ width: 42, height: 46, border: 'none', background: 'none', color: C.azul, fontSize: 20, fontWeight: 800, cursor: 'pointer' }}>+</button>
            </div>
            <button onClick={() => onConfirmar(qtd)} style={{ flex: 1, height: 48, borderRadius: 12, border: 'none', background: C.azul, color: '#fff', fontWeight: 800, fontSize: 15, cursor: 'pointer', fontFamily: FONTE }}>
              {qtdNoCarrinho ? 'Atualizar' : 'Adicionar'} · {fmtR(produto.precoDireta * qtd)}
            </button>
          </div>
        )}
      </div>
    </>
  )
}

// ── Field helpers ─────────────────────────────────────────────
// Enquanto busca o CEP / calcula o frete: motinho indo até a casa + cards "fantasma"
const ANIM_CSS = `
  @keyframes gx-moto { 0% { left: -8%; opacity: 0 } 12% { opacity: 1 } 80% { left: 78%; opacity: 1 } 100% { left: 84%; opacity: 0 } }
  @keyframes gx-estrada { to { background-position: -24px 0 } }
  @keyframes gx-brilho { 0% { background-position: 100% 0 } 100% { background-position: -100% 0 } }
  @keyframes gx-gira { to { transform: rotate(360deg) } }
  @keyframes gx-surge { from { opacity: 0; transform: translateY(3px) } to { opacity: 1; transform: none } }
  @media (prefers-reduced-motion: reduce) { .gx-anim { animation: none !important } }
`
function CalculandoFrete({ etapa }) {
  const msgs = etapa === 'cep'
    ? ['Buscando seu endereço…']
    : ['Localizando seu endereço…', 'Calculando a rota até você…', 'Vendo os melhores dias de entrega…']
  const [i, setI] = useState(0)
  useEffect(() => {
    setI(0)
    if (msgs.length < 2) return
    const t = setInterval(() => setI(x => Math.min(x + 1, msgs.length - 1)), 1600)
    return () => clearInterval(t)
  }, [etapa]) // eslint-disable-line react-hooks/exhaustive-deps
  const fantasma = {
    flex: '1 1 30%', minWidth: 100, height: 74, borderRadius: 10,
    background: `linear-gradient(90deg, #F7EEF0 25%, #FFFFFF 50%, #F7EEF0 75%)`, backgroundSize: '200% 100%',
    animation: 'gx-brilho 1.3s linear infinite',
  }
  return (
    <div role="status" aria-live="polite" style={{ marginBottom: 14, padding: '14px 14px 12px', borderRadius: 12, background: '#FFFFFF', border: `1px solid ${C.linha}` }}>
      <div key={i} style={{ fontSize: 13.5, fontWeight: 700, color: C.azulEsc, animation: 'gx-surge .3s ease' }} className="gx-anim">{msgs[i]}</div>
      <div style={{ position: 'relative', height: 30, margin: '6px 0 4px', overflow: 'hidden' }}>
        <div className="gx-anim" style={{ position: 'absolute', left: 0, right: 26, bottom: 5, height: 2, opacity: .35, backgroundImage: `linear-gradient(to right, ${C.azul} 50%, transparent 50%)`, backgroundSize: '24px 2px', animation: 'gx-estrada .6s linear infinite' }} />
        <span className="gx-anim" style={{ position: 'absolute', bottom: 5, fontSize: 22, lineHeight: 1, transform: 'scaleX(-1)', animation: 'gx-moto 2.4s ease-in-out infinite' }}>🛵</span>
        <span style={{ position: 'absolute', right: 0, bottom: 4, fontSize: 19, lineHeight: 1 }}>🏠</span>
      </div>
      {etapa !== 'cep' && (
        <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
          {[0, 1, 2].map(k => <div key={k} className="gx-anim" style={{ ...fantasma, animationDelay: `${k * 0.15}s` }} />)}
        </div>
      )}
    </div>
  )
}

// Períodos de entrega (iguais aos do app)
const PERIODOS_PE = { manha: { nome: 'Manhã', faixa: '9–12h' }, tarde: { nome: 'Tarde', faixa: '12–18h' }, noite: { nome: 'Noite', faixa: '18–22h' } }
const SEM_LONGO_PE = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']
function diaLongoPE(ymd) {
  const d = new Date(ymd + 'T12:00:00')
  return `${SEM_LONGO_PE[d.getDay()]}, ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`
}
// A rota que já sai (dia + período com outras entregas e frete mais barato)
function rotaEmDestaque(dias) {
  let melhor = null
  for (const dia of dias || []) for (const per of dia.periodos || []) {
    if (!per.compartilhado) continue
    if (!melhor || per.preco < melhor.per.preco || (per.preco === melhor.per.preco && per.pedidos > melhor.per.pedidos)) melhor = { dia, per }
  }
  return melhor
}

// Número do WhatsApp da Guaxí (o mesmo do agente GuaxiMina)
const WHATS_GUAXI = '5521998718459'
const telBonito = (n) => { const d = n.replace(/^55/, ''); return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` }

// Topo do cardápio: WhatsApp (abre a conversa) e endereço pra retirada (abre o mapa)
function InfoLoja({ endereco, cep }) {
  const c = String(cep || '').replace(/\D/g, '')
  // pro mapa: rua e número, sem apto/bloco (atrapalha a busca) + CEP
  const busca = [endereco.replace(/[\s,–-]*\b(ap|apt|apto|apartamento|bloco|bl|sala|casa|cobertura|fundos)\b.*$/i, ''), c.length === 8 ? `${c.slice(0, 5)}-${c.slice(5)}` : ''].filter(Boolean).join(', ')
  const linha = { display: 'flex', alignItems: 'center', gap: 10, minHeight: 50, padding: '6px 12px', textDecoration: 'none', color: C.tinta, textAlign: 'left' }
  const icone = { width: 32, height: 32, flexShrink: 0, borderRadius: '50%', background: C.azulClaro, display: 'grid', placeItems: 'center', fontSize: 16 }
  const acao = { flexShrink: 0, fontSize: 12, fontWeight: 800, color: C.azul, whiteSpace: 'nowrap' }
  return (
    <div style={{ maxWidth: 420, margin: '12px auto 0', background: '#FFFFFF', borderRadius: 14, border: '1px solid rgba(24,93,156,.14)', boxShadow: '0 4px 12px rgba(14,60,104,.06)', overflow: 'hidden' }}>
      <a href={`https://wa.me/${WHATS_GUAXI}?text=${encodeURIComponent('Oi! Vim pelo cardápio da Guaxí e queria uma ajuda com um pedido 🙂')}`} target="_blank" rel="noopener noreferrer" style={linha}>
        <span style={icone} aria-hidden="true">💬</span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: 'block', fontSize: 11, fontWeight: 700, color: C.tinta2 }}>WhatsApp</span>
          <b style={{ fontSize: 14.5 }}>{telBonito(WHATS_GUAXI)}</b>
        </span>
        <span style={acao}>Chamar ›</span>
      </a>
      {endereco && (
        <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(busca || endereco)}`} target="_blank" rel="noopener noreferrer" style={{ ...linha, borderTop: `1px solid ${C.linha}` }}>
          <span style={icone} aria-hidden="true">📍</span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', fontSize: 11, fontWeight: 700, color: C.tinta2 }}>Retirada</span>
            <b style={{ fontSize: 14, lineHeight: 1.25, display: 'block' }}>{endereco}</b>
          </span>
          <span style={acao}>Ver no mapa ›</span>
        </a>
      )}
    </div>
  )
}
const RECIBO_CSS = `
  @keyframes gx-cai { 0% { transform: translateY(0) rotate(0); opacity: 0 } 12% { opacity: 1 } 100% { transform: translateY(240px) rotate(300deg); opacity: 0 } }
  @keyframes gx-pula { 0% { transform: scale(.6) translateY(24px); opacity: 0 } 70% { transform: scale(1.05) translateY(-4px); opacity: 1 } 100% { transform: none; opacity: 1 } }
  @keyframes gx-acena { 0%, 100% { transform: rotate(0) } 30% { transform: rotate(-5deg) } 60% { transform: rotate(4deg) } }
  @media (prefers-reduced-motion: reduce) { .gx-anim { animation: none !important } }
`
// Linha picotada de comanda, com os "furinhos" nas laterais
function Picote() {
  return (
    <div aria-hidden="true" style={{ position: 'relative', height: 18 }}>
      <div style={{ position: 'absolute', left: 18, right: 18, top: 8, borderTop: `2px dashed ${C.linha}` }} />
      <div style={{ position: 'absolute', left: -9, top: 0, width: 18, height: 18, borderRadius: '50%', background: C.creme }} />
      <div style={{ position: 'absolute', right: -9, top: 0, width: 18, height: 18, borderRadius: '50%', background: C.creme }} />
    </div>
  )
}

function Field({ label, children }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: '#8A95A3', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 6 }}>{label}</div>
      {children}
    </div>
  )
}

function Input({ style, ...props }) {
  return (
    <input
      style={{
        width: '100%', padding: '11px 14px', borderRadius: 10,
        background: '#FFFFFF', border: '1px solid #EBCDD5',
        color: '#1D2B3A', fontSize: 15, fontFamily: 'inherit', outline: 'none',
        ...style,
      }}
      {...props}
    />
  )
}

// ── Tartes de Festas ──────────────────────────────────────────
function FaixaFestas({ festa, previa, fechada, onAbrir }) {
  const menor = menorPrecoGeral(festa)
  return (
    <section aria-label={festa.titulo} style={{ margin: '14px 12px 0', maxWidth: 536, marginInline: 'auto', borderRadius: 18, overflow: 'hidden', background: C.azulEsc, color: '#FFFFFF', boxShadow: '0 10px 24px rgba(14,60,104,.22)' }}>
      <button type="button" onClick={onAbrir} style={{ width: '100%', display: 'block', border: 'none', padding: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', textAlign: 'center', fontFamily: FONTE }}>
        {festa.imagem && <img src={festa.imagem} alt="" style={{ width: '100%', height: 150, objectFit: 'cover', display: 'block' }} />}
        <div style={{ padding: '16px 16px 18px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
          <span style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '.08em', opacity: .8 }}>🎄 ENCOMENDAS DE FESTAS{previa ? ' · PRÉVIA (SÓ VOCÊ VÊ)' : ''}</span>
          <b style={{ fontSize: 20, lineHeight: 1.2 }}>{festa.titulo}</b>
          <span style={{ fontSize: 13, opacity: .85 }}>
            {fechada ? 'Encomendas encerradas' : `${(festa.tamanhos || []).map(t => `${t.cm}`).join(', ')} cm · a partir de ${fmtR(menor)}`}
          </span>
          <span style={{ fontSize: 12.5, opacity: .75 }}>Sai {dataLonga(festa.data)}{festa.fecha_em && !fechada ? ` · encomendas até ${dataCurta(festa.fecha_em)}` : ''}</span>
          {!fechada && <span style={{ marginTop: 10, padding: '10px 18px', borderRadius: 99, background: '#FFFFFF', color: C.azulEsc, fontWeight: 800, fontSize: 14.5 }}>Escolher minha tarte ›</span>}
        </div>
      </button>
    </section>
  )
}

function MontarTarte({ festa, fechada, noCarrinho = 0, onClose, onAdicionar }) {
  const [cm, setCm] = useState(null)
  const [escolhas, setEscolhas] = useState({})
  const [qtd, setQtd] = useState(1)
  const [feito, setFeito] = useState('')   // "Tarte adicionada" depois de "montar outra"
  const topo = useRef(null)
  const falta = cm ? faltaEscolher(festa, escolhas) : []
  const preco = cm ? precoTarte(festa, cm, escolhas) : 0
  const pronto = !!cm && !falta.length && !fechada
  const tam = (festa.tamanhos || []).find(t => String(t.cm) === String(cm))
  const umGrupo = (festa.grupos || []).length === 1
  const escolheuTudo = !faltaEscolher(festa, escolhas).length
  // foto do topo: a do sabor escolhido, senão a do tamanho, senão a padrão
  const opFoto = (festa.grupos || []).map(g => opcoesAtivas(g).find(o => o.nome === escolhas[g.key])).find(o => o?.imagem)
  const fotoTopo = opFoto?.imagem || tam?.imagem || festa.imagem
  const titulo = { fontSize: 12, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: C.tinta2, margin: '18px 0 8px' }
  const linhaOp = (on) => ({ display: 'flex', alignItems: 'center', gap: 12, width: '100%', padding: '13px 14px', borderRadius: 12, cursor: 'pointer', textAlign: 'left', fontFamily: FONTE,
    border: `1.5px solid ${on ? C.azul : C.linha}`, background: on ? 'rgba(24,93,156,.07)' : '#FFFFFF', color: C.tinta, marginBottom: 8 })
  const bolinha = (on) => <span aria-hidden="true" style={{ width: 20, height: 20, borderRadius: '50%', flexShrink: 0, border: `2px solid ${on ? C.azul : '#B8C2CC'}`, display: 'grid', placeItems: 'center' }}>{on && <i style={{ width: 10, height: 10, borderRadius: '50%', background: C.azul }} />}</span>
  return (
    <div ref={topo} role="dialog" aria-label={festa.titulo} style={{ position: 'fixed', inset: 0, zIndex: 60, background: C.creme, overflowY: 'auto', fontFamily: FONTE, color: C.tinta }}>
      <div style={{ maxWidth: 640, margin: '0 auto', paddingBottom: 170 }}>
        <div style={{ position: 'relative', background: C.rosa, minHeight: fotoTopo ? 220 : 150, display: 'grid', placeItems: 'center' }}>
          {fotoTopo ? <img src={fotoTopo} alt={opFoto ? opFoto.nome : tam ? `Tarte de ${tam.cm} cm` : ''} style={{ width: '100%', height: 260, objectFit: 'cover', display: 'block' }} />
            : <img src="/brand/guaxinim-v2.png" alt="" style={{ height: 96, opacity: .9 }} />}
          {tam && <span style={{ position: 'absolute', right: 12, bottom: 12, padding: '5px 11px', borderRadius: 99, background: 'rgba(255,255,255,.92)', color: C.azulEsc, fontWeight: 800, fontSize: 13 }}>{tam.cm} cm{tam.serve ? ` · serve ${tam.serve}` : ''}</span>}
          <button type="button" onClick={onClose} aria-label="Fechar" style={{ position: 'absolute', top: 12, left: 12, width: 40, height: 40, borderRadius: '50%', border: 'none', background: 'rgba(255,255,255,.92)', color: C.tinta, fontSize: 22, cursor: 'pointer', boxShadow: '0 4px 12px rgba(0,0,0,.12)' }}>←</button>
        </div>
        <div style={{ padding: '18px 18px 0' }}>
          <div style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '.08em', color: C.azul }}>🎄 ENCOMENDAS DE FESTAS</div>
          <h2 style={{ margin: '4px 0 6px', fontSize: 23, fontWeight: 800, color: C.azulEsc, lineHeight: 1.2 }}>{festa.titulo}</h2>
          <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.55, color: C.tinta2 }}>{festa.descricao}</p>
          <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 12, background: C.azulClaro, color: C.azulEsc, fontSize: 13, lineHeight: 1.45 }}>
            Sai <b>{dataLonga(festa.data)}</b>. {festa.aviso}
          </div>
          {fechada && <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 12, background: '#FDF3E3', color: '#8A5A12', fontSize: 13.5, fontWeight: 700 }}>As encomendas de Festas já fecharam.</div>}

          {(festa.grupos || []).map((g, gi) => (
            <div key={g.key}>
              <div style={titulo}>{gi + 1}. {g.nome}{g.obrigatorio ? '' : ' (opcional)'}</div>
              <div role="radiogroup" aria-label={g.nome}>
                {!g.obrigatorio && (
                  <button type="button" role="radio" aria-checked={!escolhas[g.key]} onClick={() => setEscolhas(e => ({ ...e, [g.key]: '' }))} style={linhaOp(!escolhas[g.key])}>
                    {bolinha(!escolhas[g.key])}<span style={{ flex: 1 }}>Sem {g.nome.toLowerCase()}</span>
                  </button>
                )}
                {opcoesAtivas(g).map(o => {
                  const on = escolhas[g.key] === o.nome
                  const p = cm ? Number(o.precos?.[cm]) || 0 : Math.min(...(festa.tamanhos || []).map(t => Number(o.precos?.[t.cm]) || 0))
                  // um grupo só (ex.: Sabor): mostra o preço da tarte inteira, não o "+"
                  const total = umGrupo ? (cm ? precoTarte(festa, cm, { ...escolhas, [g.key]: o.nome }) : Math.min(...(festa.tamanhos || []).map(t => precoTarte(festa, t.cm, { ...escolhas, [g.key]: o.nome })))) : null
                  return (
                    <button key={o.nome} type="button" role="radio" aria-checked={on} onClick={() => setEscolhas(e => ({ ...e, [g.key]: o.nome }))} style={{ ...linhaOp(on), ...(o.imagem ? { padding: '8px 14px 8px 8px' } : {}) }}>
                      {o.imagem ? <img src={o.imagem} alt="" style={{ width: 58, height: 58, borderRadius: 10, objectFit: 'cover', flexShrink: 0, outline: on ? `2px solid ${C.azul}` : 'none' }} /> : bolinha(on)}
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ display: 'block', fontWeight: 700, fontSize: 14.5 }}>{o.nome}</span>
                        {o.descricao && <span style={{ display: 'block', fontSize: 12.5, color: C.tinta2, marginTop: 1 }}>{o.descricao}</span>}
                      </span>
                      <span style={{ fontSize: 13.5, fontWeight: 700, color: C.azul, whiteSpace: 'nowrap', textAlign: 'right' }}>{total != null ? <>{cm ? '' : <small style={{ display: 'block', fontSize: 11, fontWeight: 600, color: C.tinta2 }}>a partir de</small>}{fmtR(total)}</> : p > 0 ? `${cm ? '' : 'a partir de '}+${fmtR(p)}` : 'incluso'}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          ))}

          <div style={titulo}>{(festa.grupos || []).length + 1}. Tamanho</div>
          <div role="radiogroup" aria-label="Tamanho" style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(3, (festa.tamanhos || []).length)}, minmax(0, 1fr))`, gap: 8 }}>
            {(festa.tamanhos || []).map(t => {
              const on = String(cm) === String(t.cm)
              return (
                <button key={t.cm} type="button" role="radio" aria-checked={on} onClick={() => setCm(String(t.cm))} style={{
                  padding: t.imagem ? '0 0 10px' : '12px 8px', borderRadius: 14, cursor: 'pointer', fontFamily: FONTE, textAlign: 'center', overflow: 'hidden',
                  border: `1.5px solid ${on ? C.azul : C.linha}`, background: on ? C.azul : '#FFFFFF', color: on ? '#FFFFFF' : C.tinta,
                }}>
                  {t.imagem && <img src={t.imagem} alt="" style={{ width: '100%', aspectRatio: '1 / 1', objectFit: 'cover', display: 'block', marginBottom: 8 }} />}
                  <span style={{ display: 'block', fontSize: 22, fontWeight: 800 }}>{t.cm}<small style={{ fontSize: 13 }}> cm</small></span>
                  {t.serve && <span style={{ display: 'block', fontSize: 12, opacity: .85, marginTop: 2 }}>serve {t.serve}</span>}
                  <span style={{ display: 'block', fontSize: 12.5, fontWeight: 700, marginTop: 4 }}>{escolheuTudo ? fmtR(precoTarte(festa, t.cm, escolhas)) : `a partir de ${fmtR(menorPreco(festa, t.cm))}`}</span>
                </button>
              )
            })}
          </div>

          <div style={titulo}>Quantidade</div>
          <div style={{ display: 'inline-flex', alignItems: 'center', background: C.azulClaro, borderRadius: 99 }}>
            <button type="button" aria-label="Menos uma" onClick={() => setQtd(q => Math.max(1, q - 1))} style={{ width: 44, height: 44, border: 'none', background: 'none', color: C.azul, fontSize: 22, fontWeight: 800, cursor: 'pointer' }}>−</button>
            <b style={{ minWidth: 28, textAlign: 'center', color: C.azul, fontSize: 17 }}>{qtd}</b>
            <button type="button" aria-label="Mais uma" onClick={() => setQtd(q => Math.min(10, q + 1))} style={{ width: 44, height: 44, border: 'none', background: 'none', color: C.azul, fontSize: 22, fontWeight: 800, cursor: 'pointer' }}>+</button>
          </div>
        </div>
      </div>

      <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0, background: '#FFFFFF', borderTop: `1px solid ${C.linha}`, padding: '12px 16px' }}>
        <div style={{ maxWidth: 608, margin: '0 auto' }}>
          <div style={{ fontSize: 12.5, color: C.tinta2, marginBottom: 6, minHeight: 17 }}>
            {faltaEscolher(festa, escolhas).length ? `Escolha o ${faltaEscolher(festa, escolhas).map(g => g.nome.toLowerCase()).join(' e o ')}${cm ? '' : ' e o tamanho'}` : !cm ? 'Agora escolha o tamanho' : `${resumoEscolhas(festa, escolhas).map(x => x.split(': ')[1]).join(' · ')} · ${tam?.cm} cm`}
          </div>
          {feito && <div role="status" style={{ fontSize: 13, fontWeight: 700, color: '#136B48', marginBottom: 6 }}>✓ {feito}</div>}
          <button type="button" disabled={!pronto} onClick={() => onAdicionar({ cm, escolhas, preco, qtd }, true)} style={{
            width: '100%', padding: 14, borderRadius: 14, border: 'none', background: C.azul, color: '#FFFFFF', fontWeight: 800, fontSize: 16, cursor: pronto ? 'pointer' : 'default', opacity: pronto ? 1 : .5, fontFamily: FONTE,
          }}>{pronto ? `Adicionar e ir pro carrinho · ${fmtR(preco * qtd)}` : !escolheuTudo ? `Escolha o ${faltaEscolher(festa, escolhas)[0]?.nome.toLowerCase()}` : 'Escolha o tamanho'}</button>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button type="button" disabled={!pronto} onClick={() => {
              onAdicionar({ cm, escolhas, preco, qtd }, false)
              setFeito(`${qtd > 1 ? `${qtd} tartes adicionadas` : 'Tarte adicionada'} ao carrinho. Escolha a próxima!`)
              setCm(null); setEscolhas({}); setQtd(1); topo.current?.scrollTo({ top: 0, behavior: 'smooth' })
            }} style={{
              flex: 1, padding: 11, borderRadius: 12, border: `1.5px solid ${C.azul}`, background: '#FFFFFF', color: C.azul, fontWeight: 800, fontSize: 14, cursor: pronto ? 'pointer' : 'default', opacity: pronto ? 1 : .5, fontFamily: FONTE,
            }}>+ Adicionar e escolher outra</button>
            {noCarrinho > 0 && (
              <button type="button" onClick={onClose} style={{ flex: 1, padding: 11, borderRadius: 12, border: `1.5px solid ${C.linha}`, background: '#FFFFFF', color: C.tinta, fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: FONTE }}>
                Voltar ao cardápio
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────
export default function PedidoExterno() {
  const { userId } = useParams()

  const [produtos, setProdutos]     = useState(null)
  const [loadError, setLoadError]   = useState(null)
  const [carrinho, setCarrinho]     = useState({}) // {prodId: qtd}
  const [step, setStep]             = useState('catalog') // catalog | checkout | receipt | confirm
  const [submitting, setSubmitting] = useState(false)
  const [pedidoId, setPedidoId]     = useState(null)

  // Já vem com nome/WhatsApp/endereço da última compra (guardados só neste aparelho)
  const [form, setForm] = useState(() => {
    const c = lerCliente()
    return {
      nome: c.nome || '', telefone: c.telefone || '', tipoEntrega: 'Entrega',
      cep: '', ruaBairro: '', cidade: '', numero: c.numero || '', complemento: c.complemento || '', obs: '',
      cepSalvo: c.cep || '',
    }
  })
  const [loadingCep, setLoadingCep] = useState(false)
  const [cepError, setCepError]     = useState('')
  const [frete, setFrete]           = useState(null)
  const [freteError, setFreteError] = useState('')
  const [calculandoFrete, setCalcFrete] = useState(false)
  const [freteDias, setFreteDias]   = useState(null)   // cards de frete por dia
  const [diaSel, setDiaSel]         = useState(null)   // data escolhida (YYYY-MM-DD)
  const [perSel, setPerSel]         = useState(null)   // manha | tarde | noite
  const [precoSolo, setPrecoSolo]   = useState(null)   // frete de uma entrega sozinha (pra mostrar a economia)
  const [coordCliente, setCoordCliente] = useState(null)
  const [fora, setFora]               = useState(null) // { distKm, raioKm }: CEP fora da área de entrega
  const [lugarLoja, setLugarLoja]     = useState('')   // "Copacabana, Rio de Janeiro - RJ" (pra quem escolhe retirada)
  const [deliveryCfg, setDeliveryCfg] = useState(null)
  const [secoesOrdem, setSecoesOrdem] = useState([])
  const [secaoAtiva, setSecaoAtiva]   = useState(null)
  const [aberto, setAberto]           = useState(null) // produto com a página aberta
  const [meusPedidos, setMeusPedidos] = useState([])   // pedidos feitos neste aparelho
  const [chaveAtual, setChaveAtual]   = useState(null) // segredo do pedido que acabou de ser feito
  const [pixMeus, setPixMeus]         = useState({})   // { PED-031: { estado, codigo, ... } }
  // Cupom: código em uso (do link ?cupom= ou digitado) + resposta do servidor
  const [cupomCod, setCupomCod] = useState(() => {
    const doLink = (new URLSearchParams(window.location.search).get('cupom') || '').trim().toUpperCase().slice(0, 30)
    if (doLink) guardarCupom(doLink)
    return doLink || lerCupomGuardado()
  })
  const [cupomRes, setCupomRes]       = useState(null) // { ok, tipo, codigo, texto, ... } | { ok:false, motivo }
  const [cupomTxt, setCupomTxt]       = useState('')
  const [indica, setIndica]           = useState(null) // código pessoal + crédito
  const [usarCredito, setUsarCredito] = useState(true)
  const [cuponsOn, setCuponsOn]       = useState(false) // cupons/Indica e ganha ligados (Configurações › Entrega)
  const [descFeito, setDescFeito]     = useState(null) // { valor, rotulo } do pedido que acabou de ir
  const [formaPgto, setFormaPgto]     = useState('pix') // retirada: 'pix' (agora) | 'cartao' (na hora de buscar)
  const [cartaoFeito, setCartaoFeito] = useState(false) // o pedido que acabou de ir paga no cartão
  const [diaRet, setDiaRet]           = useState(null)  // retirada: dia escolhido (YYYY-MM-DD)
  // Tartes de Festas (montadas). Fora do ar: só aparece com ?festas=1 (prévia da dona)
  const [festa, setFesta]             = useState(null)
  const [tartes, setTartes]           = useState([])    // [{ uid, cm, escolhas, preco, qtd }]
  const [montando, setMontando]       = useState(false)
  const previaFestas = new URLSearchParams(window.location.search).get('festas') === '1'
  const temTarteRef = useRef(false), festaRef = useRef(null)
  useFontesMarca()
  useRolarAoDigitar()
  const visita = useVisita(userId)
  // Com tarte de Festas, a retirada é no dia da festa
  useEffect(() => { if (temTarteRef.current && festaRef.current?.data && form.tipoEntrega === 'Retirada') setDiaRet(festaRef.current.data) })
  // Endereço da última compra: ao ir pro checkout com Entrega, já preenche o CEP e calcula o frete
  useEffect(() => {
    if (step !== 'checkout' || form.tipoEntrega !== 'Entrega' || form.cep || !form.cepSalvo) return
    const v = form.cepSalvo.replace(/\D/g, '')
    if (v.length !== 8) return
    setForm(f => ({ ...f, cep: v.slice(0, 5) + '-' + v.slice(5) }))
    fetchCep(v)
  }, [step, form.tipoEntrega]) // eslint-disable-line react-hooks/exhaustive-deps
  const deliveryCfgRef = useRef(null)

  const setF = (k, v) => setForm(f => ({ ...f, [k]: v }))

  // Bairro e cidade da Guaxí (pra quem escolhe retirada saber onde é)
  useEffect(() => {
    const cep = String(deliveryCfg?.lojaCEP || '').replace(/\D/g, '')
    if (step !== 'checkout' || lugarLoja || cep.length !== 8) return
    fetch(`https://brasilapi.com.br/api/cep/v2/${cep}`).then(r => r.ok ? r.json() : null)
      .then(d => { if (d) setLugarLoja([d.neighborhood, [d.city, d.state].filter(Boolean).join(' - ')].filter(Boolean).join(', ')) })
      .catch(() => {})
  }, [step, deliveryCfg?.lojaCEP]) // eslint-disable-line react-hooks/exhaustive-deps

  // Pedidos deste aparelho (volta pro cardápio → atualiza o andamento)
  const carregarMeus = () => {
    const salvos = lerPedidosSalvos()
    if (salvos.length) getPedidosDoCliente(salvos.map(x => x.chave)).then(setMeusPedidos).catch(() => {})
    carregarIndica()
  }
  const carregarIndica = () => {
    const chaves = lerPedidosSalvos().map(x => x.chave)
    if (chaves.length && userId) indicacaoDoCliente(userId, chaves).then(d => d && setIndica(d)).catch(() => {})
  }
  useEffect(() => { if (step === 'catalog') carregarMeus() }, [step]) // eslint-disable-line react-hooks/exhaustive-deps

  // Pix automático do recibo (pedido recém-feito)
  const pixRecibo = usePixAutomatico(pedidoId, chaveAtual, step === 'confirm' && !cartaoFeito)
  // Pagou o primeiro pedido → já ganha o código pra indicar (aparece no recibo)
  useEffect(() => { if (step === 'confirm' && pixRecibo.estado === 'pago') { carregarIndica(); visita.ping({ etapa: 'pago' }) } }, [step, pixRecibo.estado]) // eslint-disable-line react-hooks/exhaustive-deps

  // Pix automático dos pedidos em aberto no topo do cardápio (e confere se caiu de tempos em tempos)
  const devendo = meusPedidos.filter(p => !['Entregue', 'Cancelado'].includes(p.status) && p.pgto !== 'Pago' && p.forma_pgto !== 'cartao' && Number(p.valor) - Number(p.sinal || 0) > 0).map(p => p.id).join(',')
  useEffect(() => {
    if (!devendo || step !== 'catalog') return
    const chaves = Object.fromEntries(lerPedidosSalvos().map(x => [x.id, x.chave]))
    const ids = devendo.split(',').filter(id => chaves[id])
    let vivo = true
    ids.forEach(id => pixDoPedido(id, chaves[id])
      .then(d => { if (vivo) setPixMeus(m => ({ ...m, [id]: d?.pago ? { estado: 'pago' } : d?.codigo ? { estado: 'aguardando', ...d } : { estado: 'erro' } })) })
      .catch(() => {}))
    const checar = async () => {
      if (document.hidden) return
      for (const id of ids) {
        try { const d = await conferirPix(id, chaves[id]); if (vivo && d?.pago) { setPixMeus(m => ({ ...m, [id]: { estado: 'pago' } })); carregarMeus() } } catch { /* tenta depois */ }
      }
    }
    const t = setInterval(checar, 20000)
    const onVis = () => { if (!document.hidden) checar() }
    document.addEventListener('visibilitychange', onVis)
    return () => { vivo = false; clearInterval(t); document.removeEventListener('visibilitychange', onVis) }
  }, [devendo, step]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!userId) return
    getPublicProdutos(userId)
      .then(lista => {
        setProdutos(lista)
        // link direto pro doce: /pedido/<loja>?produto=<id> (usado no aviso do WhatsApp)
        const pid = new URLSearchParams(window.location.search).get('produto')
        const alvo = pid && lista.find(p => String(p.id) === pid)
        if (alvo) setAberto(alvo)
        // carrinho: do link do lembrete (?carrinho=31.2,24.1) ou o que ficou guardado no aparelho
        const doLink = new URLSearchParams(window.location.search).get('carrinho')
        const base = doLink ? Object.fromEntries(doLink.split(',').map(x => x.split('.')).filter(([id, q]) => id && Number(q) > 0).map(([id, q]) => [id, Number(q)])) : lerCarrinhoGuardado()
        if (base) {
          const ok = {}
          for (const [id, q] of Object.entries(base)) {
            const p = lista.find(x => String(x.id) === String(id))
            if (p && !p.esgotado) ok[p.id] = Math.min(Number(q), p.estoqueAtual > 0 ? p.estoqueAtual : 99)
          }
          if (Object.keys(ok).length) setCarrinho(c => Object.keys(c).length ? c : ok)
        }
      })
      .catch(e => setLoadError(e.message))
    getPublicDeliveryConfig(userId)
      .then(cfg => {
        if (!cfg) return
        // cfg may be { delivery: {...}, secoesOrdem: [...] } (new format)
        // or the flat delivery object (old format)
        const delivery = cfg.delivery ?? cfg
        const secoes = cfg.secoesOrdem ?? []
        deliveryCfgRef.current = delivery
        setDeliveryCfg(delivery)
        setCuponsOn(cfg.cupons !== false)
        if (cfg.festas && Array.isArray(cfg.festas.tamanhos)) setFesta(cfg.festas)
        setSecoesOrdem(secoes)
      })
      .catch(() => {})
  }, [userId])

  const carrinhoItens = useMemo(() => {
    if (!produtos) return []
    const normais = Object.entries(carrinho)
      .filter(([, q]) => q > 0)
      .map(([id, qtd]) => ({ produto: produtos.find(p => String(p.id) === id), qtd }))
      .filter(it => it.produto)
    // tarte montada entra como item "de mentira" (o preço de verdade o banco recalcula)
    const montadas = tartes.map(t => ({ qtd: t.qtd, produto: { id: t.uid, nome: nomeTarte(festa, t.cm), precoDireta: t.preco, fragilidade: 'fragil', estoqueAtual: 20, festa: t,
      descricaoCurta: resumoEscolhas(festa, t.escolhas).join(' · ') } }))
    return [...normais, ...montadas]
  }, [carrinho, produtos, tartes, festa])
  const temTarte = tartes.length > 0
  temTarteRef.current = temTarte; festaRef.current = festa
  const festaVisivel = !!festa && (festa.ativo || previaFestas)
  const festaFechada = !!festa?.fecha_em && new Date().toLocaleDateString('en-CA') > festa.fecha_em

  const total = useMemo(
    () => carrinhoItens.reduce((s, it) => s + (it.produto.precoDireta || 0) * it.qtd, 0),
    [carrinhoItens]
  )

  // Confere o cupom no servidor (de novo quando muda o carrinho ou o WhatsApp)
  const tel8Form = form.telefone.replace(/\D/g, '').slice(-8)
  const subtotalCupom = step === 'checkout' ? total : null
  useEffect(() => {
    if (!cuponsOn || !cupomCod || !userId || step === 'confirm') { if (!cupomCod) setCupomRes(null); return }
    let vivo = true
    const t = setTimeout(() => {
      conferirCupom(userId, cupomCod, tel8Form.length === 8 ? form.telefone : '', subtotalCupom)
        .then(r => { if (vivo) setCupomRes(r) })
    }, cupomRes ? 450 : 0)
    return () => { vivo = false; clearTimeout(t) }
  }, [cupomCod, tel8Form, subtotalCupom, userId, cuponsOn]) // eslint-disable-line react-hooks/exhaustive-deps

  // Desconto: cupom OU crédito (nunca os dois, nunca sobre o frete)
  const cupomOk = cuponsOn && !!cupomCod && cupomRes?.ok === true
  const credito = Number(indica?.credito || 0)
  const creditoMin = Number(indica?.uso_min || 0)
  const creditoAtivo = cuponsOn && !cupomCod && usarCredito && credito > 0 && total >= creditoMin
  const desconto = cupomOk ? descontoDe(cupomRes, total)
    : creditoAtivo ? Math.min(Number(indica?.uso_max || 0), credito, total) : 0
  // ── Visita: cada passo vai pro painel (Vendas › Visitas) ──
  const carrinhoJson = JSON.stringify(carrinho)
  const primeiraVez = useRef(true)
  useEffect(() => {
    if (!produtos) return
    if (primeiraVez.current) { primeiraVez.current = false; if (!Object.keys(carrinho).length) return }
    guardarCarrinho(carrinho)
    const t = setTimeout(() => {
      const itens = carrinhoItens.map(it => ({ id: it.produto.id, nome: it.produto.nome, qtd: it.qtd, preco: it.produto.precoDireta || 0 }))
      visita.ping({ etapa: itens.length ? 'carrinho' : undefined, carrinho: itens, valor: total })
    }, 1200)
    return () => clearTimeout(t)
  }, [carrinhoJson, produtos]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (step === 'checkout') visita.ping({ etapa: 'checkout' }) }, [step]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (aberto) visita.ping({ etapa: 'produto', ver: String(aberto.id) }) }, [aberto?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const telDigitos = form.telefone.replace(/\D/g, '')
  useEffect(() => {
    if (step !== 'checkout' || telDigitos.length < 10) return
    const t = setTimeout(() => { visita.quemE(form.telefone, form.nome.trim() || undefined); visita.ping() }, 1500)
    return () => clearTimeout(t)
  }, [telDigitos, step]) // eslint-disable-line react-hooks/exhaustive-deps

  const rotuloDesconto = cupomOk ? (cupomRes.tipo === 'indicacao' ? `Indicação ${cupomRes.codigo}` : `Cupom ${cupomRes.codigo}`) : 'Crédito'

  // Fragilidade do carrinho: se qualquer item é frágil, a viagem toda é frágil (carro)
  const fragCarrinho = useMemo(
    () => carrinhoItens.some(it => it.produto.fragilidade === 'fragil') ? 'fragil' : 'robusto',
    [carrinhoItens]
  )

  const diaLabel = (dateStr) => {
    const d = new Date(dateStr + 'T12:00:00')
    const dd = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
    return `${dd[d.getDay()]} ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`
  }

  const produtosPorSecao = useMemo(() => {
    if (!produtos) return []
    const semSecao = produtos.filter(p => !p.secao)
    const comSecao = produtos.filter(p => p.secao)
    const secaoSet = [...new Set(comSecao.map(p => p.secao))]
    const ordered = [
      ...secoesOrdem.filter(s => secaoSet.includes(s)),
      ...secaoSet.filter(s => !secoesOrdem.includes(s)),
    ]
    const groups = ordered.map(sec => ({ secao: sec, items: comSecao.filter(p => p.secao === sec) }))
    if (semSecao.length > 0) groups.push({ secao: null, items: semSecao })
    return groups
  }, [produtos, secoesOrdem])

  // Barra de seções: marca a seção que está na tela enquanto rola, mantém o chip
  // ativo à vista e mostra que dá pra arrastar pro lado quando não cabe tudo.
  const barraRef = useRef(null)
  const travaSpy = useRef(0)       // depois de tocar num chip, espera a rolagem suave
  const jaMostrouDica = useRef(false)
  const [setas, setSetas] = useState({ esq: false, dir: false })
  const nomesSecoes = produtosPorSecao.filter(g => g.secao).map(g => g.secao)
  const chaveSecoes = nomesSecoes.join('|')
  const atualizarSetas = () => {
    const b = barraRef.current
    if (!b) return
    const esq = b.scrollLeft > 4, dir = b.scrollLeft + b.clientWidth < b.scrollWidth - 4
    setSetas(s => (s.esq === esq && s.dir === dir ? s : { esq, dir }))
  }
  useEffect(() => {
    if (step !== 'catalog' || nomesSecoes.length < 2) return
    let raf = 0
    const medir = () => {
      raf = 0
      if (Date.now() < travaSpy.current) return
      const topoBarra = (barraRef.current?.parentElement?.offsetHeight || 54) + 24
      const noFim = window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4
      let atual = nomesSecoes[0]
      if (noFim) atual = nomesSecoes[nomesSecoes.length - 1]
      else for (const s of nomesSecoes) {
        const el = document.getElementById(`secao-${s}`)
        if (el && el.getBoundingClientRect().top <= topoBarra) atual = s
      }
      setSecaoAtiva(a => (a === atual ? a : atual))
    }
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(medir) }
    const onResize = () => { onScroll(); atualizarSetas() }
    medir(); atualizarSetas()
    // Dica: se as categorias não cabem, dá uma "espiadinha" pro lado uma vez
    const dica = setTimeout(() => {
      const b = barraRef.current
      if (!b || jaMostrouDica.current || b.scrollWidth <= b.clientWidth + 4 || b.scrollLeft > 0) return
      jaMostrouDica.current = true
      b.scrollTo({ left: 64, behavior: 'smooth' })
      setTimeout(() => b.scrollTo({ left: 0, behavior: 'smooth' }), 700)
    }, 900)
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onResize)
    return () => {
      clearTimeout(dica)
      window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onResize)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [step, chaveSecoes]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const b = barraRef.current
    if (!b || !secaoAtiva) return
    const chip = [...b.querySelectorAll('[data-secao]')].find(el => el.dataset.secao === secaoAtiva)
    if (!chip) return
    b.scrollTo({ left: Math.max(0, chip.offsetLeft - (b.clientWidth - chip.offsetWidth) / 2), behavior: 'smooth' })
  }, [secaoAtiva])

  const addItem = (prod) => {
    if (prod.festa) { setTartes(ts => ts.map(t => t.uid === prod.id ? { ...t, qtd: Math.min(20, t.qtd + 1) } : t)); return }
    if (prod.esgotado) return
    const current = carrinho[prod.id] || 0
    if (current >= (prod.estoqueAtual || 99)) return
    setCarrinho(c => ({ ...c, [prod.id]: current + 1 }))
  }
  const removeItem = (prod) => {
    if (prod.festa) { setTartes(ts => ts.map(t => t.uid === prod.id ? { ...t, qtd: Math.max(1, t.qtd - 1) } : t)); return }
    const current = carrinho[prod.id] || 0
    if (current <= 0) return
    setCarrinho(c => ({ ...c, [prod.id]: current - 1 }))
  }

  const fetchCep = async (cep) => {
    const clean = cep.replace(/\D/g, '')
    setCepError('')
    if (clean.length !== 8) return
    setLoadingCep(true)
    try {
      const r = await fetch(`https://brasilapi.com.br/api/cep/v2/${clean}`)
      if (!r.ok) { setCepError('CEP não encontrado'); return }
      const d = await r.json()
      setF('ruaBairro', [d.street, d.neighborhood].filter(Boolean).join(', '))
      setF('cidade', [d.city, d.state].filter(Boolean).join(' - '))
    } catch {
      setCepError('Erro ao buscar CEP')
    } finally {
      setLoadingCep(false)
    }
    // Tenta os cards de frete por dia (server-side); se não houver, cai no cálculo por faixa
    const ok = await calcularFreteDias(cep)
    if (!ok) calcularFrete(cep)
  }

  // Mudou o carrinho no checkout com o frete já calculado: calcula de novo (frete grátis e
  // carro/moto dependem do total e dos itens)
  const chaveCarrinho = `${total}|${fragCarrinho}`
  const ultimaChave = useRef(chaveCarrinho)
  useEffect(() => {
    if (ultimaChave.current === chaveCarrinho) return
    ultimaChave.current = chaveCarrinho
    if (step !== 'checkout' || form.tipoEntrega !== 'Entrega' || !(freteDias || frete) || !carrinhoItens.length) return
    const t = setTimeout(() => { calcularFreteDias(form.cep).then(ok => { if (!ok) calcularFrete(form.cep) }) }, 600)
    return () => clearTimeout(t)
  }, [chaveCarrinho]) // eslint-disable-line react-hooks/exhaustive-deps

  // Cards de frete por dia — custo marginal real calculado server-side (/api/frete-dias)
  async function calcularFreteDias(cepCliente) {
    const clean = cepCliente.replace(/\D/g, '')
    if (clean.length !== 8 || carrinhoItens.length === 0) return false
    setCalcFrete(true); setFrete(null); setFreteError(''); setFreteDias(null); setDiaSel(null); setPerSel(null); setFora(null)
    try {
      const c = await geocodeCep(clean)
      // 5 casas (~1 m): o mesmo valor vai pro cálculo do frete e pro pedido (assinatura)
      const r5 = (x) => Math.round(Number(x) * 1e5) / 1e5
      const coord = { lat: r5(c.lat), lng: r5(c.lon) }
      setCoordCliente(coord)
      const r = await fetch('/api/frete-dias', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, lat: coord.lat, lng: coord.lng, frag: fragCarrinho, total, ...(temTarte && festa?.data ? { datas: [festa.data] } : {}) }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { setFreteError(j.error || 'Não foi possível calcular o frete por dia'); return false }
      if (j.fora) { setFora({ distKm: Number(j.distKm), raioKm: Number(j.raioKm) }); return true }
      if (!Array.isArray(j.dias) || j.dias.length === 0) {
        // Sem dias de entrega configurados → silencioso, usa o cálculo por faixa
        return false
      }
      setFreteDias(j.dias)
      setPrecoSolo(typeof j.precoSolo === 'number' ? j.precoSolo : null)
      // Já começa na rota que já existe (mais barata); sem rota, no dia mais barato e o cliente escolhe o período
      const dest = rotaEmDestaque(j.dias)
      if (dest) {
        setDiaSel(dest.dia.date); setPerSel(dest.per.periodo)
        setFrete({ valor: dest.per.preco, dia: dest.dia.date, periodo: dest.per.periodo, viaDias: true, assinatura: dest.per.assinatura || null })
      } else {
        const best = [...j.dias].sort((a, b) => a.preco - b.preco)[0]
        setDiaSel(best.date); setPerSel(null)
        setFrete({ valor: best.preco, dia: best.date, periodo: null, viaDias: true, assinatura: null })
      }
      return true
    } catch {
      return false
    } finally {
      setCalcFrete(false)
    }
  }

  const escolherPeriodo = (card, periodo) => {
    const per = (card.periodos || []).find(x => x.periodo === periodo)
    setDiaSel(card.date)
    if (!per) { setPerSel(null); setFrete({ valor: card.preco, dia: card.date, periodo: null, viaDias: true, assinatura: card.assinatura || null }); return }
    setPerSel(periodo)
    setFrete({ valor: per.preco, dia: card.date, periodo, viaDias: true, assinatura: per.assinatura || null })
  }
  const escolherDia = (card) => {
    // mantém o período escolhido se o dia novo também tem; senão o cliente escolhe de novo
    if (perSel && (card.periodos || []).some(x => x.periodo === perSel)) { escolherPeriodo(card, perSel); return }
    setDiaSel(card.date); setPerSel(null)
    setFrete({ valor: card.preco, dia: card.date, periodo: null, viaDias: true, assinatura: (card.periodos || []).length ? null : (card.assinatura || null) })
  }

  async function geocodeCep(cep) {
    const clean = cep.replace(/\D/g, '')
    const r = await fetch(`https://brasilapi.com.br/api/cep/v2/${clean}`)
    if (!r.ok) throw new Error('CEP não encontrado')
    const d = await r.json()

    if (d.latitude && d.longitude) {
      return { lat: parseFloat(d.latitude), lon: parseFloat(d.longitude) }
    }

    // Fallback: geocodifica pela rua (mais preciso) e, se não achar, pelo bairro/cidade via Nominatim
    const acha = async (partes) => {
      const query = [...partes, d.city, d.state, 'Brazil'].filter(Boolean).join(', ')
      const nd = await fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=1&countrycodes=br`).then(x => x.json()).catch(() => [])
      return nd?.[0] ? { lat: parseFloat(nd[0].lat), lon: parseFloat(nd[0].lon) } : null
    }
    const c = (d.street && await acha([d.street, d.neighborhood])) || await acha([d.neighborhood])
    if (!c) throw new Error('Localização não encontrada para este CEP')
    return c
  }

  function haversineKm(a, b) {
    const R = 6371
    const dLat = (b.lat - a.lat) * Math.PI / 180
    const dLon = (b.lon - a.lon) * Math.PI / 180
    const x = Math.sin(dLat/2) ** 2 +
      Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLon/2) ** 2
    return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x))
  }

  function applyFreteTiers(distKm, tiers) {
    if (!tiers || tiers.length === 0) return 0
    const sorted = [...tiers].sort((a, b) => a.ate - b.ate)
    for (const tier of sorted) {
      if (distKm <= tier.ate) return tier.valor
    }
    return sorted[sorted.length - 1].valor
  }

  async function calcularFrete(cepCliente) {
    const cfg = deliveryCfgRef.current
    if (!cfg?.lojaCEP || !cfg?.freteTiers?.length) return
    const clean = cepCliente.replace(/\D/g, '')
    if (clean.length !== 8) return
    setCalcFrete(true)
    setFrete(null)
    setFreteError('')
    setFora(null)
    try {
      const [origem, destino] = await Promise.all([
        geocodeCep(cfg.lojaCEP),
        geocodeCep(clean),
      ])
      setCoordCliente({ lat: Math.round(destino.lat * 1e5) / 1e5, lng: Math.round(destino.lon * 1e5) / 1e5 })
      const reta = haversineKm(origem, destino)
      const raio = typeof cfg.raioKm === 'number' ? cfg.raioKm : 20
      if (raio > 0 && reta > raio) { setFora({ distKm: Math.round(reta * 10) / 10, raioKm: raio }); return }
      // Distância em linha reta × fator de rota 1.35
      const distKm = haversineKm(origem, destino) * 1.35
      const valor = applyFreteTiers(distKm, cfg.freteTiers)
      const freteGratis = cfg.freteGratis || 0
      setFrete({ distKm, valor: freteGratis > 0 && total >= freteGratis ? 0 : valor })
    } catch (e) {
      setFreteError(e.message || 'Erro ao calcular frete')
    } finally {
      setCalcFrete(false)
    }
  }

  const handleSubmit = async () => {
    if (!form.nome.trim()) { alert('Informe seu nome'); return }
    if (!form.telefone.trim()) { alert('Informe seu WhatsApp'); return }
    if (form.tipoEntrega === 'Entrega' && !form.cep.replace(/\D/g, '')) { alert('Informe o CEP'); return }
    if (form.tipoEntrega === 'Entrega' && fora) { alert(`Ainda não entregamos nesse endereço (a Guaxí entrega até ${fora.raioKm} km). Dá pra escolher Retirada.`); return }
    if (carrinhoItens.length === 0) return

    const endereco = form.tipoEntrega === 'Entrega'
      ? [form.ruaBairro, form.numero, form.complemento, form.cidade].filter(Boolean).join(', ')
      : ''

    if (form.tipoEntrega === 'Entrega' && freteDias && !diaSel) { alert('Escolha o dia de entrega'); return }
    if (form.tipoEntrega === 'Retirada' && !diaRet) { alert('Escolha o dia que você vem buscar'); return }
    if (form.tipoEntrega === 'Entrega' && freteDias && freteDias.some(d => d.periodos?.length) && !perSel) { alert('Escolha o período da entrega (manhã, tarde ou noite)'); return }

    const freteValor = form.tipoEntrega === 'Entrega' && frete ? frete.valor : 0
    const chave = novaChave()
    const entrega = form.tipoEntrega === 'Entrega'
      ? { dataEntrega: diaSel, periodo: perSel || null, lat: coordCliente?.lat, lng: coordCliente?.lng, frag: fragCarrinho, freteAssinatura: frete?.viaDias ? frete.assinatura : null, chave }
      : { chave, dataEntrega: diaRet }
    // cupom ainda sendo conferido vai junto (o servidor confere de novo); cupom recusado não vai
    const noCartao = form.tipoEntrega === 'Retirada' && formaPgto === 'cartao'
    if (noCartao) entrega.formaPgto = 'cartao'
    if (!cuponsOn) { /* cupons pausados: nada de desconto */ }
    else if (cupomCod && cupomRes?.ok !== false) entrega.cupom = cupomCod
    else if (creditoAtivo) entrega.creditoChaves = lerPedidosSalvos().map(x => x.chave)

    setSubmitting(true)
    try {
      const id = await submitPedidoExterno(userId, { ...form, endereco }, carrinhoItens, freteValor, entrega)
      salvarCliente({ nome: form.nome, telefone: form.telefone, tipoEntrega: form.tipoEntrega, cep: form.cep, numero: form.numero, complemento: form.complemento })
      setDescFeito(desconto > 0 && (entrega.cupom || entrega.creditoChaves) ? { valor: desconto, rotulo: rotuloDesconto } : null)
      setCartaoFeito(noCartao)
      if (entrega.cupom) { setCupomCod(''); guardarCupom('') }
      if (id) guardarPedido(id, chave)
      visita.quemE(form.telefone, form.nome.trim())
      visita.ping({ etapa: 'pedido', pedido: id })
      guardarCarrinho({})
      setChaveAtual(chave)
      setPedidoId(id)
      setStep('confirm')
    } catch (e) {
      alert('Erro ao enviar pedido: ' + e.message)
    } finally {
      setSubmitting(false)
    }
  }

  // ── Loading / error ──────────────────────────────────────────
  if (!produtos && !loadError) {
    return (
      <div style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#FFF9F7', color: '#5B6878', fontFamily: FONTE }}>
        Carregando...
      </div>
    )
  }
  if (loadError) {
    return (
      <div style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#FFF9F7', color: '#c0392b', fontFamily: FONTE, padding: 32, textAlign: 'center' }}>
        Não foi possível carregar o cardápio.
      </div>
    )
  }

  const shell = {
    background: '#FFF9F7',
    minHeight: '100dvh',
    fontFamily: FONTE,
    color: '#1D2B3A',
    maxWidth: 640,
    margin: '0 auto',
  }

  // ── Confirmation (recibo) ────────────────────────────────────
  if (step === 'confirm') {
    const primeiro = (form.nome || '').trim().split(/\s+/)[0]
    const ehEntrega = form.tipoEntrega === 'Entrega'
    const dia = ehEntrega ? (frete?.dia || diaSel) : diaRet
    const enderecoTxt = [form.ruaBairro, form.numero, form.complemento].filter(Boolean).join(', ')
    const freteValor = ehEntrega && frete ? frete.valor : 0
    const msgWa = `Oi, GuaxiMina! Acabei de fazer o pedido ${pedidoId} pelo cardápio 🧁`
    const linkWa = `https://wa.me/${WHATS_GUAXI}?text=${encodeURIComponent(msgWa)}`
    const CONFETES = ['#185D9C', '#F4A3B5', '#F6C453', '#7FB8E8', '#FFFFFF', '#0E3C68', '#F4A3B5', '#F6C453', '#7FB8E8', '#185D9C', '#FFFFFF', '#F4A3B5']
    const linha = { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, fontSize: 14, padding: '7px 0' }
    const descR = descFeito?.valor || 0
    const totalR = total - descR + freteValor
    const codigoPix = deliveryCfg?.pix ? pixCopiaECola({ chave: deliveryCfg.pix, valor: totalR, txid: pedidoId }) : ''
    return (
      <div style={{ ...shell, background: C.creme }}>
        <style>{RECIBO_CSS + ANIM_CSS}</style>
        {/* Topo da marca com confete */}
        <div style={{ background: C.rosa, padding: '26px 20px 70px', textAlign: 'center', position: 'relative', overflow: 'hidden' }}>
          {CONFETES.map((cor, i) => (
            <i key={i} aria-hidden="true" className="gx-anim" style={{
              position: 'absolute', top: -12, left: `${6 + i * 8}%`, width: i % 3 ? 7 : 5, height: i % 3 ? 12 : 5, borderRadius: i % 3 ? 2 : '50%',
              background: cor, animation: `gx-cai ${1.6 + (i % 4) * 0.35}s ease-in ${(i % 5) * 0.12}s both`,
            }} />
          ))}
          <div style={{ position: 'relative', width: 'fit-content', margin: '0 auto' }}>
            <img src="/brand/guaxinim-v2.png" alt="Guaxí" className="gx-anim" style={{ height: 126, width: 'auto', display: 'block', animation: 'gx-pula .7s cubic-bezier(.2,.9,.3,1.3) both, gx-acena 2.4s ease-in-out .9s 2' }} />
            <div style={{ position: 'absolute', right: -6, bottom: 2, width: 44, height: 44, borderRadius: '50%', background: '#FFFFFF', display: 'grid', placeItems: 'center', boxShadow: '0 4px 12px rgba(14,60,104,.18)' }}>
              <CheckAnim size={34} />
            </div>
          </div>
          <div style={{ fontWeight: 800, fontSize: 26, color: C.azul, lineHeight: 1.15, marginTop: 10 }}>Pedido recebido!</div>
          <div style={{ fontSize: 15, color: C.azulEsc, marginTop: 6 }}>
            {primeiro ? `Obrigada, ${primeiro}!` : 'Obrigada!'} Já tá tudo anotadinho aqui 💛
          </div>
        </div>

        <div style={{ padding: '0 16px 36px', marginTop: -50, position: 'relative' }}>
          {/* Recibo em formato de comanda */}
          <div style={{ background: '#FFFFFF', borderRadius: 18, boxShadow: '0 10px 30px rgba(14,60,104,.12)', position: 'relative', maxWidth: 440, margin: '0 auto' }}>
            <div style={{ padding: '18px 18px 12px', display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontFamily: SERIF, fontWeight: 600, fontSize: 20, letterSpacing: '.08em', color: C.azul, lineHeight: 1 }}>GUAXÍ</div>
                <div style={{ fontFamily: SERIF, fontWeight: 600, fontSize: 10, letterSpacing: '.3em', color: C.azul }}>PÂTISSERIE</div>
              </div>
              <span style={{ fontSize: 13, fontWeight: 800, color: C.azul, background: C.azulClaro, padding: '5px 10px', borderRadius: 99 }}>{pedidoId}</span>
            </div>
            <Picote />
            <div style={{ padding: '6px 18px 4px' }}>
              {carrinhoItens.map(it => (
                <div key={it.produto.id} style={linha}>
                  <span><b style={{ fontWeight: 700 }}>{it.qtd}×</b> {it.produto.nome}{it.produto.descricaoCurta ? <span style={{ display: 'block', fontSize: 12.5, color: C.tinta2 }}>{it.produto.descricaoCurta}</span> : null}</span>
                  <span style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{fmtR((it.produto.precoDireta || 0) * it.qtd)}</span>
                </div>
              ))}
              {descR > 0 && (
                <div style={{ ...linha, color: '#136B48', fontSize: 13 }}>
                  <span>{descFeito.rotulo}</span><span>− {fmtR(descR)}</span>
                </div>
              )}
              {freteValor > 0 && (
                <div style={{ ...linha, color: C.tinta2, fontSize: 13 }}>
                  <span>Frete</span><span>{fmtR(freteValor)}</span>
                </div>
              )}
              <div style={{ ...linha, fontSize: 18, fontWeight: 800, paddingTop: 10 }}>
                <span>Total</span><span style={{ color: C.azul }}>{fmtR(totalR)}</span>
              </div>
            </div>
            <Picote />
            <div style={{ padding: '8px 18px 18px', display: 'flex', flexDirection: 'column', gap: 10, fontSize: 14 }}>
              <div style={{ display: 'flex', gap: 10 }}>
                <span style={{ fontSize: 18 }}>{ehEntrega ? '🛵' : '🏠'}</span>
                <div>
                  <b>{ehEntrega ? (dia ? `Entrega ${diaLabel(dia)}${perSel ? ` · ${PERIODOS_PE[perSel].nome.toLowerCase()} (${PERIODOS_PE[perSel].faixa})` : ''}` : 'Entrega') : (dia ? `Retirada ${diaLabel(dia)}` : 'Retirada')}</b>
                  <div style={{ color: C.tinta2, fontSize: 13, marginTop: 1 }}>
                    {ehEntrega ? (enderecoTxt || 'no endereço informado') : dia ? `${deliveryCfg?.lojaEndereco || 'na Guaxí'} · o horário a gente combina pelo WhatsApp` : 'a gente combina o dia e o horário pelo WhatsApp'}
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <span style={{ fontSize: 18 }}>💸</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  {cartaoFeito ? (
                    <>
                      <b>Pagamento no cartão, na retirada</b>
                      <div style={{ color: C.tinta2, fontSize: 13, marginTop: 2, lineHeight: 1.45 }}>
                        Crédito ou débito na maquininha quando você vier buscar: <b style={{ color: C.tinta }}>{fmtR(totalR)}</b>
                      </div>
                    </>
                  ) : (
                    <>
                      <b>Pagamento por Pix</b>
                      <PagamentoPix pix={pixRecibo} estatico={codigoPix} valor={totalR} />
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>

          {cuponsOn && <IndiqueGanhe info={indica} userId={userId} style={{ maxWidth: 440, margin: '14px auto 0', boxSizing: 'border-box' }} />}

          {/* WhatsApp da Guaxí */}
          <div style={{ maxWidth: 440, margin: '18px auto 0', textAlign: 'center' }}>
            <a href={linkWa} target="_blank" rel="noreferrer" style={{
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, minHeight: 54, borderRadius: 16,
              background: '#25D366', color: '#073B1E', fontWeight: 800, fontSize: 16, textDecoration: 'none',
              boxShadow: '0 8px 20px rgba(37,211,102,.35)', fontFamily: FONTE,
            }}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 20l1.3-3.9A8 8 0 1 1 8 19z" stroke="#073B1E" strokeWidth="2" strokeLinejoin="round" /><path d="M9 9.5c.3 1.7 1.8 3.6 3.6 4.4l1.1-1.1 1.8.8-.4 1.6c-3.2.2-6.6-3-6.6-6.3l1.6-.4.8 1.8z" fill="#073B1E" /></svg>
              Confirmar no WhatsApp
            </a>
            <div style={{ fontSize: 13, color: C.tinta2, marginTop: 10, lineHeight: 1.45 }}>
              A <b style={{ color: C.azul }}>GuaxiMina</b> te manda o recibo por lá e tira qualquer dúvida&nbsp;🦝
              {ehEntrega ? <><br /><b style={{ color: C.tinta }}>É por lá que você recebe o link pra acompanhar o motorista no dia da entrega 🛵</b></> : null}{!cartaoFeito && pixRecibo.estado === 'erro' && codigoPix ? <><br />Pagou? Manda o comprovante por lá também.</> : null}
            </div>
            <button onClick={() => { setStep('catalog'); setCarrinho({}); window.scrollTo(0, 0) }} style={{
              marginTop: 18, background: 'none', border: 'none', color: C.azul, fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: FONTE, padding: 8,
            }}>Voltar ao cardápio</button>
          </div>
        </div>
      </div>
    )
  }

  // ── Checkout form ─────────────────────────────────────────────
  if (step === 'checkout') {
    return (
      <div style={shell}>
        <style>{ANIM_CSS}</style>
        {/* Header */}
        <div style={{ position: 'sticky', top: 0, background: '#FFFFFF', borderBottom: '1px solid #EBCDD5', padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 12, zIndex: 10 }}>
          <button onClick={() => setStep('catalog')} style={{ background: 'none', border: 'none', color: '#5B6878', fontSize: 22, cursor: 'pointer', padding: 0, lineHeight: 1 }}>←</button>
          <span style={{ fontWeight: 700, fontSize: 16 }}>Finalizar pedido</span>
        </div>

        <div style={{ padding: '20px 20px 120px' }}>
          {temTarte && festa && (
            <section aria-label="Encomenda de fim de ano" style={{ marginBottom: 20, padding: '16px 16px 14px', borderRadius: 16, background: C.azulEsc, color: '#FFFFFF', textAlign: 'center', boxShadow: '0 8px 20px rgba(14,60,104,.2)' }}>
              <div style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '.08em', opacity: .8 }}>🎄 ENCOMENDA DE FIM DE ANO</div>
              <div style={{ fontSize: 20, fontWeight: 800, lineHeight: 1.25, marginTop: 4 }}>Entrega e retirada no dia {dataCurta(festa.data)}</div>
              <div style={{ fontSize: 14, opacity: .9 }}>{(d => d.charAt(0).toUpperCase() + d.slice(1))(dataLonga(festa.data))}</div>
              <div style={{ marginTop: 10, padding: '9px 12px', borderRadius: 12, background: 'rgba(255,255,255,.12)', fontSize: 13.5, lineHeight: 1.45 }}>
                ❄️ {festa.aviso}{carrinhoItens.some(it => !it.produto.festa) ? ' Os outros doces do pedido vão junto, no mesmo dia.' : ''}
              </div>
              {(() => {
                const montadas = carrinhoItens.filter(it => it.produto.festa).map(it => `${it.qtd > 1 ? `${it.qtd}× ` : ''}${it.produto.festa.cm} cm (${Object.values(it.produto.festa.escolhas || {}).filter(Boolean).join(' + ')})`).join(', ')
                const msg = `Oi, GuaxiMina! Tô montando ${tartes.length > 1 || tartes[0]?.qtd > 1 ? 'tartes' : 'uma tarte'} de Festas pro dia ${dataCurta(festa.data)}: ${montadas}. Queria tirar uma dúvida:`
                return (
                  <a href={`https://wa.me/${WHATS_GUAXI}?text=${encodeURIComponent(msg)}`} target="_blank" rel="noreferrer" style={{
                    marginTop: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44, borderRadius: 12, padding: '8px 12px',
                    background: '#25D366', color: '#073B1E', fontWeight: 800, fontSize: 14, textDecoration: 'none', fontFamily: FONTE, lineHeight: 1.3,
                  }}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}><path d="M4 20l1.3-3.9A8 8 0 1 1 8 19z" stroke="#073B1E" strokeWidth="2" strokeLinejoin="round" /><path d="M9 9.5c.3 1.7 1.8 3.6 3.6 4.4l1.1-1.1 1.8.8-.4 1.6c-3.2.2-6.6-3-6.6-6.3l1.6-.4.8 1.8z" fill="#073B1E" /></svg>
                    Em dúvida de como vai ser ou do que pedir? Fale com a Guaxí
                  </a>
                )
              })()}
            </section>
          )}

          {/* Order summary */}
          <div style={{ marginBottom: 24 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#5B6878', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 8 }}>Seu pedido</div>
            <div style={{ background: '#FFFFFF', borderRadius: 12, overflow: 'hidden' }}>
              {carrinhoItens.map((it, i) => {
                const max = it.produto.estoqueAtual > 0 ? it.produto.estoqueAtual : 99
                const tirar = () => {
                  const resto = carrinhoItens.filter(x => x.produto.id !== it.produto.id)
                  if (it.produto.festa) setTartes(ts => ts.filter(t => t.uid !== it.produto.id))
                  else setCarrinho(c => { const n = { ...c }; delete n[it.produto.id]; return n })
                  if (!resto.length) setStep('catalog')   // carrinho vazio: volta pro cardápio
                }
                const passo = { width: 34, height: 34, border: 'none', background: 'none', color: C.azul, fontSize: 18, fontWeight: 800, cursor: 'pointer', fontFamily: FONTE }
                return (
                  <div key={it.produto.id} style={{
                    display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px 10px 14px',
                    borderBottom: i < carrinhoItens.length - 1 ? '1px solid #EBCDD5' : 'none',
                  }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.25 }}>{it.produto.festa ? '🎄 ' : ''}{it.produto.nome}</div>
                      {it.produto.descricaoCurta && <div style={{ fontSize: 12.5, color: '#5B6878', marginTop: 1, lineHeight: 1.35 }}>{it.produto.descricaoCurta}</div>}
                      <div style={{ fontSize: 13, color: '#5B6878', marginTop: 2 }}>{fmtR((it.produto.precoDireta || 0) * it.qtd)}</div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', background: C.azulClaro, borderRadius: 99, flexShrink: 0 }}>
                      <button aria-label={it.qtd > 1 ? `Tirar um ${it.produto.nome}` : `Tirar ${it.produto.nome} do carrinho`} style={passo}
                        onClick={() => it.qtd > 1 ? removeItem(it.produto) : tirar()}>−</button>
                      <span style={{ minWidth: 18, textAlign: 'center', fontWeight: 800, color: C.azul, fontSize: 14 }}>{it.qtd}</span>
                      <button aria-label={`Mais um ${it.produto.nome}`} style={{ ...passo, opacity: it.qtd >= max ? 0.35 : 1 }} disabled={it.qtd >= max}
                        onClick={() => addItem(it.produto)}>+</button>
                    </div>
                    <button onClick={tirar} aria-label={`Tirar ${it.produto.nome} do carrinho`} title="Tirar do carrinho" style={{
                      width: 36, height: 36, flexShrink: 0, borderRadius: 10, border: 'none', background: 'transparent', color: '#9AA3AE', cursor: 'pointer',
                      display: 'grid', placeItems: 'center',
                    }}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V4h6v3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                    </button>
                  </div>
                )
              })}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 4px', fontWeight: 700, fontSize: 16 }}>
              <span>Doces</span>
              <span style={{ color: '#185D9C' }}>{fmtR(total)}</span>
            </div>
          </div>

          {/* Form */}
          <Field label="Nome completo">
            <Input placeholder="Seu nome" value={form.nome} onChange={e => setF('nome', e.target.value)} />
          </Field>

          <Field label="WhatsApp">
            <Input
              type="tel"
              inputMode="numeric"
              placeholder="(11) 99999-9999"
              value={form.telefone}
              onChange={e => {
                const digits = e.target.value.replace(/\D/g, '').slice(0, 11)
                let fmt = digits
                if (digits.length > 2) fmt = `(${digits.slice(0,2)}) ${digits.slice(2)}`
                if (digits.length > 7) fmt = `(${digits.slice(0,2)}) ${digits.slice(2,7)}-${digits.slice(7)}`
                setF('telefone', fmt)
              }}
            />
          </Field>

          {/* Entrega/Retirada toggle */}
          <Field label="Tipo de entrega">
            <div style={{ display: 'flex', gap: 8 }}>
              {['Entrega', 'Retirada'].map(opt => (
                <button
                  key={opt}
                  onClick={() => setF('tipoEntrega', opt)}
                  style={{
                    flex: 1, padding: '11px 0', borderRadius: 10, fontSize: 14, fontWeight: 600, cursor: 'pointer',
                    border: `1.5px solid ${form.tipoEntrega === opt ? '#185D9C' : '#EBCDD5'}`,
                    background: form.tipoEntrega === opt ? 'rgba(24,93,156,.1)' : 'transparent',
                    color: form.tipoEntrega === opt ? '#185D9C' : '#666',
                  }}
                >{opt}</button>
              ))}
            </div>
          </Field>

          {form.tipoEntrega === 'Retirada' && deliveryCfg?.lojaEndereco && (
            <div style={{ marginTop: -6, marginBottom: 16, padding: '10px 12px', borderRadius: 12, background: C.azulClaro, color: C.azulEsc, fontSize: 13.5, lineHeight: 1.45 }}>
              Você busca aqui: <b>{deliveryCfg.lojaEndereco}</b>{lugarLoja ? ` · ${lugarLoja}` : ''}
            </div>
          )}

          {form.tipoEntrega === 'Retirada' && (
            <Field label="Quando você vem buscar?">
              <div role="radiogroup" aria-label="Dia da retirada" style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4, scrollbarWidth: 'none' }}>
                {(temTarte && festa?.data ? [festa.data] : Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + 1 + i); return d.toLocaleDateString('en-CA') })).map(ds => {
                  const on = diaRet === ds
                  const d = new Date(ds + 'T12:00:00')
                  return (
                    <button key={ds} type="button" role="radio" aria-checked={on} onClick={() => setDiaRet(ds)} style={{
                      flexShrink: 0, minWidth: 64, padding: '9px 8px', borderRadius: 12, cursor: 'pointer', fontFamily: FONTE, textAlign: 'center',
                      border: `1.5px solid ${on ? C.azul : C.linha}`, background: on ? C.azul : '#FFFFFF', color: on ? '#FFFFFF' : C.tinta,
                    }}>
                      <span style={{ display: 'block', fontSize: 11.5, fontWeight: 700, textTransform: 'uppercase', opacity: on ? 0.9 : 0.7 }}>{d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')}</span>
                      <span style={{ display: 'block', fontSize: 17, fontWeight: 800, marginTop: 1 }}>{String(d.getDate()).padStart(2, '0')}/{String(d.getMonth() + 1).padStart(2, '0')}</span>
                    </button>
                  )
                })}
              </div>
              <div style={{ fontSize: 12.5, color: C.tinta2, marginTop: 4 }}>O horário a gente combina pelo WhatsApp.</div>
            </Field>
          )}

          {form.tipoEntrega === 'Retirada' && (
            <Field label="Pagamento">
              <div role="radiogroup" aria-label="Forma de pagamento" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {[
                  ['pix', 'Pix agora', 'O pedido já fica confirmado'],
                  ['cartao', 'Cartão na retirada', 'Crédito ou débito na maquininha, na hora de buscar'],
                ].map(([k, titulo, sub]) => {
                  const on = formaPgto === k
                  return (
                    <button key={k} type="button" role="radio" aria-checked={on} onClick={() => setFormaPgto(k)} style={{
                      display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', borderRadius: 12, textAlign: 'left', cursor: 'pointer', fontFamily: FONTE,
                      border: `1.5px solid ${on ? C.azul : C.linha}`, background: on ? 'rgba(24,93,156,.07)' : '#FFFFFF', color: C.tinta,
                    }}>
                      <span aria-hidden="true" style={{ width: 20, height: 20, borderRadius: '50%', flexShrink: 0, border: `2px solid ${on ? C.azul : '#B8C2CC'}`, display: 'grid', placeItems: 'center' }}>
                        {on && <i style={{ width: 10, height: 10, borderRadius: '50%', background: C.azul }} />}
                      </span>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ display: 'block', fontWeight: 700, fontSize: 14.5 }}>{titulo}</span>
                        <span style={{ display: 'block', fontSize: 12.5, color: C.tinta2, marginTop: 1 }}>{sub}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </Field>
          )}

          {form.tipoEntrega === 'Entrega' && (
            <>
              <Field label="CEP">
                <div style={{ position: 'relative' }}>
                  <Input
                    type="text" inputMode="numeric" placeholder="00000-000"
                    value={form.cep}
                    onChange={e => {
                      const v = e.target.value.replace(/\D/g, '').slice(0, 8)
                      const fmt = v.length > 5 ? v.slice(0,5) + '-' + v.slice(5) : v
                      setF('cep', fmt)
                      if (v.length === 8) fetchCep(v)
                    }}
                    style={{ paddingRight: 40 }}
                  />
                  {loadingCep && (
                    <span aria-hidden="true" className="gx-anim" style={{ position: 'absolute', right: 14, top: '50%', width: 16, height: 16, marginTop: -8, borderRadius: '50%', border: `2px solid ${C.azulClaro}`, borderTopColor: C.azul, animation: 'gx-gira .7s linear infinite' }} />
                  )}
                </div>
                {cepError && <div style={{ fontSize: 12, color: '#c0392b', marginTop: 4 }}>{cepError}</div>}
              </Field>

              {form.ruaBairro && (
                <Field label="Rua, Bairro">
                  <Input value={form.ruaBairro} readOnly style={{ color: '#5B6878', background: '#F7EEF0' }} />
                  {form.cidade && <div style={{ fontSize: 12, color: '#5B6878', marginTop: 4 }}>{form.cidade}</div>}
                </Field>
              )}

              {/* Fora da área de entrega */}
              {fora && !calculandoFrete && !loadingCep && (
                <section role="alert" aria-label="Fora da área de entrega" style={{
                  marginBottom: 16, padding: 14, borderRadius: 14, background: '#FFFFFF', border: '1.5px solid #F1D3A2',
                  display: 'flex', flexDirection: 'column', gap: 10,
                }}>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                    <span aria-hidden="true" style={{ fontSize: 22, lineHeight: 1 }}>📍</span>
                    <div>
                      <div style={{ fontWeight: 800, color: C.azulEsc, fontSize: 15.5 }}>Ainda não entregamos aí</div>
                      <div style={{ fontSize: 13.5, color: C.tinta2, marginTop: 3, lineHeight: 1.45 }}>
                        Esse CEP fica a uns {fora.distKm.toLocaleString('pt-BR')} km da Guaxí, e a gente entrega até {fora.raioKm.toLocaleString('pt-BR')} km.
                        Se der pra buscar aqui{lugarLoja ? ` em ${lugarLoja.split(' - ')[0]}` : ''}, é só escolher retirada.
                      </div>
                    </div>
                  </div>
                  <button type="button" onClick={() => setF('tipoEntrega', 'Retirada')} style={{
                    minHeight: 44, borderRadius: 12, border: `1.5px solid ${C.azul}`, background: '#FFFFFF', color: C.azul,
                    fontWeight: 800, fontSize: 14.5, cursor: 'pointer', fontFamily: FONTE,
                  }}>Vou retirar na Guaxí</button>
                </section>
              )}

              {/* Frete */}
              {(calculandoFrete || loadingCep) && <CalculandoFrete etapa={loadingCep ? 'cep' : 'frete'} />}
              {freteError && !calculandoFrete && !loadingCep && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                  <span style={{ fontSize: 12, color: '#c0392b' }}>{freteError}</span>
                  <button onClick={() => calcularFrete(form.cep)} style={{ fontSize: 12, color: '#185D9C', background: 'none', border: 'none', cursor: 'pointer' }}>🔄 Tentar novamente</button>
                </div>
              )}
              {/* Dia e período: destaque pra rota que já sai (mais barata), depois os outros dias */}
              {freteDias && !calculandoFrete && !loadingCep && (() => {
                const dest = rotaEmDestaque(freteDias)
                const diaAtual = freteDias.find(d => d.date === diaSel)
                const destSel = dest && diaSel === dest.dia.date && perSel === dest.per.periodo
                const temPeriodos = freteDias.some(d => d.periodos?.length)
                const fmtP = v => (v === 0 ? 'Grátis' : fmtR(v))
                return (
                <div style={{ marginBottom: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ fontWeight: 800, fontSize: 19, color: C.azulEsc, lineHeight: 1.2 }}>Quando você quer receber?</div>
                  {dest && (
                    <button type="button" onClick={() => escolherPeriodo(dest.dia, dest.per.periodo)} style={{
                      textAlign: 'left', padding: 16, borderRadius: 16, cursor: 'pointer', fontFamily: FONTE, color: C.tinta,
                      border: `2px solid ${destSel ? C.azul : '#B9CDE2'}`, background: '#FFFFFF',
                      boxShadow: destSel ? '0 0 0 4px rgba(24,93,156,.12), 0 8px 20px rgba(24,93,156,.16)' : '0 4px 12px rgba(24,93,156,.08)',
                      display: 'flex', flexDirection: 'column', gap: 6,
                    }}>
                      <span style={{ alignSelf: 'flex-start', fontSize: 11, fontWeight: 800, letterSpacing: '.04em', color: '#FFFFFF', background: C.azul, padding: '3px 9px', borderRadius: 99 }}>JÁ TEM ENTREGA SAINDO</span>
                      <span style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 18, fontWeight: 800, flex: 1, minWidth: 170 }}>{diaLongoPE(dest.dia.date)} · {PERIODOS_PE[dest.per.periodo].nome.toLowerCase()}</span>
                        {precoSolo != null && precoSolo > dest.per.preco && <span style={{ fontSize: 13, color: C.tinta2, textDecoration: 'line-through' }}>{fmtR(precoSolo)}</span>}
                        <span style={{ fontSize: 20, fontWeight: 800, color: C.azul }}>{fmtP(dest.per.preco)}</span>
                      </span>
                      <span style={{ fontSize: 13.5, color: C.tinta2, lineHeight: 1.4 }}>
                        Seu pedido vai junto com {dest.per.pedidos === 1 ? 'outra entrega' : `outras ${dest.per.pedidos} entregas`} da região. Prefere receber nesse dia e pagar menos?
                      </span>
                      {destSel && (
                        <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, color: C.azul }}>
                          <span style={{ width: 18, height: 18, borderRadius: '50%', background: C.azul, display: 'grid', placeItems: 'center' }}>
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12l5 5 9-10" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
                          </span>
                          Escolhido · entre {PERIODOS_PE[dest.per.periodo].faixa.replace('–', 'h e ')}
                        </span>
                      )}
                    </button>
                  )}
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: C.tinta2, paddingTop: dest ? 4 : 0 }}>{dest ? 'Ou escolha outro dia' : 'Escolha o dia'}</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
                    {freteDias.map(card => {
                      const sel = diaSel === card.date && !destSel
                      const precos = (card.periodos || []).map(x => x.preco)
                      const varia = precos.length > 1 && Math.min(...precos) < Math.max(...precos)
                      return (
                        <button type="button" key={card.date} onClick={() => escolherDia(card)} style={{
                          padding: '10px 6px', borderRadius: 12, cursor: 'pointer', fontFamily: FONTE, color: C.tinta,
                          border: `${sel ? 2 : 1.5}px solid ${sel ? C.azul : C.linha}`, background: sel ? 'rgba(24,93,156,.06)' : '#FFFFFF',
                          display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, minHeight: 72,
                        }}>
                          <span style={{ fontSize: 13.5, fontWeight: 700 }}>{diaLabel(card.date)}</span>
                          <span style={{ fontSize: 11.5, color: C.tinta2 }}>{card.pedidos > 0 ? `${card.pedidos} ${card.pedidos === 1 ? 'entrega' : 'entregas'}` : 'primeiro do dia'}</span>
                          <span style={{ fontSize: 14, fontWeight: 700, color: sel ? C.azul : C.tinta }}>{varia ? `a partir de ${fmtP(card.preco)}` : fmtP(card.preco)}</span>
                        </button>
                      )
                    })}
                  </div>
                  {diaAtual && temPeriodos && (
                    <>
                      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: C.tinta2, paddingTop: 6 }}>
                        Período {diaAtual.date ? `· ${diaLabel(diaAtual.date)}` : ''}
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
                        {(diaAtual.periodos || []).map(per => {
                          const sel = perSel === per.periodo
                          const info = PERIODOS_PE[per.periodo]
                          return (
                            <button type="button" key={per.periodo} onClick={() => escolherPeriodo(diaAtual, per.periodo)} style={{
                              minHeight: 66, borderRadius: 12, cursor: 'pointer', fontFamily: FONTE,
                              border: `${sel ? 2 : 1.5}px solid ${sel ? C.azul : C.linha}`, background: sel ? 'rgba(24,93,156,.08)' : '#FFFFFF',
                              color: sel ? C.azul : C.tinta, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2,
                            }}>
                              <span style={{ fontSize: 14, fontWeight: sel ? 800 : 700 }}>{info.nome}</span>
                              <span style={{ fontSize: 12, color: sel ? C.azul : C.tinta2 }}>{info.faixa}</span>
                              <span style={{ fontSize: 11.5, fontWeight: 800, color: sel ? C.azul : C.tinta2 }}>{fmtP(per.preco)}</span>
                            </button>
                          )
                        })}
                      </div>
                      {!perSel && <div style={{ fontSize: 12.5, fontWeight: 700, color: '#B45309' }}>Escolha um período pra continuar</div>}
                    </>
                  )}
                  <div style={{ fontSize: 12, color: C.tinta2, lineHeight: 1.45 }}>
                    O horário certinho a gente combina com você pelo WhatsApp. O frete pode <strong style={{ color: C.azul }}>abaixar</strong> se mais gente pedir pro mesmo dia e período.
                  </div>
                </div>
                )
              })()}
              {frete !== null && !frete.viaDias && !calculandoFrete && !loadingCep && (
                <div style={{ display: 'flex', justifyContent: 'space-between', background: '#FFFFFF', borderRadius: 10, padding: '10px 14px', marginBottom: 14, fontSize: 13 }}>
                  <div>
                    <div style={{ fontWeight: 600, color: '#1D2B3A' }}>Frete ({frete.distKm.toFixed(1)} km)</div>
                    {frete.valor === 0 && deliveryCfg?.freteGratis > 0 && <div style={{ fontSize: 11, color: '#185D9C' }}>Frete grátis acima de {fmtR(deliveryCfg.freteGratis)}</div>}
                  </div>
                  <div style={{ fontWeight: 700, color: frete.valor === 0 ? '#185D9C' : '#1D2B3A' }}>
                    {frete.valor === 0 ? 'Grátis' : fmtR(frete.valor)}
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', gap: 10 }}>
                <Field label="Número" >
                  <Input type="text" inputMode="numeric" placeholder="123" value={form.numero} onChange={e => setF('numero', e.target.value)} style={{ width: 100 }} />
                </Field>
                <div style={{ flex: 1 }}>
                  <Field label="Complemento">
                    <Input placeholder="Apto, bloco..." value={form.complemento} onChange={e => setF('complemento', e.target.value)} />
                  </Field>
                </div>
              </div>
            </>
          )}

          <Field label="Observações (opcional)">
            <textarea
              placeholder="Alguma preferência ou informação adicional..."
              value={form.obs}
              onChange={e => setF('obs', e.target.value)}
              rows={2}
              style={{
                width: '100%', padding: '11px 14px', borderRadius: 10,
                background: '#FFFFFF', border: '1px solid #EBCDD5',
                color: '#1D2B3A', fontSize: 14, fontFamily: 'inherit', outline: 'none', resize: 'vertical',
              }}
            />
          </Field>

          {/* Cupom */}
          {cuponsOn && <div style={{ marginTop: 6 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#5B6878', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 8 }}>Cupom</div>
            {cupomCod ? (
              <div role="status" style={{
                display: 'flex', alignItems: 'center', gap: 10, padding: '10px 8px 10px 14px', borderRadius: 12,
                background: cupomOk ? '#E7F7EF' : cupomRes ? '#FDF3E3' : '#FFFFFF',
                border: `1px solid ${cupomOk ? '#B9E8D1' : cupomRes ? '#F1D3A2' : C.linha}`,
              }}>
                {cupomOk && <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#136B48" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 800, letterSpacing: '.03em', color: cupomOk ? '#136B48' : C.tinta }}>{cupomCod}</div>
                  <div style={{ fontSize: 13, color: cupomOk ? '#136B48' : cupomRes ? '#8A5A12' : C.tinta2 }}>
                    {cupomOk ? `${cupomRes.texto}${desconto > 0 ? ` · − ${fmtR(desconto)}` : ''}` : cupomRes ? cupomRes.motivo : 'Conferindo...'}
                  </div>
                </div>
                <button type="button" onClick={() => { setCupomCod(''); setCupomRes(null); guardarCupom('') }} style={{
                  minHeight: 40, padding: '0 12px', borderRadius: 10, border: 'none', background: 'transparent', color: cupomOk ? '#136B48' : C.tinta2,
                  fontWeight: 700, fontSize: 13.5, textDecoration: 'underline', cursor: 'pointer', fontFamily: FONTE,
                }}>Tirar</button>
              </div>
            ) : (
              <form onSubmit={e => { e.preventDefault(); const c = cupomTxt.trim().toUpperCase(); if (c) { setCupomRes(null); setCupomCod(c); setCupomTxt('') } }}
                style={{ display: 'flex', gap: 8 }}>
                <Input placeholder="Tem cupom?" value={cupomTxt} aria-label="Código do cupom" autoCapitalize="characters" autoComplete="off"
                  onChange={e => setCupomTxt(e.target.value.toUpperCase().slice(0, 30))} style={{ flex: 1, minWidth: 0 }} />
                <button type="submit" disabled={!cupomTxt.trim()} style={{
                  padding: '0 18px', borderRadius: 10, border: `1.5px solid ${C.azul}`, background: '#FFFFFF', color: C.azul,
                  fontWeight: 800, fontSize: 14, cursor: 'pointer', fontFamily: FONTE, opacity: cupomTxt.trim() ? 1 : 0.5,
                }}>Aplicar</button>
              </form>
            )}
          </div>}

          {/* Crédito do Indica e ganha (não junta com cupom) */}
          {cuponsOn && credito > 0 && (
            <button type="button" role="switch" aria-checked={creditoAtivo} disabled={total < creditoMin}
              onClick={() => { if (creditoAtivo) setUsarCredito(false); else { setUsarCredito(true); setCupomCod(''); setCupomRes(null); guardarCupom('') } }}
              style={{
                marginTop: 12, width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: 14, borderRadius: 14, textAlign: 'left',
                background: '#FFFFFF', border: `1.5px solid ${creditoAtivo ? C.azul : C.linha}`, cursor: total < creditoMin ? 'default' : 'pointer', fontFamily: FONTE, color: C.tinta,
              }}>
              <span aria-hidden="true" style={{ width: 40, height: 40, flexShrink: 0, borderRadius: 20, background: C.azulClaro, color: C.azul, display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 14 }}>R$</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block', fontWeight: 800, color: C.azulEsc }}>Você tem {fmtR(credito)} de crédito</span>
                <span style={{ display: 'block', fontSize: 13, color: C.tinta2, marginTop: 1 }}>
                  {total < creditoMin ? `Vale em pedidos a partir de ${fmtR(creditoMin)} em doces`
                    : cupomCod ? 'Não junta com cupom: toca pra usar o crédito no lugar'
                    : `Usa até ${fmtR(indica.uso_max)} por pedido${indica.expira ? ` · vale até ${diaMes(indica.expira)}` : ''}`}
                </span>
              </span>
              <span aria-hidden="true" style={{ width: 46, height: 28, flexShrink: 0, borderRadius: 99, background: creditoAtivo ? C.azul : '#D9DEE4', position: 'relative', opacity: total < creditoMin ? 0.5 : 1, transition: 'background .2s' }}>
                <i style={{ position: 'absolute', top: 3, left: creditoAtivo ? 21 : 3, width: 22, height: 22, borderRadius: '50%', background: '#FFFFFF', transition: 'left .2s' }} />
              </span>
            </button>
          )}

          {/* Total */}
          <div style={{ marginTop: 16, background: '#FFFFFF', borderRadius: 12, padding: '4px 14px' }}>
            {(() => {
              const fr = form.tipoEntrega === 'Entrega' && frete ? frete.valor : null
              const l = { display: 'flex', justifyContent: 'space-between', padding: '8px 0', fontSize: 14, color: C.tinta2 }
              return (<>
                <div style={l}><span>Doces</span><span>{fmtR(total)}</span></div>
                {desconto > 0 && <div style={{ ...l, color: '#136B48' }}><span>{rotuloDesconto}</span><span>− {fmtR(desconto)}</span></div>}
                {form.tipoEntrega === 'Entrega' && <div style={l}><span>Frete</span><span>{fora ? 'fora da área' : fr == null ? 'falta o CEP' : fr === 0 ? 'Grátis' : fmtR(fr)}</span></div>}
                <div style={{ ...l, padding: '12px 0 10px', borderTop: `1px solid ${C.linha}`, fontSize: 18, fontWeight: 800, color: C.tinta }}>
                  <span>Total</span><span style={{ color: C.azul }}>{fmtR(total - desconto + (fr || 0))}</span>
                </div>
                {fr > 0 && (
                  <div style={{ margin: '0 0 10px', padding: '9px 11px', borderRadius: 10, background: C.azulClaro, color: C.azulEsc, fontSize: 12.5, lineHeight: 1.45 }}>
                    🛵 <b>Esse é o frete máximo.</b> Se tiver outras entregas na sua região no mesmo horário, ele fica mais barato e a diferença volta pro seu Pix no dia da entrega.
                  </div>
                )}
              </>)
            })()}
          </div>
        </div>

        {/* Sticky submit */}
        <div style={{ position: 'fixed', bottom: 0, left: 0, right: 0, maxWidth: 640, margin: '0 auto', padding: '16px 20px', background: '#FFFFFF', borderTop: '1px solid #EBCDD5' }}>
          <button
            onClick={handleSubmit}
            disabled={submitting || !form.nome || !form.telefone || (form.tipoEntrega === 'Entrega' && !!fora) || (form.tipoEntrega === 'Retirada' && !diaRet)}
            style={{
              width: '100%', padding: 14, borderRadius: 12,
              background: '#185D9C', color: '#fff', border: 'none',
              fontWeight: 700, fontSize: 16, cursor: 'pointer',
              opacity: (!form.nome || !form.telefone || submitting || (form.tipoEntrega === 'Entrega' && fora) || (form.tipoEntrega === 'Retirada' && !diaRet)) ? 0.5 : 1,
            }}
          >
            {submitting ? 'Enviando...' : form.tipoEntrega === 'Entrega' && fora ? 'Fora da área de entrega' : form.tipoEntrega === 'Retirada' && !diaRet ? 'Escolha o dia da retirada' : `Enviar pedido · ${fmtR(total - desconto + (form.tipoEntrega === 'Entrega' && frete ? frete.valor : 0))}`}
          </button>
        </div>
      </div>
    )
  }

  // ── Catálogo ──────────────────────────────────────────────────
  const carrinhoCount = Object.values(carrinho).reduce((s, q) => s + q, 0) + tartes.reduce((s, t) => s + t.qtd, 0)
  const secoes = produtosPorSecao.filter(g => g.secao).map(g => g.secao)
  const scrollToSecao = (secao) => {
    const el = document.getElementById(`secao-${secao}`)
    travaSpy.current = Date.now() + 900
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    setSecaoAtiva(secao)
  }
  const dias = (deliveryCfg?.diasEntrega || []).slice().sort((x, y) => ((x + 6) % 7) - ((y + 6) % 7)).map(d => DIAS[d])
  const chip = { fontSize: 11.5, fontWeight: 700, color: C.azulEsc, background: 'rgba(255,255,255,.7)', border: '1px solid rgba(24,93,156,.18)', padding: '4px 10px', borderRadius: 99 }
  const enderecoLoja = String(deliveryCfg?.lojaEndereco || '').replace(/\s+/g, ' ').trim()

  return (
    <div style={{ ...shell, background: C.creme }}>
      {/* Marca */}
      <div style={{ background: C.rosa, padding: '20px 18px 16px', textAlign: 'center' }}>
        {/* logo centrado pelo rosto (o rabo fica pra direita), com um respiro antes do nome */}
        <img src="/brand/guaxinim-v2.png" alt="Guaxí" style={{ height: 108, width: 'auto', display: 'block', margin: '0 auto 6px' }} />
        <div style={{ fontFamily: SERIF, fontWeight: 600, fontSize: 36, letterSpacing: '.06em', color: C.azul, lineHeight: 1 }}>GUAXÍ</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: 200, margin: '7px auto 4px' }}>
          <i style={{ flex: 1, height: 1, background: C.azul }} /><b style={{ width: 6, height: 6, background: C.azul, transform: 'rotate(45deg)' }} /><i style={{ flex: 1, height: 1, background: C.azul }} />
        </div>
        <div style={{ fontFamily: SERIF, fontWeight: 600, letterSpacing: '.32em', fontSize: 13, color: C.azul }}>PÂTISSERIE</div>
        <div style={{ display: 'flex', gap: 6, justifyContent: 'center', flexWrap: 'wrap', marginTop: 12 }}>
          {dias.length > 0 && <span style={chip}>🛵 Entregas {dias.join(' · ')}</span>}
          {!enderecoLoja && <span style={chip}>Retirada</span>}
        </div>
        <InfoLoja endereco={enderecoLoja} cep={deliveryCfg?.lojaCEP} />
      </div>

      {festaVisivel && <FaixaFestas festa={festa} previa={!festa.ativo} fechada={festaFechada} onAbrir={() => setMontando(true)} />}

      {cuponsOn && cupomOk && <ConviteBanner info={cupomRes} />}

      <SeusPedidos pedidos={meusPedidos} pix={deliveryCfg?.pix} pixPor={pixMeus} produtos={produtos}
        onPedirDeNovo={(p) => {
          const novo = {}
          for (const i of p.itens || []) { const x = produtos.find(y => y.nome === i.produto && !y.esgotado); if (x) novo[x.id] = Math.min((novo[x.id] || 0) + Number(i.qtd || 1), x.estoqueAtual > 0 ? x.estoqueAtual : 99) }
          setCarrinho(novo)
        }} />

      {cuponsOn && indica?.codigo && (
        <div style={{ padding: '10px 12px 0', maxWidth: 560, margin: '0 auto' }}>
          <IndiqueGanhe info={indica} userId={userId} style={{ boxShadow: '0 6px 16px rgba(14,60,104,.07)' }} />
        </div>
      )}

      {/* Seções */}
      {(secoes.length > 1 || (festaVisivel && !festaFechada)) && (
        <div style={{ position: 'sticky', top: 0, zIndex: 10, background: C.creme, borderBottom: `1px solid ${C.linha}` }}>
          <nav ref={barraRef} onScroll={atualizarSetas} aria-label="Categorias" style={{ position: 'relative', overflowX: 'auto', display: 'flex', gap: 6, padding: '9px 14px', scrollbarWidth: 'none', WebkitOverflowScrolling: 'touch' }}>
            {/* Tartes de Festas: sempre à mão enquanto rola, sem barra a mais */}
            {festaVisivel && !festaFechada && (
              <button onClick={() => setMontando(true)} style={{
                flexShrink: 0, minHeight: 36, padding: '0 14px', borderRadius: 99, fontSize: 13.5, fontWeight: 800, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: FONTE,
                border: `1px solid ${C.azulEsc}`, background: C.azulEsc, color: '#FFFFFF',
              }}>🎄 Tartes de Festas</button>
            )}
            {festaVisivel && !festaFechada && secoes.length > 1 && <span aria-hidden="true" style={{ flexShrink: 0, width: 1, margin: '6px 2px', background: C.linha }} />}
            {secoes.length > 1 && secoes.map(sec => {
              const on = secaoAtiva === sec
              return (
                <button key={sec} data-secao={sec} aria-current={on ? 'true' : undefined} onClick={() => scrollToSecao(sec)} style={{
                  flexShrink: 0, minHeight: 36, padding: '0 14px', borderRadius: 99, fontSize: 13.5, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: FONTE,
                  border: `1px solid ${on ? C.azul : C.linha}`, background: on ? C.azul : '#FFFFFF', color: on ? '#fff' : C.tinta2,
                  transition: 'background .2s, color .2s, border-color .2s',
                }}>{sec}</button>
              )
            })}
            <span aria-hidden="true" style={{ flexShrink: 0, width: setas.dir ? 26 : 0 }} />
          </nav>
          {setas.esq && (
            <div aria-hidden="true" style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 30, pointerEvents: 'none', background: `linear-gradient(to right, ${C.creme}, rgba(255,249,247,0))` }} />
          )}
          {setas.dir && (
            <button aria-label="Ver mais categorias" onClick={() => { const b = barraRef.current; if (b) b.scrollBy({ left: b.clientWidth * 0.6, behavior: 'smooth' }) }} style={{
              position: 'absolute', right: 0, top: 0, bottom: 0, width: 52, border: 'none', cursor: 'pointer', padding: '0 10px 0 0',
              display: 'flex', alignItems: 'center', justifyContent: 'flex-end',
              background: `linear-gradient(to left, ${C.creme} 50%, rgba(255,249,247,0))`,
            }}>
              <span style={{ width: 26, height: 26, borderRadius: '50%', background: '#FFFFFF', border: `1px solid ${C.linha}`, boxShadow: '0 2px 6px rgba(14,60,104,.12)', color: C.azul, display: 'grid', placeItems: 'center', fontSize: 17, fontWeight: 700, lineHeight: 1 }}>›</span>
            </button>
          )}
        </div>
      )}

      {produtos.length === 0 ? (
        <div style={{ padding: 40, textAlign: 'center', color: C.tinta2, fontSize: 14 }}>Nenhum produto no cardápio agora.</div>
      ) : (
        <div style={{ padding: '4px 12px 120px' }}>
          {produtosPorSecao.map(({ secao, items }) => (
            <div key={secao || '__sem_secao'} id={secao ? `secao-${secao}` : undefined} style={{ scrollMarginTop: 58 }}>
              {secao && <div style={{ fontWeight: 800, fontSize: 18, color: C.azulEsc, padding: '16px 4px 8px' }}>{secao}</div>}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10, marginBottom: 8 }}>
                {[...items].sort((x, y) => ((x.esgotado ? 1 : 0) - (y.esgotado ? 1 : 0)) || ((x.ordem ?? 1e9) - (y.ordem ?? 1e9))).map(prod => (
                  <ProdutoCard key={prod.id} produto={prod} qtd={carrinho[prod.id] || 0}
                    onAdd={() => addItem(prod)} onRemove={() => removeItem(prod)} onAbrir={() => setAberto(prod)} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <div style={{ padding: '20px 20px 96px', textAlign: 'center', fontSize: 11.5, color: C.tinta2, lineHeight: 1.5, maxWidth: 520, margin: '0 auto' }}>
        A Guaxí guarda o que você vê e põe no carrinho aqui no cardápio só pra te atender melhor (ex.: lembrar um carrinho esquecido). Nada vai pra outras empresas.
      </div>

      {aberto && (
        <ProdutoSheet produto={aberto} userId={userId} qtdNoCarrinho={carrinho[aberto.id] || 0} onClose={() => setAberto(null)}
          onConfirmar={(q) => { setCarrinho(c => ({ ...c, [aberto.id]: q })); setAberto(null) }} />
      )}

      {/* Carrinho */}
      {montando && festa && (
        <MontarTarte festa={festa} fechada={festaFechada} noCarrinho={carrinhoCount} onClose={() => setMontando(false)}
          onAdicionar={(t, irCarrinho) => {
            setTartes(ts => [...ts, { ...t, uid: `tarte-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` }])
            if (irCarrinho) { setMontando(false); setStep('checkout'); window.scrollTo(0, 0) }
          }} />
      )}

      {carrinhoCount > 0 && !aberto && !montando && (
        <div style={{ position: 'fixed', left: 0, right: 0, bottom: 12, maxWidth: 616, margin: '0 auto', padding: '0 12px', zIndex: 20 }}>
          <button onClick={() => setStep('checkout')} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '13px 16px', borderRadius: 16, border: 'none', background: C.azul, color: '#fff', cursor: 'pointer', boxShadow: '0 10px 24px rgba(14,60,104,.35)', fontFamily: FONTE }}>
            <span style={{ width: 26, height: 26, borderRadius: '50%', background: '#fff', color: C.azul, display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 13 }}>{carrinhoCount}</span>
            <b style={{ flex: 1, textAlign: 'left', fontSize: 15 }}>Ver carrinho</b>
            <b style={{ fontSize: 15 }}>{fmtR(total)}</b>
          </button>
        </div>
      )}
    </div>
  )
}
