import { useState, useEffect } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { loadUserConfig } from '../services/db'
import { salvarConfigParcial } from '../hooks/useConfig'
import { uploadImage } from '../services/storage'
import { FESTAS_PADRAO, sugerirPorArea, precoTarte, dataCurta } from '../lib/festas'

// Configurações › Festas: tartes montadas (tamanho + recheio + finalização), preços por tamanho.
const num = (v) => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0 }
const fmtR = (v) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const str = (v) => (v == null ? '' : String(v))
const chave = (nome) => String(nome || 'grupo').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'grupo'

// config salva ↔ formulário (números viram texto pra editar)
const paraForm = (c) => ({
  ...c, limite: str(c.limite),
  tamanhos: (c.tamanhos || []).map(t => ({ ...t, cm: str(t.cm), preco: str(t.preco) })),
  grupos: (c.grupos || []).map(g => ({ ...g, opcoes: (g.opcoes || []).map(o => ({ ...o, precos: Object.fromEntries(Object.entries(o.precos || {}).map(([k, v]) => [k, str(v)])) })) })),
})
const paraSalvar = (f) => ({
  ...f, limite: f.limite === '' ? null : Math.max(0, Math.round(num(f.limite))),
  tamanhos: f.tamanhos.filter(t => num(t.cm) > 0).map(t => ({ cm: String(num(t.cm)), preco: num(t.preco), serve: String(t.serve || '').trim(), ...(t.imagem ? { imagem: t.imagem } : {}) })),
  grupos: f.grupos.filter(g => String(g.nome || '').trim()).map(g => ({
    key: g.key || chave(g.nome), nome: g.nome.trim(), obrigatorio: !!g.obrigatorio,
    opcoes: (g.opcoes || []).filter(o => String(o.nome || '').trim()).map(o => ({
      nome: o.nome.trim(), ...(o.descricao ? { descricao: o.descricao.trim() } : {}), ...(o.ativo === false ? { ativo: false } : {}), ...(o.imagem ? { imagem: o.imagem } : {}),
      precos: Object.fromEntries(f.tamanhos.filter(t => num(t.cm) > 0).map(t => [String(num(t.cm)), num(o.precos?.[t.cm])])),
    })),
  })),
})

// Foto pequena de um tamanho ou de uma opção (toca pra trocar)
function FotoMini({ url, onUrl, userId, show, rotulo }) {
  const [subindo, setSubindo] = useState(false)
  async function subir(file) {
    if (!file) return
    setSubindo(true)
    try { onUrl(await uploadImage(`${userId}/festas-${Date.now()}.${(file.name.split('.').pop() || 'jpg').toLowerCase()}`, file)) }
    catch (e) { show('Erro na foto: ' + e.message) }
    finally { setSubindo(false) }
  }
  return (
    <label title={url ? 'Trocar foto' : 'Pôr foto'} aria-label={`Foto de ${rotulo}`} style={{ width: 40, height: 40, borderRadius: 9, overflow: 'hidden', flexShrink: 0, cursor: 'pointer', display: 'grid', placeItems: 'center', border: '1px solid #3a3a3a', background: '#262626', fontSize: 15 }}>
      {subindo ? '…' : url ? <img src={url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : '📷'}
      <input type="file" accept="image/*" hidden onChange={e => subir(e.target.files?.[0])} />
    </label>
  )
}

export default function FestasConfig({ show }) {
  const { user } = useAuth()
  const [f, setF] = useState(null)
  const [salvo, setSalvo] = useState(null)
  const [salvando, setSalvando] = useState(false)
  const [subindo, setSubindo] = useState(false)
  useEffect(() => {
    loadUserConfig().then(c => { const x = paraForm(c?.festas || FESTAS_PADRAO); setF(x); setSalvo(JSON.stringify(x)) })
      .catch(() => { const x = paraForm(FESTAS_PADRAO); setF(x); setSalvo(JSON.stringify(x)) })
  }, [])
  if (!f) return <div className="pd-vazio">Carregando…</div>
  const sujo = JSON.stringify(f) !== salvo
  const set = (k, v) => setF(x => ({ ...x, [k]: v }))
  const setTam = (i, k, v) => setF(x => ({ ...x, tamanhos: x.tamanhos.map((t, j) => j === i ? { ...t, [k]: v } : t) }))
  const setGrupo = (gi, k, v) => setF(x => ({ ...x, grupos: x.grupos.map((g, j) => j === gi ? { ...g, [k]: v } : g) }))
  const setOp = (gi, oi, k, v) => setF(x => ({ ...x, grupos: x.grupos.map((g, j) => j !== gi ? g : { ...g, opcoes: g.opcoes.map((o, m) => m === oi ? { ...o, [k]: v } : o) }) }))
  const setPreco = (gi, oi, cm, v) => setF(x => ({ ...x, grupos: x.grupos.map((g, j) => j !== gi ? g : { ...g, opcoes: g.opcoes.map((o, m) => m === oi ? { ...o, precos: { ...o.precos, [cm]: v } } : o) }) }))
  const tams = f.tamanhos.filter(t => num(t.cm) > 0)
  const base = tams[0]
  const linkPrevia = user?.id ? `${window.location.origin}/pedido/${user.id}?festas=1` : null

  function sugerir(gi) {
    if (!base) return
    setF(x => ({ ...x, grupos: x.grupos.map((g, j) => j !== gi ? g : {
      ...g, opcoes: g.opcoes.map(o => ({ ...o, precos: { ...o.precos, ...Object.fromEntries(tams.slice(1).map(t => [t.cm, String(sugerirPorArea(o.precos?.[base.cm], base.cm, t.cm))])) } })),
    }) }))
    show(`Preços sugeridos pela área, a partir do ${base.cm} cm. Ajuste o que quiser.`)
  }
  async function salvar(extra = {}) {
    setSalvando(true)
    try {
      const festas = paraSalvar({ ...f, ...extra })
      await salvarConfigParcial({ festas })
      const x = paraForm(festas); setF(x); setSalvo(JSON.stringify(x))
      show(extra.ativo === true ? 'Tartes de Festas no ar 🎄' : extra.ativo === false ? 'Tartes de Festas fora do ar' : 'Festas salvo')
    } catch (e) { show('Erro ao salvar: ' + e.message) }
    finally { setSalvando(false) }
  }
  async function subirFoto(file) {
    if (!file) return
    setSubindo(true)
    try { const url = await uploadImage(`${user.id}/festas-${Date.now()}.${(file.name.split('.').pop() || 'jpg').toLowerCase()}`, file); set('imagem', url) }
    catch (e) { show('Erro na foto: ' + e.message) }
    finally { setSubindo(false) }
  }
  // exemplo de preço: a combinação mais barata em cada tamanho
  const exemplo = tams.map(t => {
    const esc = Object.fromEntries(f.grupos.filter(g => g.obrigatorio).map(g => [g.key || chave(g.nome), [...(g.opcoes || [])].filter(o => o.nome && o.ativo !== false).sort((a, b) => num(a.precos?.[t.cm]) - num(b.precos?.[t.cm]))[0]?.nome]))
    return { cm: t.cm, p: precoTarte(paraSalvar(f), String(num(t.cm)), esc) }
  })

  return (
    <div className="cf-festas" style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingBottom: 90 }}>
      <section className={`cf-card${f.ativo ? ' cf-valendo' : ''}`} aria-label="No ar">
        <div className="cf-topo">
          <h2>🎄 Tartes de Festas</h2>
          <button type="button" role="switch" aria-checked={!!f.ativo} aria-label="No ar" disabled={salvando} className={`pd-switch${f.ativo ? ' on' : ''}`}
            onClick={() => {
              if (!f.ativo && !window.confirm('Colocar as tartes de Festas no cardápio pra todo mundo?')) return
              salvar({ ativo: !f.ativo })
            }}><span /></button>
        </div>
        <div style={{ fontSize: 16, fontWeight: 800 }}>{f.ativo ? 'No ar: aparece no cardápio' : 'Fora do ar: só você vê pela prévia'}</div>
        <div className="cf-hint">O cliente monta a tarte: tamanho, depois uma opção de cada grupo (recheio, finalização…). O preço é o do tamanho + cada escolha naquele tamanho, e o banco confere tudo.</div>
        {linkPrevia && <a className="pd-btn vazado" href={linkPrevia} target="_blank" rel="noreferrer" style={{ alignSelf: 'flex-start', textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>Ver prévia no cardápio ↗</a>}
        {exemplo.length > 0 && <div className="cf-dim">Mais barata de cada tamanho hoje: {exemplo.map(e => `${e.cm} cm ${fmtR(e.p)}`).join(' · ')}</div>}
      </section>

      <div className="cf-grade duas">
        <section className="cf-card" aria-label="Datas e limite">
          <h2>Datas e limite</h2>
          <label className="cf-campo"><span>Dia que sai (entrega e retirada)</span><input className="pd-input" type="date" value={f.data || ''} onChange={e => set('data', e.target.value)} /></label>
          <label className="cf-campo"><span>Aceita encomenda até</span><input className="pd-input" type="date" value={f.fecha_em || ''} onChange={e => set('fecha_em', e.target.value)} /><small>{f.fecha_em ? `depois de ${dataCurta(f.fecha_em)} aparece "encomendas encerradas"` : 'sem data: aceita até o dia'}</small></label>
          <label className="cf-campo"><span>Máximo de tartes no dia</span><input className="pd-input" inputMode="numeric" value={f.limite} onChange={e => set('limite', e.target.value.replace(/\D/g, ''))} placeholder="sem limite" /></label>
        </section>

        <section className="cf-card" aria-label="Textos e foto">
          <h2>Textos e foto</h2>
          <label className="cf-campo"><span>Título no cardápio</span><input className="pd-input" value={f.titulo || ''} onChange={e => set('titulo', e.target.value)} /></label>
          <label className="cf-campo"><span>Nome no pedido</span><input className="pd-input" value={f.nome || ''} onChange={e => set('nome', e.target.value)} /><small>vira "{f.nome || 'Tarte de Festas'} 21 cm" no pedido e no recibo</small></label>
          <label className="cf-campo"><span>O que toda tarte leva</span><textarea className="pd-input" rows={3} value={f.descricao || ''} onChange={e => set('descricao', e.target.value)} style={{ resize: 'vertical', fontFamily: 'inherit' }} /></label>
          <label className="cf-campo"><span>Aviso (como guardar e servir)</span><textarea className="pd-input" rows={2} value={f.aviso || ''} onChange={e => set('aviso', e.target.value)} style={{ resize: 'vertical', fontFamily: 'inherit' }} /></label>
          <div className="cf-campo"><span>Foto padrão</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {f.imagem ? <img src={f.imagem} alt="" style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 10 }} /> : <span className="cf-dim">sem foto (usa o guaxinim)</span>}
              <label className="pd-btn vazado" style={{ cursor: 'pointer' }}>{subindo ? 'Enviando…' : f.imagem ? 'Trocar' : 'Escolher foto'}
                <input type="file" accept="image/*" hidden onChange={e => subirFoto(e.target.files?.[0])} /></label>
              {f.imagem && <button className="pd-btn perigo" onClick={() => set('imagem', null)}>Tirar</button>}
            </div>
          </div>
        </section>
      </div>

      <section className="cf-card" aria-label="Tamanhos">
        <div className="cf-topo"><h2>Tamanhos (aros)</h2><button className="pd-btn vazado" onClick={() => set('tamanhos', [...f.tamanhos, { cm: '', preco: '', serve: '' }])}>+ Tamanho</button></div>
        <div className="cf-festas-tab" style={{ gridTemplateColumns: '40px 80px 120px minmax(0, 1fr) 36px' }}>
          <span className="cf-festas-cab">Foto</span><span className="cf-festas-cab">Aro</span><span className="cf-festas-cab">Preço base</span><span className="cf-festas-cab">Serve</span><span />
          {f.tamanhos.map((t, i) => (
            <div key={i} style={{ display: 'contents' }}>
              <FotoMini url={t.imagem} onUrl={u => setTam(i, 'imagem', u)} userId={user?.id} show={show} rotulo={`${t.cm} cm`} />
              <span className="cf-campo-num"><input inputMode="numeric" value={t.cm} onChange={e => setTam(i, 'cm', e.target.value.replace(/\D/g, ''))} aria-label="Aro em cm" /><i>cm</i></span>
              <span className="cf-campo-num"><i>R$</i><input inputMode="decimal" value={t.preco} onChange={e => setTam(i, 'preco', e.target.value)} aria-label="Preço base" /></span>
              <input className="pd-input" value={t.serve || ''} onChange={e => setTam(i, 'serve', e.target.value)} placeholder="ex.: 8 pessoas" aria-label="Serve quantas pessoas" />
              <button className="cf-x" aria-label="Tirar tamanho" onClick={() => set('tamanhos', f.tamanhos.filter((_, j) => j !== i))}>×</button>
            </div>
          ))}
        </div>
        <div className="cf-dim">Preço base = massa sablé + base crocante (o que toda tarte leva), sem recheio e finalização. A foto do tamanho aparece quando o cliente escolhe (ex.: redonda no 18 e 21, fleurie no 23).</div>
      </section>

      {f.grupos.map((g, gi) => (
        <section key={gi} className="cf-card" aria-label={g.nome || 'Grupo'}>
          <div className="cf-topo" style={{ flexWrap: 'wrap', gap: 8 }}>
            <input className="pd-input" value={g.nome} onChange={e => setGrupo(gi, 'nome', e.target.value)} style={{ maxWidth: 220, fontWeight: 800 }} aria-label="Nome do grupo" />
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--text-secondary)' }}>
              <button type="button" role="switch" aria-checked={!!g.obrigatorio} className={`pd-switch${g.obrigatorio ? ' on' : ''}`} onClick={() => setGrupo(gi, 'obrigatorio', !g.obrigatorio)}><span /></button>
              {g.obrigatorio ? 'obrigatório' : 'opcional'}
            </label>
          </div>
          <div className="cf-festas-tab" style={{ gridTemplateColumns: `minmax(190px, 1fr) repeat(${tams.length}, 92px) 36px` }}>
            <span className="cf-festas-cab">Opção</span>{tams.map(t => <span key={t.cm} className="cf-festas-cab">+ no {t.cm} cm</span>)}<span />
            {(g.opcoes || []).map((o, oi) => (
              <div key={oi} style={{ display: 'contents' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, opacity: o.ativo === false ? 0.5 : 1 }}>
                  <input type="checkbox" checked={o.ativo !== false} onChange={e => setOp(gi, oi, 'ativo', e.target.checked ? undefined : false)} aria-label={`${o.nome || 'Opção'} disponível`} title="Disponível" />
                  <FotoMini url={o.imagem} onUrl={u => setOp(gi, oi, 'imagem', u)} userId={user?.id} show={show} rotulo={o.nome || 'opção'} />
                  <input className="pd-input" value={o.nome} onChange={e => setOp(gi, oi, 'nome', e.target.value)} placeholder="ex.: Ganache de pistache" aria-label="Nome da opção" />
                </span>
                {tams.map(t => (
                  <span key={t.cm} className="cf-campo-num"><i>R$</i><input inputMode="decimal" value={o.precos?.[t.cm] ?? ''} onChange={e => setPreco(gi, oi, t.cm, e.target.value)} aria-label={`${o.nome} no ${t.cm} cm`} /></span>
                ))}
                <button className="cf-x" aria-label="Tirar opção" onClick={() => setGrupo(gi, 'opcoes', g.opcoes.filter((_, m) => m !== oi))}>×</button>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="pd-btn vazado" onClick={() => setGrupo(gi, 'opcoes', [...(g.opcoes || []), { nome: '', precos: {} }])}>+ Opção</button>
            {tams.length > 1 && <button className="pd-btn vazado" onClick={() => sugerir(gi)}>Sugerir {tams.slice(1).map(t => t.cm).join(' e ')} cm pelo {base.cm} cm</button>}
            {f.grupos.length > 1 && <button className="pd-btn perigo" onClick={() => { if (window.confirm(`Tirar o grupo ${g.nome}?`)) set('grupos', f.grupos.filter((_, j) => j !== gi)) }}>Tirar grupo</button>}
          </div>
          <div className="cf-dim">Desmarque a caixinha pra esconder uma opção que acabou, sem apagar. "Sugerir" calcula pela área do aro (21 cm ≈ +36%, 23 cm ≈ +63% em relação ao 18).</div>
        </section>
      ))}
      <button className="pd-btn vazado" style={{ alignSelf: 'flex-start' }} onClick={() => set('grupos', [...f.grupos, { key: `grupo_${Date.now().toString(36)}`, nome: 'Novo grupo', obrigatorio: false, opcoes: [] }])}>+ Grupo (ex.: decoração)</button>

      {sujo && (
        <div className="cf-salvar sujo">
          <span>Alterações não salvas</span>
          <button className="pd-btn vazado" onClick={() => setF(JSON.parse(salvo))}>Desfazer</button>
          <button className="pd-btn verde" disabled={salvando} onClick={() => salvar()}>{salvando ? 'Salvando…' : 'Salvar'}</button>
        </div>
      )}
    </div>
  )
}
