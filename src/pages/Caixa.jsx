import { useState, useMemo, useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useData } from '../hooks/useData'
import { useToast } from '../hooks/useToast'
import { getConfig, getCustoSacolaDelivery } from '../hooks/useConfig'
import {
  getProdutos, getVendas, getEncomendas, getEmbalagens, getEnvios, getCompras, deleteCompra,
  getDespesas, salvarDespesa, apagarDespesa,
} from '../services/db'
import { criarTransacoes, somarTransacoes, ymd } from '../lib/financeiro'
import { CATEGORIAS_DESPESA, categoriaDespesa, FORMAS_PAGTO, freteContou } from '../lib/despesas'

// ── Caixa ────────────────────────────────────────────────────────────────────
// O que entrou (vendas) × o que saiu de verdade no mês: compras de insumos e
// embalagens, fretes da Lalamove (puxados dos Envios) e despesas lançadas aqui
// ou pelo chat do Claude (print da nota ou ditado → origem 'chat').

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
const fmtR = (v) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const fmtR0 = (v) => `R$ ${Math.round(Number(v) || 0).toLocaleString('pt-BR')}`
const diaCurto = (s) => new Date(s + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })
const numBR = (v) => { let t = String(v ?? '').trim(); if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.'); const n = parseFloat(t); return Number.isFinite(n) ? n : 0 }
const hojeS = () => ymd(new Date())
const somaMes = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }
const fimMes = (ym) => { const [y, m] = ym.split('-').map(Number); return ymd(new Date(y, m, 0)) }

const FILTROS = [{ key: 'tudo', nome: 'Tudo' }, { key: 'despesa', nome: 'Despesas' }, { key: 'compra', nome: 'Compras' }, { key: 'frete', nome: 'Fretes' }]

export default function Caixa() {
  const location = useLocation()
  const navigate = useNavigate()
  const { toast, show } = useToast()
  const [ym, setYm] = useState(() => hojeS().slice(0, 7))
  const [filtro, setFiltro] = useState('tudo')
  const [form, setForm] = useState(() => (location.state?.openNew ? novaDespesa() : null))
  const [compraSel, setCompraSel] = useState(null)
  useEffect(() => { if (location.state?.openNew) navigate(location.pathname, { replace: true, state: null }) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const { data: produtos } = useData(getProdutos)
  const { data: vendas } = useData(getVendas)
  const { data: encomendas } = useData(getEncomendas)
  const { data: embalagens } = useData(getEmbalagens)
  const { data: envios } = useData(getEnvios)
  const { data: compras, reload: rCompras } = useData(getCompras)
  const { data: despesas, reload: rDesp } = useData(getDespesas)

  const cfg = getConfig()
  const pronto = produtos && vendas && encomendas && embalagens && envios && compras && despesas
  const de = `${ym}-01`, ate = fimMes(ym)
  const atual = ym === hojeS().slice(0, 7)

  const r = useMemo(() => {
    if (!pronto) return null
    const trans = criarTransacoes({ encomendas, vendas, produtos, cfg, custoSacola: getCustoSacolaDelivery(cfg, embalagens) })
    const t = somarTransacoes(trans, de, ate)
    const noMes = trans.filter(x => x.data >= de && x.data <= ate)
    const entrou = noMes.reduce((s, x) => s + x.valor, 0) - t.taxas
    const freteCobrado = noMes.reduce((s, x) => s + (x.frete || 0), 0)

    const linhas = []
    for (const c of compras) {
      if (!c.data || c.data < de || c.data > ate) continue
      linhas.push({ id: `c${c.id}`, tipo: 'compra', data: c.data, valor: Number(c.total) || 0, chat: c.origem === 'chat',
        titulo: c.itemNome, sub: `${c.tipo === 'embalagem' ? 'Embalagem' : 'Insumo'} · ${fmtQtd(c.quantidade)} ${c.unidade || ''}${c.fornecedor ? ` · ${c.fornecedor}` : ''}`,
        grupo: c.tipo === 'embalagem' ? 'Embalagens (cadastradas)' : 'Ingredientes (cadastrados)', compra: c })
    }
    for (const e of envios) {
      if (!freteContou(e) || !e.dataEntrega || e.dataEntrega < de || e.dataEntrega > ate) continue
      const nomes = e.pedidos.map(p => String(p.cliente || '').split(' ')[0]).filter(Boolean).join(', ')
      linhas.push({ id: `e${e.id}`, tipo: 'frete', data: e.dataEntrega, valor: Number(e.precoTotal) || 0,
        titulo: `Lalamove${nomes ? ` · ${nomes}` : ''}`, sub: `Envio #${e.id}${e.gorjeta ? ` · inclui gorjeta de ${fmtR(e.gorjeta)}` : ''}`, grupo: 'Frete e entrega' })
    }
    for (const d of despesas) {
      if (d.data < de || d.data > ate) continue
      const cat = categoriaDespesa(d.categoria)
      linhas.push({ id: `d${d.id}`, tipo: 'despesa', data: d.data, valor: d.valor, chat: d.origem === 'chat',
        titulo: d.descricao || cat.nome, sub: [cat.nome, d.fornecedor, FORMAS_PAGTO.find(f => f.key === d.pagoCom)?.nome].filter(Boolean).join(' · '),
        grupo: cat.nome, ic: cat.ic, despesa: d })
    }
    linhas.sort((a, b) => b.data.localeCompare(a.data) || b.valor - a.valor)

    const grupos = new Map()
    for (const l of linhas) grupos.set(l.grupo, (grupos.get(l.grupo) || 0) + l.valor)
    const saiu = linhas.reduce((s, l) => s + l.valor, 0)
    const comprado = linhas.filter(l => l.tipo === 'compra').reduce((s, l) => s + l.valor, 0)
    return {
      entrou, freteCobrado, saiu, pedidos: t.pedidos, linhas, comprado, usado: t.cmv + t.embalagem,
      grupos: [...grupos.entries()].map(([nome, v]) => ({ nome, v })).sort((a, b) => b.v - a.v),
    }
  }, [pronto, encomendas, vendas, produtos, embalagens, envios, compras, despesas, de, ate]) // eslint-disable-line react-hooks/exhaustive-deps

  const lista = r ? r.linhas.filter(l => filtro === 'tudo' || l.tipo === filtro) : []
  const sobra = r ? r.entrou - r.saiu : 0
  const maxGrupo = r ? Math.max(1, ...r.grupos.map(g => g.v)) : 1

  return (
    <>
      <div className="topbar">
        <div className="topbar-inner">
          <div className="topbar-title">Caixa</div>
          <button className="pd-btn verde" onClick={() => setForm(novaDespesa())}>+ Despesa</button>
        </div>
      </div>

      <div className="page-inner vd" style={{ paddingTop: 14 }}>
        <div className="cx-mes" role="group" aria-label="Mês">
          <button className="pd-btn vazado" onClick={() => setYm(m => somaMes(m, -1))} aria-label="Mês anterior">‹</button>
          <b>{MESES[Number(ym.slice(5)) - 1]} {ym.slice(0, 4)}{atual ? <small> · até hoje</small> : null}</b>
          <button className="pd-btn vazado" onClick={() => setYm(m => somaMes(m, 1))} disabled={atual} aria-label="Próximo mês">›</button>
        </div>

        {!r ? <div className="pd-vazio">Carregando…</div> : (
          <>
            <section className="cf-kpis cx-kpis" aria-label="Resumo do mês">
              <div className="cf-kpi"><span>Vendas</span><b>{fmtR0(r.entrou)}</b><small>{r.pedidos} {r.pedidos === 1 ? 'pedido' : 'pedidos'} · com frete, sem taxas</small></div>
              <div className="cf-kpi"><span>Gastos</span><b>{fmtR0(r.saiu)}</b><small>{r.linhas.length} {r.linhas.length === 1 ? 'lançamento' : 'lançamentos'}</small></div>
              <div className="cf-kpi"><span>{sobra >= 0 ? 'Sobrou' : 'Faltou'}</span><b className={sobra >= 0 ? 'cf-pos' : 'cf-neg'}>{sobra >= 0 ? '' : '− '}{fmtR0(Math.abs(sobra))}</b><small>vendas − gastos</small></div>
            </section>

            <div className="cf-grade duas">
              <section className="cf-card" aria-label="Pra onde foi o dinheiro">
                <h2>Pra onde foi o dinheiro</h2>
                {r.grupos.length ? (
                  <div className="cf-barras">
                    {r.grupos.map(g => (
                      <div key={g.nome} className="cf-barra">
                        <span>{g.nome}</span>
                        <i><em style={{ width: `${(g.v / maxGrupo) * 100}%` }} /></i>
                        <b>{fmtR(g.v)}</b>
                      </div>
                    ))}
                  </div>
                ) : <div className="cf-hint">Nenhum gasto lançado neste mês.</div>}
              </section>

              <section className="cf-card" aria-label="Ingredientes comprados e usados">
                <h2>Comprado × usado</h2>
                <div className="cx-par">
                  <div><span>Comprou</span><b>{fmtR0(r.comprado)}</b><small>insumos e embalagens</small></div>
                  <div><span>As vendas usaram</span><b>{fmtR0(r.usado)}</b><small>pelas fichas técnicas</small></div>
                </div>
                <div className="cf-hint">
                  {r.comprado === 0 && r.usado === 0 ? 'Sem compras nem vendas neste mês.'
                    : r.comprado === 0 ? 'Nenhuma compra lançada neste mês: se você comprou, manda a nota pro Claude que ele lança.'
                    : r.comprado >= r.usado ? `Comprou ${fmtR0(r.comprado - r.usado)} a mais do que usou: isso virou estoque (ou foi desperdício).`
                    : `As vendas usaram ${fmtR0(r.usado - r.comprado)} a mais do que você comprou: saiu do estoque, ou tem compra sem lançar.`}
                </div>
                {r.freteCobrado > 0 && <div className="cf-dim">Frete cobrado dos clientes: {fmtR(r.freteCobrado)} (já está nas vendas).</div>}
              </section>
            </div>

            <section className="cf-card" aria-label="Lançamentos do mês" style={{ gap: 8 }}>
              <div className="cf-topo" style={{ flexWrap: 'wrap', gap: 8 }}>
                <h2>Lançamentos</h2>
                <div className="vd-chips" role="group" aria-label="Filtro" style={{ margin: 0 }}>
                  {FILTROS.map(f => <button key={f.key} className={`vd-chip${filtro === f.key ? ' on' : ''}`} aria-pressed={filtro === f.key} onClick={() => setFiltro(f.key)}>{f.nome}</button>)}
                </div>
              </div>
              {lista.length ? lista.map(l => (
                <button key={l.id} type="button" className="cx-lin"
                  onClick={() => l.tipo === 'despesa' ? setForm({ ...l.despesa, valor: String(l.despesa.valor).replace('.', ',') }) : l.tipo === 'compra' ? setCompraSel(l.compra) : navigate('/envios')}>
                  <span className="cx-ic" aria-hidden="true">{l.tipo === 'frete' ? '🛵' : l.tipo === 'compra' ? (l.compra.tipo === 'embalagem' ? '📦' : '🧺') : l.ic}</span>
                  <span className="cx-txt">
                    <b>{l.titulo}{l.chat ? <i className="cx-chat" title="Lançado pelo chat">chat</i> : null}</b>
                    <small>{diaCurto(l.data)} · {l.sub}</small>
                  </span>
                  <b className="cx-valor">{fmtR(l.valor)}</b>
                </button>
              )) : <div className="cf-hint">Nada por aqui neste mês.</div>}
            </section>

            <div className="cf-card cx-dica">
              <b>💬 Lance pelo chat do Claude</b>
              <span>Manda o print da nota ou escreve tipo “comprei 2 kg de manteiga por R$ 89”, “paguei R$ 120 de gás” ou “contei o estoque: farinha 3 kg, açúcar 1,5 kg…”. Ele grava aqui, atualiza o estoque e o preço do insumo. Os lançamentos dele aparecem com a etiqueta <i className="cx-chat">chat</i>.</span>
            </div>
          </>
        )}
      </div>

      {form && <DespesaSheet inicial={form} onClose={() => setForm(null)} show={show} onSaved={() => { setForm(null); rDesp() }} />}
      {compraSel && <CompraSheet compra={compraSel} onClose={() => setCompraSel(null)} show={show} onApagou={() => { setCompraSel(null); rCompras() }} />}
      {toast && <div className="toast">{toast}</div>}
    </>
  )
}

function fmtQtd(q) {
  const n = Number(q) || 0
  return n >= 1000 && n % 1 === 0 ? n.toLocaleString('pt-BR') : n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })
}

function novaDespesa() {
  return { id: null, data: hojeS(), valor: '', categoria: 'outros', descricao: '', fornecedor: '', pagoCom: 'pix' }
}

function DespesaSheet({ inicial, onClose, onSaved, show }) {
  const [d, setD] = useState(inicial)
  const [salvando, setSalvando] = useState(false)
  const [confirmaApagar, setConfirmaApagar] = useState(false)
  const set = (k, v) => setD(x => ({ ...x, [k]: v }))
  const valor = numBR(d.valor)

  const salvar = async () => {
    if (!(valor > 0)) { show('Coloque o valor'); return }
    setSalvando(true)
    try { await salvarDespesa({ ...d, valor }); show(d.id ? 'Despesa atualizada' : 'Despesa lançada'); onSaved() }
    catch (e) { show('Erro: ' + e.message) }
    finally { setSalvando(false) }
  }
  const apagar = async () => {
    setSalvando(true)
    try { await apagarDespesa(d.id); show('Despesa apagada'); onSaved() }
    catch (e) { show('Erro: ' + e.message) }
    finally { setSalvando(false) }
  }

  return (
    <>
      <div className="sheet-overlay" onClick={onClose} />
      <div className="sheet cx-sheet" role="dialog" aria-label={d.id ? 'Editar despesa' : 'Nova despesa'}>
        <div className="sheet-title"><span>{d.id ? 'Editar despesa' : 'Nova despesa'}{d.origem === 'chat' ? <i className="cx-chat">chat</i> : null}</span>
          <button className="cx-x" onClick={onClose} aria-label="Fechar">×</button></div>

        <div className="cx-linha2">
          <label className="cx-campo"><span>Valor</span>
            <span className="cf-campo-num"><i>R$</i><input inputMode="decimal" autoFocus={!d.id} value={d.valor} placeholder="0,00" onChange={e => set('valor', e.target.value)} /></span></label>
          <label className="cx-campo"><span>Data</span>
            <input type="date" className="pd-input" style={{ colorScheme: 'dark' }} value={d.data} max={hojeS()} onChange={e => set('data', e.target.value)} /></label>
        </div>

        <div className="cx-campo"><span>Categoria</span>
          <div className="cx-cats">
            {CATEGORIAS_DESPESA.map(c => (
              <button key={c.key} type="button" className={`pc-chip${d.categoria === c.key ? ' on' : ''}`} aria-pressed={d.categoria === c.key} title={c.dica || c.nome} onClick={() => set('categoria', c.key)}>
                {c.ic} {c.nome}
              </button>
            ))}
          </div>
        </div>

        <label className="cx-campo"><span>Descrição</span>
          <input className="pd-input" value={d.descricao} placeholder={categoriaDespesa(d.categoria).dica || 'O que foi'} onChange={e => set('descricao', e.target.value)} /></label>
        <label className="cx-campo"><span>Onde / de quem <small>(opcional)</small></span>
          <input className="pd-input" value={d.fornecedor || ''} placeholder="Ex.: Supergasbras, Mercado Livre" onChange={e => set('fornecedor', e.target.value)} /></label>

        <div className="cx-campo"><span>Pagou com</span>
          <div className="cx-cats">
            {FORMAS_PAGTO.map(f => <button key={f.key} type="button" className={`pc-chip${d.pagoCom === f.key ? ' on' : ''}`} aria-pressed={d.pagoCom === f.key} onClick={() => set('pagoCom', d.pagoCom === f.key ? null : f.key)}>{f.nome}</button>)}
          </div>
        </div>

        <button className="pd-btn verde" style={{ width: '100%', height: 48, marginTop: 6 }} disabled={salvando} onClick={salvar}>
          {salvando ? 'Salvando…' : d.id ? 'Salvar' : `Lançar${valor > 0 ? ` ${fmtR(valor)}` : ''}`}
        </button>
        {d.id && (confirmaApagar
          ? <button className="pd-btn perigo-cheio" style={{ width: '100%', height: 44, marginTop: 8 }} disabled={salvando} onClick={apagar}>Confirmar: apagar despesa</button>
          : <button className="pd-btn perigo" style={{ width: '100%', height: 44, marginTop: 8 }} onClick={() => setConfirmaApagar(true)}>Apagar</button>)}
      </div>
    </>
  )
}

function CompraSheet({ compra: c, onClose, onApagou, show }) {
  const [confirma, setConfirma] = useState(false)
  const apagar = async () => {
    try { await deleteCompra(c.id); show('Compra apagada'); onApagou() }
    catch (e) { show('Erro: ' + e.message) }
  }
  return (
    <>
      <div className="sheet-overlay" onClick={onClose} />
      <div className="sheet cx-sheet" role="dialog" aria-label="Compra">
        <div className="sheet-title"><span>{c.itemNome}{c.origem === 'chat' ? <i className="cx-chat">chat</i> : null}</span>
          <button className="cx-x" onClick={onClose} aria-label="Fechar">×</button></div>
        <div className="cf-hint" style={{ marginBottom: 10 }}>
          {diaCurto(c.data)} · {fmtQtd(c.quantidade)} {c.unidade} · <b>{fmtR(c.total)}</b>
          {c.precoUnit > 0 ? <> ({fmtR(c.precoUnit)}/{c.unidade || 'un'})</> : null}
          {c.fornecedor ? <><br />{c.fornecedor}</> : null}
          {c.obs ? <><br />{c.obs}</> : null}
        </div>
        <div className="cf-dim" style={{ marginBottom: 12 }}>Apagar tira a compra do caixa, mas não mexe no estoque nem no preço do insumo (ajuste na Contagem, se precisar).</div>
        {confirma
          ? <button className="pd-btn perigo-cheio" style={{ width: '100%', height: 44 }} onClick={apagar}>Confirmar: apagar compra</button>
          : <button className="pd-btn perigo" style={{ width: '100%', height: 44 }} onClick={() => setConfirma(true)}>Apagar compra</button>}
      </div>
    </>
  )
}
