import crypto from 'crypto'

// Helper Lalamove (assina HMAC server-side). Suporta produção e sandbox.
// - Cotação pública (frete-dias) usa PRODUÇÃO (preços reais).
// - Despacho (criar order) usa SANDBOX até virarmos a chave (não chama motorista real).
//
// Env vars:
//   Produção: LALAMOVE_API_KEY, LALAMOVE_API_SECRET, LALAMOVE_HOST (opc), LALAMOVE_MARKET (opc)
//   Sandbox : LALAMOVE_SANDBOX_KEY, LALAMOVE_SANDBOX_SECRET

const MARKET = process.env.LALAMOVE_MARKET || 'BR'

const PROD = {
  host:   process.env.LALAMOVE_HOST || 'https://rest.lalamove.com',
  key:    process.env.LALAMOVE_API_KEY,
  secret: process.env.LALAMOVE_API_SECRET,
}
const SANDBOX = {
  host:   'https://rest.sandbox.lalamove.com',
  key:    process.env.LALAMOVE_SANDBOX_KEY,
  secret: process.env.LALAMOVE_SANDBOX_SECRET,
}

const creds = (sandbox) => (sandbox ? SANDBOX : PROD)

// Tarifa mínima real da Lalamove por categoria (cotado em produção, piso 500m).
export const LALAMOVE_BASE = { LALAGO: 7.94, HATCHBACK: 9.13, CAR: 13.14 }
// Margem por pedido sobre o custo.
export const FRETE_MARGEM = Number(process.env.FRETE_MARGEM || 3)
// Veículo pela fragilidade: tudo robusto vai de moto; qualquer frágil, carro hatch.
export const VEICULO_ROBUSTO = 'LALAGO'
export const VEICULO_FRAGIL  = 'HATCHBACK'
export const veiculoPara = (frags) => (frags || []).some(f => f === 'fragil') ? VEICULO_FRAGIL : VEICULO_ROBUSTO
// Veículo escolhido no pedido (ar-condicionado, tamanho) manda; a rota usa o maior de todos
export const VEICULOS = ['LALAGO', 'HATCHBACK', 'CAR', 'VAN']
export const veiculoDoPedido = (frag, escolhido) => VEICULOS.includes(escolhido) ? escolhido : veiculoPara([frag])
export const maiorVeiculo = (lista) => (lista || []).reduce((m, v) => (VEICULOS.indexOf(v) > VEICULOS.indexOf(m) ? v : m), VEICULO_ROBUSTO)

// Preço do frete = custo real + margem (% do custo, com mínimo em R$), arredondado
// pra cima em R$ 0,50. Nunca prejuízo, lucro pequeno. Ajustável em Configurações
// (delivery.freteMargemPct / delivery.freteMargemMin).
export function precoFrete(custo, cfg = {}) {
  const pct = Number(cfg.freteMargemPct ?? 10)
  const min = Number(cfg.freteMargemMin ?? 1)
  const margem = Math.max(min, (Number(custo) || 0) * pct / 100)
  return Math.ceil(((Number(custo) || 0) + margem) * 2) / 2
}

// Piso por veículo = tarifa mínima + margem (nunca sai no prejuízo individual).
export function pisoFrete(veiculo, cfg = {}) {
  const base = LALAMOVE_BASE[veiculo] ?? LALAMOVE_BASE.CAR
  return precoFrete(base, cfg)
}

// Modo do despacho: teste (sandbox, sem motorista de verdade) ou valendo.
// Liga no app (Configurações › Delivery → delivery.lalamoveProducao). A variável
// LALAMOVE_DISPATCH_SANDBOX=false no Vercel também liga, pra tudo.
export function despachoSandbox(delivery) {
  if (process.env.LALAMOVE_DISPATCH_SANDBOX === 'false') return false
  return delivery?.lalamoveProducao !== true
}
// Envio já despachado segue no ambiente em que foi criado (trocar o modo não
// quebra o acompanhamento nem o cancelamento dos envios antigos)
export function envioSandbox(envio) {
  if (typeof envio?.sandbox === 'boolean') return envio.sandbox
  return process.env.LALAMOVE_DISPATCH_SANDBOX !== 'false'
}

export function lalamoveConfigured(sandbox = false) {
  const c = creds(sandbox)
  return Boolean(c.key && c.secret)
}

export function stopOf(lat, lng, address = 'Parada') {
  // Lalamove exige address não-vazio em toda parada (pattern '.+')
  return { coordinates: { lat: String(lat), lng: String(lng) }, address: address || 'Parada' }
}

// Telefone BR no formato E.164 (+55DDDNUMERO)
export function brPhone(raw) {
  const d = String(raw || '').replace(/\D/g, '')
  if (!d) return ''
  if (d.startsWith('55')) return `+${d}`
  return `+55${d}`
}

// Chamada genérica assinada. Retorna { status, ok, json }.
export async function lalamove(method, path, bodyObj, { sandbox = false } = {}) {
  const c = creds(sandbox)
  const timestamp = Date.now().toString()
  const body = bodyObj ? JSON.stringify(bodyObj) : ''
  const rawSignature = `${timestamp}\r\n${method}\r\n${path}\r\n\r\n${body}`
  const signature    = crypto.createHmac('sha256', c.secret).update(rawSignature).digest('hex')
  const token        = `${c.key}:${timestamp}:${signature}`

  const resp = await fetch(`${c.host}${path}`, {
    method,
    headers: {
      Authorization: `hmac ${token}`,
      Market: MARKET,
      'Content-Type': 'application/json',
    },
    body: body || undefined,
  })
  const text = await resp.text()
  let json
  try { json = JSON.parse(text) } catch { json = { raw: text } }
  return { status: resp.status, ok: resp.ok, json }
}

// Atalho: total de uma cotação multi-stop (ou lança). Usado pelo frete-dias (prod).
export async function quoteTotal(stops, serviceType = 'CAR', language = 'pt_BR', opts = {}) {
  const { ok, status, json } = await lalamove('POST', '/v3/quotations', { data: { serviceType, language, stops } }, opts)
  if (!ok) throw new Error(json?.errors?.[0]?.message || `Lalamove HTTP ${status}`)
  return Number(json?.data?.priceBreakdown?.total)
}
