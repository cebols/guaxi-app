import { supabase } from '../lib/supabase'
import { FLUXOS, etapasDoProduto } from '../lib/prontidao'

// Upsert helper with graceful fallback for optional new columns
// If a column doesn't exist (migration not run), strips only that column and retries.
async function upsert(table, row, id, optionalCols = []) {
  const exec = async (r) => {
    if (id) {
      const { error } = await supabase.from(table).update(r).eq('id', id)
      return { data: { id }, error }
    }
    return supabase.from(table).insert(r).select().single()
  }
  let currentRow = { ...row }
  let remaining = [...optionalCols]
  let { data, error } = await exec(currentRow)
  while (error && remaining.length > 0) {
    const failingCol = remaining.find(c => error.message?.includes(c))
    if (!failingCol) break
    remaining = remaining.filter(c => c !== failingCol)
    currentRow = Object.fromEntries(Object.entries(currentRow).filter(([k]) => k !== failingCol))
    const res = await exec(currentRow)
    error = res.error
    data = res.data
  }
  if (error) throw error
  return data
}

// ── Insumos ───────────────────────────────────────────────────

export async function getInsumos() {
  const { data, error } = await supabase.from('insumos').select('*').order('nome')
  if (error) throw error
  return data.map(r => ({
    id: r.id,
    nome: r.nome,
    marca: r.marca || '',
    categoria: r.categoria || '',
    unidade: r.unidade || 'g',
    pesoEmb: r.peso_emb || 0,
    custoEmb: r.custo_emb || 0,
    pesoUn: r.peso_un ?? null,
    custoUnit: r.custo_unit || 0,
    linkCompra: r.link_compra || '',
    estoqueAtual: r.estoque_atual,
    estoqueMin: r.estoque_min || 0,
    fornecedor: r.fornecedor || '',
    telefone: r.telefone || '',
    whatsapp: r.whatsapp || '',
    imagemUrl: r.imagem_url || null,
    parentInsumoId: r.parent_insumo_id || null,
    parentFator: r.parent_fator ?? null,
  }))
}

export async function saveInsumo(insumo) {
  const pesoEmb = parseFloat(insumo.pesoEmb) || 0
  const custoEmb = parseFloat(insumo.custoEmb) || 0
  const pesoUn = insumo.pesoUn !== '' && insumo.pesoUn != null ? parseFloat(insumo.pesoUn) : null
  const parentInsumoId = insumo.parentInsumoId || null
  const parentFator = insumo.parentFator != null && insumo.parentFator !== '' ? parseFloat(insumo.parentFator) : null

  let custoUnit = 0
  if (pesoEmb > 0 && custoEmb > 0) {
    if (insumo.unidade === 'un' && pesoUn > 0) {
      custoUnit = (custoEmb / pesoEmb) / pesoUn
    } else {
      custoUnit = custoEmb / pesoEmb
    }
  } else if (parentInsumoId) {
    // Derivado: herda custo_unit do pai
    const { data: parent } = await supabase.from('insumos').select('custo_unit').eq('id', parentInsumoId).single()
    custoUnit = parent?.custo_unit ?? 0
  }

  const row = {
    nome: insumo.nome,
    marca: insumo.marca || '',
    categoria: insumo.categoria || '',
    unidade: insumo.unidade || 'g',
    peso_emb: pesoEmb,
    custo_emb: custoEmb,
    peso_un: pesoUn,
    custo_unit: custoUnit,
    link_compra: insumo.linkCompra || '',
    estoque_atual: insumo.estoqueAtual !== '' ? parseFloat(insumo.estoqueAtual) : null,
    estoque_min: parseFloat(insumo.estoqueMin) || 0,
    fornecedor: insumo.fornecedor || '',
    telefone: insumo.telefone || '',
    whatsapp: insumo.whatsapp || '',
    imagem_url: insumo.imagemUrl ?? undefined,
    parent_insumo_id: parentInsumoId,
    parent_fator: parentFator,
  }
  const data = await upsert('insumos', row, insumo.id || null, ['link_compra', 'marca', 'imagem_url'])
  if (data?.id && custoUnit > 0) {
    snapshotInsumoCost(data.id, custoUnit).catch(() => {})
    // Propaga custo para derivados deste insumo
    supabase.from('insumos').update({ custo_unit: custoUnit }).eq('parent_insumo_id', data.id).then(() => {})
  }
  // Propagate name change to all receita_ingredientes that reference this insumo.
  if (insumo.id && insumo.nome) {
    supabase.from('receita_ingredientes').update({ insumo_nome: insumo.nome }).eq('insumo_id', insumo.id).then(() => {})
  }
  return data
}

function weekStart(d = new Date()) {
  const dt = new Date(d); dt.setHours(0, 0, 0, 0)
  dt.setDate(dt.getDate() - dt.getDay())
  return dt.toISOString().slice(0, 10)
}

export async function snapshotInsumoCost(insumoId, custoUnit) {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return
  await supabase.from('insumo_cost_history').upsert(
    { user_id: user.id, insumo_id: insumoId, week: weekStart(), custo_unit: custoUnit },
    { onConflict: 'user_id,insumo_id,week' }
  )
}

export async function getInsumoCostHistory(weeks = 12) {
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - weeks * 7)
  const { data, error } = await supabase
    .from('insumo_cost_history')
    .select('insumo_id, week, custo_unit')
    .gte('week', cutoff.toISOString().slice(0, 10))
    .order('week', { ascending: true })
  if (error) return {}
  const map = {}
  for (const r of (data || [])) {
    if (!map[r.insumo_id]) map[r.insumo_id] = []
    map[r.insumo_id].push({ week: r.week, custo: parseFloat(r.custo_unit) })
  }
  return map
}

export async function getInsumoFornecedores(insumoId) {
  const { data, error } = await supabase.from('insumo_fornecedores').select('*').eq('insumo_id', insumoId).order('id')
  if (error?.code === '42P01') return []
  if (error) throw error
  return (data || []).map(f => ({
    id: f.id,
    insumoId: f.insumo_id,
    marca: f.marca || '',
    fornecedor: f.fornecedor || '',
    pesoEmb: f.peso_emb || 0,
    custoEmb: f.custo_emb || 0,
    custoUnit: f.custo_unit || 0,
    linkCompra: f.link_compra || '',
    telefone: f.telefone || '',
  }))
}

export async function saveInsumoFornecedores(insumoId, fontes, mainCustoUnit = 0) {
  const { error: delErr } = await supabase.from('insumo_fornecedores').delete().eq('insumo_id', insumoId)
  if (delErr?.code !== '42P01' && delErr) throw delErr

  const valid = fontes.filter(f => f.marca || f.fornecedor || parseFloat(f.custoEmb) > 0)
  if (valid.length === 0) return

  const rows = valid.map(f => {
    const pesoEmb  = parseFloat(f.pesoEmb)  || 0
    const custoEmb = parseFloat(f.custoEmb) || 0
    const custoUnit = pesoEmb > 0 && custoEmb > 0 ? custoEmb / pesoEmb : 0
    return { insumo_id: insumoId, marca: f.marca || '', fornecedor: f.fornecedor || '', peso_emb: pesoEmb, custo_emb: custoEmb, custo_unit: custoUnit, link_compra: f.linkCompra || '', telefone: f.telefone || '' }
  })

  const { error: insErr } = await supabase.from('insumo_fornecedores').insert(rows)
  if (insErr?.code !== '42P01' && insErr) throw insErr

  // Update effective custo_unit to priority supplier (first in list)
  const priority = rows.find(r => r.custo_unit > 0)
  const effectiveCost = priority ? priority.custo_unit : (mainCustoUnit > 0 ? mainCustoUnit : null)
  if (effectiveCost != null) {
    await supabase.from('insumos').update({ custo_unit: effectiveCost }).eq('id', insumoId)
    snapshotInsumoCost(insumoId, effectiveCost).catch(() => {})
  }
}

export async function getAllInsumoFornecedores() {
  const { data, error } = await supabase.from('insumo_fornecedores').select('*').order('custo_unit')
  if (error?.code === '42P01') return []
  if (error) throw error
  return (data || []).map(f => ({
    id: f.id,
    insumoId: f.insumo_id,
    marca: f.marca || '',
    fornecedor: f.fornecedor || '',
    pesoEmb: f.peso_emb || 0,
    custoEmb: f.custo_emb || 0,
    custoUnit: f.custo_unit || 0,
    linkCompra: f.link_compra || '',
    telefone: f.telefone || '',
  }))
}

export async function deleteInsumo(id) {
  const { error } = await supabase.from('insumos').delete().eq('id', id)
  if (error) throw error
}

export async function deleteInsumos(ids) {
  const { error } = await supabase.from('insumos').delete().in('id', ids)
  if (error) throw error
}

export async function updateEstoqueInsumos(items) {
  await Promise.all(
    items.map(({ id, estoqueAtual }) =>
      supabase.from('insumos').update({ estoque_atual: estoqueAtual }).eq('id', id)
    )
  )
}

// ── Embalagens ────────────────────────────────────────────────

export async function getEmbalagens() {
  const { data, error } = await supabase.from('embalagens').select('*').order('nome')
  if (error) throw error
  return data.map(r => ({
    id: r.id,
    nome: r.nome,
    categoria: r.categoria || '',
    qtdCompra: r.qtd_compra || 0,
    custoCompra: r.custo_compra || 0,
    custoUnit: r.custo_unit || 0,
    linkCompra: r.link_compra || '',
    fornecedor: r.fornecedor || '',
    telefone: r.telefone || '',
    whatsapp: r.whatsapp || '',
    estoqueAtual: r.estoque_atual,
    estoqueMin: r.estoque_min || 0,
  }))
}

export async function saveEmbalagem(emb) {
  const qtdCompra = parseFloat(emb.qtdCompra) || 0
  const custoCompra = parseFloat(emb.custoCompra) || 0
  const custoUnit = qtdCompra > 0 ? custoCompra / qtdCompra : 0

  const row = {
    nome: emb.nome,
    categoria: emb.categoria || '',
    qtd_compra: qtdCompra,
    custo_compra: custoCompra,
    custo_unit: custoUnit,
    link_compra: emb.linkCompra || '',
    estoque_atual: emb.estoqueAtual !== '' ? parseFloat(emb.estoqueAtual) : null,
    estoque_min: parseFloat(emb.estoqueMin) || 0,
    fornecedor: emb.fornecedor || '',
    telefone: emb.telefone || '',
    whatsapp: emb.whatsapp || '',
  }
  const data = await upsert('embalagens', row, emb.id || null, ['link_compra'])
  return data
}

export async function getEmbalagemFornecedores(embId) {
  const { data, error } = await supabase.from('embalagem_fornecedores').select('*').eq('embalagem_id', embId).order('id')
  if (error?.code === '42P01') return []
  if (error) throw error
  return (data || []).map(f => ({
    id: f.id,
    embalagemId: f.embalagem_id,
    fornecedor: f.fornecedor || '',
    qtdCompra: f.qtd_compra || 0,
    custoCompra: f.custo_compra || 0,
    custoUnit: f.custo_unit || 0,
    linkCompra: f.link_compra || '',
    telefone: f.telefone || '',
  }))
}

export async function saveEmbalagemFornecedores(embId, fontes, mainCustoUnit = 0) {
  const { error: delErr } = await supabase.from('embalagem_fornecedores').delete().eq('embalagem_id', embId)
  if (delErr?.code !== '42P01' && delErr) throw delErr

  const valid = fontes.filter(f => f.fornecedor || parseFloat(f.custoCompra) > 0)
  if (valid.length === 0) return

  const rows = valid.map(f => {
    const qtdCompra  = parseFloat(f.qtdCompra)  || 0
    const custoCompra = parseFloat(f.custoCompra) || 0
    const custoUnit = qtdCompra > 0 ? custoCompra / qtdCompra : 0
    return { embalagem_id: embId, fornecedor: f.fornecedor || '', qtd_compra: qtdCompra, custo_compra: custoCompra, custo_unit: custoUnit, link_compra: f.linkCompra || '', telefone: f.telefone || '' }
  })

  const { error: insErr } = await supabase.from('embalagem_fornecedores').insert(rows)
  if (insErr?.code !== '42P01' && insErr) throw insErr

  const priority = rows.find(r => r.custo_unit > 0)
  const effectiveCost = priority ? priority.custo_unit : (mainCustoUnit > 0 ? mainCustoUnit : null)
  if (effectiveCost != null) {
    await supabase.from('embalagens').update({ custo_unit: effectiveCost }).eq('id', embId)
  }
}

export async function getAllEmbalagemFornecedores() {
  const { data, error } = await supabase.from('embalagem_fornecedores').select('*')
  if (error?.code === '42P01') return []
  if (error) throw error
  return (data || []).map(f => ({
    id: f.id,
    embalagemId: f.embalagem_id,
    fornecedor: f.fornecedor || '',
    qtdCompra: f.qtd_compra || 0,
    custoCompra: f.custo_compra || 0,
    custoUnit: f.custo_unit || 0,
    linkCompra: f.link_compra || '',
    telefone: f.telefone || '',
  }))
}

export async function deleteEmbalagem(id) {
  const { error } = await supabase.from('embalagens').delete().eq('id', id)
  if (error) throw error
}

export async function updateEstoqueEmbalagens(items) {
  await Promise.all(
    items.map(({ id, estoqueAtual }) =>
      supabase.from('embalagens').update({ estoque_atual: estoqueAtual }).eq('id', id)
    )
  )
}

export async function saveContagemSnapshot(tipo, itens) {
  try {
    const { data: { user } } = await supabase.auth.getUser()
    const { error } = await supabase.from('contagem_snapshots').insert({
      user_id: user.id,
      tipo,
      itens: itens.map(i => ({ id: i.id, nome: i.nome, quantidade: i.estoqueAtual ?? null, unidade: i.unidade || '' })),
    })
    if (error && (error.message?.includes('contagem_snapshots') || error.code === '42P01')) return
    if (error) throw error
  } catch (e) {
    if (e?.message?.includes('contagem_snapshots') || e?.code === '42P01') return
  }
}

export async function getContagemSnapshots() {
  try {
    const { data, error } = await supabase.from('contagem_snapshots')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(20)
    if (error) throw error
    return (data || []).map(r => ({
      id: r.id,
      createdAt: r.created_at,
      tipo: r.tipo,
      origem: r.origem || null,
      itens: r.itens || [],
    }))
  } catch (e) {
    return []
  }
}

export async function restoreContagemSnapshot(snapshotId) {
  const { data, error } = await supabase.from('contagem_snapshots')
    .select('tipo, itens')
    .eq('id', snapshotId)
    .single()
  if (error) throw error
  const { tipo, itens } = data
  const payload = (itens || []).filter(i => i.quantidade != null).map(i => ({ id: i.id, estoqueAtual: i.quantidade }))
  if (tipo === 'insumos') await updateEstoqueInsumos(payload)
  else if (tipo === 'embalagens') await updateEstoqueEmbalagens(payload)
  else if (tipo === 'receitas') await updateEstoqueReceitas(payload)
  else await updateEstoqueProdutos(payload)
}

export async function registrarCompras(compras) {
  const { error } = await supabase.from('compras').insert(compras)
  if (error) throw error
}

export async function getCompras() {
  const { data, error } = await supabase
    .from('compras').select('*').order('created_at', { ascending: false })
  if (error) {
    if (error.message?.includes('compras') || error.code === '42P01') return []
    throw error
  }
  return data.map(r => ({
    id: r.id,
    tipo: r.tipo,
    itemNome: r.item_nome,
    unidade: r.unidade || '',
    quantidade: r.quantidade,
    precoUnit: r.preco_unit,
    total: r.total,
    data: r.data,
    createdAt: r.created_at,
    origem: r.origem || 'app',
    fornecedor: r.fornecedor || '',
    obs: r.obs || '',
  }))
}

export async function deleteCompra(id) {
  const { error } = await supabase.from('compras').delete().eq('id', id)
  if (error) throw error
}

// ── Despesas (tela Caixa) ─────────────────────────────────────
export async function getDespesas() {
  const { data, error } = await supabase.from('despesas').select('*')
    .order('data', { ascending: false }).order('created_at', { ascending: false })
  if (error) {
    if (error.code === '42P01' || error.message?.includes('despesas')) return []
    throw error
  }
  return (data || []).map(r => ({
    id: r.id, data: r.data, valor: Number(r.valor) || 0, categoria: r.categoria || 'outros',
    descricao: r.descricao || '', fornecedor: r.fornecedor || '', pagoCom: r.pago_com || null,
    origem: r.origem || 'app', createdAt: r.created_at,
  }))
}

export async function salvarDespesa(d) {
  const row = {
    data: d.data, valor: Number(d.valor) || 0, categoria: d.categoria || 'outros',
    descricao: (d.descricao || '').trim(), fornecedor: (d.fornecedor || '').trim() || null, pago_com: d.pagoCom || null,
  }
  const q = d.id ? supabase.from('despesas').update(row).eq('id', d.id) : supabase.from('despesas').insert(row)
  const { error } = await q
  if (error) throw error
}

export async function apagarDespesa(id) {
  const { error } = await supabase.from('despesas').delete().eq('id', id)
  if (error) throw error
}

// ── Produtos ──────────────────────────────────────────────────

export async function getProdutos() {
  const { data, error } = await supabase
    .from('produtos')
    .select(`
      *,
      produto_receitas(*, receitas(nome, custo_unid, custo_total, unidade_gera, rendimento, peso_liquido, qtd_por_unidade)),
      produto_embalagens(*, embalagens(nome, custo_unit))
    `)
    .order('nome')

  if (error) {
    // Junction tables don't exist — fallback to composicao JSON column
    const { data: d2, error: e2 } = await supabase.from('produtos').select('*').order('nome')
    if (e2) throw e2
    return d2.map(r => ({
      id: r.id,
      nome: r.nome,
      tipo: r.tipo || 'produto',
      fragilidade: r.fragilidade || 'robusto',
      custoTotal: r.custo_total || 0,
      custoDireto: r.custo_direto ?? r.composicao?.custoDireto ?? null,
      fornecedor: r.fornecedor || r.composicao?.fornecedor || '',
      whatsapp:   r.whatsapp   || r.composicao?.whatsapp   || '',
      linkCompra: r.link_compra || r.composicao?.linkCompra || '',
      precoSugerido: r.preco_sugerido || 0,
      precoPraticado: r.preco_praticado,
      precoDireta: r.preco_direta ?? r.composicao?.precoDireta ?? null,
      preco99:     r.preco_99     ?? r.composicao?.preco99     ?? null,
      precoIfood:  r.preco_ifood  ?? r.composicao?.precoIfood  ?? null,
      estoqueAtual: r.estoque_atual ?? null,
      estoqueMin:   r.estoque_min  ?? 0,
      ativo:        r.ativo ?? true,
      fornada:      r.fornada ?? null,
      prontidao:    r.prontidao ?? null,
      midias:       Array.isArray(r.midias) ? r.midias : null,
      ordem:        r.ordem ?? null,
      margemAlvo:   r.margem_alvo ?? r.composicao?.margemAlvo ?? null,
      categoria:    r.categoria || '',
      imagemUrl:   r.imagem_url || null,
      receitas:    (r.composicao?.receitas    || []),
      embalagens:  (r.composicao?.embalagens  || []),
      componentes: (r.composicao?.componentes || []),
    }))
  }

  return data.map(r => ({
    id: r.id,
    nome: r.nome,
    tipo: r.tipo || 'produto',
    fragilidade: r.fragilidade || 'robusto',
    custoTotal: r.custo_total || 0,
    custoDireto: r.custo_direto ?? null,
    fornecedor: r.fornecedor || '',
    whatsapp:   r.whatsapp   || '',
    linkCompra: r.link_compra || '',
    precoSugerido: r.preco_sugerido || 0,
    precoPraticado: r.preco_praticado,
    precoDireta: r.preco_direta ?? null,
    preco99:     r.preco_99     ?? null,
    precoIfood:  r.preco_ifood  ?? null,
    descricao:    r.descricao   || '',
    secao:        r.secao       || '',
    estoqueAtual: r.estoque_atual ?? null,
    estoqueMin:   r.estoque_min  ?? 0,
    ativo:        r.ativo ?? true,
    fornada:      r.fornada ?? null,
    prontidao:    r.prontidao ?? null,
    midias:       Array.isArray(r.midias) ? r.midias : null,
    ordem:        r.ordem ?? null,
    margemAlvo:   r.margem_alvo ?? r.composicao?.margemAlvo ?? null,
    categoria:    r.categoria || '',
    imagemUrl:   r.imagem_url || null,
    componentes: (r.composicao?.componentes || []),
    receitas: (r.produto_receitas || []).map(pr => {
      const comp = (r.composicao?.receitas || []).find(c => c.receitaId === pr.receita_id)
      const unidade = comp?.unidade || pr.receitas?.unidade_gera || 'un'
      const rec = pr.receitas
      let custoUnid = rec?.custo_unid || 0
      if (unidade === 'g' && rec?.unidade_gera !== 'g') {
        if (rec?.qtd_por_unidade > 0) custoUnid = (rec.custo_unid || 0) / rec.qtd_por_unidade
        else {
          const totalG = rec?.peso_liquido || (rec?.unidade_gera === 'g' ? rec?.rendimento : 0)
          custoUnid = totalG > 0 ? (rec?.custo_total || 0) / totalG : (comp?.custoUnid || 0)
        }
      } else if (unidade === 'un' && rec?.unidade_gera !== 'un') {
        custoUnid = rec?.custo_total || 0
      }
      return {
        id: pr.id, receitaId: pr.receita_id, nome: rec?.nome || '',
        quantidade: pr.quantidade || 1, unidade, custoUnid,
        unidadeGera: rec?.unidade_gera || 'un',
      }
    }),
    embalagens: (r.produto_embalagens || []).map(pe => ({
      id: pe.id, embalagemId: pe.embalagem_id, nome: pe.embalagens?.nome || '',
      quantidade: pe.quantidade || 1, custoUnit: pe.embalagens?.custo_unit || 0,
    })),
  })).map(p => {
    if (p.tipo === 'produto') {
      const liveCusto =
        p.receitas.reduce((s, r) => s + (r.custoUnid || 0) * (r.quantidade || 1), 0) +
        p.embalagens.reduce((s, e) => s + (e.custoUnit || 0) * (e.quantidade || 1), 0)
      if (liveCusto > 0) return { ...p, custoTotal: liveCusto }
    }
    return p
  })
}

export async function saveProduto(prod, receitaItems = [], embalagemItems = []) {
  const custoTotal =
    receitaItems.reduce((s, r) => s + (parseFloat(r.custoUnid) || 0) * (parseFloat(r.quantidade) || 1), 0) +
    embalagemItems.reduce((s, e) => s + (parseFloat(e.custoUnit) || 0) * (parseFloat(e.quantidade) || 1), 0)

  const toNum = (v) => v !== '' && v != null ? parseFloat(v) : null

  const custoDireto   = toNum(prod.custoDireto)
  const custoCombo    = (prod.componentes || []).reduce((s, c) => s + (parseFloat(c.custoUnit) || 0) * (parseFloat(c.quantidade) || 1), 0)
  const efectivoCusto = prod.tipo === 'avulso' ? (custoDireto ?? 0)
                      : prod.tipo === 'combo'  ? custoCombo
                      : custoTotal

  const row = {
    nome:           prod.nome,
    tipo:           prod.tipo || 'produto',
    fragilidade:    prod.fragilidade || 'robusto',
    custo_total:    efectivoCusto,
    custo_direto:   custoDireto,
    fornecedor:     prod.fornecedor  || '',
    whatsapp:       prod.whatsapp    || '',
    link_compra:    prod.linkCompra  || '',
    preco_sugerido: parseFloat(prod.precoSugerido) || 0,
    preco_praticado: toNum(prod.precoDireta),
    preco_direta:   toNum(prod.precoDireta),
    preco_99:       toNum(prod.preco99),
    preco_ifood:    toNum(prod.precoIfood),
    // undefined = não mexe (produto acompanhado no Prontidão: o estoque é a soma das etapas)
    estoque_atual:  prod.estoqueAtual === undefined ? undefined : (prod.estoqueAtual !== '' && prod.estoqueAtual != null ? parseFloat(prod.estoqueAtual) : null),
    estoque_min:    parseFloat(prod.estoqueMin) || 0,
    margem_alvo:    prod.margemAlvo != null && prod.margemAlvo !== '' ? parseFloat(prod.margemAlvo) : null,
    imagem_url:     prod.imagemUrl ?? undefined,
    descricao:      prod.descricao ?? undefined,
    secao:          prod.secao     ?? undefined,
    categoria:      prod.categoria === undefined ? undefined : (String(prod.categoria || '').trim() || null),
    ativo:          prod.ativo === undefined ? undefined : !!prod.ativo,
    fornada:        prod.fornada === undefined ? undefined : (parseInt(prod.fornada) > 0 ? parseInt(prod.fornada) : null),
    midias:         Array.isArray(prod.midias) ? prod.midias : undefined,
  }

  const saved = await upsert('produtos', row, prod.id || null,
    ['preco_direta', 'preco_99', 'preco_ifood', 'custo_direto', 'tipo', 'fragilidade', 'fornecedor', 'whatsapp', 'link_compra', 'estoque_min', 'estoque_atual', 'margem_alvo', 'imagem_url', 'ativo', 'fornada', 'midias', 'categoria'])
  const prodId = prod.id || saved.id

  // Always save composicao JSON as backup (works even without junction tables)
  const composicao = {
    receitas: receitaItems.map(r => ({
      receitaId: r.receitaId, nome: r.nome,
      quantidade: parseFloat(r.quantidade) || 1,
      unidade: r.unidade || 'un',
      custoUnid: parseFloat(r.custoUnid) || 0,
    })),
    embalagens: embalagemItems.map(e => ({
      embalagemId: e.embalagemId, nome: e.nome,
      quantidade: parseFloat(e.quantidade) || 1,
      custoUnit: parseFloat(e.custoUnit) || 0,
    })),
    componentes: (prod.componentes || []).map(c => ({
      produtoId: c.produtoId, produtoNome: c.nome,
      quantidade: parseFloat(c.quantidade) || 1,
      custoUnit: parseFloat(c.custoUnit) || 0,
    })),
    precoDireta: toNum(prod.precoDireta),
    preco99:     toNum(prod.preco99),
    precoIfood:  toNum(prod.precoIfood),
    custoDireto: toNum(prod.custoDireto),
    margemAlvo:  prod.margemAlvo != null && prod.margemAlvo !== '' ? parseFloat(prod.margemAlvo) : null,
    fornecedor:  prod.fornecedor  || '',
    whatsapp:    prod.whatsapp    || '',
    linkCompra:  prod.linkCompra  || '',
  }
  try {
    await supabase.from('produtos').update({ composicao, custo_total: efectivoCusto }).eq('id', prodId)
  } catch (_) { /* composicao column may not exist yet — harmless */ }

  // Junction tables — skip gracefully if migration3.sql not yet run
  try {
    if (prod.id) {
      await supabase.from('produto_receitas').delete().eq('produto_id', prod.id)
      await supabase.from('produto_embalagens').delete().eq('produto_id', prod.id)
    }
    if (receitaItems.length > 0) {
      const { error } = await supabase.from('produto_receitas').insert(
        receitaItems.map(r => ({ produto_id: prodId, receita_id: r.receitaId, quantidade: parseFloat(r.quantidade) || 1 }))
      )
      if (error) throw error
    }
    if (embalagemItems.length > 0) {
      const { error } = await supabase.from('produto_embalagens').insert(
        embalagemItems.map(e => ({ produto_id: prodId, embalagem_id: e.embalagemId, quantidade: parseFloat(e.quantidade) || 1 }))
      )
      if (error) throw error
    }
  } catch (e) {
    if (!e.message?.includes('produto_receitas') && !e.message?.includes('produto_embalagens')) throw e
  }
}

export async function updateEstoqueProdutos(items) {
  await Promise.all(
    items.map(({ id, estoqueAtual }) =>
      supabase.from('produtos').update({ estoque_atual: estoqueAtual }).eq('id', id)
    )
  )
}

export async function updateProdutosAtivo(items) {
  await Promise.all(
    items.map(({ id, ativo }) =>
      supabase.from('produtos').update({ ativo: !!ativo }).eq('id', id).then(({ error }) => { if (error) throw error })
    )
  )
}

export async function updateEstoqueMinProdutos(items) {
  await Promise.all(
    items.map(({ id, estoqueMin }) =>
      supabase.from('produtos').update({ estoque_min: parseFloat(estoqueMin) || 0 }).eq('id', id)
    )
  )
}

export async function updateEstoqueReceitas(items) {
  await Promise.all(
    items.map(({ id, estoqueAtual }) =>
      supabase.from('receitas').update({ estoque_atual: estoqueAtual }).eq('id', id)
    )
  )
}

export async function updateEstoqueMinReceitas(items) {
  await Promise.all(
    items.map(({ id, estoqueMin }) =>
      supabase.from('receitas').update({ estoque_min: parseFloat(estoqueMin) || 0 }).eq('id', id)
    )
  )
}

// Organização do cardápio: seção + posição dentro dela (só os que mudaram)
export async function salvarOrganizacaoCardapio(items) {
  if (!items.length) return
  const res = await Promise.all(items.map(({ id, secao, ordem }) =>
    supabase.from('produtos').update({ secao: secao || '', ordem }).eq('id', id)))
  const err = res.find(r => r.error)?.error
  if (!err) return
  // coluna "ordem" ainda não existe no banco: salva só a seção
  if (/ordem/.test(err.message || '')) {
    await bulkUpdateSecoes(items)
    throw new Error('Seções salvas, mas a ordem dos produtos precisa do SQL novo (coluna "ordem").')
  }
  throw err
}

// Pronto pra vender agora (mesma conta do cardápio online): { [produtoId]: { d, c } }
export async function getDisponibilidade(userId) {
  const { data, error } = await supabase.rpc('produtos_disponiveis', { p_user_id: userId })
  if (error || !Array.isArray(data)) return null
  return Object.fromEntries(data.map(x => [Number(x.produto_id), { d: Number(x.disponivel) || 0, c: Number(x.a_caminho) || 0 }]))
}

export async function bulkUpdateSecoes(items) {
  await Promise.all(
    items.map(({ id, secao }) =>
      supabase.from('produtos').update({ secao: secao || '' }).eq('id', id)
    )
  )
}

export async function updateEstoqueMinInsumos(items) {
  await Promise.all(
    items.map(({ id, estoqueMin }) =>
      supabase.from('insumos').update({ estoque_min: parseFloat(estoqueMin) || 0 }).eq('id', id)
    )
  )
}

export async function updateEstoqueMinEmbalagens(items) {
  await Promise.all(
    items.map(({ id, estoqueMin }) =>
      supabase.from('embalagens').update({ estoque_min: parseFloat(estoqueMin) || 0 }).eq('id', id)
    )
  )
}

export async function adjustEstoqueProduto(id, delta) {
  return movimentarEstoqueProduto(id, delta, delta < 0 ? 'venda' : 'entrada')
}

// origem: 'entrada' (1ª etapa) | 'venda' (sai do engatilho) | 'estorno' (sai da 1ª)
//         | 'devolucao' (volta pro engatilho, já pronto) | { etapa } (entra numa etapa escolhida)
export async function movimentarEstoqueProduto(id, delta, origem) {
  if (await movimentarComFluxo(id, delta, origem)) return
  const { data } = await supabase.from('produtos').select('estoque_atual').eq('id', id).single()
  const atual = data?.estoque_atual ?? 0
  await supabase.from('produtos').update({ estoque_atual: Math.max(0, atual + delta) }).eq('id', id)
}

// ── Prontidão: lotes por etapa ───────────────────────────────────────────────
// Cada lote = (produto, etapa, qtd, entrou_em). estoque_atual do produto é
// mantido como a soma dos lotes, pra contagem/sugestões/mínimos seguirem valendo.

export async function getProntidaoLotes() {
  const { data, error } = await supabase.from('prontidao_lotes')
    .select('id, produto_id, etapa, qtd, entrou_em').order('entrou_em')
  if (error) throw error
  return (data || []).map(l => ({ ...l, qtd: Number(l.qtd) || 0 }))
}

async function inserirLote(produtoId, etapa, qtd, entrouEm = new Date().toISOString()) {
  const { data, error } = await supabase.from('prontidao_lotes')
    .insert({ produto_id: produtoId, etapa, qtd, entrou_em: entrouEm }).select('id').single()
  if (error) throw error
  return data.id
}

// Tira `n` unidades das etapas, na ordem dada (mais antigo primeiro, por padrão)
async function consumirLotes(produtoId, etapas, n, { maisNovoPrimeiro = false } = {}) {
  let resta = n
  const consumidos = []
  for (const etapa of etapas) {
    if (resta <= 0) break
    const { data, error } = await supabase.from('prontidao_lotes').select('id, qtd, entrou_em')
      .eq('produto_id', produtoId).eq('etapa', etapa).order('entrou_em', { ascending: !maisNovoPrimeiro })
    if (error) throw error
    for (const l of (data || [])) {
      if (resta <= 0) break
      const q = Number(l.qtd) || 0
      const usa = Math.min(q, resta)
      const { error: e } = usa >= q
        ? await supabase.from('prontidao_lotes').delete().eq('id', l.id)
        : await supabase.from('prontidao_lotes').update({ qtd: q - usa }).eq('id', l.id)
      if (e) throw e
      consumidos.push({ etapa, entrou_em: l.entrou_em, qtd: usa })
      resta -= usa
    }
  }
  return { consumidos, faltou: resta }
}

async function syncEstoqueProdutoFluxo(produtoId) {
  const { data, error } = await supabase.from('prontidao_lotes').select('qtd').eq('produto_id', produtoId)
  if (error) throw error
  const total = (data || []).reduce((s, l) => s + (Number(l.qtd) || 0), 0)
  const { error: e } = await supabase.from('produtos').update({ estoque_atual: total }).eq('id', produtoId)
  if (e) throw e
  return total
}

// Entradas/saídas vindas de produção, vendas e pedidos. Retorna false se o produto
// não é acompanhado (ou a tabela ainda não existe) — aí segue o estoque simples.
async function movimentarComFluxo(id, delta, origem) {
  if (!delta) return false
  const { data: p, error } = await supabase.from('produtos').select('prontidao').eq('id', id).single()
  const f = !error && p?.prontidao?.fluxo
  if (!f || !FLUXOS[f]) return false
  // etapas reais do produto (inclui "Sem embalagem" quando ligada)
  const etapas = etapasDoProduto({ id, prontidao: p.prontidao })
  const keys = etapas.map(e => e.key)
  try {
    if (delta > 0) {
      // devolução volta pronta pro engatilho; etapa escolhida (montagem) entra já pronta
      const alvo = origem?.etapa && keys.includes(origem.etapa) ? origem.etapa
        : origem === 'devolucao' ? keys[keys.length - 1] : keys[0]
      const tempoH = etapas.find(e => e.key === alvo)?.tempoH || 0
      const jaPronto = alvo !== keys[0] && tempoH > 0
      await inserirLote(id, alvo, delta, new Date(Date.now() - (jaPronto ? tempoH * 3600e3 : 0)).toISOString())
    }
    else await consumirLotes(id,
      origem?.etapa && keys.includes(origem.etapa) ? [origem.etapa, ...keys.filter(k => k !== origem.etapa)]
        : origem === 'venda' ? [...keys].reverse() : keys, -delta,
      { maisNovoPrimeiro: origem !== 'venda' })
    await syncEstoqueProdutoFluxo(id)
    return true
  } catch { return false }
}

export async function moverProntidao(produtoId, de, para, n) {
  const { consumidos } = await consumirLotes(produtoId, [de], n)
  const movido = consumidos.reduce((s, c) => s + c.qtd, 0)
  if (!(movido > 0)) throw new Error('Não tem nada nessa etapa pra mover')
  const criadoId = await inserirLote(produtoId, para, movido)
  return { produtoId, de, para, n: movido, consumidos, criadoId }
}

// Embalar: tira da etapa "Sem embalagem" pros destinos escolhidos e baixa as
// embalagens do produto (ex: 1 saco autocolante por unidade) do estoque.
// destinos: [{ etapa, qtd }]
export async function embalarProduto(prod, destinos) {
  const movs = []
  for (const d of destinos) if (d.qtd > 0) movs.push(await moverProntidao(prod.id, 'embalar', d.etapa, d.qtd))
  const n = movs.reduce((s, m) => s + m.n, 0)
  const embalagens = []
  for (const e of (prod.embalagens || [])) {
    const q = (Number(e.quantidade) || 1) * n
    if (e.embalagemId && q > 0 && await ajustarEstoqueEmbalagem(e.embalagemId, -q)) embalagens.push({ id: e.embalagemId, q })
  }
  return { movs, embalagens, n }
}

export async function desfazerEmbalar(info) {
  for (const m of [...info.movs].reverse()) await desfazerMovimento(m)
  for (const e of info.embalagens) await ajustarEstoqueEmbalagem(e.id, e.q)
}

// Só mexe se a embalagem tem estoque controlado (estoque_atual não nulo)
async function ajustarEstoqueEmbalagem(id, delta) {
  const { data } = await supabase.from('embalagens').select('estoque_atual').eq('id', id).single()
  if (data?.estoque_atual == null) return false
  const { error } = await supabase.from('embalagens').update({ estoque_atual: Math.max(0, Number(data.estoque_atual) + delta) }).eq('id', id)
  return !error
}

export async function desfazerMovimento(mov) {
  await consumirLotes(mov.produtoId, [mov.para], mov.n, { maisNovoPrimeiro: true })
  for (const c of mov.consumidos) await inserirLote(mov.produtoId, c.etapa, c.qtd, c.entrou_em)
}

// Contagem dentro do board: define o total físico de uma etapa
// Contagem de uma etapa. Se aumentou e `anteriores` foi passado (etapas de trás,
// da mais próxima pra mais distante), o que entrou SAIU de lá: tira das etapas
// anteriores (mais antigos primeiro) e entra nesta agora, como um movimento.
// Da etapa "Sem embalagem", embalar também baixa as embalagens do produto.
// O que faltar (ou sem `anteriores`) conta como unidades novas, já prontas.
export async function corrigirEtapaProntidao(produtoId, etapa, novoTotal, tempoH = 0, anteriores = [], prod = null) {
  const { data, error } = await supabase.from('prontidao_lotes').select('qtd').eq('produto_id', produtoId).eq('etapa', etapa)
  if (error) throw error
  const atual = (data || []).reduce((s, l) => s + (Number(l.qtd) || 0), 0)
  let diff = novoTotal - atual
  const movidos = []
  for (const de of (diff > 0 ? anteriores : [])) {
    if (diff <= 0) break
    let n = 0
    if (de === 'embalar' && prod) n = (await embalarProduto(prod, [{ etapa, qtd: diff }]).catch(() => ({ n: 0 }))).n
    else n = (await moverProntidao(produtoId, de, etapa, diff).catch(() => ({ n: 0 }))).n
    if (n > 0) { movidos.push({ de, n }); diff -= n }
  }
  // O que você contou fisicamente e não veio de trás já está lá: entra como pronto
  if (diff > 0) await inserirLote(produtoId, etapa, diff, new Date(Date.now() - (tempoH || 0) * 3600e3).toISOString())
  else if (diff < 0) await consumirLotes(produtoId, [etapa], -diff)
  await syncEstoqueProdutoFluxo(produtoId)
  return { movidos, novos: Math.max(0, diff) }
}

// "Já degelou / já está pronto": o que ainda estava finalizando nessa etapa
// (descongelando, reassando) passa a contar como pronto agora. Devolve o
// necessário pra desfazer.
export async function marcarEtapaPronta(produtoId, etapa, tempoH) {
  const limite = new Date(Date.now() - (Number(tempoH) || 0) * 3600e3).toISOString()
  const { data, error } = await supabase.from('prontidao_lotes').select('id, entrou_em')
    .eq('produto_id', produtoId).eq('etapa', etapa).gt('entrou_em', limite)
  if (error) throw error
  for (const l of (data || [])) {
    const { error: e2 } = await supabase.from('prontidao_lotes').update({ entrou_em: limite }).eq('id', l.id)
    if (e2) throw e2
  }
  return { lotes: data || [] }
}
export async function desfazerEtapaPronta(info) {
  for (const l of (info?.lotes || [])) await supabase.from('prontidao_lotes').update({ entrou_em: l.entrou_em }).eq('id', l.id)
}

export async function baixaProntidao(produtoId, etapa, n) {
  await consumirLotes(produtoId, [etapa], n)
  return syncEstoqueProdutoFluxo(produtoId)
}

export async function descartarVencidosProntidao(produtoId, etapa, validadeH, prod = null) {
  const limite = new Date(Date.now() - validadeH * 3600e3).toISOString()
  const { data: venc } = await supabase.from('prontidao_lotes').select('qtd')
    .eq('produto_id', produtoId).eq('etapa', etapa).lt('entrou_em', limite)
  const { error } = await supabase.from('prontidao_lotes').delete()
    .eq('produto_id', produtoId).eq('etapa', etapa).lt('entrou_em', limite)
  if (error) throw error
  const n = (venc || []).reduce((s, l) => s + (Number(l.qtd) || 0), 0)
  if (prod && n > 0) await registrarPerda({ prod, qtd: n, motivo: 'vencido', momento: 'depois', etapa }).catch(() => {})
  return syncEstoqueProdutoFluxo(produtoId)
}

// ── Perdas ───────────────────────────────────────────────────────────────────
export const MOTIVOS_PERDA = {
  desmoldar: { nome: 'Desmoldar / montar', producao: true },
  quebrou:   { nome: 'Quebrou / rachou', producao: true },
  queimou:   { nome: 'Queimou / passou do ponto', producao: true },
  caiu:      { nome: 'Caiu', producao: false },
  vencido:   { nome: 'Venceu', producao: false },
  consumo:   { nome: 'Comi / degustação', producao: false },
  outro:     { nome: 'Outro', producao: false },
}

// Custo de 1 unidade perdida: sem a embalagem se ainda não tinha sido embalado
export function custoUnitPerda(prod, semEmbalagem = false) {
  const total = Number(prod?.custoTotal) || 0
  if (!semEmbalagem) return total
  const emb = (prod?.embalagens || []).reduce((s, e) => s + (Number(e.quantidade) || 1) * (Number(e.custoUnit) || 0), 0)
  return Math.max(0, total - emb)
}

export async function registrarPerda({ prod, qtd, motivo = 'outro', momento = 'depois', etapa = null, producaoItemId = null, obs = null }) {
  const n = Number(qtd) || 0
  if (n <= 0) return null
  const semEmb = momento === 'producao' || etapa === 'embalar'
  const { data, error } = await supabase.from('perdas').insert({
    produto_id: prod.id, produto_nome: prod.nome, qtd: n, custo_unit: Math.round(custoUnitPerda(prod, semEmb) * 100) / 100,
    motivo, momento, etapa, producao_item_id: producaoItemId, obs: obs || null,
  }).select('id').single()
  if (error) throw error
  return data.id
}

export async function getPerdas(desdeISO = null) {
  let q = supabase.from('perdas').select('*').order('created_at', { ascending: false }).limit(2000)
  if (desdeISO) q = q.gte('created_at', desdeISO)
  const { data, error } = await q
  if (error) { if (/perdas/.test(error.message || '')) return []; throw error }
  return (data || []).map(r => ({ ...r, qtd: Number(r.qtd) || 0, custo_unit: Number(r.custo_unit) || 0 }))
}

export async function apagarPerda(id) {
  const { error } = await supabase.from('perdas').delete().eq('id', id)
  if (error) throw error
}

// Perda do que já estava pronto: tira da etapa (mais antigos primeiro) e anota. Devolve o desfazer.
export async function perdaProntidao(prod, etapa, n, motivo, obs = null) {
  const { consumidos } = await consumirLotes(prod.id, [etapa], n)
  const tirou = consumidos.reduce((s, c) => s + c.qtd, 0)
  const perdaId = tirou > 0 ? await registrarPerda({ prod, qtd: tirou, motivo, momento: MOTIVOS_PERDA[motivo]?.producao ? 'producao' : 'depois', etapa, obs }) : null
  await syncEstoqueProdutoFluxo(prod.id)
  return { produtoId: prod.id, consumidos, perdaId, n: tirou }
}
export async function desfazerPerdaProntidao(info) {
  for (const c of info.consumidos) await inserirLote(info.produtoId, c.etapa, c.qtd, c.entrou_em)
  if (info.perdaId) await apagarPerda(info.perdaId)
  await syncEstoqueProdutoFluxo(info.produtoId)
}

// Perda na produção (montagem): uma linha por item da produção; corrigir troca a anterior
export async function salvarPerdaProducao(prod, itemId, qtd, motivo) {
  const { error } = await supabase.from('perdas').delete().eq('producao_item_id', itemId).eq('momento', 'producao')
  if (error && !/perdas/.test(error.message || '')) throw error
  if (Number(qtd) > 0) await registrarPerda({ prod, qtd, motivo, momento: 'producao', producaoItemId: itemId })
}
export async function getPerdaProducao(itemId) {
  const { data } = await supabase.from('perdas').select('qtd, motivo').eq('producao_item_id', itemId).eq('momento', 'producao').maybeSingle()
  return data ? { qtd: Number(data.qtd) || 0, motivo: data.motivo } : null
}

// Define o fluxo do produto. Lotes de etapas que não existem mais vão pra 1ª etapa;
// na primeira configuração, o estoque atual entra inteiro na 1ª etapa.
export async function setProdutoProntidao(prod, cfg) {
  const { error } = await supabase.from('produtos').update({ prontidao: cfg }).eq('id', prod.id)
  if (error) throw error
  const f = cfg?.fluxo && FLUXOS[cfg.fluxo]
  if (!f) return
  const keys = etapasDoProduto({ ...prod, prontidao: cfg }).map(e => e.key)
  const { data: ls, error: e2 } = await supabase.from('prontidao_lotes').select('id, etapa').eq('produto_id', prod.id)
  if (e2) throw e2
  const orfaos = (ls || []).filter(l => !keys.includes(l.etapa)).map(l => l.id)
  if (orfaos.length) {
    const { error: e3 } = await supabase.from('prontidao_lotes').update({ etapa: keys[0] }).in('id', orfaos)
    if (e3) throw e3
  }
  if (!(ls || []).length && prod.estoqueAtual > 0) {
    await inserirLote(prod.id, keys[0], prod.estoqueAtual)
    await syncEstoqueProdutoFluxo(prod.id)
  }
}

export async function deleteProduto(id) {
  // .select() devolve a linha realmente apagada — RLS bloqueia sem erro
  const { data, error } = await supabase.from('produtos').delete().eq('id', id).select('id')
  if (error) throw error
  if (!(data || []).length) throw new Error('Não foi possível apagar o produto (sem permissão no banco).')
}

// ── Clientes ──────────────────────────────────────────────────

export async function getClientes() {
  const { data, error } = await supabase.from('clientes').select('*').order('nome')
  if (error && error.message?.includes('does not exist')) return []
  if (error) throw error
  return data.map(r => ({ id: r.id, nome: r.nome, telefone: r.telefone || '', obs: r.obs || '' }))
}

export async function saveCliente(cliente) {
  const { error } = await supabase.from('clientes').insert({ nome: cliente.nome, telefone: cliente.telefone || '', obs: cliente.obs || '' })
  if (error && !error.message?.includes('does not exist')) throw error
}

// ── Encomendas ────────────────────────────────────────────────

export async function getEncomendas() {
  const { data, error } = await supabase
    .from('encomendas')
    .select('*, encomenda_itens(*), envios(id, status, share_link, periodo, data_entrega)')
    .order('data_entrega', { ascending: true })
  if (error) throw error
  return data.map(r => ({
    id: r.id,
    dataEntrega: r.data_entrega,
    createdAt: r.created_at ? r.created_at.slice(0, 10) : null,
    cliente: r.cliente,
    contato: r.contato || '',
    canal: r.canal || 'WhatsApp',
    endereco: r.endereco || '',
    embalagem: r.embalagem || '',
    valor: r.valor || 0,
    sinal: r.sinal || 0,
    saldo: r.valor - (r.sinal || 0),
    pgto: r.pgto || 'Aguardando',
    dataPago: r.data_pago || null,
    status: r.status || 'Pendente',
    obs: r.obs || '',
    tipoEntrega: r.tipo_entrega || 'Retirada',
    frete: r.frete || 0,
    estoqueBaixado: r.estoque_baixado ?? false,
    periodo: r.periodo || null,
    entregaLat: r.entrega_lat ?? null,
    entregaVeiculo: r.entrega_veiculo || null,
    entregaLng: r.entrega_lng ?? null,
    rastreioAuto: r.rastreio_auto ?? true,
    rastreioEnviadoEm: r.rastreio_enviado_em || null,
    aguardaPixAte: r.aguarda_pix_ate || null,
    formaPgto: r.forma_pgto || 'pix',           // cartao = paga na retirada (maquininha)   // pedido do cardápio esperando o Pix (cancela sozinho depois)
    pixPagoEm: r.pix_pago_em || null,
    pixMpId: r.pix_mp_id || null,                // pago no Pix automático (dá pra devolver parte)
    devolvido: Number(r.devolvido) || 0,
    devolucoes: Array.isArray(r.devolucoes) ? r.devolucoes : [],
    desconto: Number(r.desconto) || 0, descontoTipo: r.desconto_tipo || null, cupomCodigo: r.cupom_codigo || null,
    envio: r.envios ? { id: r.envios.id, status: r.envios.status, shareLink: r.envios.share_link || null, periodo: r.envios.periodo || null } : null,
    createdAtTs: r.created_at || null,
    entregueEm: r.entregue_em || null,
    pagoCom: r.pago_com || (r.pix_pago_em ? 'pix' : null),   // pix | dinheiro | debito | credito
    itens: (r.encomenda_itens || []).map(i => ({
      id: i.id,
      produto: i.produto,
      produtoId: i.produto_id ?? null,
      quantidade: i.quantidade,
      precoUnit: i.preco_unit,
    })),
  }))
}

export async function savePedido(pedido, itens) {
  // próximo número = maior PED-nnn + 1 (pelo mais recente repetia número)
  const { data: ids } = await supabase.from('encomendas').select('id')
  const nextNum = 1 + Math.max(0, ...(ids || []).map(r => parseInt((r.id.match(/^PED-(\d+)$/) || [])[1] || '0', 10)))
  const id = `PED-${String(nextNum).padStart(3, '0')}`

  const frete = parseFloat(pedido.frete) || 0
  const itensTotal = itens.reduce(
    (s, it) => s + (parseFloat(it.precoUnit) || 0) * (parseFloat(it.quantidade) || 1), 0
  )
  const total = itensTotal + (pedido.tipoEntrega === 'Entrega' ? frete : 0)

  const row = {
    id,
    data_entrega: pedido.dataEntrega,
    cliente: pedido.cliente,
    contato: pedido.contato || '',
    canal: pedido.canal || 'WhatsApp',
    endereco: pedido.endereco || '',
    embalagem: pedido.embalagem || '',
    valor: total,
    sinal: parseFloat(pedido.sinal) || 0,
    pgto: pedido.pgto || 'Aguardando',
    ...(pedido.pgto === 'Pago' && pedido.pagoCom ? { pago_com: pedido.pagoCom } : {}),
    status: pedido.status || 'Pendente',
    obs: pedido.obs || '',
    tipo_entrega: pedido.tipoEntrega || 'Retirada',
    frete,
    ...(pedido.periodo ? { periodo: pedido.periodo } : {}),
    // coordenadas do CEP (frete calculado no pedido manual): o despacho da Lalamove precisa delas
    ...(pedido.tipoEntrega === 'Entrega' && pedido.lat != null && pedido.lng != null
      ? { entrega_lat: pedido.lat, entrega_lng: pedido.lng, entrega_frag: pedido.frag || 'robusto' } : {}),
    ...(pedido.tipoEntrega === 'Entrega' && pedido.veiculo ? { entrega_veiculo: pedido.veiculo } : {}),
  }

  // Graceful fallback if migration15 not yet run
  const tryInsert = async (r) => supabase.from('encomendas').insert(r)
  let { error } = await tryInsert(row)
  if (error?.message?.includes('periodo')) {
    const { periodo: _p, ...semPeriodo } = row
    ;({ error } = await tryInsert(semPeriodo))
  }
  if (error?.message?.includes('tipo_entrega') || error?.message?.includes('frete')) {
    const { tipo_entrega: _t, frete: _f, periodo: _p2, ...rowFallback } = row
    const res = await tryInsert(rowFallback)
    error = res.error
  }
  if (error) throw error

  if (itens.length > 0) {
    const { error: ie } = await supabase.from('encomenda_itens').insert(
      itens.map(it => ({
        encomenda_id: id,
        produto: it.produto,
        quantidade: parseFloat(it.quantidade) || 1,
        preco_unit: parseFloat(it.precoUnit) || 0,
        ...(it.produtoId ? { produto_id: it.produtoId } : {}),
      }))
    )
    if (ie) throw ie
  }
  return id
}

export async function updateEncomendaItens(id, itens, removidos = []) {
  // Tira os itens removidos (com as linhas ↳ de combo que vierem junto)
  if (removidos.length) {
    const { error } = await supabase.from('encomenda_itens').delete().eq('encomenda_id', id).in('id', removidos)
    if (error) throw error
  }
  // Atualiza preço/qtd de cada item existente (por id); item novo (sem id) entra no pedido
  for (const it of itens) {
    if (!it.id) {
      const { error } = await supabase.from('encomenda_itens').insert({
        encomenda_id: id, produto: it.produto, produto_id: it.produtoId || null,
        quantidade: parseFloat(it.quantidade) || 1, preco_unit: parseFloat(it.precoUnit) || 0,
      })
      if (error) throw error
      continue
    }
    const { error } = await supabase.from('encomenda_itens').update({
      quantidade: parseFloat(it.quantidade) || 1,
      preco_unit: parseFloat(it.precoUnit) || 0,
    }).eq('id', it.id)
    if (error) throw error
  }
}

// ── Pedidos × estoque ─────────────────────────────────────────────────────────
// Pedido direto (manual, link, WhatsApp) RESERVA enquanto está aberto e BAIXA o
// estoque quando vira Entregue. Se sair de Entregue (ou for cancelado depois),
// devolve pro engatilho. Roda sempre que o app abre telas de pedido/estoque —
// assim pega também os pedidos entregues pelo Lalamove (webhook no servidor).

const normNome = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

function produtoDoItem(it, produtos) {
  if (it.produto_id || it.produtoId) return Number(it.produto_id || it.produtoId)
  const n = normNome(it.produto)
  return (produtos || []).find(p => normNome(p.nome) === n)?.id ?? null
}

let _reconciliando = null
export function reconciliarBaixasPedidos() {
  if (!_reconciliando) _reconciliando = _reconciliar().finally(() => { _reconciliando = null })
  return _reconciliando
}
async function _reconciliar() {
  const { data, error } = await supabase.from('encomendas')
    .select('id, status, estoque_baixado, encomenda_itens(produto, produto_id, quantidade)')
    .or('and(status.eq.Entregue,estoque_baixado.eq.false),and(status.neq.Entregue,estoque_baixado.eq.true)')
  if (error || !data?.length) return 0   // coluna ainda não criada, ou nada a fazer
  const { data: prods } = await supabase.from('produtos').select('id, nome')
  let n = 0
  for (const enc of data) {
    const entregue = enc.status === 'Entregue'
    // trava: só quem conseguir virar a flag aplica o movimento (evita baixa em dobro)
    const { data: claim } = await supabase.from('encomendas').update({ estoque_baixado: entregue })
      .eq('id', enc.id).eq('estoque_baixado', !entregue).select('id')
    if (!claim?.length) continue
    for (const it of (enc.encomenda_itens || [])) {
      const pid = produtoDoItem(it, prods)
      const q = Number(it.quantidade) || 0
      if (pid && q) await movimentarEstoqueProduto(pid, entregue ? -q : q, entregue ? 'venda' : 'devolucao').catch(() => {})
    }
    n++
  }
  return n
}

// Unidades prometidas a pedidos abertos que saem nos próximos `dias` (ou sem data).
// dias=1 → hoje e amanhã (reserva no Prontidão); o planejamento olha mais longe.
export function reservasPorProduto(encomendas, produtos, dias = 1) {
  const limite = new Date(); limite.setHours(0, 0, 0, 0); limite.setDate(limite.getDate() + dias)
  const out = {}
  for (const e of (encomendas || [])) {
    if (e.status === 'Entregue' || e.status === 'Cancelado') continue
    if (e.dataEntrega && new Date(e.dataEntrega + 'T00:00:00') > limite) continue
    for (const it of (e.itens || [])) {
      const pid = produtoDoItem(it, produtos)
      if (pid) out[pid] = (out[pid] || 0) + (Number(it.quantidade) || 0)
    }
  }
  return out
}

export async function deletePedido(id) {
  const { data: { user } } = await supabase.auth.getUser()
  const { error } = await supabase.rpc('delete_pedido', { p_id: id, p_user_id: user.id })
  if (error) throw error
}

// Atualiza campos soltos do pedido (período, rastreio, endereço…) — nomes já no formato do banco
// Como o pedido foi pago (pix | dinheiro | debito | credito); null = a receber
export async function marcarPagoCom(id, pagoCom) {
  const { error } = await supabase.from('encomendas').update({ pago_com: pagoCom || null }).eq('id', id)
  if (error) throw error
}

export async function atualizarPedido(id, campos) {
  const { error } = await supabase.from('encomendas').update(campos).eq('id', id)
  if (error) throw error
}

export async function updateStatusEncomenda(id, status, pgto, tipoEntrega, frete, valor, dataEntrega, endereco) {
  const update = { status, pgto }
  if (pgto === 'Pago') update.data_pago = new Date().toISOString().split('T')[0]
  if (tipoEntrega !== undefined) update.tipo_entrega = tipoEntrega
  if (frete !== undefined) update.frete = parseFloat(frete) || 0
  if (valor !== undefined) update.valor = valor
  if (dataEntrega !== undefined) update.data_entrega = dataEntrega || null
  if (endereco !== undefined) update.endereco = endereco || ''
  const { error } = await supabase.from('encomendas').update(update).eq('id', id)
  if (error) {
    if (error.message?.includes('tipo_entrega') || error.message?.includes('frete') || error.message?.includes('data_pago')) {
      const { tipo_entrega: _t, frete: _f, data_pago: _dp, ...reduced } = update
      const { error: e2 } = await supabase.from('encomendas').update(reduced).eq('id', id)
      if (e2) throw e2
    } else {
      throw error
    }
  }
  // Entregue → baixa do estoque; saiu de Entregue → devolve
  await reconciliarBaixasPedidos().catch(() => {})
}

// ── Receitas ──────────────────────────────────────────────────

const TIPO_ORDER = ['Massa', 'Recheio', 'Cobertura', 'Creme', 'Pasta / Pralinê', 'Calda', 'Bolo', 'Torta', 'Outro']

export async function getReceitas() {
  const [recRes, ingRes] = await Promise.all([
    supabase.from('receitas').select('*').order('nome'),
    supabase.from('receita_ingredientes').select('*'),
  ])
  if (recRes.error) throw recRes.error
  if (ingRes.error) throw ingRes.error

  const ingsByReceita = {}
  for (const i of (ingRes.data || [])) {
    if (!ingsByReceita[i.receita_id]) ingsByReceita[i.receita_id] = []
    ingsByReceita[i.receita_id].push(i)
  }

  return (recRes.data || [])
    .map(r => ({
      id: r.id,
      nome: r.nome,
      nomeReceita: r.nome,
      tipo: r.tipo || 'Outro',
      rendimento: r.rendimento || 0,
      unidadeGera: r.unidade_gera || 'un',
      custoTotal: r.custo_total || 0,
      custoUnid: r.custo_unid || 0,
      porcoes: r.porcoes || null,
      pesoLiquido: r.peso_liquido || null,
      fatorPerda: r.fator_perda ?? null,
      estoqueAtual: r.estoque_atual,
      estoqueMin: r.estoque_min || 0,
      instrucoes: r.instrucoes || '',
      tempoForno: r.tempo_forno ?? null,
      tempForno: r.temp_forno ?? null,
      temposForno: Array.isArray(r.tempos_forno) ? r.tempos_forno : null,
      qtdPorUnidade: r.qtd_por_unidade ?? null,
      tempoResfriamento: r.tempo_resfriamento ?? null,
      tipoResfriamento: r.tipo_resfriamento ?? null,
      temFerver: r.tem_ferver || false,
      imagemUrl: r.imagem_url || null,
      proporcaoBase: r.proporcao_base ?? null,
      ingredientes: (ingsByReceita[r.id] || []).map(i => ({
        id: i.id,
        insumoId: i.insumo_id || null,
        subReceitaId: i.sub_receita_id || null,
        nome: i.insumo_nome,
        quantidade: i.quantidade || 0,
        unidade: i.unidade || 'g',
      })),
    }))
    .sort((a, b) => {
      const ia = TIPO_ORDER.indexOf(a.tipo) >= 0 ? TIPO_ORDER.indexOf(a.tipo) : 99
      const ib = TIPO_ORDER.indexOf(b.tipo) >= 0 ? TIPO_ORDER.indexOf(b.tipo) : 99
      return ia !== ib ? ia - ib : a.nome.localeCompare(b.nome, 'pt-BR')
    })
}

export async function saveReceita(receita, ingredientes) {
  const row = {
    nome: receita.nome,
    tipo: receita.tipo || 'Outro',
    rendimento: parseFloat(receita.rendimento) || 0,
    unidade_gera: receita.unidadeGera || 'un',
    peso_liquido: receita.pesoLiquido ? parseFloat(receita.pesoLiquido) : null,
    fator_perda: receita.fatorPerda != null && receita.fatorPerda !== '' ? parseFloat(receita.fatorPerda) : null,
    instrucoes: receita.instrucoes || null,
    tempo_forno: receita.tempoForno != null && receita.tempoForno !== '' ? parseInt(receita.tempoForno) : null,
    temp_forno: receita.tempForno != null && receita.tempForno !== '' ? parseInt(receita.tempForno) : null,
    tempos_forno: Array.isArray(receita.temposForno) && receita.temposForno.length > 0 ? receita.temposForno : null,
    qtd_por_unidade: receita.qtdPorUnidade != null && receita.qtdPorUnidade !== '' ? parseFloat(receita.qtdPorUnidade) : null,
    tempo_resfriamento: receita.tempoResfriamento != null && receita.tempoResfriamento !== '' ? parseInt(receita.tempoResfriamento) : null,
    tipo_resfriamento: receita.tipoResfriamento || null,
    custo_total: parseFloat(receita.custoTotal) || 0,
    custo_unid: parseFloat(receita.custoUnid) || 0,
    porcoes: receita.porcoes ? parseInt(receita.porcoes) : null,
    imagem_url: receita.imagemUrl ?? undefined,
  }

  const buildIngRow = (receitaId, i) => ({
    receita_id: receitaId,
    ...(i.insumoId     ? { insumo_id:      i.insumoId }     : {}),
    ...(i.subReceitaId ? { sub_receita_id: i.subReceitaId } : {}),
    insumo_nome: i.nome,
    quantidade: parseFloat(i.quantidade) || 0,
    unidade: i.unidade || 'g',
  })

  const insertIngs = async (receitaId) => {
    if (!ingredientes.length) return
    const { error } = await supabase.from('receita_ingredientes').insert(
      ingredientes.map(i => buildIngRow(receitaId, i))
    )
    if (error) {
      if (error.message?.includes('insumo_id') || error.message?.includes('sub_receita_id')) {
        const { error: e2 } = await supabase.from('receita_ingredientes').insert(
          ingredientes.map(i => ({
            receita_id: receitaId,
            insumo_nome: i.nome,
            quantidade: parseFloat(i.quantidade) || 0,
            unidade: i.unidade || 'g',
          }))
        )
        if (e2) throw e2
      } else {
        throw error
      }
    }
  }

  const OPTIONAL = ['unidade_gera', 'peso_liquido', 'fator_perda', 'instrucoes', 'tempo_forno', 'temp_forno', 'tempos_forno', 'qtd_por_unidade', 'tempo_resfriamento', 'tipo_resfriamento', 'imagem_url']

  if (receita.id) {
    await upsert('receitas', row, receita.id, OPTIONAL)
    await supabase.from('receita_ingredientes').delete().eq('receita_id', receita.id)
    await insertIngs(receita.id)
    return receita.id
  } else {
    const data = await upsert('receitas', row, null, OPTIONAL)
    await insertIngs(data.id)
    return data.id
  }
}

export async function updateReceitaThermal(id, { ferver, assar, resfriar, congelar }) {
  const patch = { tem_ferver: !!ferver }
  if (assar) patch.tempo_forno = patch.tempo_forno || 1
  else patch.tempo_forno = null
  if (congelar) patch.tipo_resfriamento = 'congelador'
  else if (resfriar) patch.tipo_resfriamento = 'geladeira'
  else patch.tipo_resfriamento = null
  const { error } = await supabase.from('receitas').update(patch).eq('id', id)
  if (error) throw error
}

// ── Vendas ────────────────────────────────────────────────────

export async function getVendas() {
  try {
    const { data, error } = await supabase
      .from('vendas')
      .select('*')
      .order('data', { ascending: false })
    if (error) throw error
    return data.map(r => ({
      id: r.id,
      data: r.data,
      produtoNome: r.produto_nome,
      produtoId: r.produto_id,
      quantidade: r.quantidade,
      precoUnit: r.preco_unit,
      plataforma: r.plataforma || 'Direta',
      custoUnit: r.custo_unit || 0,
    }))
  } catch (e) {
    if (e.message?.includes('vendas')) return []
    throw e
  }
}

export async function saveVenda(venda) {
  const quantidade = parseFloat(venda.quantidade) || 1
  const { data, error } = await supabase.from('vendas').insert({
    data: venda.data,
    produto_nome: venda.produtoNome,
    produto_id: venda.produtoId || null,
    quantidade,
    preco_unit: parseFloat(venda.precoUnit) || 0,
    plataforma: venda.plataforma || 'Direta',
    custo_unit: parseFloat(venda.custoUnit) || 0,
  }).select().single()
  if (error) throw error
  // Deduct from product stock
  if (venda.produtoId) {
    try { await adjustEstoqueProduto(venda.produtoId, -quantidade) } catch (_) {}
  }
  return data.id
}

export async function deleteVenda(id) {
  const { error } = await supabase.from('vendas').delete().eq('id', id)
  if (error) throw error
}

// ── Produções ─────────────────────────────────────────────────

// ─── Mise en place v2 ─────────────────────────────────────────
// Calcula doses por receita a partir de um lote (produtos+receitas)
// e retorna { dosesPerReceita, perItemContrib }.
// Converte quantidade de uma receita (em sua unidade de referência g/un) para doses (bateladas).
// Espelha a semântica de custo de recCustoForUnit em Produtos.jsx:
//  - "un" de receita feita em g  = 1 batelada inteira
//  - "g"  de receita feita em un = fração do peso total
export function recDosesFromRef(rec, quantidade, unidade) {
  if (!rec) return 0
  const qty = quantidade || 0
  const ug = rec.unidadeGera || 'un'
  const u = unidade || ug
  if (u === 'un' && ug !== 'un') return qty           // cada un = 1 batelada
  if (u === 'g' && ug === 'un') {
    const totalG = rec.pesoLiquido || (rec.rendimento * (rec.qtdPorUnidade || 0))
    return totalG > 0 ? qty / totalG : 0
  }
  return rec.rendimento ? qty / rec.rendimento : 0     // mesma base (un&un ou g&g)
}

// Quantas unidades do produto saem de uma produção (a "fornada").
// Campo `fornada` do produto tem prioridade; sem ele, deriva da receita:
// Usa a receita que define unidades (unidadeGera 'un', ex: brownie rende 25 un);
// sem ela, a receita que rende mais unidades do produto (ex: mousse 1000 g ÷ 150 g = 6).
export function lotePadraoProduto(prod, receitas) {
  if (prod?.fornada > 0) return prod.fornada  // definido no produto: manda
  let melhorUn = 0, melhorOutro = 0
  for (const rr of (prod?.receitas || [])) {
    const rec = (receitas || []).find(r => Number(r.id) === Number(rr.receitaId))
    const dosesPorUn = recDosesFromRef(rec, rr.quantidade || 1, rr.unidade)
    if (!(dosesPorUn > 0)) continue
    const un = Math.floor(1 / dosesPorUn + 1e-6)
    if (rec.unidadeGera === 'un') melhorUn = Math.max(melhorUn, un)
    else melhorOutro = Math.max(melhorOutro, un)
  }
  return Math.max(1, melhorUn || melhorOutro || 1)
}

// ── Planejamento com estoque de preparos ─────────────────────────────────────
// Desconta o que já existe pronto (receitas.estoque_atual, na unidadeGera) antes
// de mandar produzir. Processa a cadeia de cima pra baixo: se a gianduia vem do
// estoque, a pasta que iria dentro dela também não é pedida.
// Receita adicionada explicitamente ao lote é produzida integralmente (não desconta
// estoque dela mesma) — mas os preparos dentro dela descontam.

function ordemTopologica(raizes, byId) {
  const visit = new Set(), ordem = []
  const dfs = (id, depth) => {
    if (visit.has(id) || depth > 8) return
    visit.add(id)
    for (const ing of (byId.get(id)?.ingredientes || [])) if (ing.subReceitaId) dfs(Number(ing.subReceitaId), depth + 1)
    ordem.push(id)
  }
  for (const r of raizes) dfs(r, 0)
  return ordem.reverse() // pais antes dos filhos
}

// Expande insumos de `rec` com `doses`, escalando cada sub-receita pela fração que
// de fato será produzida (fracoes[s]). Sub-receitas que são topo do item ficam de
// fora — os insumos delas entram pela entrada própria.
function expandNet(receitas, rec, doses, fracoes = {}, topo = new Set(), depth = 0) {
  if (depth > 5) return {}
  const debitos = {}
  for (const ing of (rec.ingredientes || [])) {
    if (ing.insumoId) {
      debitos[ing.insumoId] = (debitos[ing.insumoId] || 0) + ing.quantidade * doses
    } else if (ing.subReceitaId) {
      const sid = Number(ing.subReceitaId)
      if (topo.has(sid)) continue
      const subRec = (receitas || []).find(r => r.id === sid)
      if (!subRec) continue
      const f = fracoes[sid] ?? 1
      if (!(f > 0)) continue
      const subBatches = (ing.quantidade * doses) / (subRec.rendimento || 1) * f
      const subDeb = expandNet(receitas, subRec, subBatches, fracoes, topo, depth + 1)
      for (const [id, q] of Object.entries(subDeb)) debitos[id] = (debitos[id] || 0) + q
    }
  }
  return debitos
}

// Doses de sub-receitas (não-topo) geradas por `rec` com `doses`
function subDosesNet(receitas, rec, doses, fracoes = {}, topo = new Set(), depth = 0, acc = {}) {
  if (depth > 5) return acc
  for (const ing of (rec.ingredientes || [])) {
    if (!ing.subReceitaId) continue
    const sid = Number(ing.subReceitaId)
    if (topo.has(sid)) continue
    const subRec = (receitas || []).find(r => r.id === sid)
    if (!subRec) continue
    const f = fracoes[sid] ?? 1
    const subBatches = (ing.quantidade * doses) / (subRec.rendimento || 1) * f
    if (!(subBatches > 0)) continue
    acc[sid] = (acc[sid] || 0) + subBatches
    subDosesNet(receitas, subRec, subBatches, fracoes, topo, depth + 1, acc)
  }
  return acc
}

// Planeja um item do lote. `estoque` ({recId: qtd}) é consumido (mutado).
export function planejarItem(item, receitas, produtos, estoque = {}) {
  const byId = new Map((receitas || []).map(r => [Number(r.id), r]))
  const bruto = {}  // recId -> qtd demandada que pode vir do estoque
  const fixo  = {}  // recId -> doses a produzir de qualquer jeito
  const topo  = new Set()

  if (item.tipo === 'produto') {
    const prod = (produtos || []).find(p => p.id === item.refId)
    for (const recRef of (prod?.receitas || [])) {
      const rid = Number(recRef.receitaId)
      const rec = byId.get(rid)
      if (!rec) continue
      const d = recDosesFromRef(rec, (recRef.quantidade || 1) * (item.qtd || 0), recRef.unidade)
      if (!(d > 0)) continue
      topo.add(rid)
      if (rec.rendimento > 0) bruto[rid] = (bruto[rid] || 0) + d * rec.rendimento
      else fixo[rid] = (fixo[rid] || 0) + d
    }
  } else {
    const rid = Number(item.refId)
    const rec = byId.get(rid)
    if (rec) {
      let d
      if (item.modo === 'peso_liquido' && rec.fatorPerda != null && rec.rendimento) d = (item.valorAlvo || 0) / (1 - rec.fatorPerda / 100) / rec.rendimento
      else if (item.modo === 'unidades' && rec.rendimento) d = (item.valorAlvo || 0) / rec.rendimento
      else d = item.qtd || 0
      if (d > 0) { topo.add(rid); fixo[rid] = (fixo[rid] || 0) + d }
    }
  }

  const produzir = {}, usoEstoque = {}, fracoes = {}
  for (const rid of ordemTopologica([...topo], byId)) {
    const rec = byId.get(rid)
    if (!rec) continue
    const rend = rec.rendimento || 0
    const qtdBruta = bruto[rid] || 0
    const usado = Math.min(Math.max(0, estoque[rid] || 0), qtdBruta)
    if (usado > 0) { estoque[rid] = (estoque[rid] || 0) - usado; usoEstoque[rid] = usado }
    const dosesBrutas = (rend > 0 ? qtdBruta / rend : 0) + (fixo[rid] || 0)
    const dosesNet    = (rend > 0 ? (qtdBruta - usado) / rend : 0) + (fixo[rid] || 0)
    fracoes[rid] = dosesBrutas > 0 ? dosesNet / dosesBrutas : 1
    if (dosesNet > 1e-9) produzir[rid] = dosesNet
    for (const ing of (rec.ingredientes || [])) {
      if (!ing.subReceitaId || !(dosesNet > 0)) continue
      const sid = Number(ing.subReceitaId)
      bruto[sid] = (bruto[sid] || 0) + ing.quantidade * dosesNet
    }
  }

  const dosesContrib = {}, debitosPorReceita = {}, subDoses = {}, debitos = {}
  for (const [ridStr, d] of Object.entries(produzir)) {
    const rid = Number(ridStr)
    if (topo.has(rid)) {
      dosesContrib[rid] = d
      const deb = expandNet(receitas, byId.get(rid), d, fracoes, topo)
      debitosPorReceita[rid] = deb
      for (const [id, q] of Object.entries(deb)) debitos[id] = (debitos[id] || 0) + q
    } else {
      subDoses[rid] = d
    }
  }
  return { dosesContrib, debitosPorReceita, debitos, subDoses, usoEstoque, fracoes, topo: [...topo] }
}

// Planeja o lote inteiro compartilhando o mesmo estoque (itens consomem em ordem)
export function planejarLote(lote, receitas, produtos, estoqueInicial = {}) {
  const estoque = { ...estoqueInicial }
  const porItem = (lote || []).map(item => planejarItem(item, receitas, produtos, estoque))
  const soma = (key) => porItem.reduce((acc, p) => {
    for (const [k, v] of Object.entries(p[key])) acc[k] = (acc[k] || 0) + v
    return acc
  }, {})
  return { porItem, dosesTopo: soma('dosesContrib'), subDoses: soma('subDoses'), usoEstoque: soma('usoEstoque'), debitos: soma('debitos') }
}

// Insumos usados (direta ou indiretamente, via preparos) pelos produtos do cardápio.
// Inclui o insumo "pai" de co-produtos (ovo → clara/gema), que é o que se compra.
export function insumosDoCardapio(produtos, receitas, insumos = []) {
  const n = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
  const byId = new Map((receitas || []).map(r => [Number(r.id), r]))
  const ids = new Set(), nomes = new Set(), visit = new Set()
  const walk = (rid, depth = 0) => {
    if (visit.has(rid) || depth > 8) return
    visit.add(rid)
    for (const ing of (byId.get(rid)?.ingredientes || [])) {
      if (ing.subReceitaId) walk(Number(ing.subReceitaId), depth + 1)
      else if (ing.insumoId) ids.add(Number(ing.insumoId))
      else if (ing.nome) nomes.add(n(ing.nome))
    }
  }
  for (const p of (produtos || [])) {
    if (p.tipo === 'combo' || p.ativo === false) continue
    for (const rr of (p.receitas || [])) if (rr.receitaId) walk(Number(rr.receitaId))
  }
  for (const ins of (insumos || [])) if (nomes.has(n(ins.nome))) ids.add(Number(ins.id))
  for (const ins of (insumos || [])) if (ids.has(Number(ins.id)) && ins.parentInsumoId) ids.add(Number(ins.parentInsumoId))
  return ids
}

export async function getEstoqueReceitas() {
  const { data } = await supabase.from('receitas').select('id, estoque_atual')
  return Object.fromEntries((data || []).filter(r => r.estoque_atual > 0).map(r => [Number(r.id), r.estoque_atual]))
}

// Expande ingredientes de uma receita recursivamente (inclui subreceitas)
function expandIngredients(receitas, rec, doses, depth = 0) {
  if (depth > 5) return {}
  const debitos = {}
  for (const ing of (rec.ingredientes || [])) {
    if (ing.insumoId) {
      debitos[ing.insumoId] = (debitos[ing.insumoId] || 0) + ing.quantidade * doses
    } else if (ing.subReceitaId) {
      const subRec = (receitas || []).find(r => r.id === ing.subReceitaId)
      if (!subRec) continue
      const subBatches = (ing.quantidade * doses) / (subRec.rendimento || 1)
      const subDeb = expandIngredients(receitas, subRec, subBatches, depth + 1)
      for (const [id, q] of Object.entries(subDeb)) {
        debitos[id] = (debitos[id] || 0) + q
      }
    }
  }
  return debitos
}

// Calcula débito total de insumos a partir de doses por receita
export function computeDebitos(dosesPerReceita, receitas) {
  const debitos = {}
  for (const [recIdStr, doses] of Object.entries(dosesPerReceita)) {
    const rec = (receitas || []).find(r => r.id === Number(recIdStr))
    if (!rec) continue
    const recDeb = expandIngredients(receitas, rec, doses)
    for (const [id, q] of Object.entries(recDeb)) {
      debitos[id] = (debitos[id] || 0) + q
    }
  }
  return debitos
}

function rendimentoLiquidoCalc(rec, doses) {
  const fp = rec?.fatorPerda || 0
  return doses * (rec?.rendimento || 0) * (1 - fp / 100)
}

async function aplicarDebitosInsumos(debitos, sinal = -1) {
  const ids = Object.keys(debitos).map(Number)
  if (!ids.length) return
  const { data } = await supabase.from('insumos').select('id, estoque_atual').in('id', ids)
  await Promise.all((data || []).map(ins => {
    const cur = ins.estoque_atual
    if (cur == null) return null  // sem controle de estoque
    const novo = sinal < 0
      ? Math.max(0, cur - (debitos[ins.id] || 0))
      : cur + (debitos[ins.id] || 0)
    return supabase.from('insumos').update({ estoque_atual: novo }).eq('id', ins.id)
  }))
}

async function ajustarEstoqueProduto(id, delta) {
  // Produção concluída entra na 1ª etapa; estorno (produção apagada) sai dela
  if (await movimentarComFluxo(id, delta, delta < 0 ? 'estorno' : 'entrada')) return
  const { data } = await supabase.from('produtos').select('estoque_atual').eq('id', id).single()
  const cur = data?.estoque_atual
  const base = cur == null ? 0 : cur
  await supabase.from('produtos').update({ estoque_atual: Math.max(0, base + delta) }).eq('id', id)
}

async function ajustarEstoqueReceita(id, delta) {
  const { data } = await supabase.from('receitas').select('estoque_atual').eq('id', id).single()
  const cur = data?.estoque_atual
  const base = cur == null ? 0 : cur
  await supabase.from('receitas').update({ estoque_atual: Math.max(0, base + delta) }).eq('id', id)
}

function montarItensProducao(producaoId, lote, receitas, plano) {
  return lote.map((item, idx) => {
    const p = plano.porItem[idx]
    let credito
    if (item.tipo === 'produto') {
      credito = { tipo: 'produto', id: item.refId, qtd: item.qtd }
    } else {
      const rec = receitas.find(r => r.id === item.refId)
      const qtdCredit = (item.modo === 'peso_liquido' || item.modo === 'unidades')
        ? (item.valorAlvo || 0)
        : rendimentoLiquidoCalc(rec, item.qtd || 0)
      credito = { tipo: 'receita', id: item.refId, qtd: qtdCredit }
    }

    const hasReceitas = Object.keys(p.dosesContrib).length > 0
    // Produto com receitas entra no estoque quando é MONTADO (não ao marcar a última receita)
    // (inclusive quando todos os preparos vêm do estoque: ainda precisa montar)
    const naMontagem = item.tipo === 'produto' && ((p.topo || []).length > 0 || Object.keys(p.usoEstoque || {}).length > 0)
    const snapshot = {
      debitos: p.debitos,
      credito,
      dosesContrib: p.dosesContrib,
      debitosPorReceita: p.debitosPorReceita,
      subDoses: p.subDoses,
      usoEstoque: p.usoEstoque,   // preparos tirados do estoque (já debitados na criação)
      fracoes: p.fracoes,
      topo: p.topo,
      creditoNaMontagem: naMontagem,
      creditoAplicadoNaCriacao: item.tipo === 'produto' ? !naMontagem : !hasReceitas,
    }

    if (item.tipo === 'produto') {
      return { producao_id: producaoId, tipo: 'produto', produto_id: item.refId, produto_nome: item.nome, quantidade: item.qtd, snapshot }
    }
    const rec = receitas.find(r => r.id === item.refId)
    const rendTotal = (item.modo === 'peso_liquido' || item.modo === 'unidades')
      ? item.valorAlvo
      : (item.qtd || 0) * (rec?.rendimento || 0)
    return {
      producao_id: producaoId, tipo: 'receita', receita_id: item.refId, receita_nome: item.nome,
      quantidade: item.qtd, modo: item.modo || 'doses', valor_alvo: item.valorAlvo ?? null,
      rendimento_total: rendTotal, unidade_gera: rec?.unidadeGera || 'un', snapshot,
    }
  })
}

async function aplicarUsoEstoque(usoEstoque, sinal) {
  for (const [rid, q] of Object.entries(usoEstoque || {})) {
    if (q > 0) await ajustarEstoqueReceita(Number(rid), sinal * q)
  }
}

async function persistirItens(producaoId, lote, receitas, produtos, usarEstoque) {
  const estoque = usarEstoque ? await getEstoqueReceitas() : {}
  const plano = planejarLote(lote, receitas, produtos, estoque)
  const rows = montarItensProducao(producaoId, lote, receitas, plano)
  const { error } = await supabase.from('producao_itens').insert(rows)
  if (error) throw error

  // Preparos usados do estoque saem na hora (reservados pra esta produção)
  await aplicarUsoEstoque(plano.usoEstoque, -1)

  // Produto sem receita (avulso): entra no estoque na hora. Os demais, na montagem.
  for (let idx = 0; idx < lote.length; idx++) {
    const item = lote[idx]
    if (item.tipo === 'produto' && !(plano.porItem[idx].topo || []).length) {
      await ajustarEstoqueProduto(item.refId, item.qtd || 0)
    }
  }
}

export async function saveProducao(lote, receitas, produtos, { usarEstoque = true } = {}) {
  try {
    const { data: prod, error } = await supabase.from('producoes').insert({ created_at: new Date().toISOString() }).select().single()
    if (error) throw error
    await persistirItens(prod.id, lote, receitas, produtos, usarEstoque)
    return prod.id
  } catch (e) {
    if (e?.code === '42P01' || e?.message?.includes('producoes')) return null
    throw e
  }
}

export async function addProducaoItens(producaoId, lote, receitas, produtos, { usarEstoque = true } = {}) {
  await persistirItens(producaoId, lote, receitas, produtos, usarEstoque)
}

export async function updateProducaoItemQtd(itemId, quantidade, valorAlvo) {
  const upd = { quantidade }
  if (valorAlvo !== undefined) upd.valor_alvo = valorAlvo
  const { error } = await supabase.from('producao_itens').update(upd).eq('id', itemId)
  if (error) throw error
}

// Ajusta o total de doses de uma receita dentro de uma produção (editado no modo cozinha).
// Recalcula débitos de insumos dinamicamente; se a receita já estiver checkada, aplica o delta no estoque.
// Salvamentos de doses em andamento — a tela da produção espera por eles antes de
// recarregar (voltar pelo botão do celular desmonta o modo cozinha sem aguardar).
let _dosesPendentes = Promise.resolve()
export function aguardarDosesPendentes() { return _dosesPendentes }
export function registrarDosesPendentes(p) {
  _dosesPendentes = Promise.all([_dosesPendentes, Promise.resolve(p).catch(() => {})]).then(() => {})
}

// `receitas` opcional: quem já tem a lista carregada evita um fetch pesado
export function setProducaoRecipeDoses(prodId, recId, newTotalDoses, receitas = null) {
  const p = _setProducaoRecipeDoses(prodId, recId, newTotalDoses, receitas)
  registrarDosesPendentes(p)
  return p
}

async function salvarSnapshots(updates) {
  const res = await Promise.all(updates.map(u =>
    supabase.from('producao_itens').update({ snapshot: u.snapshot }).eq('id', u.id)))
  const falha = res.find(r => r.error)
  if (falha) throw falha.error
}

// Preparação (sub-receita): escala a fração produzida dela em cada item e
// recalcula débitos/preparos a partir das receitas principais.
async function setSubDoses(prod, receitas, recIdStr, newTotalDoses) {
  const rid = Number(recIdStr)
  const items = (prod.producao_itens || []).filter(i => i.snapshot?.fracoes && i.snapshot?.subDoses?.[recIdStr] > 0)
  const atual = items.reduce((s, i) => s + i.snapshot.subDoses[recIdStr], 0)
  if (!(atual > 0)) throw new Error('Essa preparação vem de uma produção antiga e não pode ser ajustada aqui. Ajuste a receita principal.')
  if (Math.abs(atual - newTotalDoses) < 1e-6) return
  const scale = newTotalDoses / atual
  const checkSet = new Set((prod.checks || []).map(String))
  const recOf = id => receitas.find(r => r.id === Number(id))

  const deltaInsumos = {}, updates = []
  for (const item of items) {
    const snap = item.snapshot
    const fracoes = { ...snap.fracoes, [rid]: (snap.fracoes[rid] ?? 1) * scale }
    const topo = new Set((snap.topo || Object.keys(snap.dosesContrib)).map(Number))
    const debitosPorReceita = {}, subDoses = {}, debitos = {}
    for (const [r, d] of Object.entries(snap.dosesContrib || {})) {
      const rec = recOf(r)
      if (!rec) { debitosPorReceita[r] = (snap.debitosPorReceita || {})[r] || {}; continue }
      const deb = expandNet(receitas, rec, d, fracoes, topo)
      debitosPorReceita[r] = deb
      subDosesNet(receitas, rec, d, fracoes, topo, 0, subDoses)
      if (checkSet.has(String(r))) {
        const old = (snap.debitosPorReceita || {})[r] || {}
        for (const k of new Set([...Object.keys(old), ...Object.keys(deb)])) deltaInsumos[k] = (deltaInsumos[k] || 0) + ((deb[k] || 0) - (old[k] || 0))
      }
    }
    for (const debs of Object.values(debitosPorReceita)) for (const [k, q] of Object.entries(debs)) debitos[k] = (debitos[k] || 0) + q
    updates.push({ id: item.id, snapshot: { ...snap, fracoes, debitosPorReceita, debitos, subDoses } })
  }
  if (Object.keys(deltaInsumos).length) await aplicarDebitosInsumos(deltaInsumos, -1)
  await salvarSnapshots(updates)
}

async function _setProducaoRecipeDoses(prodId, recId, newTotalDoses, receitasCarregadas) {
  if (!prodId || !recId || !(newTotalDoses > 0)) return
  const recIdStr = String(recId)
  const [{ data: prod }, receitas] = await Promise.all([
    supabase.from('producoes').select('checks, producao_itens(id, snapshot)').eq('id', prodId).single(),
    receitasCarregadas?.length ? receitasCarregadas : getReceitas(),
  ])
  if (!prod) throw new Error('Produção não encontrada')
  const rec = receitas.find(r => r.id === Number(recId))
  if (!rec) throw new Error('Receita não encontrada')

  const checkSet = new Set((prod.checks || []).map(String))
  const items = (prod.producao_itens || []).filter(i => i.snapshot?.dosesContrib?.[recIdStr] != null)
  const currentTotal = items.reduce((s, i) => s + (i.snapshot.dosesContrib[recIdStr] || 0), 0)
  if (currentTotal <= 0) return setSubDoses(prod, receitas, recIdStr, newTotalDoses) // preparação
  if (Math.abs(currentTotal - newTotalDoses) < 1e-6) return
  const scale = newTotalDoses / currentTotal

  const deltaInsumos = {}
  const updates = []
  for (const item of items) {
    const snap = item.snapshot
    const oldDoses = snap.dosesContrib[recIdStr] || 0
    const newDoses = oldDoses * scale
    const oldDeb = (snap.debitosPorReceita || {})[recIdStr] || {}
    const novoFmt = !!snap.fracoes
    const topoSet = new Set((snap.topo || Object.keys(snap.dosesContrib)).map(Number))
    const newDeb = novoFmt
      ? expandNet(receitas, rec, newDoses, snap.fracoes, topoSet)
      : expandIngredients(receitas, rec, newDoses)
    // Preparos internos acompanham a nova quantidade
    let newSubDoses = snap.subDoses
    if (novoFmt) {
      newSubDoses = { ...(snap.subDoses || {}) }
      const antes = subDosesNet(receitas, rec, oldDoses, snap.fracoes, topoSet)
      const depois = subDosesNet(receitas, rec, newDoses, snap.fracoes, topoSet)
      for (const sid of new Set([...Object.keys(antes), ...Object.keys(depois)])) {
        const v = (newSubDoses[sid] || 0) - (antes[sid] || 0) + (depois[sid] || 0)
        if (v > 1e-9) newSubDoses[sid] = v; else delete newSubDoses[sid]
      }
    }

    if (checkSet.has(recIdStr)) {
      const ids = new Set([...Object.keys(oldDeb), ...Object.keys(newDeb)])
      for (const insId of ids) deltaInsumos[insId] = (deltaInsumos[insId] || 0) + ((newDeb[insId] || 0) - (oldDeb[insId] || 0))
    }

    const newDosesContrib = { ...snap.dosesContrib, [recIdStr]: newDoses }
    const newDebitosPorReceita = { ...(snap.debitosPorReceita || {}), [recIdStr]: newDeb }
    const newTotalDebitos = {}
    for (const debs of Object.values(newDebitosPorReceita)) {
      for (const [insId, q] of Object.entries(debs)) newTotalDebitos[insId] = (newTotalDebitos[insId] || 0) + q
    }

    // Crédito (produção gerada) escala se este item é a própria receita
    let newCredito = snap.credito
    if (snap.credito?.tipo === 'receita' && Number(snap.credito.id) === Number(recId)) {
      const newQtd = (snap.credito.qtd || 0) * scale
      const complete = Object.keys(newDosesContrib).every(rid => checkSet.has(String(rid)))
      if (complete && !snap.creditoAplicadoNaCriacao) {
        await ajustarEstoqueReceita(Number(recId), newQtd - (snap.credito.qtd || 0))
      }
      newCredito = { ...snap.credito, qtd: newQtd }
    }

    updates.push({ id: item.id, snapshot: { ...snap, dosesContrib: newDosesContrib, debitosPorReceita: newDebitosPorReceita, debitos: newTotalDebitos, credito: newCredito, subDoses: newSubDoses } })
  }

  if (Object.keys(deltaInsumos).length) await aplicarDebitosInsumos(deltaInsumos, -1)
  await salvarSnapshots(updates)
}

// Detecta se item foi salvo no formato novo (estoque dirigido por checks)
function isItemNovoFormato(item) {
  return item?.snapshot && item.snapshot.debitosPorReceita != null
}

function itemCompleto(item, checksSet) {
  const dosesContrib = item.snapshot?.dosesContrib || {}
  const recIds = Object.keys(dosesContrib)
  if (recIds.length === 0) return true
  return recIds.every(rid => checksSet.has(String(rid)))
}

async function aplicarDebitosDeReceita(item, recIdStr, sinal) {
  const debitos = item.snapshot?.debitosPorReceita?.[recIdStr]
  if (debitos) await aplicarDebitosInsumos(debitos, sinal)
}

async function aplicarCreditoItem(item, sinal) {
  const credito = item.snapshot?.credito
  if (!credito) return
  const delta = sinal * (credito.qtd || 0)
  if (credito.tipo === 'produto') await ajustarEstoqueProduto(credito.id, delta)
  else if (credito.tipo === 'receita') await ajustarEstoqueReceita(credito.id, delta)
}

// Calcula ajustes pendentes (não aplicados) a partir das produções:
// - Débitos de receitas não checkadas (consumo futuro de insumos)
// - Créditos de itens não-completos (produção futura de produtos/receitas)
// Retorna deltas a serem somados ao estoque atual para obter o "futuro".
export function computeAjustesPendentes(producoes) {
  const insumos = {}, produtos = {}, receitas = {}
  for (const p of (producoes || [])) {
    const checkSet = new Set((p.checks || []).map(String))
    for (const item of (p.itens || [])) {
      const snap = item.snapshot
      if (!snap || !snap.debitosPorReceita) continue // legacy: já aplicado, não conta como pendente
      for (const [recIdStr, debs] of Object.entries(snap.debitosPorReceita)) {
        if (checkSet.has(recIdStr)) continue
        for (const [insId, q] of Object.entries(debs)) {
          insumos[insId] = (insumos[insId] || 0) - q
        }
      }
      const dosesContrib = snap.dosesContrib || {}
      const recIds = Object.keys(dosesContrib)
      const isComplete = snap.creditoNaMontagem
        ? !!snap.montado
        : recIds.length > 0 && recIds.every(rid => checkSet.has(String(rid)))
      if (!isComplete && !snap.creditoAplicadoNaCriacao && snap.credito) {
        const { tipo, id, qtd } = snap.credito
        if (tipo === 'produto') produtos[id] = (produtos[id] || 0) + (qtd || 0)
        else if (tipo === 'receita') receitas[id] = (receitas[id] || 0) + (qtd || 0)
      }
    }
  }
  return { insumos, produtos, receitas }
}

// Corrige retroativamente todos os producao_itens que ignoraram subreceitas.
// Aplica delta de débito de insumos para itens já checkados e atualiza snapshots.
export async function fixSubreceitasRetroativas() {
  const [producoes, receitas] = await Promise.all([
    getProducoes(1000),
    getReceitas(),
  ])

  const deltaInsumos = {}
  const updates = []

  for (const p of producoes) {
    const checksSet = new Set((p.checks || []).map(String))
    for (const item of p.itens) {
      const snap = item.snapshot
      if (!snap?.debitosPorReceita || !snap?.dosesContrib) continue
      if (snap.fracoes) continue // formato com estoque de preparos: já calculado certo

      const newDebitosPorReceita = {}
      let changed = false

      for (const [recIdStr, oldDeb] of Object.entries(snap.debitosPorReceita)) {
        const rec = receitas.find(r => r.id === Number(recIdStr))
        if (!rec) { newDebitosPorReceita[recIdStr] = oldDeb; continue }

        const doses = snap.dosesContrib[recIdStr] || 0
        const newDeb = expandIngredients(receitas, rec, doses)
        newDebitosPorReceita[recIdStr] = newDeb

        if (checksSet.has(recIdStr)) {
          // recipe already debited — compute delta to apply
          const allIds = new Set([...Object.keys(newDeb), ...Object.keys(oldDeb || {})])
          for (const insId of allIds) {
            const diff = (newDeb[insId] || 0) - ((oldDeb || {})[insId] || 0)
            if (Math.abs(diff) > 0.0001) {
              deltaInsumos[insId] = (deltaInsumos[insId] || 0) + diff
              changed = true
            }
          }
        } else if (JSON.stringify(newDeb) !== JSON.stringify(oldDeb)) {
          changed = true
        }
      }

      if (changed) {
        const newTotalDebitos = {}
        for (const debs of Object.values(newDebitosPorReceita)) {
          for (const [insId, q] of Object.entries(debs)) {
            newTotalDebitos[insId] = (newTotalDebitos[insId] || 0) + q
          }
        }
        updates.push({ id: item.id, snapshot: { ...snap, debitos: newTotalDebitos, debitosPorReceita: newDebitosPorReceita } })
      }
    }
  }

  if (Object.keys(deltaInsumos).length > 0) await aplicarDebitosInsumos(deltaInsumos, -1)
  for (const upd of updates) {
    await supabase.from('producao_itens').update({ snapshot: upd.snapshot }).eq('id', upd.id)
  }
  return updates.length
}

export async function getProducoes(limit = 30) {
  try {
    const { data, error } = await supabase.from('producoes').select('*, producao_itens(*)').order('created_at', { ascending: false }).limit(limit)
    if (error) throw error
    return (data || []).map(p => ({
      id: p.id,
      createdAt: p.created_at,
      checks: Array.isArray(p.checks) ? p.checks : [],
      itens: (p.producao_itens || []).map(i => ({
        id: i.id,
        tipo: i.tipo || 'receita',
        receitaId: i.receita_id,
        produtoId: i.produto_id,
        nome: i.tipo === 'produto' ? (i.produto_nome || '') : (i.receita_nome || ''),
        quantidade: i.quantidade,
        modo: i.modo || 'doses',
        valorAlvo: i.valor_alvo,
        rendimentoTotal: i.rendimento_total,
        unidadeGera: i.unidade_gera || 'un',
        snapshot: i.snapshot || null,
      })),
    }))
  } catch (e) {
    if (e?.message?.includes('producoes')) return []
    return []
  }
}

async function reverterSnapshot(snap) {
  if (!snap) return
  if (snap.debitos && Object.keys(snap.debitos).length) {
    await aplicarDebitosInsumos(snap.debitos, +1)
  }
  if (snap.credito) {
    const delta = -(snap.credito.qtd || 0)
    if (snap.credito.tipo === 'produto') await ajustarEstoqueProduto(snap.credito.id, delta)
    else if (snap.credito.tipo === 'receita') await ajustarEstoqueReceita(snap.credito.id, delta)
  }
}

// Recomputa snapshot a partir dos dados do item + receitas/produtos atuais
// Usado como fallback quando o item não tem snapshot salvo (migração antiga)
async function rebuildSnapshot(item) {
  const { data: receitas } = await supabase.from('receitas').select('*, receita_ingredientes(*)')
  const recs = (receitas || []).map(r => ({
    id: r.id,
    rendimento: r.rendimento || 1,
    fatorPerda: r.fator_perda,
    ingredientes: (r.receita_ingredientes || []).map(i => ({ insumoId: i.insumo_id, quantidade: i.quantidade })),
  }))

  let dosesContrib = {}
  let credito = null

  if (item.tipo === 'produto' && item.produto_id) {
    const { data: prs } = await supabase.from('produto_receitas').select('*').eq('produto_id', item.produto_id)
    for (const pr of (prs || [])) {
      const rec = recs.find(r => r.id === pr.receita_id)
      if (!rec) continue
      const d = ((pr.quantidade || 1) * (item.quantidade || 0)) / rec.rendimento
      dosesContrib[pr.receita_id] = (dosesContrib[pr.receita_id] || 0) + d
    }
    credito = { tipo: 'produto', id: item.produto_id, qtd: item.quantidade || 0 }
  } else if (item.receita_id) {
    const rec = recs.find(r => r.id === item.receita_id)
    let d = 0
    if (rec) {
      if (item.modo === 'peso_liquido' && rec.fatorPerda != null) d = (item.valor_alvo || 0) / (1 - rec.fatorPerda / 100) / rec.rendimento
      else if (item.modo === 'unidades') d = (item.valor_alvo || 0) / rec.rendimento
      else d = item.quantidade || 0
      dosesContrib[item.receita_id] = d
    }
    let qtdCredit
    if (item.modo === 'peso_liquido' || item.modo === 'unidades') qtdCredit = item.valor_alvo || 0
    else qtdCredit = rec ? d * rec.rendimento * (1 - (rec.fatorPerda || 0) / 100) : 0
    credito = { tipo: 'receita', id: item.receita_id, qtd: qtdCredit }
  }

  const debitos = {}
  for (const [recIdStr, d] of Object.entries(dosesContrib)) {
    const rec = recs.find(r => r.id === Number(recIdStr))
    if (!rec) continue
    for (const ing of rec.ingredientes) {
      if (ing.insumoId) debitos[ing.insumoId] = (debitos[ing.insumoId] || 0) + ing.quantidade * d
    }
  }
  return { debitos, credito, dosesContrib }
}

// Reverte do estoque apenas o que JÁ FOI APLICADO para este item, considerando os checks atuais
async function reverterAplicado(item, checks) {
  if (!item?.snapshot) return
  if (!isItemNovoFormato(item)) {
    // Legacy: snapshot aplicado integralmente na criação → reverte tudo
    return reverterSnapshot(item.snapshot)
  }
  const checkSet = new Set((checks || []).map(String))
  // Reverte débitos das receitas marcadas como concluídas
  for (const recIdStr of Object.keys(item.snapshot.debitosPorReceita || {})) {
    if (checkSet.has(recIdStr)) {
      await aplicarDebitosDeReceita(item, recIdStr, +1)
    }
  }
  // Reverte crédito se aplicado (montado / item completo / avulso já aplicado na criação)
  if (item.snapshot.creditoNaMontagem) {
    const m = item.snapshot.montado
    if (m?.qtd > 0 && item.snapshot.credito?.id) await movimentarEstoqueProduto(item.snapshot.credito.id, -m.qtd, m.etapa ? { etapa: m.etapa } : 'estorno')
    for (const [rid, q] of Object.entries(m?.separados || {})) if (q > 0) await ajustarEstoqueReceita(Number(rid), -q)
  } else if (item.snapshot.creditoAplicadoNaCriacao || itemCompleto(item, checkSet)) {
    await aplicarCreditoItem(item, -1)
  }
  // Devolve ao estoque os preparos que esta produção tinha tirado
  await aplicarUsoEstoque(item.snapshot.usoEstoque, +1)
}

export async function deleteProducaoItem(itemId) {
  const { data } = await supabase.from('producao_itens').select('*, producoes(checks)').eq('id', itemId).single()
  if (data) {
    if (isItemNovoFormato(data)) {
      const checks = Array.isArray(data.producoes?.checks) ? data.producoes.checks : []
      await reverterAplicado(data, checks)
    } else {
      const snap = data.snapshot || await rebuildSnapshot(data)
      await reverterSnapshot(snap)
    }
  }
  await supabase.from('producao_itens').delete().eq('id', itemId)
}

// ── Montagem: o produto entra no estoque (e na 1ª etapa do Prontidão) quando é montado
// etapa: em que etapa do Prontidão o produto montado entra (padrão: a primeira)
// separados: { receitaId: qtd } — preparo que não foi pro produto (ex: recheio do
// choux, que é feito na hora) e volta pro estoque de preparos.
export function marcarMontado(itemId, qtd, etapa = null, separados = {}) {
  return naFilaProducao(() => aplicarMontado(itemId, qtd, etapa, separados))
}
async function aplicarMontado(itemId, qtd, etapa, separados) {
  const { data: item, error } = await supabase.from('producao_itens').select('id, snapshot, produto_id, producoes(checks)').eq('id', itemId).single()
  if (error) throw error
  let snap = item.snapshot || {}
  const prodId = snap.credito?.id || item.produto_id
  // Produção antiga: o produto já tinha entrado no estoque (ao criar ou ao concluir as
  // receitas). Tira esse crédito e passa a valer o que foi montado, na etapa escolhida.
  if (!snap.creditoNaMontagem) {
    const checks = new Set((item.producoes?.checks || []).map(String))
    const jaEntrou = snap.creditoAplicadoNaCriacao || itemCompleto(item, checks)
    if (jaEntrou && snap.credito?.tipo === 'produto' && snap.credito.qtd > 0) {
      await movimentarEstoqueProduto(prodId, -snap.credito.qtd, 'estorno')
    }
    snap = { ...snap, creditoNaMontagem: true, creditoAplicadoNaCriacao: false }
  }
  const antes = snap.montado?.qtd || 0
  const etapaAntes = snap.montado?.etapa || null
  if (antes && etapaAntes !== etapa) {
    // mudou a etapa: tira tudo de onde estava e põe na nova
    await movimentarEstoqueProduto(prodId, -antes, etapaAntes ? { etapa: etapaAntes } : 'estorno')
    await movimentarEstoqueProduto(prodId, qtd, etapa ? { etapa } : 'entrada')
  } else if (qtd - antes) {
    await movimentarEstoqueProduto(prodId, qtd - antes, etapa ? { etapa } : (qtd > antes ? 'entrada' : 'estorno'))
  }
  const sepAntes = snap.montado?.separados || {}
  const sepNovo = separados || {}
  for (const rid of new Set([...Object.keys(sepAntes), ...Object.keys(sepNovo)])) {
    const d = (Number(sepNovo[rid]) || 0) - (Number(sepAntes[rid]) || 0)
    if (Math.abs(d) > 1e-9) await ajustarEstoqueReceita(Number(rid), d)
  }
  const { error: e2 } = await supabase.from('producao_itens')
    .update({ snapshot: { ...snap, montado: { qtd, etapa, em: new Date().toISOString(), separados: sepNovo } } }).eq('id', itemId)
  if (e2) throw e2
}

export function desmarcarMontado(itemId) {
  return naFilaProducao(() => aplicarDesmontado(itemId))
}
async function aplicarDesmontado(itemId) {
  const { data: item, error } = await supabase.from('producao_itens').select('id, snapshot, produto_id').eq('id', itemId).single()
  if (error) throw error
  const snap = item.snapshot || {}
  const antes = snap.montado?.qtd || 0
  if (antes) await movimentarEstoqueProduto(snap.credito?.id || item.produto_id, -antes, snap.montado?.etapa ? { etapa: snap.montado.etapa } : 'estorno')
  for (const [rid, q] of Object.entries(snap.montado?.separados || {})) if (q > 0) await ajustarEstoqueReceita(Number(rid), -q)
  const { error: e2 } = await supabase.from('producao_itens').update({ snapshot: { ...snap, montado: null } }).eq('id', itemId)
  if (e2) throw e2
}

// Porção por unidade de uma receita no produto — "salvar no produto" (vale daqui pra frente)
export async function atualizarPorcaoProduto(prod, receitaId, novaQtd) {
  const rr = (prod.receitas || []).find(r => Number(r.receitaId) === Number(receitaId))
  if (!rr) throw new Error('Receita não está na ficha do produto')
  const { error } = await supabase.from('produto_receitas').update({ quantidade: novaQtd })
    .eq('produto_id', prod.id).eq('receita_id', receitaId)
  if (error) throw error
  const { data } = await supabase.from('produtos').select('composicao, custo_total').eq('id', prod.id).single()
  const comp = data?.composicao
  const upd = { custo_total: Math.max(0, (data?.custo_total || 0) + (novaQtd - (rr.quantidade || 0)) * (rr.custoUnid || 0)) }
  if (comp?.receitas) {
    upd.composicao = { ...comp, receitas: comp.receitas.map(c => Number(c.receitaId) === Number(receitaId) ? { ...c, quantidade: novaQtd } : c) }
  }
  const { error: e2 } = await supabase.from('produtos').update(upd).eq('id', prod.id)
  if (e2) throw e2
}

// Muda a quantidade de um PRODUTO dentro da produção: escala tudo que ele puxa
// (doses das receitas, preparos, débitos de insumo, crédito). Receita já marcada
// como feita tem o débito de insumos acertado na hora.
export async function setProducaoProdutoQtd(prodId, itemId, novaQtd) {
  const { data: prod, error } = await supabase.from('producoes').select('checks, producao_itens(id, snapshot, quantidade)').eq('id', prodId).single()
  if (error) throw error
  const item = (prod.producao_itens || []).find(i => Number(i.id) === Number(itemId))
  if (!item) throw new Error('Item não encontrado nesta produção')
  const antes = Number(item.quantidade) || 0
  const snap = item.snapshot || {}
  const upd = { quantidade: novaQtd }
  if (novaQtd > 0 && antes > 0 && novaQtd !== antes && snap.dosesContrib) {
    const r = novaQtd / antes
    const esc = obj => Object.fromEntries(Object.entries(obj || {}).map(([k, v]) => [k, v * r]))
    const checkSet = new Set((prod.checks || []).map(String))
    const delta = {}
    for (const [rid, d] of Object.entries(snap.debitosPorReceita || {})) {
      if (checkSet.has(String(rid))) for (const [k, q] of Object.entries(d)) delta[k] = (delta[k] || 0) + q * (r - 1)
    }
    if (Object.keys(delta).length) await aplicarDebitosInsumos(delta, -1)
    // produção antiga já completa: o crédito no estoque acompanha
    const credito = snap.credito
    if (credito?.tipo === 'produto' && !snap.creditoNaMontagem && !snap.creditoAplicadoNaCriacao && itemCompleto(item, checkSet)) {
      await ajustarEstoqueProduto(credito.id, (credito.qtd || 0) * (r - 1))
    }
    upd.snapshot = {
      ...snap,
      dosesContrib: esc(snap.dosesContrib), subDoses: esc(snap.subDoses), debitos: esc(snap.debitos),
      debitosPorReceita: Object.fromEntries(Object.entries(snap.debitosPorReceita || {}).map(([rid, d]) => [rid, esc(d)])),
      credito: credito ? { ...credito, qtd: (credito.qtd || 0) * r } : credito,
    }
  }
  const { error: e2 } = await supabase.from('producao_itens').update(upd).eq('id', itemId)
  if (e2) throw e2
}

// Porção só nesta produção: guarda no item (pra montagem) e ajusta a quantidade da receita
export async function setPorcaoProducao(prodId, itemId, receitaId, porUn, novoTotalDoses) {
  const { data: item, error } = await supabase.from('producao_itens').select('snapshot').eq('id', itemId).single()
  if (error) throw error
  const snap = item.snapshot || {}
  const { error: e2 } = await supabase.from('producao_itens')
    .update({ snapshot: { ...snap, porcoes: { ...(snap.porcoes || {}), [receitaId]: porUn } } }).eq('id', itemId)
  if (e2) throw e2
  if (novoTotalDoses > 0) await setProducaoRecipeDoses(prodId, receitaId, novoTotalDoses)
}

export async function getProducao(id) {
  const { data, error } = await supabase.from('producoes').select('*, producao_itens(*)').eq('id', id).single()
  if (error) return null
  return {
    id: data.id,
    createdAt: data.created_at,
    checks: Array.isArray(data.checks) ? data.checks : [],
    itens: (data.producao_itens || []).map(i => ({
      id: i.id,
      tipo: i.tipo || 'receita',
      receitaId: i.receita_id,
      produtoId: i.produto_id,
      nome: i.tipo === 'produto' ? (i.produto_nome || '') : (i.receita_nome || ''),
      quantidade: i.quantidade,
      modo: i.modo || 'doses',
      valorAlvo: i.valor_alvo,
      rendimentoTotal: i.rendimento_total,
      unidadeGera: i.unidade_gera || 'un',
      snapshot: i.snapshot || null,
    })),
  }
}

// Fila da produção: marcar receitas/montado um depois do outro. Sem isso, vários
// toques seguidos liam o mesmo estado antigo e o mesmo produto entrava várias vezes
// no estoque (e os insumos saíam várias vezes).
let filaProducao = Promise.resolve()
function naFilaProducao(fn) {
  const vez = filaProducao.then(fn)
  filaProducao = vez.catch(() => {})
  return vez
}

export function updateProducaoChecks(id, newChecks) {
  return naFilaProducao(() => aplicarChecksProducao(id, newChecks))
}
async function aplicarChecksProducao(id, newChecks) {
  // Busca estado atual
  const { data: prod, error } = await supabase
    .from('producoes')
    .select('checks, producao_itens(*)')
    .eq('id', id)
    .single()
  if (error) throw error

  const oldChecks = Array.isArray(prod.checks) ? prod.checks : []
  const oldSet = new Set(oldChecks.map(String))
  const newSet = new Set((newChecks || []).map(String))

  const added = [...newSet].filter(r => !oldSet.has(r))
  const removed = [...oldSet].filter(r => !newSet.has(r))

  for (const item of (prod.producao_itens || [])) {
    if (!isItemNovoFormato(item)) continue // legacy: estoque já aplicado na criação

    // Aplica débitos das receitas adicionadas, reverte das removidas
    for (const rec of added) await aplicarDebitosDeReceita(item, rec, -1)
    for (const rec of removed) await aplicarDebitosDeReceita(item, rec, +1)

    // Aplica/reverte crédito conforme item completou ou descompletou
    const wasComplete = itemCompleto(item, oldSet)
    const isComplete = itemCompleto(item, newSet)
    const creditoJaAplicadoNaCriacao = item.snapshot?.creditoAplicadoNaCriacao
    if (!creditoJaAplicadoNaCriacao && !item.snapshot?.creditoNaMontagem) {
      if (!wasComplete && isComplete) await aplicarCreditoItem(item, +1)
      else if (wasComplete && !isComplete) await aplicarCreditoItem(item, -1)
    }
  }

  const { error: upErr } = await supabase.from('producoes').update({ checks: newChecks }).eq('id', id)
  if (upErr) throw upErr
}

export async function deleteProducao(id) {
  const { data: prod } = await supabase
    .from('producoes')
    .select('checks, producao_itens(*)')
    .eq('id', id)
    .single()
  const checks = Array.isArray(prod?.checks) ? prod.checks : []
  for (const item of (prod?.producao_itens || [])) {
    if (isItemNovoFormato(item)) {
      await reverterAplicado(item, checks)
    } else {
      const snap = item.snapshot || await rebuildSnapshot(item)
      await reverterSnapshot(snap)
    }
  }
  await supabase.from('producoes').delete().eq('id', id)
}

export async function deleteReceita(id) {
  const { error } = await supabase.from('receitas').delete().eq('id', id)
  if (error) throw error
}

// Ingrediente escolhido como 100% na visão de proporções (chave i:/r:/n:)
export async function setReceitaProporcaoBase(id, chave) {
  const { error } = await supabase.from('receitas').update({ proporcao_base: chave }).eq('id', id)
  if (error) throw error
}

export async function deleteReceitas(ids) {
  // .select() devolve as linhas realmente apagadas — RLS bloqueia sem erro
  const { data, error } = await supabase.from('receitas').delete().in('id', ids).select('id')
  if (error) throw error
  if ((data || []).length < ids.length) throw new Error('Não foi possível apagar uma ou mais receitas (sem permissão no banco).')
}

// ── User Config ───────────────────────────────────────────────

export async function loadUserConfig() {
  try {
    const { data, error } = await supabase.from('user_config').select('config').single()
    if (error) return null
    return data?.config || null
  } catch { return null }
}

export async function saveUserConfig(config) {
  try {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    await supabase.from('user_config').upsert(
      { user_id: user.id, config, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' }
    )
  } catch {}
}

export async function getProfile(userId) {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('user_id', userId)
    .single()
  if (error && error.code !== 'PGRST116') throw error
  if (!data) return null
  return {
    nomeLoja: data.nome_loja || '',
    estado: data.estado || 'SP',
    canais: data.canais || ['direto'],
    onboardingDone: data.onboarding_done || false,
    checklistDismissed: data.checklist_dismissed || false,
    avatarUrl: data.avatar_url || null,
  }
}

export async function upsertProfile(userId, profile) {
  const { error } = await supabase.from('profiles').upsert({
    user_id: userId,
    nome_loja: profile.nomeLoja || '',
    estado: profile.estado || 'SP',
    canais: profile.canais || ['direto'],
    onboarding_done: profile.onboardingDone || false,
    checklist_dismissed: profile.checklistDismissed || false,
    avatar_url: profile.avatarUrl ?? undefined,
  }, { onConflict: 'user_id' })
  if (error) throw error
}

export async function updateInsumoImagem(id, url) {
  await supabase.from('insumos').update({ imagem_url: url }).eq('id', id)
}

export async function updateReceitaImagem(id, url) {
  await supabase.from('receitas').update({ imagem_url: url }).eq('id', id)
}

export async function updateProdutoImagem(id, url) {
  await supabase.from('produtos').update({ imagem_url: url }).eq('id', id)
}

// ── Cardápio público ──────────────────────────────────────────

export async function saveCardapio({ nomeLoja, dados }) {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Você precisa estar logado.')
  const { data, error } = await supabase.from('cardapios').upsert(
    { user_id: user.id, nome_loja: nomeLoja || '', dados, updated_at: new Date().toISOString() },
    { onConflict: 'user_id' }
  ).select('id').single()
  if (error) throw error
  return data.id
}

export async function getCardapioPublico(id) {
  const { data, error } = await supabase
    .from('cardapios')
    .select('nome_loja, dados, updated_at')
    .eq('id', id)
    .single()
  if (error) return null
  return {
    nomeLoja: data.nome_loja || '',
    itens: data.dados?.itens || [],
    comFotos: data.dados?.comFotos !== false,
    updatedAt: data.updated_at,
  }
}

// ── Pedido Externo (público, sem auth) ────────────────────────

export async function getPublicProdutos(userId) {
  // Função do banco que devolve só os campos públicos (sem custo, receita, fornecedor...)
  let { data, error } = await supabase.rpc('cardapio_publico', { p_user_id: userId })
  if (error && /cardapio_publico|PGRST202|Could not find the function/i.test(error.message || '')) {
    // banco ainda sem a função (SQL não rodado): leitura antiga
    const base = 'id, nome, descricao, preco_direta, estoque_atual, imagem_url, tipo, secao'
    for (const cols of [`${base}, fragilidade, ativo, midias, ordem`, `${base}, fragilidade, ativo, midias`, `${base}, fragilidade, ativo`, `${base}, fragilidade`, base]) {
      ;({ data, error } = await supabase.from('produtos').select(cols).eq('user_id', userId).order('nome'))
      if (!error) break
    }
  }
  if (error) throw error
  // Disponível = pronto no engatilho − reservado; a caminho = nas etapas anteriores.
  // Sem a função no banco, cai no estoque total (e esconde os zerados, como antes).
  let disp = null
  const { data: dd, error: de } = await supabase.rpc('produtos_disponiveis', { p_user_id: userId })
  if (!de && Array.isArray(dd)) disp = Object.fromEntries(dd.map(x => [Number(x.produto_id), { d: Number(x.disponivel) || 0, c: Number(x.a_caminho) || 0 }]))
  return (data || [])
    .filter(r => r.ativo !== false && r.tipo !== 'combo' && r.preco_direta > 0)
    .map(r => {
      const info = disp ? disp[Number(r.id)] : null
      const disponivel = disp ? (info?.d || 0) : (r.estoque_atual || 0)
      return {
        id: r.id,
        nome: r.nome,
        descricao: r.descricao || '',
        precoDireta: r.preco_direta,
        estoqueAtual: disponivel,
        aCaminho: info?.c || 0,
        esgotado: !(disponivel > 0),
        imagemUrl: r.imagem_url || null,
        midias: Array.isArray(r.midias) && r.midias.length ? r.midias : (r.imagem_url ? [{ tipo: 'imagem', url: r.imagem_url }] : []),
        tipo: r.tipo || 'produto',
        secao: r.secao || '',
        ordem: r.ordem ?? null,
        fragilidade: r.fragilidade || 'robusto',
      }
    })
    .filter(p => disp || !p.esgotado)
}

// "Avise-me quando voltar" — o cliente deixa nome e WhatsApp (sem login)
export async function registrarInteresse(userId, produtoId, nome, telefone) {
  const { error } = await supabase.rpc('registrar_interesse', { p_user_id: userId, p_produto_id: produtoId, p_nome: nome || '', p_telefone: telefone })
  if (error) throw error
}

export async function getInteresses() {
  const { data, error } = await supabase.from('interesses').select('id, produto_id, nome, telefone, created_at, avisado_em')
    .is('avisado_em', null).order('created_at')
  if (error) return []   // tabela ainda não criada
  return (data || []).map(i => ({ id: i.id, produtoId: Number(i.produto_id), nome: i.nome || '', telefone: i.telefone, createdAt: i.created_at }))
}

export async function marcarInteressesAvisados(ids) {
  if (!ids?.length) return
  const { error } = await supabase.from('interesses').update({ avisado_em: new Date().toISOString() }).in('id', ids)
  if (error) throw error
}

// Página Interessados: quem está esperando + quem foi avisado nos últimos 30 dias
export async function getInteressesLista() {
  const desde = new Date(Date.now() - 30 * 864e5).toISOString()
  const { data, error } = await supabase.from('interesses').select('id, produto_id, nome, telefone, created_at, avisado_em')
    .or(`avisado_em.is.null,avisado_em.gte.${desde}`).order('created_at')
  if (error) return []
  return (data || []).map(i => ({ id: i.id, produtoId: Number(i.produto_id), nome: i.nome || '', telefone: i.telefone, createdAt: i.created_at, avisadoEm: i.avisado_em }))
}
export async function desmarcarInteressesAvisados(ids) {
  if (!ids?.length) return
  const { error } = await supabase.from('interesses').update({ avisado_em: null }).in('id', ids)
  if (error) throw error
}
export async function apagarInteresse(id) {
  const { error } = await supabase.from('interesses').delete().eq('id', id)
  if (error) throw error
}

export async function getPublicDeliveryConfig(userId) {
  try {
    const { data, error } = await supabase.rpc('get_delivery_config', { p_user_id: userId })
    if (error) return null
    return data || null
  } catch { return null }
}

export async function submitPedidoExterno(userId, form, carrinho, freteValor = 0, entrega = {}) {
  const itens = carrinho.map(it => it.produto.festa
    // tarte montada: só tamanho + escolhas (o banco calcula o preço pela tabela)
    ? { festa: { tamanho: it.produto.festa.cm, escolhas: it.produto.festa.escolhas }, quantidade: it.qtd }
    : {
      produto_id:   it.produto.id,
      produto_nome: it.produto.nome,
      quantidade:   it.qtd,
      preco_unit:   it.produto.precoDireta || 0,
    })
  const baseArgs = {
    p_user_id:     userId,
    p_cliente:     form.nome,
    p_contato:     form.telefone,
    p_tipo_entrega: form.tipoEntrega,
    p_endereco:    form.endereco || '',
    p_obs:         form.obs || '',
    p_itens:       itens,
    p_frete:       freteValor,
  }
  const comEntrega = {
    ...baseArgs,
    p_data_entrega: entrega.dataEntrega || null,
    p_lat:         entrega.lat ?? null,
    p_lng:         entrega.lng ?? null,
    p_frag:        entrega.frag || 'robusto',
  }
  const naoAchou = (e) => e && /Could not find the function|PGRST202/i.test(e.message || '')
  // Versão atual: frete assinado pelo servidor (o banco confere)
  const assinado = { ...comEntrega, p_frete_assinatura: entrega.freteAssinatura || null }
  const comPeriodo = entrega.periodo ? { ...assinado, p_periodo: entrega.periodo } : assinado
  // p_chave: segredo do aparelho do cliente (deixa ele acompanhar o pedido no cardápio)
  const comChave = entrega.chave ? { ...comPeriodo, p_chave: entrega.chave } : comPeriodo
  // desconto: cupom/código de amigo OU crédito (o banco confere e calcula)
  const comDesc0 = entrega.cupom ? { ...comChave, p_cupom: entrega.cupom }
    : entrega.creditoChaves?.length ? { ...comChave, p_credito_chaves: entrega.creditoChaves } : comChave
  // retirada paga no cartão na hora (sem Pix agora)
  const comDesconto = entrega.formaPgto === 'cartao' ? { ...comDesc0, p_forma_pgto: 'cartao' } : comDesc0
  let { data, error } = await supabase.rpc('submit_pedido_externo', comDesconto)
  if (error && !naoAchou(error)) throw error
  if (naoAchou(error) && comDesconto !== comChave) ({ data, error } = await supabase.rpc('submit_pedido_externo', comChave))
  // Fallbacks p/ bancos que ainda não rodaram o SQL novo
  if (naoAchou(error) && entrega.chave) ({ data, error } = await supabase.rpc('submit_pedido_externo', comPeriodo))
  if (naoAchou(error) && entrega.periodo) ({ data, error } = await supabase.rpc('submit_pedido_externo', assinado))
  if (naoAchou(error)) ({ data, error } = await supabase.rpc('submit_pedido_externo', comEntrega))
  if (naoAchou(error)) ({ data, error } = await supabase.rpc('submit_pedido_externo', baseArgs))
  if (error) throw error
  return data
}

// Pedido do cardápio que ainda espera o Pix do cliente: não conta como confirmado
// (fica fora das contas, da produção e dos envios) e se cancela sozinho no prazo
export const aguardandoPix = (p) => !!p?.aguardaPixAte && p.pgto !== 'Pago' && p.status === 'Pendente'

// Pix automático (Mercado Pago): cria ou reaproveita o Pix do pedido. O cliente manda
// o segredo do pedido (chave); a dona logada não precisa. Devolve { codigo, qr, expira_em, valor } ou { pago: true }.
async function chamarPix(acao, pedido, chave) {
  const { data, error } = await supabase.functions.invoke('pix-mercadopago', { body: { acao, pedido, chave: chave || undefined } })
  if (error) {
    let msg = error.message
    try { const j = await error.context?.json(); if (j?.error) msg = j.error } catch { /* mantém a mensagem padrão */ }
    throw new Error(msg)
  }
  return data
}
export const pixDoPedido = (pedido, chave) => chamarPix('criar', pedido, chave)
export const conferirPix = (pedido, chave) => chamarPix('conferir', pedido, chave)
// Devolve parte do Pix (Mercado Pago) — só a dona logada
export async function devolverPix(pedido, valor, motivo) {
  const { data, error } = await supabase.functions.invoke('pix-mercadopago', { body: { acao: 'devolver', pedido, valor, motivo } })
  if (error) {
    let msg = error.message
    try { const j = await error.context?.json(); if (j?.error) msg = j.error } catch { /* mantém a mensagem padrão */ }
    throw new Error(msg)
  }
  return data
}

// ── Cupons e Indica e ganha ──
export async function conferirCupom(userId, codigo, telefone, subtotal) {
  const { data, error } = await supabase.rpc('conferir_cupom', { p_user_id: userId, p_codigo: codigo, p_telefone: telefone || '', p_subtotal: subtotal })
  if (error) return { ok: false, motivo: 'Não deu pra conferir agora. Tenta de novo?' }
  return data || { ok: false }
}
export async function indicacaoDoCliente(userId, chaves) {
  if (!chaves?.length) return null
  const { data, error } = await supabase.rpc('indicacao_do_cliente', { p_user_id: userId, p_chaves: chaves.slice(0, 10) })
  return error ? null : data
}
export async function getCupons() {
  const { data, error } = await supabase.from('cupons').select('*').order('created_at', { ascending: false })
  if (error) return []
  return data.map(c => ({ id: c.id, codigo: c.codigo, tipo: c.tipo, valor: Number(c.valor), minimo: Number(c.minimo) || 0, validoAte: c.valido_ate, limiteUsos: c.limite_usos, umPorCliente: c.um_por_cliente, ativo: c.ativo, createdAt: c.created_at }))
}
export async function salvarCupom(c) {
  const { error } = await supabase.from('cupons').insert({ codigo: c.codigo.trim().toUpperCase(), tipo: c.tipo, valor: c.valor, minimo: c.minimo || 0,
    valido_ate: c.validoAte || null, limite_usos: c.limiteUsos || null, um_por_cliente: c.umPorCliente !== false })
  if (error) throw new Error(/duplicate|unique/i.test(error.message) ? 'Já existe um cupom com esse código' : error.message)
}
export async function atualizarCupom(id, campos) {
  const { error } = await supabase.from('cupons').update(campos).eq('id', id)
  if (error) throw error
}
export async function getIndicacoes() {
  const [{ data: inds }, { data: cods }, { data: creds }] = await Promise.all([
    supabase.from('indicacoes').select('*').order('created_at', { ascending: false }).limit(60),
    supabase.from('codigos_indicacao').select('codigo, nome, tel8'),
    supabase.from('creditos').select('tel8, saldo, expira_em').gt('saldo', 0),
  ])
  const nomePor = Object.fromEntries((cods || []).map(c => [c.codigo, c.nome]))
  const hoje = new Date().toLocaleDateString('en-CA')
  const validos = (creds || []).filter(c => c.expira_em >= hoje)
  return {
    lista: (inds || []).map(i => ({ id: i.id, codigo: i.codigo, dono: nomePor[i.codigo] || i.codigo, amigo: i.amigo_nome || 'Amigo', pedidoId: i.pedido_id, status: i.status, criadoEm: i.created_at, liberadoEm: i.liberado_em })),
    creditoAberto: validos.reduce((s, c) => s + Number(c.saldo), 0),
    clientesComCredito: new Set(validos.map(c => c.tel8)).size,
  }
}
export async function cancelarIndicacao(id, liberado) {
  const { error } = await supabase.from('indicacoes').update({ status: 'cancelado' }).eq('id', id)
  if (error) throw error
  if (liberado) await supabase.from('creditos').update({ saldo: 0 }).eq('indicacao_id', id)   // tira o crédito que ainda não foi usado
}

// Pedidos feitos neste aparelho (cardápio, sem login): pelo segredo guardado em cada pedido
// ── Visitas do cardápio (analytics próprio) ──────────────────────────────────
// Ping do cardápio (sem login). Nunca dá erro pra fora: analytics não pode atrapalhar a venda.
export function visitaPing(userId, visitaId, dados) {
  return supabase.rpc('visita_ping', { p_user_id: userId, p_id: visitaId, p: dados }).then(() => {}, () => {})
}
// Visitas da loja (dona logada) desde uma data
export async function getVisitas(desdeISO) {
  const { data, error } = await supabase.from('visitas').select('*').gte('ultimo', desdeISO).order('ultimo', { ascending: false }).limit(3000)
  if (error) { if (/visitas/.test(error.message || '')) return []; throw error }
  return (data || []).map(v => ({ ...v, valor: Number(v.valor) || 0, carrinho: Array.isArray(v.carrinho) ? v.carrinho : [], produtos_vistos: Array.isArray(v.produtos_vistos) ? v.produtos_vistos : [] }))
}
export async function marcarVisitaChamada(id) {
  const { error } = await supabase.from('visitas').update({ chamado_em: new Date().toISOString() }).eq('id', id)
  if (error) throw error
}
// Códigos dos links por cliente: [{ tel, nome }] → { tel8: 'AB12CD' }
export async function codigosLinks(pessoas) {
  const lista = (pessoas || []).filter(x => String(x.tel || '').replace(/\D/g, '').length >= 8)
  if (!lista.length) return {}
  const { data, error } = await supabase.rpc('codigos_link_clientes', { p_pessoas: lista })
  return error ? {} : (data || {})
}
// Link do cardápio com o código da pessoa (?c=) — quem clica é reconhecido nas Visitas
export function linkComCodigo(base, codigos, tel, extra = '') {
  const c = codigos?.[String(tel || '').replace(/\D/g, '').slice(-8)]
  const qs = [extra, c ? `c=${c}` : ''].filter(Boolean).join('&')
  return qs ? `${base}${base.includes('?') ? '&' : '?'}${qs}` : base
}

export async function getPedidosDoCliente(chaves) {
  if (!chaves?.length) return []
  const { data, error } = await supabase.rpc('pedidos_do_cliente', { p_chaves: chaves.slice(0, 10) })
  if (error || !Array.isArray(data)) return []
  return data
}

// ── Envios (agrupamento + despacho Lalamove) ──────────────────────────────────

const FINAIS = ['Entregue', 'Cancelado']

// Pedidos de Entrega com dia + coords, ainda não agrupados num envio.
export async function getPedidosParaAgrupar() {
  const { data, error } = await supabase
    .from('encomendas')
    .select('id, cliente, contato, canal, endereco, obs, valor, frete, data_entrega, periodo, entrega_lat, entrega_lng, entrega_frag, entrega_veiculo, status, pgto, aguarda_pix_ate, encomenda_itens(produto, quantidade)')
    .eq('tipo_entrega', 'Entrega')
    .is('envio_id', null)
    .not('data_entrega', 'is', null)
    .not('entrega_lat', 'is', null)
    .order('data_entrega')
  if (error) throw error
  return (data || [])
    .filter(r => !FINAIS.includes(r.status))
    // ainda dentro das 2h esperando o 1º Pix do cardápio: não vai pra rota (prazo vencido não esconde)
    .filter(r => !(r.aguarda_pix_ate && r.pgto !== 'Pago' && new Date(r.aguarda_pix_ate).getTime() > Date.now()))
    .map(r => ({
      id: r.id, cliente: r.cliente, contato: r.contato || '', canal: r.canal || '', endereco: r.endereco || '',
      obs: r.obs || '', valor: r.valor || 0, frete: r.frete || 0, status: r.status, pgto: r.pgto,
      dataEntrega: r.data_entrega, periodo: r.periodo || null, frag: r.entrega_frag || 'robusto', veiculo: r.entrega_veiculo || null,
      itens: (r.encomenda_itens || []).map(i => ({ produto: i.produto, quantidade: i.quantidade })),
    }))
}

// Envios + os pedidos de cada um.
export async function getEnvios() {
  const { data, error } = await supabase
    .from('envios')
    .select('*, encomendas(id, cliente, contato, canal, endereco, obs, valor, frete, entrega_frag, status, pgto, encomenda_itens(produto, quantidade))')
    .order('data_entrega')
  if (error) throw error
  return (data || []).map(e => ({
    id: e.id, dataEntrega: e.data_entrega, periodo: e.periodo || null, veiculo: e.veiculo, status: e.status,
    orderId: e.order_id, shareLink: e.share_link, precoTotal: e.price_total || 0, gorjeta: Number(e.gorjeta) || 0, sandbox: !!e.sandbox,
    driverNome: e.driver_nome, driverPhone: e.driver_phone, driverPlate: e.driver_plate,
    pedidos: (e.encomendas || []).map(p => ({
      id: p.id, cliente: p.cliente, contato: p.contato || '', canal: p.canal || '', endereco: p.endereco || '',
      obs: p.obs || '', valor: p.valor || 0, frete: p.frete || 0, frag: p.entrega_frag || 'robusto',
      status: p.status, pgto: p.pgto,
      itens: (p.encomenda_itens || []).map(i => ({ produto: i.produto, quantidade: i.quantidade })),
    })),
  }))
}

// Agrupa automaticamente os pedidos pendentes: 1 envio por dia + período
// (manhã, tarde, noite; pedidos sem período formam o envio "a combinar" do dia).
// Veículo = CAR se houver algum frágil no grupo, senão LALAGO.
export async function gerarEnvios() {
  const pendentes = await getPedidosParaAgrupar()
  const grupos = {}
  for (const p of pendentes) (grupos[`${p.dataEntrega}|${p.periodo || ''}`] ||= []).push(p)
  const criados = []
  for (const [chave, peds] of Object.entries(grupos)) {
    const [dia, periodo] = chave.split('|')
    // mesmo critério da cotação do frete: tudo robusto → moto; algum frágil → hatch
    // veículo escolhido no pedido manda; senão algum frágil → hatch; tudo robusto → moto. A rota usa o maior.
    const ORDEM = ['LALAGO', 'HATCHBACK', 'CAR', 'VAN']
    const veiculo = peds.map(p => p.veiculo || (p.frag === 'fragil' ? 'HATCHBACK' : 'LALAGO'))
      .reduce((m, v) => (ORDEM.indexOf(v) > ORDEM.indexOf(m) ? v : m), 'LALAGO')
    const linha = { data_entrega: dia, veiculo, status: 'FILA', ...(periodo ? { periodo } : {}) }
    let { data: envio, error } = await supabase.from('envios').insert(linha).select().single()
    if (error?.message?.includes('periodo')) {   // banco sem a coluna ainda
      const { periodo: _p, ...sem } = linha
      ;({ data: envio, error } = await supabase.from('envios').insert(sem).select().single())
    }
    if (error) throw error
    const { error: upErr } = await supabase
      .from('encomendas').update({ envio_id: envio.id }).in('id', peds.map(p => p.id))
    if (upErr) throw upErr
    criados.push(envio.id)
  }
  return criados
}

// Desfaz um envio (desvincula pedidos e apaga). Só se ainda não despachado.
export async function desfazerEnvio(envioId) {
  await supabase.from('encomendas').update({ envio_id: null }).eq('envio_id', envioId)
  const { error } = await supabase.from('envios').delete().eq('id', envioId)
  if (error) throw error
}

// As APIs da Lalamove exigem login: manda o token da sessão
async function headersComLogin() {
  const { data: { session } } = await supabase.auth.getSession()
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` }
}

// Cadastra na Lalamove o endereço dos avisos (motorista aceitou, saiu, entregou)
export async function configurarAvisosLalamove(sandbox = false) {
  const r = await fetch('/api/lalamove-webhook-setup', {
    method: 'POST', headers: await headersComLogin(),
    body: JSON.stringify({ sandbox }),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'Falha ao configurar os avisos da Lalamove')
  return j
}

export async function despacharEnvio(userId, envioId) {
  const r = await fetch('/api/lalamove-order', {
    method: 'POST', headers: await headersComLogin(),
    body: JSON.stringify({ envioId }),
  })
  const j = await r.json()
  if (!r.ok) throw new Error(j.error || 'Falha ao despachar')
  return j
}

export async function atualizarStatusEnvio(userId, envioId) {
  const r = await fetch('/api/lalamove-status', {
    method: 'POST', headers: await headersComLogin(),
    body: JSON.stringify({ envioId }),
  })
  const j = await r.json()
  if (!r.ok) throw new Error(j.error || 'Falha ao atualizar status')
  return j
}

// Cota o envio em todas as categorias de veículo (pro modal de despacho).
export async function cotarEnvio(userId, envioId, veiculo, extras) {
  const r = await fetch('/api/lalamove-quotes', {
    method: 'POST', headers: await headersComLogin(),
    body: JSON.stringify({ envioId, ...(veiculo ? { veiculo, extras: extras || [] } : {}) }),
  })
  const j = await r.json()
  if (!r.ok) throw new Error(j.error || 'Falha ao cotar')
  return j
}

// Muda campos do envio (ex: veículo) — só antes de despachar.
export async function atualizarEnvio(envioId, fields) {
  const { error } = await supabase.from('envios').update(fields).eq('id', envioId)
  if (error) throw error
}

// Cancela o envio na Lalamove e devolve os pedidos pra "A organizar".
// Gorjeta (taxa de prioridade) enquanto procura motorista
export async function gorjetaEnvio(envioId, valor) {
  const r = await fetch('/api/lalamove-gorjeta', { method: 'POST', headers: await headersComLogin(), body: JSON.stringify({ envioId, valor }) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'Não deu pra mandar a gorjeta')
  return j
}

export async function cancelarEnvio(userId, envioId) {
  const r = await fetch('/api/lalamove-cancel', {
    method: 'POST', headers: await headersComLogin(),
    body: JSON.stringify({ envioId }),
  })
  const j = await r.json()
  if (!r.ok) throw new Error(j.error || 'Falha ao cancelar')
  return j
}

// ── Atendimento (WhatsApp) ────────────────────────────────────────────────────
// Conversas do bot + suas respostas. null = tabela ainda não existe no banco.
export async function getAtendimentos() {
  const { data, error } = await supabase.from('atendimentos')
    .select('telefone, nome, bot_pausado, precisa_humano, motivo, ultima_msg_em, ultima_msg_cliente_em, lido_em')
    .order('ultima_msg_em', { ascending: false, nullsFirst: false }).limit(200)
  if (error) return null
  const { data: msgs } = await supabase.from('agent_conversas').select('telefone, role, conteudo, created_at')
    .order('created_at', { ascending: false }).limit(1000)
  const ultima = {}, naoLidas = {}
  const lidoPor = Object.fromEntries((data || []).map(a => [a.telefone, a.lido_em ? new Date(a.lido_em).getTime() : 0]))
  for (const m of (msgs || [])) {
    if (!ultima[m.telefone]) ultima[m.telefone] = m
    if (m.role === 'user' && new Date(m.created_at).getTime() > (lidoPor[m.telefone] ?? 0)) naoLidas[m.telefone] = (naoLidas[m.telefone] || 0) + 1
  }
  return (data || []).map(a => ({
    telefone: a.telefone, nome: a.nome || '', botPausado: a.bot_pausado, precisaHumano: a.precisa_humano, motivo: a.motivo || '',
    ultimaMsgEm: a.ultima_msg_em, ultimaMsgClienteEm: a.ultima_msg_cliente_em,
    ultima: ultima[a.telefone] || null, naoLidas: naoLidas[a.telefone] || 0,
  }))
}

export async function getConversa(telefone) {
  const { data, error } = await supabase.from('agent_conversas').select('id, role, conteudo, created_at')
    .eq('telefone', telefone).order('created_at', { ascending: false }).limit(300)
  if (error) throw error
  return (data || []).reverse()
}

export async function marcarAtendimentoLido(telefone) {
  await supabase.from('atendimentos').update({ lido_em: new Date().toISOString() }).eq('telefone', telefone)
}

// Assumir (bot quieto) ou devolver pro bot
export async function setBotPausado(telefone, pausado) {
  const upd = pausado ? { bot_pausado: true } : { bot_pausado: false, precisa_humano: false, motivo: null }
  const { error } = await supabase.from('atendimentos').update(upd).eq('telefone', telefone)
  if (error) throw error
}

// Sua resposta sai pelo número da Guaxí (Edge Function whatsapp-enviar)
export async function enviarWhatsApp(telefone, texto, { pausar = true } = {}) {
  const { error } = await supabase.functions.invoke('whatsapp-enviar', { body: { telefone, texto, pausar } })
  if (error) {
    let msg = error.message
    try { const j = await error.context?.json(); if (j?.error) msg = j.error } catch { /* mantém a mensagem padrão */ }
    throw new Error(msg)
  }
}

// Pedidos de um cliente pelo telefone (últimos dígitos)
export async function getPedidosDoTelefone(telefone) {
  const fim = String(telefone || '').replace(/\D/g, '').slice(-8)
  if (fim.length < 8) return []
  const { data } = await supabase.from('encomendas').select('id, status, pgto, data_entrega, valor, contato, tipo_entrega, envios(status, share_link)')
    .order('created_at', { ascending: false }).limit(300)
  return (data || []).filter(p => String(p.contato || '').replace(/\D/g, '').endsWith(fim)).slice(0, 5)
    .map(p => ({ id: p.id, status: p.status, pgto: p.pgto, dataEntrega: p.data_entrega, valor: p.valor, tipoEntrega: p.tipo_entrega,
      envioStatus: p.envios?.status || null, rastreio: p.envios?.share_link || null }))
}

// Contatos do Atendimento (pra ligar pedido ↔ conversa). Casa pelos últimos 8 dígitos.
export async function getContatosAtendimento() {
  const { data, error } = await supabase.from('atendimentos').select('telefone, nome, ultima_msg_cliente_em, bot_pausado')
  if (error) return []
  return (data || []).map(a => ({ telefone: a.telefone, nome: a.nome || '', ultimaMsgClienteEm: a.ultima_msg_cliente_em, botPausado: a.bot_pausado }))
}
export function acharContato(contatos, telefone) {
  const fim = String(telefone || '').replace(/\D/g, '').slice(-8)
  if (fim.length < 8) return null
  return (contatos || []).find(c => c.telefone.endsWith(fim)) || null
}
// Dá pra mandar pelo número da Guaxí agora? (janela de 24h da Meta)
export const janelaAberta = (contato) => !!contato?.ultimaMsgClienteEm && Date.now() - new Date(contato.ultimaMsgClienteEm).getTime() < 24 * 3600e3

