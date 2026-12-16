// ── Tartes de Festas: montar (tamanho + escolhas) e calcular o preço ─────────
// Mesma conta do banco (submit_pedido_externo): preço do tamanho + cada escolha naquele tamanho.

export const FESTAS_PADRAO = {
  ativo: false,
  nome: 'Tarte de Festas',
  titulo: 'Monte sua tarte de Festas',
  descricao: 'Todas levam massa sablé e base crocante de amêndoas com raspas de limão. Você escolhe o tamanho, o recheio e a finalização.',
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
    { key: 'recheio', nome: 'Recheio', obrigatorio: true, opcoes: [
      { nome: 'Ganache de pistache', precos: { 18: 25, 21: 34, 23: 41 } },
      { nome: 'Ganache de tangerina', precos: { 18: 18, 21: 24.5, 23: 29.5 } },
      { nome: 'Ganache de chocolate', precos: { 18: 15, 21: 20.5, 23: 24.5 } },
    ] },
    { key: 'finalizacao', nome: 'Finalização', obrigatorio: true, opcoes: [
      { nome: 'Caramelo salgado', precos: { 18: 12, 21: 16.5, 23: 19.5 } },
      { nome: 'Pasta de pistache pura', precos: { 18: 20, 21: 27, 23: 32.5 } },
      { nome: 'Ganache montada de manjericão', precos: { 18: 15, 21: 20.5, 23: 24.5 } },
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
