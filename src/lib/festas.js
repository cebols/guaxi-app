// ── Tartes de Festas: montar (tamanho + escolhas) e calcular o preço ─────────
// Mesma conta do banco (submit_pedido_externo): preço do tamanho + cada escolha naquele tamanho.

export const FESTAS_PADRAO = {
  ativo: false,
  nome: 'Tarte de Festas',
  titulo: 'Escolha sua tarte de Festas',
  descricao: 'Três sabores pras Festas, em três tamanhos: 18 e 21 cm redondas e 23 cm fleurie (em pétalas). Escolha o sabor e o tamanho.',
  aviso: 'Sai congelada: guarde no freezer e tire pra degelar 3 horas antes de servir.',
  data: '2026-12-23',
  fecha_em: '2026-12-21',
  limite: 20,
  imagem: null,
  tamanhos: [
    { cm: '18', preco: 110, serve: '8 pessoas' },
    { cm: '21', preco: 140, serve: '10 a 12 pessoas' },
    { cm: '23', preco: 170, serve: '14 pessoas' },
  ],
  grupos: [
    { key: 'sabor', nome: 'Sabor', obrigatorio: true, opcoes: [
      { nome: 'Chocolate, Missô & Avelãs', descricao: 'Chocolate meio amargo com caramelo de missô e avelãs', precos: { 18: 20, 21: 27, 23: 32.5 } },
      { nome: 'Pistache & Framboesa', descricao: 'Ganache de pistache com framboesa', precos: { 18: 30, 21: 41, 23: 49 } },
      { nome: 'Limão, Manjericão & Tangerina', descricao: 'Curd de limão com manjericão e gel de tangerina', precos: { 18: 25, 21: 34, 23: 41 } },
    ] },
  ],
}

const n = (v) => Number(String(v ?? '').replace(',', '.')) || 0
export const opcoesAtivas = (g) => (g?.opcoes || []).filter(o => o.ativo !== false && String(o.nome || '').trim())

export function precoTarte(festa, cm, escolhas = {}) {
  const tam = (festa?.tamanhos || []).find(t => String(t.cm) === String(cm))
  if (!tam) return 0
  let p = n(tam.preco)
  for (const g of festa.grupos || []) {
    const op = opcoesAtivas(g).find(o => o.nome === escolhas[g.key])
    if (op) p += n(op.precos?.[cm])
  }
  return Math.round(p * 100) / 100
}

// Menor preço de um tamanho (base + a opção mais barata de cada grupo obrigatório)
export function menorPreco(festa, cm) {
  const tam = (festa?.tamanhos || []).find(t => String(t.cm) === String(cm))
  if (!tam) return 0
  let p = n(tam.preco)
  for (const g of festa.grupos || []) {
    if (!g.obrigatorio) continue
    const precos = opcoesAtivas(g).map(o => n(o.precos?.[cm]))
    if (precos.length) p += Math.min(...precos)
  }
  return Math.round(p * 100) / 100
}
export const menorPrecoGeral = (festa) => Math.min(...(festa?.tamanhos || []).map(t => menorPreco(festa, t.cm)))

export const faltaEscolher = (festa, escolhas = {}) => (festa?.grupos || []).filter(g => g.obrigatorio && !escolhas[g.key])

// Preço sugerido pros outros tamanhos pela área da tarte (r²), arredondado em R$ 0,50
export function sugerirPorArea(precoBase, cmBase, cm) {
  const f = (n(cm) / n(cmBase)) ** 2
  return Math.round(n(precoBase) * f * 2) / 2
}

export const nomeTarte = (festa, cm) => `${festa?.nome || 'Tarte de Festas'} ${cm} cm`
export const resumoEscolhas = (festa, escolhas = {}) => (festa?.grupos || []).filter(g => escolhas[g.key]).map(g => `${g.nome}: ${escolhas[g.key]}`)
export const dataCurta = (ds) => ds ? new Date(ds + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : ''
export const dataLonga = (ds) => ds ? new Date(ds + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }) : ''
