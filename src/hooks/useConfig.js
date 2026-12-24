import { loadUserConfig, saveUserConfig } from '../services/db'

let _key = 'guaxi_config'
let _cache = null  // in-memory so getConfig() stays sync

export const DEFAULT_ITENS = [
  { id: 'agua',    nome: 'Água',    valor: 0 },
  { id: 'luz',     nome: 'Luz',     valor: 0 },
  { id: 'gas',     nome: 'Gás',     valor: 0 },
  { id: 'aluguel', nome: 'Aluguel', valor: 0 },
]

export const CONFIG_DEFAULTS = {
  custoItens: DEFAULT_ITENS,
  custoFixoMensal: 0,
  unidadesProjetadas: 100,
  margem: 30,
  taxa99: 20,
  taxaIfood: 27,
  fatorDesperdicio: 0,        // % de desperdício invisível aplicado sobre custos
  embalagemDeliveryIds: [],   // embalagem IDs usadas como sacola de saída
  embalagemEncomendaIds: [],  // embalagem IDs padrão por encomenda
}

function somaItens(itens) {
  return (itens || []).reduce((s, i) => s + (parseFloat(i.valor) || 0), 0)
}

function parseRaw(raw) {
  try {
    const saved = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!saved) return null
    if (saved.rateio != null && saved.custoFixoMensal == null) {
      saved.custoFixoMensal = saved.rateio * (saved.unidadesProjetadas || CONFIG_DEFAULTS.unidadesProjetadas)
    }
    const custoItens = saved.custoItens || DEFAULT_ITENS
    const custoFixoMensal = somaItens(custoItens) || saved.custoFixoMensal || 0
    return { ...CONFIG_DEFAULTS, ...saved, custoItens, custoFixoMensal }
  } catch { return null }
}

export function initConfig(userId) {
  const userKey = userId ? `guaxi_config_${userId}` : 'guaxi_config'
  if (userId) {
    const legacy = localStorage.getItem('guaxi_config')
    const existing = localStorage.getItem(userKey)
    if (legacy && legacy !== '{}' && !existing) {
      localStorage.setItem(userKey, legacy)
    }
  }
  _key = userKey
  _cache = parseRaw(localStorage.getItem(_key)) || { ...CONFIG_DEFAULTS }
}

// Call once after login — loads from Supabase and wins over localStorage
export async function syncConfigFromSupabase() {
  try {
    const remote = await loadUserConfig()
    if (remote) {
      const parsed = parseRaw(remote)
      if (parsed) {
        _cache = parsed
        localStorage.setItem(_key, JSON.stringify(parsed))
      }
    } else {
      // No remote config yet — push localStorage data up
      const local = _cache || parseRaw(localStorage.getItem(_key))
      if (local) saveUserConfig(local)
    }
  } catch {}
}

export function getConfig() {
  if (!_cache) _cache = parseRaw(localStorage.getItem(_key)) || { ...CONFIG_DEFAULTS }
  return _cache
}

export function saveConfig(updates) {
  const next = { ...getConfig(), ...updates }
  next.custoFixoMensal = somaItens(next.custoItens)
  _cache = next
  localStorage.setItem(_key, JSON.stringify(next))
  // grava só o que mudou em cima do banco (o cache pode estar com a entrega/Pix antigos)
  loadUserConfig().catch(() => null)
    .then(remoto => saveUserConfig({ ...(remoto || next), ...updates, custoFixoMensal: next.custoFixoMensal }))
  return next
}

// Salva só alguns campos, em cima do que está no banco agora. Não sobrescreve o que
// outra aba salvou (ex.: salvar custos não pode desfazer a entrega salva antes).
export async function salvarConfigParcial(campos) {
  const remoto = (await loadUserConfig().catch(() => null)) || getConfig()
  const next = { ...remoto, ...campos }
  next.custoFixoMensal = somaItens(next.custoItens || DEFAULT_ITENS)
  await saveUserConfig(next)
  _cache = parseRaw(next) || next
  localStorage.setItem(_key, JSON.stringify(_cache))
  return _cache
}

function avgEmbCusto(cfg, embalagens, key) {
  const ids = (cfg || getConfig())[key] || []
  if (!ids.length || !embalagens?.length) return 0
  const sel = embalagens.filter(e => ids.includes(e.id))
  if (!sel.length) return 0
  return sel.reduce((s, e) => s + (e.custoUnit || 0), 0) / sel.length
}

export function getCustoSacolaDelivery(cfg, embalagens) {
  return avgEmbCusto(cfg, embalagens, 'embalagemDeliveryIds')
}

export function getCustoEmbalagemEncomenda(cfg, embalagens) {
  return avgEmbCusto(cfg, embalagens, 'embalagemEncomendaIds')
}

// Margem que vale pro produto: a dele (se tiver) → a padrão do tipo de produto → a global
export function margemDoProduto(cfg, prod) {
  const c = cfg || getConfig()
  if (prod?.margemAlvo != null && prod.margemAlvo !== '') return { pct: parseFloat(prod.margemAlvo), origem: 'produto' }
  const cat = String(prod?.categoria || '').trim()
  const m = cat && c.margensCategoria ? Object.entries(c.margensCategoria).find(([k]) => k.toLowerCase() === cat.toLowerCase()) : null
  if (m && m[1] !== '' && m[1] != null) return { pct: parseFloat(m[1]), origem: 'categoria', categoria: m[0] }
  return { pct: parseFloat(c.margem) || 0, origem: 'global' }
}

export function calcPrecos(custoTotal, cfg, custoSacola = 0, marginOverride = null) {
  const c = cfg || getConfig()
  if (!custoTotal || custoTotal <= 0) return { base: 0, p99: 0, pIfood: 0, rateio: 0, custoAjustado: 0 }
  const rateio = (c.unidadesProjetadas || 0) > 0
    ? (c.custoFixoMensal || 0) / c.unidadesProjetadas
    : 0
  const fd = Math.max(0, Math.min(100, parseFloat(c.fatorDesperdicio) || 0))
  const custoAjustado = custoTotal * (1 + fd / 100)
  const margemPct = marginOverride != null && marginOverride !== '' ? parseFloat(marginOverride) : (c.margem || 0)
  const base        = (custoAjustado + rateio) / (1 - margemPct / 100)
  const baseDelivery = (custoAjustado + rateio + custoSacola) / (1 - margemPct / 100)
  const p99    = baseDelivery / (1 - (c.taxa99    || 0) / 100)
  const pIfood = baseDelivery / (1 - (c.taxaIfood || 0) / 100)
  return { base, p99, pIfood, rateio, custoAjustado }
}
