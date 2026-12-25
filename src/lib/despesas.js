// Categorias de despesa (tela Caixa). A chave é o que fica no banco (despesas.categoria);
// o Claude usa as mesmas chaves quando lança pelo chat.
export const CATEGORIAS_DESPESA = [
  { key: 'frete',       nome: 'Frete e entrega',       ic: '🛵' },
  { key: 'transporte',  nome: 'Transporte',            ic: '🚗', dica: 'Uber, gasolina, estacionamento' },
  { key: 'ingredientes', nome: 'Ingredientes avulsos', ic: '🧈', dica: 'o que não está cadastrado' },
  { key: 'embalagens',  nome: 'Embalagens avulsas',    ic: '📦' },
  { key: 'gas',         nome: 'Gás',                   ic: '🔥' },
  { key: 'contas',      nome: 'Luz, água, internet',   ic: '💡' },
  { key: 'aluguel',     nome: 'Aluguel',               ic: '🏠' },
  { key: 'equipamento', nome: 'Equipamentos',          ic: '🛠️' },
  { key: 'utensilios',  nome: 'Utensílios e formas',   ic: '🥄' },
  { key: 'manutencao',  nome: 'Manutenção',            ic: '🔧' },
  { key: 'marketing',   nome: 'Marketing',             ic: '📣', dica: 'anúncios, fotos, brindes' },
  { key: 'taxas',       nome: 'Taxas e tarifas',       ic: '🏦', dica: 'banco, apps, maquininha' },
  { key: 'impostos',    nome: 'Impostos',              ic: '🧾', dica: 'DAS do MEI' },
  { key: 'outros',      nome: 'Outros',                ic: '•' },
]
const POR_KEY = new Map(CATEGORIAS_DESPESA.map(c => [c.key, c]))
export const categoriaDespesa = (key) => POR_KEY.get(key) || POR_KEY.get('outros')

export const FORMAS_PAGTO = [
  { key: 'pix', nome: 'Pix' }, { key: 'credito', nome: 'Crédito' },
  { key: 'debito', nome: 'Débito' }, { key: 'dinheiro', nome: 'Dinheiro' },
]

// Frete Lalamove que de fato saiu (pago): tem pedido na Lalamove, não é teste, não foi cancelado
export const freteContou = (e) => !!e.orderId && !e.sandbox && !['CANCELED', 'FILA'].includes(e.status)
