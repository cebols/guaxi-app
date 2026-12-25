-- =============================================================================
-- GUAXI APP — Banco completo (Supabase)
-- =============================================================================
-- COMO USAR
--   Cole este arquivo INTEIRO no SQL Editor do Supabase e clique em Run.
--   Pode rodar quantas vezes quiser: só cria o que falta e atualiza funções.
--   Nunca apaga dados. Sempre que o app mudar, este arquivo é atualizado —
--   é só colar e rodar de novo (substitui todos os SQLs avulsos).
--
-- ÍNDICE
--   1. Extensões
--   2. Tabelas
--   3. Colunas adicionadas com o tempo (atualiza bancos antigos)
--   4. Segurança (RLS: cada usuário só vê os próprios dados; arquivos)
--   5. Funções do app e do cardápio online
--   6. Lembrete de fim do dia (push + agendamento)
--   7. Ajustes de dados (migrações seguras, só agem uma vez)
--   8. Recarregar a API
-- =============================================================================


-- =============================================================================
-- 1. EXTENSÕES
-- =============================================================================
CREATE EXTENSION IF NOT EXISTS pg_cron;   -- agendamento (lembrete push)
CREATE EXTENSION IF NOT EXISTS pg_net;    -- chamadas HTTP de dentro do banco
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;  -- assinatura do frete


-- =============================================================================
-- 2. TABELAS
-- =============================================================================

-- ── Insumos, embalagens e fornecedores ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS insumos (
  id            bigserial primary key,
  nome          text not null,
  categoria     text    default '',
  unidade       text    default 'g',
  custo_emb     numeric default 0,
  custo_unit    numeric default 0,
  estoque_atual numeric,
  estoque_min   numeric default 0,
  fornecedor    text    default '',
  telefone      text    default '',
  whatsapp      text    default '',
  peso_emb      numeric default 0,
  peso_un       numeric,
  link_compra   text    default '',
  marca         text    default '',
  user_id       uuid    default auth.uid() references auth.users(id) on delete cascade,
  created_at    timestamptz default now()
);

CREATE TABLE IF NOT EXISTS insumo_fornecedores (
  id          bigserial primary key,
  insumo_id   bigint not null,
  marca       text    default '',
  fornecedor  text    default '',
  peso_emb    numeric default 0,
  custo_emb   numeric default 0,
  custo_unit  numeric default 0,
  link_compra text    default '',
  telefone    text    default '',
  user_id     uuid    default auth.uid() references auth.users(id) on delete cascade,
  created_at  timestamptz default now()
);

-- Histórico semanal do custo dos insumos
CREATE TABLE IF NOT EXISTS insumo_cost_history (
  insumo_id  bigint  not null references insumos(id) on delete cascade,
  week       date    not null,
  custo_unit numeric not null default 0,
  user_id    uuid    default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz default now(),
  primary key (user_id, insumo_id, week)
);
CREATE INDEX IF NOT EXISTS idx_ich_user_week ON insumo_cost_history (user_id, week DESC);

CREATE TABLE IF NOT EXISTS embalagens (
  id            bigserial primary key,
  nome          text not null,
  categoria     text    default '',
  custo_unit    numeric default 0,
  estoque_atual numeric,
  estoque_min   numeric default 0,
  fornecedor    text    default '',
  telefone      text    default '',
  whatsapp      text    default '',
  qtd_compra    numeric default 0,
  custo_compra  numeric default 0,
  link_compra   text    default '',
  user_id       uuid    default auth.uid() references auth.users(id) on delete cascade,
  created_at    timestamptz default now()
);

CREATE TABLE IF NOT EXISTS embalagem_fornecedores (
  id           bigserial primary key,
  embalagem_id bigint not null references embalagens(id) on delete cascade,
  fornecedor   text not null default '',
  qtd_compra   numeric not null default 0,
  custo_compra numeric not null default 0,
  custo_unit   numeric not null default 0,
  link_compra  text default '',
  telefone     text default '',
  user_id      uuid default auth.uid() references auth.users(id) on delete cascade,
  created_at   timestamptz default now()
);
CREATE INDEX IF NOT EXISTS idx_emb_forn_emb_id ON embalagem_fornecedores (embalagem_id);

-- ── Receitas ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS receitas (
  id            bigserial primary key,
  nome          text not null,
  tipo          text    default 'Outro',
  rendimento    numeric default 0,
  custo_total   numeric default 0,
  custo_unid    numeric default 0,
  peso_liquido  numeric,
  unidade_gera  text    default 'un',
  fator_perda        numeric default null,
  instrucoes         text    default null,
  tempo_forno        integer default null,
  temp_forno         integer default null,
  tempo_resfriamento integer default null,
  tipo_resfriamento  text    default null,
  user_id       uuid    default auth.uid() references auth.users(id) on delete cascade,
  created_at    timestamptz default now()
);

CREATE TABLE IF NOT EXISTS receita_ingredientes (
  id          bigserial primary key,
  receita_id  bigint references receitas(id) on delete cascade,
  insumo_nome text not null,
  quantidade  numeric default 0,
  unidade     text    default 'g',
  insumo_id   bigint  references insumos(id) on delete set null,
  user_id     uuid    default auth.uid() references auth.users(id) on delete cascade
);

-- ── Produtos ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS produtos (
  id              bigserial primary key,
  nome            text not null,
  custo_total     numeric default 0,
  preco_sugerido  numeric default 0,
  preco_praticado numeric,
  composicao      jsonb,
  preco_direta    numeric,
  preco_99        numeric,
  preco_ifood     numeric,
  tipo            text    default 'produto',
  fragilidade     text    default 'robusto',  -- 'robusto' (moto) | 'fragil' (carro)
  custo_direto    numeric,
  fornecedor      text    default '',
  whatsapp        text    default '',
  link_compra     text    default '',
  estoque_atual   numeric,
  estoque_min     numeric default 0,
  user_id         uuid    default auth.uid() references auth.users(id) on delete cascade,
  created_at      timestamptz default now()
);

CREATE TABLE IF NOT EXISTS produto_receitas (
  id          bigserial primary key,
  produto_id  bigint references produtos(id) on delete cascade,
  receita_id  bigint references receitas(id) on delete cascade,
  quantidade  numeric default 1,
  user_id     uuid    default auth.uid() references auth.users(id) on delete cascade
);

CREATE TABLE IF NOT EXISTS produto_embalagens (
  id           bigserial primary key,
  produto_id   bigint references produtos(id) on delete cascade,
  embalagem_id bigint references embalagens(id) on delete cascade,
  quantidade   numeric default 1,
  user_id      uuid    default auth.uid() references auth.users(id) on delete cascade
);

-- Prontidão: unidades por etapa (freezer, degelo, reassadas...).
-- produtos.prontidao = { fluxo, embalar, etapas: { <etapa>: { meta, tempoH, validadeH } }, noPedido }
-- produtos.estoque_atual = soma dos lotes.
CREATE TABLE IF NOT EXISTS prontidao_lotes (
  id          bigserial primary key,
  produto_id  bigint not null references produtos(id) on delete cascade,
  etapa       text not null,
  qtd         numeric not null default 0,
  entrou_em   timestamptz not null default now(),
  user_id     uuid default auth.uid() references auth.users(id) on delete cascade
);
CREATE INDEX IF NOT EXISTS prontidao_lotes_produto ON prontidao_lotes(produto_id, etapa);

-- "Avise-me quando voltar" (cardápio online)
CREATE TABLE IF NOT EXISTS interesses (
  id          bigserial primary key,
  user_id     uuid references auth.users(id) on delete cascade,
  produto_id  bigint references produtos(id) on delete cascade,
  nome        text,
  telefone    text not null,
  created_at  timestamptz default now(),
  avisado_em  timestamptz
);

-- ── Pedidos, envios e vendas ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS encomendas (
  id           text primary key,
  data_entrega date,
  cliente      text not null,
  contato      text    default '',
  canal        text    default 'WhatsApp',
  endereco     text    default '',
  embalagem    text    default '',
  valor        numeric default 0,
  sinal        numeric default 0,
  pgto         text    default 'Aguardando',
  status       text    default 'Pendente',
  obs          text    default '',
  tipo_entrega text    default 'Retirada',
  frete        numeric default 0,
  user_id      uuid    default auth.uid() references auth.users(id) on delete cascade,
  created_at   timestamptz default now()
);

CREATE TABLE IF NOT EXISTS encomenda_itens (
  id           bigserial primary key,
  encomenda_id text references encomendas(id) on delete cascade,
  produto      text not null,
  quantidade   numeric default 1,
  preco_unit   numeric default 0,
  user_id      uuid    default auth.uid() references auth.users(id) on delete cascade
);

-- Despacho Lalamove: 1 envio = 1+ pedidos agrupados
CREATE TABLE IF NOT EXISTS envios (
  id            bigserial primary key,
  user_id       uuid    default auth.uid() references auth.users(id) on delete cascade,
  data_entrega  date,
  veiculo       text    default 'CAR',
  status        text    default 'FILA',   -- FILA | ASSIGNING_DRIVER | ON_GOING | PICKED_UP | COMPLETED | CANCELED
  quotation_id  text,
  order_id      text,
  share_link    text,
  price_total   numeric default 0,
  driver_nome   text,
  driver_phone  text,
  driver_plate  text,
  created_at    timestamptz default now()
);

CREATE TABLE IF NOT EXISTS clientes (
  id         uuid primary key default gen_random_uuid(),
  nome       text not null,
  telefone   text    default '',
  obs        text    default '',
  user_id    uuid    default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz default now()
);

CREATE TABLE IF NOT EXISTS compras (
  id         uuid primary key default gen_random_uuid(),
  tipo       text not null,
  item_id    text,
  item_nome  text not null,
  unidade    text    default '',
  quantidade numeric not null,
  preco_unit numeric default 0,
  total      numeric default 0,
  data       date not null,
  user_id    uuid    default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz default now()
);

CREATE TABLE IF NOT EXISTS vendas (
  id           bigserial primary key,
  data         date not null default current_date,
  produto_nome text not null,
  produto_id   bigint references produtos(id) on delete set null,
  quantidade   numeric not null default 1,
  preco_unit   numeric not null,
  plataforma   text    not null default 'Direta',
  custo_unit   numeric default 0,
  user_id      uuid    default auth.uid() references auth.users(id) on delete cascade,
  created_at   timestamptz default now()
);

-- ── Produção (planejamento / mise en place) ──────────────────────────────────
CREATE TABLE IF NOT EXISTS producoes (
  id         bigserial primary key,
  user_id    uuid default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz default now()
);

CREATE TABLE IF NOT EXISTS producao_itens (
  id               bigserial primary key,
  producao_id      bigint not null references producoes(id) on delete cascade,
  tipo             text default 'receita',     -- 'receita' | 'produto'
  receita_id       bigint,
  receita_nome     text,
  produto_id       bigint,
  produto_nome     text,
  quantidade       numeric not null default 1,
  modo             text default 'doses',       -- 'doses' | 'peso_liquido' | 'unidades'
  valor_alvo       numeric,
  rendimento_total numeric,
  unidade_gera     text default 'un',
  snapshot         jsonb
);

-- Ponto de restauração criado a cada contagem confirmada.
-- itens: [{ id, nome, quantidade, unidade }]
CREATE TABLE IF NOT EXISTS contagem_snapshots (
  id         uuid        DEFAULT gen_random_uuid() PRIMARY KEY,
  created_at timestamptz DEFAULT now(),
  user_id    uuid        REFERENCES auth.users(id) ON DELETE CASCADE,
  tipo       text        NOT NULL, -- 'insumos' | 'embalagens' | 'produtos'
  itens      jsonb       NOT NULL DEFAULT '[]'
);

-- ── Conta e configurações ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_config (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  config     jsonb not null default '{}',
  updated_at timestamptz default now()
);

CREATE TABLE IF NOT EXISTS profiles (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  nome_loja TEXT DEFAULT '',
  estado TEXT DEFAULT 'SP',
  canais TEXT[] DEFAULT '{"direto"}',
  onboarding_done BOOLEAN DEFAULT FALSE,
  checklist_dismissed BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Lembrete de fim do dia: uma linha por aparelho inscrito
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id             bigserial primary key,
  user_id        uuid default auth.uid() references auth.users(id) on delete cascade,
  endpoint       text unique not null,
  p256dh         text not null,
  auth           text not null,
  hora_lembrete  text default '21:00',
  fuso           text default 'America/Sao_Paulo',
  aparelho       text,
  ativo          boolean default true,
  ultimo_envio   date,
  created_at     timestamptz default now()
);

-- Cardápio público antigo (link fixo por loja). O cardápio novo é /pedido/<loja>.
CREATE TABLE IF NOT EXISTS cardapios (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL UNIQUE,
  nome_loja  TEXT,
  dados      JSONB NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Agente WhatsApp: histórico de conversas (só service_role acessa)
CREATE TABLE IF NOT EXISTS agent_conversas (
  id         bigserial primary key,
  telefone   text        not null,
  role       text        not null check (role in ('user', 'assistant')),
  conteudo   text        not null,
  created_at timestamptz default now()
);
CREATE INDEX IF NOT EXISTS idx_agent_conversas_tel_created ON agent_conversas (telefone, created_at DESC);

-- Atendimento do WhatsApp: um registro por cliente (telefone)
CREATE TABLE IF NOT EXISTS atendimentos (
  telefone              text primary key,
  user_id               uuid references auth.users(id) on delete cascade,
  nome                  text,
  bot_pausado           boolean not null default false,  -- você assumiu: o bot não responde
  precisa_humano        boolean not null default false,  -- o bot chamou você
  motivo                text,
  ultima_msg_em         timestamptz,
  ultima_msg_cliente_em timestamptz,                     -- janela de 24h da Meta pra responder
  lido_em               timestamptz,
  created_at            timestamptz default now()
);


-- ── Cupons e Indica e ganha ───────────────────────────────────────────────────
-- Cupom criado pela dona (% ou R$, mínimo, validade, limite de usos)
CREATE TABLE IF NOT EXISTS cupons (
  id             bigserial primary key,
  user_id        uuid default auth.uid() references auth.users(id) on delete cascade,
  codigo         text not null,
  tipo           text not null default 'pct',      -- pct | valor
  valor          numeric not null default 0,
  minimo         numeric not null default 0,
  valido_ate     date,
  limite_usos    int,
  um_por_cliente boolean not null default true,
  ativo          boolean not null default true,
  created_at     timestamptz default now()
);
CREATE UNIQUE INDEX IF NOT EXISTS cupons_codigo ON cupons(user_id, upper(codigo));
-- Código pessoal de cada cliente (pelo WhatsApp: 8 últimos dígitos)
CREATE TABLE IF NOT EXISTS codigos_indicacao (
  id         bigserial primary key,
  user_id    uuid default auth.uid() references auth.users(id) on delete cascade,
  tel8       text not null,
  nome       text,
  codigo     text not null,
  created_at timestamptz default now()
);
CREATE UNIQUE INDEX IF NOT EXISTS codigos_indicacao_tel ON codigos_indicacao(user_id, tel8);
CREATE UNIQUE INDEX IF NOT EXISTS codigos_indicacao_cod ON codigos_indicacao(user_id, codigo);
-- Cada amigo que chegou por um código: pendente → liberado (na entrega) | limite | cancelado
CREATE TABLE IF NOT EXISTS indicacoes (
  id          bigserial primary key,
  user_id     uuid default auth.uid() references auth.users(id) on delete cascade,
  codigo      text not null,
  dono_tel8   text not null,
  amigo_tel8  text,
  amigo_nome  text,
  pedido_id   text,
  status      text not null default 'pendente',
  liberado_em timestamptz,
  created_at  timestamptz default now()
);
-- Crédito do cliente (ganho por indicar, ou devolvido de pedido cancelado). Usa do que vence antes.
CREATE TABLE IF NOT EXISTS creditos (
  id           bigserial primary key,
  user_id      uuid default auth.uid() references auth.users(id) on delete cascade,
  tel8         text not null,
  valor        numeric not null,
  saldo        numeric not null,
  motivo       text,
  pedido_id    text,
  indicacao_id bigint,
  expira_em    date not null,
  created_at   timestamptz default now()
);
CREATE INDEX IF NOT EXISTS creditos_tel ON creditos(user_id, tel8);

-- Perdas: o que foi pro lixo (ou comido) — na produção (desmoldar, quebrou) ou
-- depois de pronto (caiu, venceu). custo_unit = custo do produto na hora da perda
-- (sem a embalagem quando ainda não estava embalado).
CREATE TABLE IF NOT EXISTS perdas (
  id               bigserial primary key,
  user_id          uuid default auth.uid() references auth.users(id) on delete cascade,
  produto_id       bigint references produtos(id) on delete set null,
  produto_nome     text not null,
  qtd              numeric not null check (qtd > 0),
  custo_unit       numeric not null default 0,
  motivo           text not null default 'outro',   -- desmoldar | quebrou | caiu | vencido | consumo | outro
  momento          text not null default 'depois',  -- producao | depois
  etapa            text,
  producao_item_id bigint,
  obs              text,
  created_at       timestamptz default now()
);
CREATE INDEX IF NOT EXISTS perdas_data ON perdas(user_id, created_at);

-- Visitas ao cardápio online (analytics próprio, sem terceiros). Uma linha por visita
-- (aba aberta); o cardápio manda um "ping" ao entrar, a cada ~25s e a cada passo
-- (abriu doce, carrinho, checkout, pedido). visitante = id aleatório do aparelho.
CREATE TABLE IF NOT EXISTS visitas (
  id              uuid primary key,
  user_id         uuid references auth.users(id) on delete cascade,
  visitante       text not null,
  tel8            text,            -- quando dá pra saber quem é (comprou nesse aparelho, link com código, digitou no checkout)
  nome            text,
  origem          text,            -- instagram | whatsapp | link (código da Guaxí) | convite | facebook | google | direto | outro
  ref             text,            -- código do link (links_cliente)
  cupom           text,
  etapa           text not null default 'entrou',   -- entrou | produto | carrinho | checkout | pedido | pago
  carrinho        jsonb,           -- [{ id, nome, qtd, preco }]
  valor           numeric not null default 0,
  produtos_vistos jsonb not null default '[]'::jsonb,
  pedido_id       text,
  aparelho        text,
  inicio          timestamptz not null default now(),
  ultimo          timestamptz not null default now(),
  lembrado_em     timestamptz,     -- GuaxiMina mandou o lembrete do carrinho
  chamado_em      timestamptz      -- a dona chamou pelo painel
);
CREATE INDEX IF NOT EXISTS visitas_ultimo ON visitas(user_id, ultimo DESC);
CREATE INDEX IF NOT EXISTS visitas_tel ON visitas(user_id, tel8);

-- Código curto por cliente pros links que a Guaxí manda (?c=CODIGO): quem clica é reconhecido
CREATE TABLE IF NOT EXISTS links_cliente (
  user_id    uuid references auth.users(id) on delete cascade,
  codigo     text not null,
  tel8       text not null,
  nome       text,
  created_at timestamptz default now(),
  primary key (user_id, codigo)
);
CREATE UNIQUE INDEX IF NOT EXISTS links_cliente_tel ON links_cliente(user_id, tel8);

-- Despesas: tudo que sai do caixa e não é compra de insumo/embalagem cadastrada
-- (frete pago por fora, gás, luz, equipamento, marketing, taxas…). Tela Caixa.
-- origem = 'chat' quando o Claude lança pelo chat (print/ditado).
CREATE TABLE IF NOT EXISTS despesas (
  id         bigserial primary key,
  user_id    uuid default auth.uid() references auth.users(id) on delete cascade,
  data       date not null default current_date,
  valor      numeric not null check (valor >= 0),
  categoria  text not null default 'outros',
  descricao  text not null default '',
  fornecedor text,
  pago_com   text,                               -- pix | credito | debito | dinheiro
  origem     text not null default 'app',        -- app | chat
  created_at timestamptz default now()
);
CREATE INDEX IF NOT EXISTS despesas_data ON despesas(user_id, data);

-- =============================================================================
-- 3. COLUNAS ADICIONADAS COM O TEMPO (bancos criados antes ficam atualizados)
-- =============================================================================

-- insumos
ALTER TABLE insumos ADD COLUMN IF NOT EXISTS peso_emb    numeric default 0;
ALTER TABLE insumos ADD COLUMN IF NOT EXISTS peso_un     numeric;
ALTER TABLE insumos ADD COLUMN IF NOT EXISTS link_compra text default '';
ALTER TABLE insumos ADD COLUMN IF NOT EXISTS marca       text default '';
ALTER TABLE insumos ADD COLUMN IF NOT EXISTS user_id     uuid default auth.uid() references auth.users(id) on delete cascade;
ALTER TABLE insumos ADD COLUMN IF NOT EXISTS imagem_url  text;
-- Ingredientes derivados (ovo → clara + gema): parent_fator = fração do peso do pai
ALTER TABLE insumos ADD COLUMN IF NOT EXISTS parent_insumo_id bigint REFERENCES insumos(id) ON DELETE SET NULL;
ALTER TABLE insumos ADD COLUMN IF NOT EXISTS parent_fator     numeric DEFAULT NULL;

ALTER TABLE insumo_fornecedores ADD COLUMN IF NOT EXISTS link_compra text default '';
ALTER TABLE insumo_fornecedores ADD COLUMN IF NOT EXISTS telefone    text default '';
ALTER TABLE insumo_fornecedores ADD COLUMN IF NOT EXISTS user_id     uuid default auth.uid() references auth.users(id) on delete cascade;

-- embalagens
ALTER TABLE embalagens ADD COLUMN IF NOT EXISTS qtd_compra   numeric default 0;
ALTER TABLE embalagens ADD COLUMN IF NOT EXISTS custo_compra numeric default 0;
ALTER TABLE embalagens ADD COLUMN IF NOT EXISTS link_compra  text default '';
ALTER TABLE embalagens ADD COLUMN IF NOT EXISTS user_id      uuid default auth.uid() references auth.users(id) on delete cascade;

-- receitas
ALTER TABLE receitas ADD COLUMN IF NOT EXISTS peso_liquido       numeric;
ALTER TABLE receitas ADD COLUMN IF NOT EXISTS unidade_gera       text default 'un';
ALTER TABLE receitas ADD COLUMN IF NOT EXISTS fator_perda        numeric default null;
ALTER TABLE receitas ADD COLUMN IF NOT EXISTS instrucoes         text default null;
ALTER TABLE receitas ADD COLUMN IF NOT EXISTS tempo_forno        integer default null;
ALTER TABLE receitas ADD COLUMN IF NOT EXISTS temp_forno         integer default null;
ALTER TABLE receitas ADD COLUMN IF NOT EXISTS tempo_resfriamento integer default null;
ALTER TABLE receitas ADD COLUMN IF NOT EXISTS tipo_resfriamento  text default null;
ALTER TABLE receitas ADD COLUMN IF NOT EXISTS user_id            uuid default auth.uid() references auth.users(id) on delete cascade;
ALTER TABLE receitas ADD COLUMN IF NOT EXISTS porcoes            integer;               -- custo por porção
ALTER TABLE receitas ADD COLUMN IF NOT EXISTS imagem_url         text;
ALTER TABLE receitas ADD COLUMN IF NOT EXISTS estoque_atual      numeric;               -- estoque de preparos
ALTER TABLE receitas ADD COLUMN IF NOT EXISTS estoque_min        numeric default 0;
ALTER TABLE receitas ADD COLUMN IF NOT EXISTS tem_ferver         boolean default false;
ALTER TABLE receitas ADD COLUMN IF NOT EXISTS qtd_por_unidade    numeric default null;  -- receita em unidades (null = em peso)
ALTER TABLE receitas ADD COLUMN IF NOT EXISTS tempos_forno       jsonb default null;    -- [{tempo, temperatura}]
-- Proporções: ingrediente que vale 100% (i:<insumoId> / r:<subReceitaId> / n:<nome>). Null = o de maior peso.
ALTER TABLE receitas ADD COLUMN IF NOT EXISTS proporcao_base     text;

ALTER TABLE receita_ingredientes ADD COLUMN IF NOT EXISTS insumo_id      bigint references insumos(id) on delete set null;
ALTER TABLE receita_ingredientes ADD COLUMN IF NOT EXISTS sub_receita_id bigint;  -- sem FK, evita ciclo no PostgREST
ALTER TABLE receita_ingredientes ADD COLUMN IF NOT EXISTS user_id        uuid default auth.uid() references auth.users(id) on delete cascade;

-- produtos
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS composicao   jsonb;
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS preco_direta numeric;
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS preco_99     numeric;
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS preco_ifood  numeric;
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS tipo         text default 'produto';
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS fragilidade  text default 'robusto';
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS custo_direto numeric;
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS fornecedor   text default '';
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS whatsapp     text default '';
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS link_compra  text default '';
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS estoque_atual numeric;
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS estoque_min  numeric default 0;
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS secao        text default '';       -- seção do cardápio
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS margem_alvo  numeric default null;
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS user_id      uuid default auth.uid() references auth.users(id) on delete cascade;
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS imagem_url   text;                  -- capa
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS descricao    text;                  -- texto do cardápio online
-- No cardápio: os que já existiam ficaram ativos; novos nascem fora do cardápio
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS ativo        boolean NOT NULL DEFAULT true;
ALTER TABLE produtos ALTER COLUMN ativo SET DEFAULT false;
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS fornada      integer;               -- unidades por produção
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS prontidao    jsonb;                 -- fluxo do Prontidão
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS midias       jsonb;                 -- [{ tipo: 'imagem'|'video', url, poster? }]
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS ordem        int;
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS categoria    text;                  -- tipo de produto (margem padrão em Configurações › Custos)                   -- posição na seção do cardápio

ALTER TABLE produto_receitas   ADD COLUMN IF NOT EXISTS user_id uuid default auth.uid() references auth.users(id) on delete cascade;
ALTER TABLE produto_embalagens ADD COLUMN IF NOT EXISTS user_id uuid default auth.uid() references auth.users(id) on delete cascade;

-- encomendas (pedidos)
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS tipo_entrega text default 'Retirada';
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS frete        numeric default 0;
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS user_id      uuid default auth.uid() references auth.users(id) on delete cascade;
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS data_pago    date;
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS entrega_lat  numeric;
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS entrega_lng  numeric;
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS entrega_frag text default 'robusto';
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS entrega_veiculo text;   -- escolhido pela dona (LALAGO|HATCHBACK|CAR|VAN); null = pela fragilidade
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS envio_id     bigint references envios(id) on delete set null;
-- Pedido aberto só reserva; ao virar Entregue o app baixa do estoque e marca isto
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS estoque_baixado boolean NOT NULL DEFAULT false;
-- Período da entrega: manha (9–12h) | tarde (12–18h) | noite (18–22h); null = a combinar
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS periodo text;
-- Rastreio da Lalamove pelo WhatsApp da Guaxí quando o motorista sai com o pedido
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS rastreio_auto       boolean NOT NULL DEFAULT true;
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS rastreio_enviado_em timestamptz;
-- Envios: uma rota da Lalamove por dia + período
ALTER TABLE envios ADD COLUMN IF NOT EXISTS periodo text;
-- Lalamove: o envio saiu em modo teste (sandbox) ou valendo — status e cancelamento seguem o mesmo
ALTER TABLE envios ADD COLUMN IF NOT EXISTS sandbox boolean;
ALTER TABLE envios ADD COLUMN IF NOT EXISTS gorjeta numeric NOT NULL DEFAULT 0;
ALTER TABLE envios ADD COLUMN IF NOT EXISTS extras jsonb;   -- opções extras da Lalamove escolhidas no despacho (specialRequests)   -- taxa de prioridade paga na Lalamove (somada)
-- Segredo do aparelho do cliente (cardápio): com ele o cliente vê os próprios pedidos sem login
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS chave_cliente text;
CREATE INDEX IF NOT EXISTS encomendas_chave_cliente ON encomendas(chave_cliente) WHERE chave_cliente IS NOT NULL;
-- Pix automático (Mercado Pago, função pix-mercadopago): a cobrança do pedido e quando caiu
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS pix_mp_id     text;
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS pix_codigo    text;
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS pix_valor     numeric;
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS pix_expira_em timestamptz;
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS pix_pago_em   timestamptz;
-- Pedido do cardápio com Pix gerado: segura o estoque até aqui (2h); sem pagar, cancela sozinho
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS aguarda_pix_ate timestamptz;
-- Desconto do cardápio (nunca no frete): cupom, indicação de amigo ou crédito
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS cupom_codigo  text;
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS desconto      numeric NOT NULL DEFAULT 0;
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS desconto_tipo text;   -- cupom | indicacao | credito
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS forma_pgto text;
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS entregue_em timestamptz;
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS aviso_dia_em timestamptz;    -- mandou "seu pedido é hoje" (cron da manhã)
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS pago_com text;
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS devolvido  numeric NOT NULL DEFAULT 0;      -- total devolvido no Pix (frete que ficou mais barato, sobra)
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS devolucoes jsonb NOT NULL DEFAULT '[]'::jsonb; -- [{ valor, motivo, em, id }] (Mercado Pago)         -- pix | dinheiro | debito | credito (taxa do cartão nas contas)   -- quando virou Entregue (Início: "saiu hoje")
ALTER TABLE visitas ADD COLUMN IF NOT EXISTS telefone text;          -- WhatsApp inteiro (só dígitos), pra chamar do painel
ALTER TABLE links_cliente ADD COLUMN IF NOT EXISTS telefone text;      -- pix | cartao (só retirada: paga na hora, na maquininha)

ALTER TABLE encomenda_itens ADD COLUMN IF NOT EXISTS user_id    uuid default auth.uid() references auth.users(id) on delete cascade;
ALTER TABLE encomenda_itens ADD COLUMN IF NOT EXISTS produto_id bigint references produtos(id) on delete set null;

ALTER TABLE clientes ADD COLUMN IF NOT EXISTS user_id uuid default auth.uid() references auth.users(id) on delete cascade;
ALTER TABLE compras  ADD COLUMN IF NOT EXISTS user_id uuid default auth.uid() references auth.users(id) on delete cascade;
ALTER TABLE vendas   ADD COLUMN IF NOT EXISTS user_id uuid default auth.uid() references auth.users(id) on delete cascade;
-- compras e contagens lançadas pelo chat (origem 'chat') e de quem comprou
ALTER TABLE compras            ADD COLUMN IF NOT EXISTS origem     text default 'app';
ALTER TABLE compras            ADD COLUMN IF NOT EXISTS fornecedor text;
ALTER TABLE compras            ADD COLUMN IF NOT EXISTS obs        text;
ALTER TABLE contagem_snapshots ADD COLUMN IF NOT EXISTS origem     text;   -- null = app | chat | chat-antes

-- produção
ALTER TABLE producoes      ADD COLUMN IF NOT EXISTS checks       jsonb default '[]'::jsonb;
ALTER TABLE producao_itens ALTER COLUMN receita_nome DROP NOT NULL;
ALTER TABLE producao_itens ADD COLUMN IF NOT EXISTS tipo         text default 'receita';
ALTER TABLE producao_itens ADD COLUMN IF NOT EXISTS produto_id   bigint;
ALTER TABLE producao_itens ADD COLUMN IF NOT EXISTS produto_nome text;
ALTER TABLE producao_itens ADD COLUMN IF NOT EXISTS modo         text default 'doses';
ALTER TABLE producao_itens ADD COLUMN IF NOT EXISTS valor_alvo   numeric;
ALTER TABLE producao_itens ADD COLUMN IF NOT EXISTS snapshot     jsonb;
ALTER TABLE producao_itens ALTER COLUMN quantidade TYPE numeric;   -- doses fracionárias

-- conta
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS avatar_url text;

-- conversas do WhatsApp: dono da conversa + mensagens suas ('humano') além das do cliente e do bot
ALTER TABLE agent_conversas ADD COLUMN IF NOT EXISTS user_id uuid references auth.users(id) on delete cascade;
ALTER TABLE agent_conversas DROP CONSTRAINT IF EXISTS agent_conversas_role_check;
ALTER TABLE agent_conversas ADD CONSTRAINT agent_conversas_role_check CHECK (role in ('user', 'assistant', 'humano'));


-- =============================================================================
-- 4. SEGURANÇA (RLS) — cada usuário só lê/escreve as próprias linhas
-- =============================================================================
ALTER TABLE insumos                ENABLE ROW LEVEL SECURITY;
ALTER TABLE insumo_fornecedores    ENABLE ROW LEVEL SECURITY;
ALTER TABLE insumo_cost_history    ENABLE ROW LEVEL SECURITY;
ALTER TABLE embalagens             ENABLE ROW LEVEL SECURITY;
ALTER TABLE embalagem_fornecedores ENABLE ROW LEVEL SECURITY;
ALTER TABLE receitas               ENABLE ROW LEVEL SECURITY;
ALTER TABLE receita_ingredientes   ENABLE ROW LEVEL SECURITY;
ALTER TABLE produtos               ENABLE ROW LEVEL SECURITY;
ALTER TABLE produto_receitas       ENABLE ROW LEVEL SECURITY;
ALTER TABLE produto_embalagens     ENABLE ROW LEVEL SECURITY;
ALTER TABLE prontidao_lotes        ENABLE ROW LEVEL SECURITY;
ALTER TABLE interesses             ENABLE ROW LEVEL SECURITY;
ALTER TABLE cupons                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE codigos_indicacao      ENABLE ROW LEVEL SECURITY;
ALTER TABLE indicacoes             ENABLE ROW LEVEL SECURITY;
ALTER TABLE creditos               ENABLE ROW LEVEL SECURITY;
ALTER TABLE perdas                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE despesas               ENABLE ROW LEVEL SECURITY;
ALTER TABLE visitas                ENABLE ROW LEVEL SECURITY;
ALTER TABLE links_cliente          ENABLE ROW LEVEL SECURITY;
ALTER TABLE encomendas             ENABLE ROW LEVEL SECURITY;
ALTER TABLE encomenda_itens        ENABLE ROW LEVEL SECURITY;
ALTER TABLE envios                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE clientes               ENABLE ROW LEVEL SECURITY;
ALTER TABLE compras                ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendas                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE producoes              ENABLE ROW LEVEL SECURITY;
ALTER TABLE producao_itens         ENABLE ROW LEVEL SECURITY;
ALTER TABLE contagem_snapshots     ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_config            ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles               ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_subscriptions     ENABLE ROW LEVEL SECURITY;
ALTER TABLE cardapios              ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_conversas        ENABLE ROW LEVEL SECURITY;  -- o bot grava com service_role; o dono lê
ALTER TABLE atendimentos           ENABLE ROW LEVEL SECURITY;

-- Tabelas originais: limpa políticas antigas e deixa só "own_data"
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT tablename, policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename IN (
      'insumos','insumo_fornecedores','embalagens','produtos','receitas',
      'receita_ingredientes','produto_receitas','produto_embalagens',
      'encomendas','encomenda_itens','clientes','compras','vendas'
    )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', r.policyname, r.tablename);
  END LOOP;
END $$;

CREATE POLICY "own_data" ON insumos              FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own_data" ON insumo_fornecedores  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own_data" ON embalagens           FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own_data" ON produtos             FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own_data" ON receitas             FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own_data" ON receita_ingredientes FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own_data" ON produto_receitas     FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own_data" ON produto_embalagens   FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own_data" ON encomendas           FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own_data" ON encomenda_itens      FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own_data" ON clientes             FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own_data" ON compras              FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own_data" ON vendas               FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- (Não existe mais leitura pública da tabela produtos: o cardápio online usa a
-- função cardapio_publico, que devolve só nome, foto, preço e descrição.)

-- Demais tabelas
DROP POLICY IF EXISTS "own_data" ON insumo_cost_history;
CREATE POLICY "own_data" ON insumo_cost_history FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "own_data" ON embalagem_fornecedores;
CREATE POLICY "own_data" ON embalagem_fornecedores FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "own_data" ON prontidao_lotes;
CREATE POLICY "own_data" ON prontidao_lotes FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "own_data" ON cupons;
CREATE POLICY "own_data" ON cupons FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "own_data" ON codigos_indicacao;
CREATE POLICY "own_data" ON codigos_indicacao FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "own_data" ON indicacoes;
CREATE POLICY "own_data" ON indicacoes FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "own_data" ON creditos;
CREATE POLICY "own_data" ON creditos FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "own_data" ON despesas;
CREATE POLICY "own_data" ON despesas FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "own_data" ON perdas;
CREATE POLICY "own_data" ON perdas FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "own_data" ON visitas;
CREATE POLICY "own_data" ON visitas FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "own_data" ON links_cliente;
CREATE POLICY "own_data" ON links_cliente FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "own_data" ON interesses;
CREATE POLICY "own_data" ON interesses FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "own_data" ON envios;
CREATE POLICY "own_data" ON envios FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "own_data" ON producoes;
CREATE POLICY "own_data" ON producoes FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "own_data" ON producao_itens;
CREATE POLICY "own_data" ON producao_itens FOR ALL
  USING (producao_id IN (SELECT id FROM producoes WHERE user_id = auth.uid()))
  WITH CHECK (producao_id IN (SELECT id FROM producoes WHERE user_id = auth.uid()));
DROP POLICY IF EXISTS "users manage own snapshots" ON contagem_snapshots;
CREATE POLICY "users manage own snapshots" ON contagem_snapshots FOR ALL USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "own_data" ON user_config;
CREATE POLICY "own_data" ON user_config FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "profiles_own" ON profiles;
CREATE POLICY "profiles_own" ON profiles FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "own_data" ON push_subscriptions;
CREATE POLICY "own_data" ON push_subscriptions FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "own_data" ON agent_conversas;
CREATE POLICY "own_data" ON agent_conversas FOR SELECT USING (user_id = auth.uid());
DROP POLICY IF EXISTS "own_data" ON atendimentos;
CREATE POLICY "own_data" ON atendimentos FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "cardapios public read" ON cardapios;
CREATE POLICY "cardapios public read" ON cardapios FOR SELECT USING (true);
DROP POLICY IF EXISTS "cardapios owner write" ON cardapios;
CREATE POLICY "cardapios owner write" ON cardapios FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Arquivos (bucket "Images"): qualquer um VÊ pelo link público da foto/vídeo, mas
-- só quem está logado envia, e cada um só altera/apaga o que ele mesmo enviou.
-- Troca as políticas antigas desse bucket pelas abaixo (outros buckets: intactos).
DO $$
DECLARE r record;
BEGIN
  IF to_regclass('storage.objects') IS NULL THEN RETURN; END IF;
  FOR r IN SELECT policyname FROM pg_policies
           WHERE schemaname = 'storage' AND tablename = 'objects'
             AND (coalesce(qual, '') || ' ' || coalesce(with_check, '')) LIKE '%''Images''%'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', r.policyname);
  END LOOP;
  EXECUTE $p$CREATE POLICY "guaxi images enviar" ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'Images')$p$;
  EXECUTE $p$CREATE POLICY "guaxi images ver" ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'Images' AND owner_id = auth.uid()::text)$p$;
  EXECUTE $p$CREATE POLICY "guaxi images alterar" ON storage.objects FOR UPDATE TO authenticated
    USING (bucket_id = 'Images' AND owner_id = auth.uid()::text)$p$;
  EXECUTE $p$CREATE POLICY "guaxi images apagar" ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id = 'Images' AND owner_id = auth.uid()::text)$p$;
EXCEPTION WHEN others THEN
  RAISE NOTICE 'Arquivos: políticas do bucket Images não alteradas (%)', SQLERRM;
END $$;


-- =============================================================================
-- 5. FUNÇÕES DO APP E DO CARDÁPIO ONLINE
-- =============================================================================

-- Cardápio online: só o que o cliente precisa ver (nada de custo, receita,
-- fornecedor, margem...). Só produtos no cardápio, com preço e que não são combo.
CREATE OR REPLACE FUNCTION public.cardapio_publico(p_user_id uuid)
RETURNS TABLE(id bigint, nome text, descricao text, preco_direta numeric, estoque_atual numeric,
              imagem_url text, midias jsonb, tipo text, secao text, ordem int, fragilidade text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id, p.nome, p.descricao, p.preco_direta, p.estoque_atual, p.imagem_url, p.midias,
         p.tipo, p.secao, p.ordem, p.fragilidade
  FROM produtos p
  WHERE p.user_id = p_user_id AND p.ativo
    AND coalesce(p.tipo, 'produto') <> 'combo' AND p.preco_direta > 0
  ORDER BY p.nome
$$;

-- ── Cupons e Indica e ganha ──
-- 8 últimos dígitos do WhatsApp: é por eles que o cliente é reconhecido
CREATE OR REPLACE FUNCTION public.tel8(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT right(regexp_replace(coalesce(t, ''), '\D', '', 'g'), 8)
$$;
-- Cupons e Indica e ganha ligados? (Configurações › Entrega; sem nada salvo = ligados)
CREATE OR REPLACE FUNCTION public.cupons_ativos(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT CASE WHEN jsonb_typeof(config->'cuponsAtivos') = 'boolean' THEN (config->>'cuponsAtivos')::boolean END
                     FROM user_config WHERE user_id = p_user_id), true)
$$;

-- Regras do Indica e ganha (Vendas › Cupons), com os padrões combinados
CREATE OR REPLACE FUNCTION public.indica_cfg(p_user_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('ativo', true, 'amigo_tipo', 'pct', 'amigo_valor', 10, 'premio', 10,
                            'validade_dias', 60, 'limite_mes', 5, 'uso_max', 15, 'uso_min', 50)
         || coalesce((SELECT config->'indica' FROM user_config WHERE user_id = p_user_id), '{}'::jsonb)
$$;
CREATE OR REPLACE FUNCTION public.saldo_credito(p_user_id uuid, p_tel8 text) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(sum(saldo), 0) FROM creditos
   WHERE user_id = p_user_id AND tel8 = p_tel8 AND saldo > 0
     AND expira_em >= (now() AT TIME ZONE 'America/Sao_Paulo')::date
$$;
CREATE OR REPLACE FUNCTION public.fmt_reais(v numeric) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT 'R$ ' || replace(to_char(round(coalesce(v, 0), 2), 'FM999990.00'), '.', ',')
$$;

-- Confere um código (cupom da dona OU código de um cliente) pro pedido de quem
-- tem esse WhatsApp e esse subtotal (só doces). Usada pelo cardápio e pelo pedido.
CREATE OR REPLACE FUNCTION public.conferir_cupom(p_user_id uuid, p_codigo text, p_telefone text, p_subtotal numeric)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c record; ind record; usos int; d numeric; nome text;
  cfg jsonb := indica_cfg(p_user_id);
  cod text := upper(btrim(coalesce(p_codigo, '')));
  t8 text := tel8(p_telefone);
  hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF cod = '' THEN RETURN jsonb_build_object('ok', false, 'motivo', 'Digite o código'); END IF;
  IF NOT cupons_ativos(p_user_id) THEN RETURN jsonb_build_object('ok', false, 'motivo', 'Os cupons estão pausados no momento'); END IF;
  SELECT * INTO c FROM cupons WHERE user_id = p_user_id AND upper(codigo) = cod;
  IF FOUND THEN
    IF NOT c.ativo THEN RETURN jsonb_build_object('ok', false, 'motivo', 'Esse cupom não está mais valendo'); END IF;
    IF c.valido_ate IS NOT NULL AND c.valido_ate < hoje THEN RETURN jsonb_build_object('ok', false, 'motivo', 'Esse cupom venceu'); END IF;
    IF c.limite_usos IS NOT NULL THEN
      SELECT count(*) INTO usos FROM encomendas WHERE user_id = p_user_id AND upper(cupom_codigo) = cod AND status <> 'Cancelado';
      IF usos >= c.limite_usos THEN RETURN jsonb_build_object('ok', false, 'motivo', 'Esse cupom já esgotou'); END IF;
    END IF;
    IF c.um_por_cliente AND length(t8) = 8 AND EXISTS (SELECT 1 FROM encomendas WHERE user_id = p_user_id
         AND upper(cupom_codigo) = cod AND status <> 'Cancelado' AND tel8(contato) = t8) THEN
      RETURN jsonb_build_object('ok', false, 'motivo', 'Você já usou esse cupom');
    END IF;
    IF p_subtotal IS NOT NULL AND p_subtotal < c.minimo THEN
      RETURN jsonb_build_object('ok', false, 'motivo', 'Vale pra pedidos a partir de ' || fmt_reais(c.minimo), 'minimo', c.minimo);
    END IF;
    d := CASE WHEN c.tipo = 'pct' THEN round(coalesce(p_subtotal, 0) * c.valor / 100, 2) ELSE least(c.valor, coalesce(p_subtotal, c.valor)) END;
    RETURN jsonb_build_object('ok', true, 'tipo', 'cupom', 'codigo', c.codigo, 'desconto', d, 'regra_tipo', c.tipo, 'regra_valor', c.valor,
      'texto', CASE WHEN c.tipo = 'pct' THEN trim(to_char(c.valor, 'FM990.##'), '.') || '% de desconto' ELSE fmt_reais(c.valor) || ' de desconto' END);
  END IF;

  SELECT * INTO ind FROM codigos_indicacao WHERE user_id = p_user_id AND codigo = cod;
  IF FOUND AND coalesce((cfg->>'ativo')::boolean, false) THEN
    IF length(t8) = 8 AND ind.tel8 = t8 THEN RETURN jsonb_build_object('ok', false, 'motivo', 'Esse é o seu código: é pra mandar pros amigos 💛'); END IF;
    IF length(t8) = 8 AND EXISTS (SELECT 1 FROM encomendas WHERE user_id = p_user_id AND tel8(contato) = t8 AND status <> 'Cancelado') THEN
      RETURN jsonb_build_object('ok', false, 'motivo', 'O desconto de indicação é só pro primeiro pedido na Guaxí');
    END IF;
    nome := split_part(btrim(coalesce(ind.nome, '')), ' ', 1);
    d := CASE WHEN cfg->>'amigo_tipo' = 'pct' THEN round(coalesce(p_subtotal, 0) * (cfg->>'amigo_valor')::numeric / 100, 2)
              ELSE least((cfg->>'amigo_valor')::numeric, coalesce(p_subtotal, (cfg->>'amigo_valor')::numeric)) END;
    RETURN jsonb_build_object('ok', true, 'tipo', 'indicacao', 'codigo', ind.codigo, 'desconto', d, 'dono', nome,
      'regra_tipo', cfg->>'amigo_tipo', 'regra_valor', (cfg->>'amigo_valor')::numeric,
      'texto', CASE WHEN cfg->>'amigo_tipo' = 'pct' THEN trim(to_char((cfg->>'amigo_valor')::numeric, 'FM990.##'), '.') || '% no primeiro pedido'
                    ELSE fmt_reais((cfg->>'amigo_valor')::numeric) || ' no primeiro pedido' END);
  END IF;
  RETURN jsonb_build_object('ok', false, 'motivo', 'Não achei esse cupom');
END $$;

-- Usa o crédito do cliente: do que vence antes pro que vence depois
CREATE OR REPLACE FUNCTION public.consumir_credito(p_user_id uuid, p_tel8 text, p_valor numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; resto numeric := p_valor; tira numeric;
BEGIN
  FOR r IN SELECT id, saldo FROM creditos WHERE user_id = p_user_id AND tel8 = p_tel8 AND saldo > 0
             AND expira_em >= (now() AT TIME ZONE 'America/Sao_Paulo')::date ORDER BY expira_em, id FOR UPDATE LOOP
    EXIT WHEN resto <= 0;
    tira := least(r.saldo, resto);
    UPDATE creditos SET saldo = saldo - tira WHERE id = r.id;
    resto := resto - tira;
  END LOOP;
END $$;

-- Código pessoal + crédito do cliente (cardápio, sem login): pelos segredos dos
-- pedidos guardados no aparelho. Código só depois do primeiro pedido pago.
CREATE OR REPLACE FUNCTION public.indicacao_do_cliente(p_user_id uuid, p_chaves text[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  e record; t8 text; cod text; base text; nome text; cfg jsonb := indica_cfg(p_user_id);
  hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF NOT cupons_ativos(p_user_id) THEN RETURN jsonb_build_object('ativo', false); END IF;
  SELECT cliente, contato INTO e FROM encomendas
   WHERE user_id = p_user_id AND chave_cliente = ANY (p_chaves[1:10]) AND length(chave_cliente) >= 20
   ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('ativo', cfg->'ativo'); END IF;
  t8 := tel8(e.contato);
  IF length(t8) < 8 THEN RETURN jsonb_build_object('ativo', cfg->'ativo'); END IF;
  IF coalesce((cfg->>'ativo')::boolean, false) AND EXISTS (SELECT 1 FROM encomendas WHERE user_id = p_user_id AND tel8(contato) = t8 AND pgto = 'Pago' AND status <> 'Cancelado') THEN
    SELECT codigo INTO cod FROM codigos_indicacao WHERE user_id = p_user_id AND tel8 = t8;
    IF cod IS NULL THEN
      nome := split_part(btrim(coalesce(e.cliente, '')), ' ', 1);
      base := upper(left(regexp_replace(translate(lower(nome), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'), '[^a-z]', '', 'g'), 5));
      IF length(base) < 2 THEN base := 'GUAXI'; END IF;
      LOOP
        cod := base || upper(substr(translate(md5(random()::text), '01', ''), 1, 2));
        EXIT WHEN NOT EXISTS (SELECT 1 FROM codigos_indicacao WHERE user_id = p_user_id AND codigo = cod)
              AND NOT EXISTS (SELECT 1 FROM cupons WHERE user_id = p_user_id AND upper(codigo) = cod);
      END LOOP;
      INSERT INTO codigos_indicacao (user_id, tel8, nome, codigo) VALUES (p_user_id, t8, left(e.cliente, 100), cod)
      ON CONFLICT (user_id, tel8) DO NOTHING;
      SELECT codigo INTO cod FROM codigos_indicacao WHERE user_id = p_user_id AND tel8 = t8;
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'ativo', cfg->'ativo', 'codigo', cod,
    'indicados', (SELECT count(*) FROM indicacoes WHERE user_id = p_user_id AND dono_tel8 = t8 AND status = 'liberado'),
    'pendentes', (SELECT count(*) FROM indicacoes WHERE user_id = p_user_id AND dono_tel8 = t8 AND status = 'pendente'),
    'credito', saldo_credito(p_user_id, t8),
    'expira', (SELECT min(expira_em) FROM creditos WHERE user_id = p_user_id AND tel8 = t8 AND saldo > 0 AND expira_em >= hoje),
    'uso_max', (cfg->>'uso_max')::numeric, 'uso_min', (cfg->>'uso_min')::numeric,
    'amigo_tipo', cfg->>'amigo_tipo', 'amigo_valor', (cfg->>'amigo_valor')::numeric, 'premio', (cfg->>'premio')::numeric);
END $$;

-- ── Visitas do cardápio ──────────────────────────────────────────────────────
-- Ping do cardápio (sem login). Cria a visita ou atualiza: hora, etapa (só avança),
-- carrinho, doce aberto, quem é (WhatsApp digitado ou código do link).
CREATE OR REPLACE FUNCTION public.visita_ping(p_user_id uuid, p_id uuid, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  etapas text[] := ARRAY['entrou', 'produto', 'carrinho', 'checkout', 'pedido', 'pago'];
  v_etapa text := CASE WHEN p->>'etapa' = ANY (etapas) THEN p->>'etapa' ELSE 'entrou' END;
  v_tel8 text := tel8(p->>'tel');
  v_tel text := left(regexp_replace(coalesce(p->>'tel', ''), '\D', '', 'g'), 15);
  v_nome text := nullif(left(btrim(coalesce(p->>'nome', '')), 60), '');
  v_ref text := nullif(upper(left(btrim(coalesce(p->>'ref', '')), 12)), '');
  v_carr jsonb := CASE WHEN jsonb_typeof(p->'carrinho') = 'array' AND length((p->'carrinho')::text) < 4000 THEN p->'carrinho' END;
  v_ver jsonb := CASE WHEN (p->>'ver') ~ '^\d{1,12}$' THEN jsonb_build_array((p->>'ver')::bigint) ELSE '[]'::jsonb END;
  r record;
BEGIN
  IF p_user_id IS NULL OR p_id IS NULL OR coalesce(p->>'visitante', '') = '' THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM user_config WHERE user_id = p_user_id) THEN RETURN; END IF;
  IF length(coalesce(v_tel8, '')) <> 8 THEN v_tel8 := NULL; v_tel := NULL; END IF;
  IF v_tel8 IS NULL AND v_ref IS NOT NULL THEN
    SELECT tel8, nome, telefone INTO r FROM links_cliente WHERE user_id = p_user_id AND codigo = v_ref;
    IF FOUND THEN v_tel8 := r.tel8; v_tel := r.telefone; v_nome := coalesce(v_nome, r.nome); END IF;
  END IF;
  INSERT INTO visitas AS v (id, user_id, visitante, tel8, telefone, nome, origem, ref, cupom, etapa, carrinho, valor, produtos_vistos, pedido_id, aparelho)
  VALUES (p_id, p_user_id, left(p->>'visitante', 40), v_tel8, v_tel, v_nome, left(p->>'origem', 20), v_ref, left(p->>'cupom', 30), v_etapa,
          v_carr, CASE WHEN v_carr IS NOT NULL THEN least(coalesce((p->>'valor')::numeric, 0), 100000) ELSE 0 END,
          v_ver, left(p->>'pedido', 20), left(p->>'aparelho', 20))
  ON CONFLICT (id) DO UPDATE SET
    ultimo   = now(),
    tel8     = coalesce(EXCLUDED.tel8, v.tel8),
    telefone = coalesce(EXCLUDED.telefone, v.telefone),
    nome     = coalesce(EXCLUDED.nome, v.nome),
    etapa    = CASE WHEN array_position(etapas, EXCLUDED.etapa) > array_position(etapas, v.etapa) THEN EXCLUDED.etapa ELSE v.etapa END,
    carrinho = CASE WHEN v_carr IS NOT NULL THEN v_carr ELSE v.carrinho END,
    valor    = CASE WHEN v_carr IS NOT NULL THEN EXCLUDED.valor ELSE v.valor END,
    produtos_vistos = CASE WHEN jsonb_array_length(v_ver) > 0 AND jsonb_array_length(v.produtos_vistos) < 60
                           THEN v.produtos_vistos || v_ver ELSE v.produtos_vistos END,
    pedido_id = coalesce(EXCLUDED.pedido_id, v.pedido_id)
  WHERE v.user_id = p_user_id AND v.visitante = EXCLUDED.visitante;
END $$;

-- Código do link de um cliente (cria na primeira vez). Dona logada ou o sistema.
CREATE OR REPLACE FUNCTION public.codigo_link_cliente(p_user_id uuid, p_tel text, p_nome text default null) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t8 text := tel8(p_tel); cod text;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN RAISE EXCEPTION 'sem acesso'; END IF;
  IF length(coalesce(t8, '')) <> 8 THEN RETURN NULL; END IF;
  SELECT codigo INTO cod FROM links_cliente WHERE user_id = p_user_id AND tel8 = t8;
  IF cod IS NOT NULL THEN
    UPDATE links_cliente SET nome = coalesce(nome, nullif(left(btrim(coalesce(p_nome, '')), 60), '')),
                             telefone = coalesce(telefone, nullif(left(regexp_replace(p_tel, '\D', '', 'g'), 15), ''))
     WHERE user_id = p_user_id AND tel8 = t8 AND (nome IS NULL OR telefone IS NULL);
    RETURN cod;
  END IF;
  LOOP
    cod := upper(substr(translate(md5(random()::text || clock_timestamp()::text), '01', ''), 1, 6));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM links_cliente WHERE user_id = p_user_id AND codigo = cod);
  END LOOP;
  INSERT INTO links_cliente (user_id, codigo, tel8, nome, telefone)
  VALUES (p_user_id, cod, t8, nullif(left(btrim(coalesce(p_nome, '')), 60), ''), nullif(left(regexp_replace(p_tel, '\D', '', 'g'), 15), ''))
  ON CONFLICT (user_id, tel8) DO NOTHING;
  SELECT codigo INTO cod FROM links_cliente WHERE user_id = p_user_id AND tel8 = t8;
  RETURN cod;
END $$;

-- Vários de uma vez (telas de mensagem do app): [{tel, nome}] → { tel8: codigo }
CREATE OR REPLACE FUNCTION public.codigos_link_clientes(p_pessoas jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e jsonb; out jsonb := '{}'::jsonb; c text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN out; END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(coalesce(p_pessoas, '[]'::jsonb)) LIMIT 300 LOOP
    c := codigo_link_cliente(auth.uid(), e->>'tel', e->>'nome');
    IF c IS NOT NULL THEN out := out || jsonb_build_object(tel8(e->>'tel'), c); END IF;
  END LOOP;
  RETURN out;
END $$;

-- Distância em linha reta (km) e raio de entrega da loja (Configurações › Entrega;
-- padrão 20 km, 0 = sem limite). Usado no pedido do cardápio e do WhatsApp.
CREATE OR REPLACE FUNCTION public.dist_km(lat1 numeric, lng1 numeric, lat2 numeric, lng2 numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE AS $$
  SELECT (6371 * 2 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))))::numeric
$$;
CREATE OR REPLACE FUNCTION public.raio_entrega_km(p_user_id uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT CASE WHEN jsonb_typeof(config->'delivery'->'raioKm') = 'number'
                               THEN (config->'delivery'->>'raioKm')::numeric END
                     FROM user_config WHERE user_id = p_user_id), 20)
$$;

-- Cliente (sem login) manda o pedido. Preço e nome de cada item vêm do cadastro
-- (o cliente não consegue mudar preço). O frete só vale se veio assinado pelo
-- cálculo do servidor (/api/frete-dias); senão o pedido entra com aviso pra conferir.
-- Não mexe no estoque: o pedido só reserva e o app baixa ao virar Entregue.
DROP FUNCTION IF EXISTS public.submit_pedido_externo(uuid, text, text, text, text, text, jsonb);
DROP FUNCTION IF EXISTS public.submit_pedido_externo(uuid, text, text, text, text, text, jsonb, numeric);
DROP FUNCTION IF EXISTS public.submit_pedido_externo(uuid, text, text, text, text, text, jsonb, numeric, date, numeric, numeric, text);
DROP FUNCTION IF EXISTS public.submit_pedido_externo(uuid, text, text, text, text, text, jsonb, numeric, date, numeric, numeric, text, text);
DROP FUNCTION IF EXISTS public.submit_pedido_externo(uuid, text, text, text, text, text, jsonb, numeric, date, numeric, numeric, text, text, text);
DROP FUNCTION IF EXISTS public.submit_pedido_externo(uuid, text, text, text, text, text, jsonb, numeric, date, numeric, numeric, text, text, text, text);
DROP FUNCTION IF EXISTS public.submit_pedido_externo(uuid, text, text, text, text, text, jsonb, numeric, date, numeric, numeric, text, text, text, text, text);
DROP FUNCTION IF EXISTS public.submit_pedido_externo(uuid, text, text, text, text, text, jsonb, numeric, date, numeric, numeric, text, text, text, text, text, text, text[]);
CREATE OR REPLACE FUNCTION public.submit_pedido_externo(
  p_user_id          uuid,
  p_cliente          text,
  p_contato          text,
  p_tipo_entrega     text,
  p_endereco         text,
  p_obs              text,
  p_itens            jsonb,
  p_frete            numeric default 0,
  p_data_entrega     date default null,
  p_lat              numeric default null,
  p_lng              numeric default null,
  p_frag             text default 'robusto',
  p_frete_assinatura text default null,
  p_canal            text default 'FormExterno',  -- 'FormExterno' (cardápio online) | 'WhatsApp' (agente)
  p_periodo          text default null,           -- manha | tarde | noite (null = a combinar)
  p_chave            text default null,           -- segredo gerado no aparelho do cliente: deixa ele ver o pedido no cardápio
  p_cupom            text default null,           -- cupom da dona ou código de um amigo (só cardápio)
  p_credito_chaves   text[] default null,         -- usar o crédito: segredos de pedidos anteriores desse WhatsApp (prova que é a pessoa)
  p_forma_pgto       text default null            -- 'cartao' = paga na retirada (maquininha); senão Pix
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_id       text;
  v_last_id  text;
  v_next_num int := 1;
  v_total    numeric := 0;
  v_item     jsonb;
  v_itens    jsonb := '[]'::jsonb;
  v_qtd      numeric;
  v_prod     record;
  v_frag     text := 'robusto';
  v_entrega  boolean := p_tipo_entrega = 'Entrega';
  v_frete    numeric := 0;
  v_ok       boolean := true;
  v_segredo  text;
  v_gratis   numeric;
  v_obs      text := left(coalesce(p_obs, ''), 1000);
  v_periodo  text := CASE WHEN p_periodo IN ('manha', 'tarde', 'noite') THEN p_periodo END;
  v_desc     numeric := 0;
  v_desc_tipo text;
  v_cupom    text;
  v_info     jsonb;
  v_cfg      jsonb;
  v_t8       text := tel8(p_contato);
  v_raio     numeric;
  v_loja     jsonb;
  v_forma    text := CASE WHEN p_tipo_entrega <> 'Entrega' AND p_forma_pgto = 'cartao' THEN 'cartao' ELSE 'pix' END;
  -- Tartes de Festas (montadas: tamanho + escolhas; preço pela tabela de Configurações › Festas)
  v_festa    jsonb := (SELECT config->'festas' FROM user_config WHERE user_id = p_user_id);
  v_cm       text;
  v_tam      jsonb;
  v_g        jsonb;
  v_op       jsonb;
  v_esc      text;
  v_preco    numeric;
  v_subs     jsonb;
  v_tartes   numeric := 0;
  v_ja       numeric;
BEGIN
  IF coalesce(trim(p_cliente), '') = '' OR coalesce(trim(p_contato), '') = '' THEN
    RAISE EXCEPTION 'Informe nome e WhatsApp';
  END IF;

  -- Antecedência mínima da entrega (pedido do cardápio): o período tem que começar daqui a X horas
  IF v_entrega AND coalesce(p_canal, 'FormExterno') = 'FormExterno' AND p_data_entrega IS NOT NULL THEN
    v_raio := coalesce((SELECT CASE WHEN jsonb_typeof(config->'delivery'->'antecedenciaH') = 'number' THEN (config->'delivery'->>'antecedenciaH')::numeric END
                          FROM user_config WHERE user_id = p_user_id), 24);
    IF v_raio > 0 AND ((p_data_entrega + CASE v_periodo WHEN 'tarde' THEN time '12:00' WHEN 'noite' THEN time '18:00' ELSE time '09:00' END)
                       AT TIME ZONE 'America/Sao_Paulo') < now() + make_interval(hours => v_raio::int) THEN
      RAISE EXCEPTION 'Esse horário de entrega não dá mais: a gente precisa de % horas pra preparar. Escolha um horário mais pra frente.', v_raio::int;
    END IF;
  END IF;

  -- Raio de entrega: endereço longe (ou que não achou no mapa) não vira pedido de entrega
  IF v_entrega THEN
    v_raio := raio_entrega_km(p_user_id);
    SELECT config->'delivery' INTO v_loja FROM user_config WHERE user_id = p_user_id;
    IF v_raio > 0 AND jsonb_typeof(v_loja->'lojaLat') = 'number' AND jsonb_typeof(v_loja->'lojaLng') = 'number' THEN
      IF p_lat IS NULL OR p_lng IS NULL THEN
        RAISE EXCEPTION 'Não achei seu endereço no mapa. Confere o CEP ou chama a gente no WhatsApp';
      END IF;
      IF dist_km((v_loja->>'lojaLat')::numeric, (v_loja->>'lojaLng')::numeric, p_lat, p_lng) > v_raio THEN
        RAISE EXCEPTION 'Esse endereço fica fora da nossa área de entrega (até % km da Guaxí). Dá pra escolher Retirada', trim(to_char(v_raio, 'FM9990.#'), '.');
      END IF;
    END IF;
  END IF;

  -- Itens: confere cada produto e usa o preço do cadastro
  FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(p_itens, '[]'::jsonb)) LOOP
    v_qtd := nullif(v_item->>'quantidade', '')::numeric;
    IF v_qtd IS NULL OR v_qtd <= 0 OR v_qtd > 100 OR v_qtd <> trunc(v_qtd) THEN
      RAISE EXCEPTION 'Quantidade inválida';
    END IF;
    -- Tarte montada: confere tamanho e cada escolha na tabela e calcula o preço aqui
    IF v_item ? 'festa' THEN
      IF v_festa IS NULL OR jsonb_typeof(v_festa->'tamanhos') <> 'array' THEN RAISE EXCEPTION 'As tartes de Festas não estão disponíveis'; END IF;
      IF nullif(v_festa->>'fecha_em', '') IS NOT NULL AND (now() AT TIME ZONE 'America/Sao_Paulo')::date > (v_festa->>'fecha_em')::date THEN
        RAISE EXCEPTION 'As encomendas de tartes de Festas já fecharam';
      END IF;
      v_cm := v_item->'festa'->>'tamanho';
      SELECT t INTO v_tam FROM jsonb_array_elements(v_festa->'tamanhos') t WHERE t->>'cm' = v_cm;
      IF v_tam IS NULL THEN RAISE EXCEPTION 'Tamanho de tarte indisponível. Recarregue a página.'; END IF;
      v_preco := (v_tam->>'preco')::numeric;
      v_subs := '[]'::jsonb;
      FOR v_g IN SELECT * FROM jsonb_array_elements(coalesce(v_festa->'grupos', '[]'::jsonb)) LOOP
        v_esc := nullif(btrim(coalesce(v_item->'festa'->'escolhas'->>(v_g->>'key'), '')), '');
        IF v_esc IS NULL THEN
          IF coalesce((v_g->>'obrigatorio')::boolean, false) THEN RAISE EXCEPTION 'Falta escolher: % da tarte', lower(v_g->>'nome'); END IF;
          CONTINUE;
        END IF;
        v_op := NULL;
        SELECT o INTO v_op FROM jsonb_array_elements(coalesce(v_g->'opcoes', '[]'::jsonb)) o
         WHERE o->>'nome' = v_esc AND coalesce((o->>'ativo')::boolean, true);
        IF v_op IS NULL THEN RAISE EXCEPTION 'Uma opção da tarte não está mais disponível. Recarregue a página.'; END IF;
        v_preco := v_preco + coalesce(nullif(v_op->'precos'->>v_cm, '')::numeric, 0);
        v_subs := v_subs || jsonb_build_array(jsonb_build_object('produto_id', NULL, 'produto_nome', '↳ ' || (v_g->>'nome') || ': ' || v_esc,
                                                                 'quantidade', v_qtd, 'preco_unit', 0));
      END LOOP;
      v_itens := v_itens || jsonb_build_array(jsonb_build_object('produto_id', NULL,
                   'produto_nome', coalesce(nullif(v_festa->>'nome', ''), 'Tarte de Festas') || ' ' || v_cm || ' cm',
                   'quantidade', v_qtd, 'preco_unit', v_preco)) || v_subs;
      v_total  := v_total + v_preco * v_qtd;
      v_tartes := v_tartes + v_qtd;
      v_frag   := 'fragil';
      CONTINUE;
    END IF;
    SELECT p.id, p.nome, p.preco_direta, p.fragilidade INTO v_prod
      FROM produtos p
     WHERE p.id = nullif(v_item->>'produto_id', '')::bigint AND p.user_id = p_user_id
       AND p.ativo AND coalesce(p.tipo, 'produto') <> 'combo' AND p.preco_direta > 0;
    IF NOT FOUND THEN RAISE EXCEPTION 'Um dos itens não está mais disponível. Recarregue a página.'; END IF;
    IF v_prod.fragilidade = 'fragil' THEN v_frag := 'fragil'; END IF;
    v_itens := v_itens || jsonb_build_object('produto_id', v_prod.id, 'produto_nome', v_prod.nome,
                                             'quantidade', v_qtd, 'preco_unit', v_prod.preco_direta);
    v_total := v_total + v_prod.preco_direta * v_qtd;
  END LOOP;
  IF jsonb_array_length(v_itens) = 0 THEN RAISE EXCEPTION 'Pedido vazio'; END IF;

  -- Pedido com tarte de Festas: só na data da festa e até o limite do dia
  IF v_tartes > 0 THEN
    IF nullif(v_festa->>'data', '') IS NOT NULL AND p_data_entrega IS DISTINCT FROM (v_festa->>'data')::date THEN
      RAISE EXCEPTION 'As tartes de Festas saem só no dia %', to_char((v_festa->>'data')::date, 'DD/MM');
    END IF;
    IF nullif(v_festa->>'limite', '') IS NOT NULL THEN
      SELECT coalesce(sum(i.quantidade), 0) INTO v_ja FROM encomenda_itens i JOIN encomendas e ON e.id = i.encomenda_id
       WHERE e.user_id = p_user_id AND e.status <> 'Cancelado' AND e.data_entrega = p_data_entrega
         AND i.produto LIKE coalesce(nullif(v_festa->>'nome', ''), 'Tarte de Festas') || ' % cm';
      IF v_ja + v_tartes > (v_festa->>'limite')::numeric THEN
        RAISE EXCEPTION 'Só restam % tartes pro dia %', greatest(0, (v_festa->>'limite')::numeric - v_ja), to_char(p_data_entrega, 'DD/MM');
      END IF;
    END IF;
  END IF;

  -- Desconto (só no cardápio, nunca no frete): cupom/código de amigo OU crédito, um de cada vez
  -- cupons desligados: ignora cupom/crédito (o pedido segue sem desconto)
  IF coalesce(p_canal, 'FormExterno') = 'FormExterno' AND cupons_ativos(p_user_id) THEN
    IF coalesce(btrim(p_cupom), '') <> '' THEN
      v_info := conferir_cupom(p_user_id, p_cupom, p_contato, v_total);
      IF NOT coalesce((v_info->>'ok')::boolean, false) THEN RAISE EXCEPTION 'Cupom: %', v_info->>'motivo'; END IF;
      v_desc := least(v_total, (v_info->>'desconto')::numeric);
      v_desc_tipo := v_info->>'tipo';
      v_cupom := v_info->>'codigo';
    ELSIF p_credito_chaves IS NOT NULL AND length(v_t8) = 8 AND EXISTS (SELECT 1 FROM encomendas WHERE user_id = p_user_id
            AND tel8(contato) = v_t8 AND chave_cliente = ANY (p_credito_chaves[1:10]) AND length(chave_cliente) >= 20) THEN
      v_cfg := indica_cfg(p_user_id);
      IF v_total >= (v_cfg->>'uso_min')::numeric THEN
        v_desc := least((v_cfg->>'uso_max')::numeric, saldo_credito(p_user_id, v_t8), v_total);
        IF v_desc > 0 THEN v_desc_tipo := 'credito'; ELSE v_desc := 0; END IF;
      END IF;
    END IF;
  END IF;

  -- Frete: só confia no valor assinado pelo servidor
  IF v_entrega THEN
    v_frete := greatest(0, least(coalesce(p_frete, 0), 1000));
    BEGIN
      SELECT decrypted_secret INTO v_segredo FROM vault.decrypted_secrets WHERE name = 'guaxi_cron_secret' LIMIT 1;
    EXCEPTION WHEN others THEN v_segredo := NULL;
    END;
    v_ok := v_segredo IS NOT NULL AND p_frete_assinatura IS NOT NULL
      AND p_data_entrega IS NOT NULL AND p_lat IS NOT NULL AND p_lng IS NOT NULL
      AND encode(hmac(p_user_id::text || '|' || p_data_entrega::text || '|' || round(v_frete, 2)::text || '|'
                      || round(p_lat, 5)::text || '|' || round(p_lng, 5)::text || '|' || v_frag
                      || coalesce('|' || v_periodo, ''),   -- o preço vale pro período escolhido
                      v_segredo, 'sha256'), 'hex') = p_frete_assinatura;
    -- frete grátis só se o pedido de verdade passou do valor mínimo
    IF v_ok AND v_frete = 0 THEN
      SELECT nullif(config->'delivery'->>'freteGratis', '')::numeric INTO v_gratis FROM user_config WHERE user_id = p_user_id;
      v_ok := coalesce(v_gratis, 0) > 0 AND v_total >= v_gratis;
    END IF;
    IF NOT v_ok THEN
      v_obs := '⚠ Frete informado pelo cliente (não confirmado pelo app) — conferir antes de cobrar.'
               || CASE WHEN v_obs <> '' THEN E'\n' || v_obs ELSE '' END;
    END IF;
  END IF;

  -- próximo número: o maior PED-nnn + 1 (pela hora de criação repetia número quando dois pedidos chegavam juntos)
  SELECT coalesce(max((regexp_match(id, '^PED-(\d+)$'))[1]::int), 0) + 1 INTO v_next_num FROM encomendas WHERE user_id = p_user_id;
  v_id := 'PED-' || lpad(v_next_num::text, 3, '0');

  INSERT INTO encomendas
    (id, user_id, cliente, contato, canal, tipo_entrega, endereco, obs, valor, frete, status, pgto,
     data_entrega, entrega_lat, entrega_lng, entrega_frag, periodo, chave_cliente, cupom_codigo, desconto, desconto_tipo, forma_pgto)
  VALUES
    (v_id, p_user_id, left(trim(p_cliente), 100), left(trim(p_contato), 40),
     CASE WHEN p_canal = 'WhatsApp' THEN 'WhatsApp' ELSE 'FormExterno' END,
     CASE WHEN v_entrega THEN 'Entrega' ELSE 'Retirada' END, left(coalesce(p_endereco, ''), 300), v_obs,
     v_total - v_desc + v_frete, v_frete, 'Pendente', 'Aguardando',
     p_data_entrega, p_lat, p_lng, v_frag, v_periodo,
     CASE WHEN length(p_chave) BETWEEN 20 AND 64 THEN p_chave END, v_cupom, v_desc, v_desc_tipo, v_forma);

  IF v_desc_tipo = 'indicacao' THEN
    INSERT INTO indicacoes (user_id, codigo, dono_tel8, amigo_tel8, amigo_nome, pedido_id, status)
    SELECT p_user_id, ci.codigo, ci.tel8, v_t8, left(trim(p_cliente), 100), v_id, 'pendente'
      FROM codigos_indicacao ci WHERE ci.user_id = p_user_id AND ci.codigo = v_cupom;
  ELSIF v_desc_tipo = 'credito' THEN
    PERFORM consumir_credito(p_user_id, v_t8, v_desc);
  END IF;

  INSERT INTO encomenda_itens (encomenda_id, produto, quantidade, preco_unit, user_id, produto_id)
  SELECT v_id, elem->>'produto_nome', (elem->>'quantidade')::numeric, (elem->>'preco_unit')::numeric,
         p_user_id, (elem->>'produto_id')::bigint
    FROM jsonb_array_elements(v_itens) AS elem;

  -- Aviso no celular da dona na hora (antes do Pix): dá pra chamar quem não terminou de pagar.
  -- Mesma tag do "Pix recebido"/"cancelado": quando pagar, esse aviso é trocado pelo novo.
  BEGIN
    PERFORM avisar_dono(p_user_id,
      '🛒 Novo pedido · ' || v_id || CASE WHEN v_forma = 'cartao' THEN ' · cartão na retirada' ELSE ' · aguardando Pix' END,
      coalesce(nullif(split_part(btrim(p_cliente), ' ', 1), ''), 'Cliente') || ' · ' || fmt_reais(v_total - v_desc + v_frete)
        || CASE WHEN p_canal = 'WhatsApp' THEN ' (WhatsApp)' ELSE ' (cardápio)' END || ': '
        || (SELECT string_agg((e->>'quantidade')::numeric::text || '× ' || (e->>'produto_nome'), ', ') FROM jsonb_array_elements(v_itens) e)
        || CASE WHEN v_forma = 'cartao' THEN '. Paga no cartão quando vier buscar.' ELSE '. Se não pagar logo, dá um toque.' END,
      '/pedidos?pedido=' || v_id, 'pix-' || v_id);
  EXCEPTION WHEN others THEN NULL;   -- aviso nunca derruba o pedido
  END;

  RETURN v_id;
END;
$$;

-- Pedidos do cliente no cardápio (sem login): só quem tem o segredo guardado no
-- aparelho em que fez o pedido. Devolve o mínimo pra mostrar o andamento.
CREATE OR REPLACE FUNCTION public.pedidos_do_cliente(p_chaves text[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'criado' DESC), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'id', e.id, 'status', e.status, 'pgto', e.pgto, 'valor', e.valor, 'sinal', e.sinal,
      'data', e.data_entrega, 'periodo', e.periodo, 'tipo', e.tipo_entrega, 'criado', e.created_at,
      'itens', (SELECT coalesce(jsonb_agg(jsonb_build_object('produto', i.produto, 'qtd', i.quantidade) ORDER BY i.id), '[]'::jsonb)
                  FROM encomenda_itens i WHERE i.encomenda_id = e.id AND i.produto NOT LIKE '↳%'),
      'envio', v.status, 'pague_ate', e.aguarda_pix_ate, 'desconto', e.desconto, 'desconto_tipo', e.desconto_tipo, 'cupom', e.cupom_codigo, 'forma_pgto', e.forma_pgto, 'frete', e.frete, 'devolvido', e.devolvido,
      'rastreio', CASE WHEN v.status IN ('ON_GOING', 'PICKED_UP') THEN v.share_link END
    ) AS x
    FROM encomendas e LEFT JOIN envios v ON v.id = e.envio_id
    WHERE e.chave_cliente = ANY (p_chaves[1:10]) AND length(e.chave_cliente) >= 20
      AND e.created_at > now() - interval '60 days'
  ) t
$$;

-- Config pública da loja: só o que o cardápio usa (dias de entrega, frete grátis,
-- faixas de frete, CEP e endereço da loja pra retirada, chave Pix) + ordem das
-- seções. Coordenadas, margens e custos NÃO saem daqui.
CREATE OR REPLACE FUNCTION public.get_delivery_config(p_user_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'delivery', jsonb_strip_nulls(jsonb_build_object(
      'diasEntrega', config->'delivery'->'diasEntrega',
      'freteGratis', config->'delivery'->'freteGratis',
      'freteTiers',  config->'delivery'->'freteTiers',
      'lojaCEP',     config->'delivery'->'lojaCEP',
      'lojaEndereco', NULLIF(btrim(config->'delivery'->>'lojaEndereco', E' \t\r\n'), ''),  -- mostrado no topo do cardápio (retirada)
      'pix',          NULLIF(btrim(config->'delivery'->>'pix'), ''),                      -- gera o Pix copia e cola do pedido
      'raioKm',       raio_entrega_km(p_user_id)                                          -- entrega só até X km (linha reta); 0 = sem limite
    )),
    'secoesOrdem', COALESCE(config->'secoesOrdem', '[]'::jsonb),
    'cupons', cupons_ativos(p_user_id),
    'festas', config->'festas',
    'indica', indica_cfg(p_user_id) - 'validade_dias' - 'limite_mes'
  )
  FROM user_config WHERE user_id = p_user_id
$$;

-- Apaga pedido. Só o dono (pela sessão; o p_user_id enviado é ignorado).
-- Não mexe no estoque (aberto só reserva; o entregue já baixou).
CREATE OR REPLACE FUNCTION public.delete_pedido(p_id text, p_user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Faça login'; END IF;
  DELETE FROM encomendas WHERE id = p_id AND user_id = auth.uid();
END;
$$;

-- Disponível pra venda = pronto nas etapas vendáveis − reservado (pedidos abertos até amanhã).
-- a_caminho = nas etapas anteriores ("volta em breve" no cardápio).
-- Etapas vendáveis por fluxo espelham src/lib/prontidao.js (FLUXOS) — manter em sincronia.
-- Choux: assadas 90% também contam (reassar leva 15 min e recheia na hora).
DROP FUNCTION IF EXISTS public.produtos_disponiveis(uuid);
CREATE OR REPLACE FUNCTION public.produtos_disponiveis(p_user_id uuid)
RETURNS TABLE(produto_id bigint, disponivel numeric, a_caminho numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH eng AS (
    SELECT p.id, p.estoque_atual,
      CASE p.prontidao->>'fluxo'
        WHEN 'degelo' THEN ARRAY['degelo'] WHEN 'assado' THEN ARRAY['degelo']
        WHEN 'choux'  THEN ARRAY['cascas', 'reassadas'] WHEN 'direto' THEN ARRAY['freezer'] END AS etapas
    FROM produtos p
    WHERE p.user_id = p_user_id AND coalesce(p.ativo, true)
      -- visitante só vê os produtos do cardápio online; o dono vê todos os ativos
      AND (auth.uid() = p_user_id OR (coalesce(p.tipo, 'produto') <> 'combo' AND p.preco_direta > 0))
  ), pronto AS (
    SELECT e.id,
      CASE WHEN e.etapas IS NULL THEN coalesce(e.estoque_atual, 0)
           ELSE coalesce((SELECT sum(l.qtd) FROM prontidao_lotes l WHERE l.produto_id = e.id AND l.etapa = ANY(e.etapas)), 0)
      END AS qtd,
      CASE WHEN e.etapas IS NULL THEN 0
           ELSE coalesce((SELECT sum(l.qtd) FROM prontidao_lotes l WHERE l.produto_id = e.id AND NOT (l.etapa = ANY(e.etapas))), 0)
      END AS caminho
    FROM eng e
  ), reservado AS (
    SELECT i.produto_id AS id, sum(i.quantidade) AS qtd
    FROM encomenda_itens i JOIN encomendas en ON en.id = i.encomenda_id
    WHERE en.user_id = p_user_id AND en.status NOT IN ('Entregue', 'Cancelado') AND i.produto_id IS NOT NULL
      AND (en.data_entrega IS NULL OR en.data_entrega <= (now() AT TIME ZONE 'America/Sao_Paulo')::date + 1)
    GROUP BY i.produto_id
  )
  SELECT pr.id, greatest(0, pr.qtd - coalesce(r.qtd, 0)), pr.caminho FROM pronto pr LEFT JOIN reservado r ON r.id = pr.id
$$;

-- "Avise-me": cliente (sem login) registra interesse; ignora repetido do mesmo
-- telefone ainda não avisado.
CREATE OR REPLACE FUNCTION public.registrar_interesse(p_user_id uuid, p_produto_id bigint, p_nome text, p_telefone text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_prod text;
BEGIN
  SELECT nome INTO v_prod FROM produtos WHERE id = p_produto_id AND user_id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'produto inválido'; END IF;
  IF coalesce(trim(p_telefone), '') = '' THEN RAISE EXCEPTION 'telefone obrigatório'; END IF;
  IF EXISTS (SELECT 1 FROM interesses WHERE produto_id = p_produto_id AND telefone = p_telefone AND avisado_em IS NULL) THEN RETURN; END IF;
  INSERT INTO interesses (user_id, produto_id, nome, telefone) VALUES (p_user_id, p_produto_id, left(p_nome, 80), left(p_telefone, 30));
  -- Aviso no celular da dona (página Interessados). Se o push falhar, o cadastro vale do mesmo jeito.
  BEGIN
    PERFORM avisar_dono(p_user_id, '🔔 Avise-me: ' || v_prod,
      coalesce(nullif(trim(p_nome), ''), 'Alguém') || ' quer ser avisado(a) quando voltar.',
      '/interessados?produto=' || p_produto_id, 'interesse-' || p_produto_id);
  EXCEPTION WHEN others THEN NULL;
  END;
END $$;

-- ── Lançamentos pelo chat ─────────────────────────────────────────────────────
-- O Claude grava compras e contagens ditadas/por print via Management API (postgres).
-- Fazem o mesmo que as telas do app (Estoque › Compras / Contagem). Ninguém do app
-- chama (REVOKE abaixo): recebem o user_id direto.

-- Compra de insumo/embalagem cadastrado: registra em compras, soma no estoque (e nos
-- derivados, ex. ovo → clara/gema) e, se p_preco, vira o preço atual do item
-- (custo_unit + custo da embalagem, histórico semanal). p_qtd na unidade do item
-- (g, ml ou un); p_total = quanto pagou.
CREATE OR REPLACE FUNCTION chat_compra(p_user uuid, p_tipo text, p_item_id bigint, p_qtd numeric, p_total numeric,
  p_data date DEFAULT NULL, p_preco boolean DEFAULT true, p_fornecedor text DEFAULT NULL, p_obs text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  i insumos%ROWTYPE; e embalagens%ROWTYPE;
  v_unit numeric; v_cu numeric; v_id uuid; v_deriv int := 0;
  v_data date := coalesce(p_data, (now() AT TIME ZONE 'America/Sao_Paulo')::date);
BEGIN
  IF p_user IS NULL THEN RAISE EXCEPTION 'p_user obrigatório'; END IF;
  IF p_qtd IS NULL OR p_qtd <= 0 THEN RAISE EXCEPTION 'quantidade tem que ser maior que zero'; END IF;
  p_total := coalesce(p_total, 0);
  v_unit := p_total / p_qtd;
  IF p_tipo = 'insumo' THEN
    SELECT * INTO i FROM insumos WHERE id = p_item_id AND user_id = p_user;
    IF NOT FOUND THEN RAISE EXCEPTION 'insumo % não encontrado', p_item_id; END IF;
    INSERT INTO compras (tipo, item_id, item_nome, unidade, quantidade, preco_unit, total, data, user_id, origem, fornecedor, obs)
    VALUES ('insumo', i.id::text, i.nome, coalesce(i.unidade, ''), p_qtd, v_unit, p_total, v_data, p_user, 'chat', nullif(p_fornecedor, ''), nullif(p_obs, ''))
    RETURNING id INTO v_id;
    UPDATE insumos SET estoque_atual = coalesce(estoque_atual, 0) + p_qtd WHERE id = i.id;
    UPDATE insumos d SET estoque_atual = coalesce(d.estoque_atual, 0)
        + (CASE WHEN i.unidade = 'un' THEN p_qtd * coalesce(i.peso_un, 1) ELSE p_qtd END) * d.parent_fator
     WHERE d.parent_insumo_id = i.id AND d.parent_fator > 0 AND d.user_id = p_user;
    GET DIAGNOSTICS v_deriv = ROW_COUNT;
    IF p_preco AND p_total > 0 THEN
      -- igual ao app: insumo em "un" com peso por unidade guarda o custo por grama
      v_cu := CASE WHEN i.unidade = 'un' AND i.peso_un > 0 THEN v_unit / i.peso_un ELSE v_unit END;
      UPDATE insumos SET custo_unit = v_cu,
             peso_emb  = CASE WHEN coalesce(peso_emb, 0) > 0 THEN peso_emb ELSE p_qtd END,
             custo_emb = round(v_unit * CASE WHEN coalesce(peso_emb, 0) > 0 THEN peso_emb ELSE p_qtd END, 2)
       WHERE id = i.id;
      UPDATE insumos SET custo_unit = v_cu WHERE parent_insumo_id = i.id AND user_id = p_user;
      INSERT INTO insumo_cost_history (user_id, insumo_id, week, custo_unit)
      VALUES (p_user, i.id, v_data - extract(dow FROM v_data)::int, v_cu)
      ON CONFLICT (user_id, insumo_id, week) DO UPDATE SET custo_unit = excluded.custo_unit;
    END IF;
    RETURN jsonb_build_object('compra', v_id, 'item', i.nome, 'unidade', i.unidade,
      'estoque_antes', i.estoque_atual, 'estoque_agora', coalesce(i.estoque_atual, 0) + p_qtd,
      'custo_antes', i.custo_unit, 'custo_agora', coalesce(v_cu, i.custo_unit), 'derivados', v_deriv);
  ELSIF p_tipo = 'embalagem' THEN
    SELECT * INTO e FROM embalagens WHERE id = p_item_id AND user_id = p_user;
    IF NOT FOUND THEN RAISE EXCEPTION 'embalagem % não encontrada', p_item_id; END IF;
    INSERT INTO compras (tipo, item_id, item_nome, unidade, quantidade, preco_unit, total, data, user_id, origem, fornecedor, obs)
    VALUES ('embalagem', e.id::text, e.nome, 'un', p_qtd, v_unit, p_total, v_data, p_user, 'chat', nullif(p_fornecedor, ''), nullif(p_obs, ''))
    RETURNING id INTO v_id;
    UPDATE embalagens SET estoque_atual = coalesce(estoque_atual, 0) + p_qtd WHERE id = e.id;
    IF p_preco AND p_total > 0 THEN
      UPDATE embalagens SET custo_unit = v_unit,
             qtd_compra   = CASE WHEN coalesce(qtd_compra, 0) > 0 THEN qtd_compra ELSE p_qtd END,
             custo_compra = round(v_unit * CASE WHEN coalesce(qtd_compra, 0) > 0 THEN qtd_compra ELSE p_qtd END, 2)
       WHERE id = e.id;
    END IF;
    RETURN jsonb_build_object('compra', v_id, 'item', e.nome, 'unidade', 'un',
      'estoque_antes', e.estoque_atual, 'estoque_agora', coalesce(e.estoque_atual, 0) + p_qtd,
      'custo_antes', e.custo_unit, 'custo_agora', CASE WHEN p_preco AND p_total > 0 THEN v_unit ELSE e.custo_unit END);
  END IF;
  RAISE EXCEPTION 'p_tipo tem que ser insumo ou embalagem';
END $$;

-- Contagem ditada: p_itens = [{"id": 12, "qtd": 850}, …] (na unidade do item).
-- p_tipo: insumos | embalagens | receitas (preparos). Doces prontos ficam na Prontidão
-- (estoque por etapa). Só mexe nos itens listados e guarda dois pontos de
-- restauração (Estoque › Histórico): antes e depois.
CREATE OR REPLACE FUNCTION chat_contagem(p_user uuid, p_tipo text, p_itens jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_antes jsonb; v_n int; v_mudou jsonb; v_un text;
BEGIN
  IF p_user IS NULL THEN RAISE EXCEPTION 'p_user obrigatório'; END IF;
  IF p_tipo NOT IN ('insumos', 'embalagens', 'receitas') THEN RAISE EXCEPTION 'p_tipo: insumos | embalagens | receitas'; END IF;
  IF jsonb_typeof(p_itens) <> 'array' OR jsonb_array_length(p_itens) = 0 THEN RAISE EXCEPTION 'p_itens vazio'; END IF;
  v_un := CASE p_tipo WHEN 'insumos' THEN 'coalesce(t.unidade, '''')' WHEN 'receitas' THEN 'coalesce(t.unidade_gera, '''')' ELSE '''un''' END;
  EXECUTE format('SELECT coalesce(jsonb_agg(jsonb_build_object(''id'', t.id, ''nome'', t.nome, ''quantidade'', t.estoque_atual, ''unidade'', %s) ORDER BY t.nome), ''[]'') FROM %I t WHERE t.user_id = $1', v_un, p_tipo)
    INTO v_antes USING p_user;
  EXECUTE format('WITH n AS (SELECT (x->>''id'')::bigint id, (x->>''qtd'')::numeric qtd FROM jsonb_array_elements($2) x),
    up AS (UPDATE %I t SET estoque_atual = n.qtd FROM n WHERE t.id = n.id AND t.user_id = $1 RETURNING t.id, t.nome, n.qtd)
    SELECT count(*)::int, coalesce(jsonb_agg(jsonb_build_object(''id'', id, ''nome'', nome, ''qtd'', qtd)), ''[]'') FROM up', p_tipo)
    INTO v_n, v_mudou USING p_user, p_itens;
  IF v_n <> jsonb_array_length(p_itens) THEN
    RAISE EXCEPTION 'só % de % itens existem em % desse usuário', v_n, jsonb_array_length(p_itens), p_tipo;
  END IF;
  INSERT INTO contagem_snapshots (user_id, tipo, itens, origem, created_at)
  VALUES (p_user, p_tipo, v_antes, 'chat-antes', now() - interval '1 second');
  INSERT INTO contagem_snapshots (user_id, tipo, itens, origem)
  SELECT p_user, p_tipo, coalesce(jsonb_agg(CASE WHEN m.q IS NOT NULL THEN a || jsonb_build_object('quantidade', m.q) ELSE a END), '[]'), 'chat'
    FROM jsonb_array_elements(v_antes) a
    LEFT JOIN LATERAL (SELECT x->'qtd' q FROM jsonb_array_elements(v_mudou) x WHERE (x->>'id')::bigint = (a->>'id')::bigint) m ON true;
  RETURN jsonb_build_object('atualizados', v_n, 'itens', v_mudou);
END $$;
REVOKE ALL ON FUNCTION chat_compra(uuid, text, bigint, numeric, numeric, date, boolean, text, text) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION chat_contagem(uuid, text, jsonb) FROM public, anon, authenticated;

-- Quem pode chamar o quê. Funções SECURITY DEFINER passam por cima das regras de
-- acesso, então visitante (sem login) só chama as do cardápio online.
DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p
           WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f.sig);
  END LOOP;
END $$;
-- service_role = o agente do WhatsApp (Edge Function)
GRANT EXECUTE ON FUNCTION public.cardapio_publico(uuid)        TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_delivery_config(uuid)     TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.produtos_disponiveis(uuid)    TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.registrar_interesse(uuid, bigint, text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.submit_pedido_externo(uuid, text, text, text, text, text, jsonb, numeric, date, numeric, numeric, text, text, text, text, text, text, text[], text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.conferir_cupom(uuid, text, text, numeric) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.indicacao_do_cliente(uuid, text[]) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pedidos_do_cliente(text[])   TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.delete_pedido(text, uuid)     TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.visita_ping(uuid, uuid, jsonb) TO anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.codigo_link_cliente(uuid, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.codigo_link_cliente(uuid, text, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.codigos_link_clientes(jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.codigos_link_clientes(jsonb) TO authenticated;


-- =============================================================================
-- 6. LEMBRETE DE FIM DO DIA (Web Push)
-- =============================================================================
-- A cada 10 min o banco vê quem já passou da hora do lembrete e ainda não
-- recebeu hoje, e chama /api/lembrete-push. A senha (CRON_SECRET, a mesma do
-- Vercel) fica guardada no Vault do Supabase, fora deste arquivo.

-- Guarda o CRON_SECRET no Vault (uma vez só). Se a função antiga tinha a senha
-- escrita nela, copia de lá automaticamente.
DO $$
DECLARE s text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'guaxi_cron_secret') THEN
    SELECT substring(p.prosrc FROM 'Bearer ([^''<>[:space:]]+)''') INTO s
      FROM pg_proc p WHERE p.proname = 'enviar_lembretes_push' LIMIT 1;
    IF s IS NOT NULL THEN
      PERFORM vault.create_secret(s, 'guaxi_cron_secret', 'CRON_SECRET do Vercel (lembrete push)');
    ELSE
      RAISE NOTICE 'Lembrete push: guarde o CRON_SECRET uma vez com: SELECT vault.create_secret(''<valor>'', ''guaxi_cron_secret'');';
    END IF;
  END IF;
EXCEPTION WHEN others THEN
  RAISE NOTICE 'Vault indisponível (%): lembrete push fica sem senha', SQLERRM;
END $$;

CREATE OR REPLACE FUNCTION enviar_lembretes_push() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE devidos jsonb; segredo text;
BEGIN
  SELECT decrypted_secret INTO segredo FROM vault.decrypted_secrets WHERE name = 'guaxi_cron_secret' LIMIT 1;
  IF segredo IS NULL THEN
    RAISE WARNING 'guaxi_cron_secret não está no Vault — lembrete não enviado';
    RETURN;
  END IF;

  WITH d AS (
    SELECT s.id, s.endpoint, s.p256dh, s.auth, (now() AT TIME ZONE s.fuso)::date AS hoje
    FROM push_subscriptions s
    WHERE s.ativo
      AND s.hora_lembrete IS NOT NULL
      AND to_char(now() AT TIME ZONE s.fuso, 'HH24:MI') >= s.hora_lembrete
      AND (s.ultimo_envio IS NULL OR s.ultimo_envio < (now() AT TIME ZONE s.fuso)::date)
  ), marcados AS (
    UPDATE push_subscriptions p SET ultimo_envio = d.hoje FROM d WHERE p.id = d.id
    RETURNING d.endpoint, d.p256dh, d.auth
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('endpoint', endpoint,
           'keys', jsonb_build_object('p256dh', p256dh, 'auth', auth))), '[]'::jsonb)
    INTO devidos FROM marcados;

  IF jsonb_array_length(devidos) > 0 THEN
    PERFORM net.http_post(
      url     := 'https://guaxi-app.vercel.app/api/lembrete-push',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || segredo),
      body    := jsonb_build_object('subs', devidos, 'url', '/prontidao')
    );
  END IF;
END $$;
REVOKE ALL ON FUNCTION enviar_lembretes_push() FROM public, anon, authenticated;

-- Aviso na hora no celular da dona (ex.: cliente chamou no WhatsApp). Chamado pelo
-- agente do WhatsApp (service_role); usa as mesmas inscrições do lembrete.
CREATE OR REPLACE FUNCTION avisar_dono(p_user_id uuid, p_titulo text, p_corpo text,
                                       p_url text default '/atendimento', p_tag text default 'atendimento')
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE subs jsonb; segredo text;
BEGIN
  SELECT decrypted_secret INTO segredo FROM vault.decrypted_secrets WHERE name = 'guaxi_cron_secret' LIMIT 1;
  IF segredo IS NULL THEN RETURN 0; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('endpoint', endpoint,
           'keys', jsonb_build_object('p256dh', p256dh, 'auth', auth))), '[]'::jsonb)
    INTO subs FROM push_subscriptions WHERE user_id = p_user_id AND ativo;
  IF jsonb_array_length(subs) = 0 THEN RETURN 0; END IF;
  PERFORM net.http_post(
    url     := 'https://guaxi-app.vercel.app/api/lembrete-push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || segredo),
    body    := jsonb_build_object('subs', subs, 'titulo', left(p_titulo, 80), 'corpo', left(p_corpo, 180),
                                  'url', p_url, 'tag', p_tag)
  );
  RETURN jsonb_array_length(subs);
END $$;
REVOKE ALL ON FUNCTION avisar_dono(uuid, text, text, text, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION avisar_dono(uuid, text, text, text, text) TO service_role;

-- Confere o segredo do Vault (o agente do WhatsApp usa pra aceitar chamadas do banco)
CREATE OR REPLACE FUNCTION conferir_segredo_guaxi(p_segredo text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(nullif(p_segredo, '') = (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'guaxi_cron_secret' LIMIT 1), false)
$$;
REVOKE ALL ON FUNCTION conferir_segredo_guaxi(text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION conferir_segredo_guaxi(text) TO service_role;

-- Rastreio automático: quando o motorista sai com os pedidos (Lalamove PICKED_UP),
-- chama o agente do WhatsApp, que manda o link de rastreio pra cada cliente do envio.
CREATE OR REPLACE FUNCTION avisar_rastreio_envio() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE segredo text;
BEGIN
  IF NEW.status = 'PICKED_UP' AND coalesce(NEW.share_link, '') <> ''
     AND (OLD.status IS DISTINCT FROM 'PICKED_UP' OR coalesce(OLD.share_link, '') = '') THEN
    SELECT decrypted_secret INTO segredo FROM vault.decrypted_secrets WHERE name = 'guaxi_cron_secret' LIMIT 1;
    IF segredo IS NOT NULL THEN
      PERFORM net.http_post(
        url     := 'https://xhnzbmguobhfvcmwhhwi.supabase.co/functions/v1/whatsapp-webhook?acao=rastreio',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-guaxi-segredo', segredo),
        body    := jsonb_build_object('envio_id', NEW.id)
      );
    END IF;
  END IF;
  RETURN NEW;
EXCEPTION WHEN others THEN
  RAISE WARNING 'rastreio automático: %', SQLERRM;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION avisar_rastreio_envio() FROM public, anon, authenticated;
CREATE OR REPLACE TRIGGER envio_rastreio AFTER UPDATE OF status, share_link ON envios
  FOR EACH ROW EXECUTE FUNCTION avisar_rastreio_envio();

-- Pix do cardápio que venceu sem pagamento (2h): a função pix-mercadopago confere no
-- Mercado Pago (se caiu, marca pago), cancela o Pix e o pedido e devolve o estoque.
CREATE OR REPLACE FUNCTION cancelar_pix_vencidos() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE segredo text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM encomendas WHERE aguarda_pix_ate < now()
                   AND pgto IS DISTINCT FROM 'Pago' AND status = 'Pendente') THEN RETURN; END IF;
  SELECT decrypted_secret INTO segredo FROM vault.decrypted_secrets WHERE name = 'guaxi_cron_secret' LIMIT 1;
  IF segredo IS NULL THEN RETURN; END IF;
  PERFORM net.http_post(
    url     := 'https://xhnzbmguobhfvcmwhhwi.supabase.co/functions/v1/pix-mercadopago?acao=vencidos',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-guaxi-segredo', segredo),
    body    := '{}'::jsonb
  );
END $$;
REVOKE ALL ON FUNCTION cancelar_pix_vencidos() FROM public, anon, authenticated;

-- Indica e ganha: amigo recebeu o pedido → crédito pra quem indicou (até o limite do
-- mês). Pedido cancelado → indicação cancelada e crédito usado volta pro cliente.
CREATE OR REPLACE FUNCTION indica_status_pedido() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ind record; cfg jsonb; n int;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  cfg := indica_cfg(NEW.user_id);
  IF NEW.status = 'Entregue' THEN
    SELECT * INTO ind FROM indicacoes WHERE user_id = NEW.user_id AND pedido_id = NEW.id AND status = 'pendente' LIMIT 1;
    IF FOUND THEN
      SELECT count(*) INTO n FROM indicacoes WHERE user_id = NEW.user_id AND dono_tel8 = ind.dono_tel8
         AND status = 'liberado' AND liberado_em >= date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo');
      IF n >= (cfg->>'limite_mes')::int THEN
        UPDATE indicacoes SET status = 'limite' WHERE id = ind.id;
      ELSE
        INSERT INTO creditos (user_id, tel8, valor, saldo, motivo, pedido_id, indicacao_id, expira_em)
        VALUES (NEW.user_id, ind.dono_tel8, (cfg->>'premio')::numeric, (cfg->>'premio')::numeric,
                'indicou ' || coalesce(ind.amigo_nome, 'um amigo'), NEW.id, ind.id,
                (now() AT TIME ZONE 'America/Sao_Paulo')::date + (cfg->>'validade_dias')::int);
        UPDATE indicacoes SET status = 'liberado', liberado_em = now() WHERE id = ind.id;
      END IF;
    END IF;
  ELSIF NEW.status = 'Cancelado' THEN
    UPDATE indicacoes SET status = 'cancelado' WHERE user_id = NEW.user_id AND pedido_id = NEW.id AND status = 'pendente';
    IF NEW.desconto_tipo = 'credito' AND coalesce(NEW.desconto, 0) > 0
       AND NOT EXISTS (SELECT 1 FROM creditos WHERE user_id = NEW.user_id AND pedido_id = NEW.id AND motivo = 'devolvido') THEN
      INSERT INTO creditos (user_id, tel8, valor, saldo, motivo, pedido_id, expira_em)
      VALUES (NEW.user_id, tel8(NEW.contato), NEW.desconto, NEW.desconto, 'devolvido', NEW.id,
              (now() AT TIME ZONE 'America/Sao_Paulo')::date + (cfg->>'validade_dias')::int);
    END IF;
  END IF;
  RETURN NEW;
EXCEPTION WHEN others THEN
  RAISE WARNING 'indica e ganha: %', SQLERRM;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION indica_status_pedido() FROM public, anon, authenticated;
CREATE OR REPLACE TRIGGER encomenda_indica AFTER UPDATE OF status ON encomendas
  FOR EACH ROW EXECUTE FUNCTION indica_status_pedido();

-- Carrinho esquecido: a cada 10 min, se tem visita de cliente conhecido que parou no
-- carrinho/checkout há 40 min–3 h, chama a função (ela confere a janela de 24h do
-- WhatsApp e o liga/desliga em Vendas › Visitas antes de mandar).
CREATE OR REPLACE FUNCTION lembrar_carrinhos() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE segredo text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM visitas v JOIN user_config c ON c.user_id = v.user_id
                  WHERE coalesce((c.config->'visitas'->>'lembrete')::boolean, false)
                    AND v.etapa IN ('carrinho', 'checkout') AND v.tel8 IS NOT NULL AND v.pedido_id IS NULL
                    AND v.lembrado_em IS NULL AND v.chamado_em IS NULL
                    AND v.ultimo BETWEEN now() - interval '3 hours' AND now() - interval '40 minutes'
                    AND jsonb_array_length(coalesce(v.carrinho, '[]'::jsonb)) > 0) THEN RETURN; END IF;
  SELECT decrypted_secret INTO segredo FROM vault.decrypted_secrets WHERE name = 'guaxi_cron_secret' LIMIT 1;
  IF segredo IS NULL THEN RETURN; END IF;
  PERFORM net.http_post(
    url     := 'https://xhnzbmguobhfvcmwhhwi.supabase.co/functions/v1/pix-mercadopago?acao=carrinhos',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-guaxi-segredo', segredo),
    body    := '{}'::jsonb
  );
END $$;
REVOKE ALL ON FUNCTION lembrar_carrinhos() FROM public, anon, authenticated;

-- Hora em que o pedido virou Entregue (sai de Entregue → limpa)
CREATE OR REPLACE FUNCTION marcar_entregue_em() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'Entregue' AND OLD.status IS DISTINCT FROM 'Entregue' THEN NEW.entregue_em := now();
  ELSIF NEW.status IS DISTINCT FROM 'Entregue' THEN NEW.entregue_em := NULL; END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER encomenda_entregue_em BEFORE UPDATE OF status ON encomendas
  FOR EACH ROW EXECUTE FUNCTION marcar_entregue_em();

-- Pagou: o prazo do Pix do cardápio (2h) acaba ali. Sem isso, se o pedido voltar pra "a receber"
-- (frete/itens editados), ele some do Envios e corre risco de cancelar sozinho com o prazo velho.
CREATE OR REPLACE FUNCTION limpar_prazo_pix() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.pgto = 'Pago' THEN NEW.aguarda_pix_ate := NULL; END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER encomenda_limpa_prazo_pix BEFORE UPDATE OF pgto ON encomendas
  FOR EACH ROW EXECUTE FUNCTION limpar_prazo_pix();

-- De manhã (8h em Brasília): "seu pedido é hoje" pelo WhatsApp da Guaxí (agente decide como mandar)
CREATE OR REPLACE FUNCTION avisar_pedidos_do_dia() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE segredo text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM encomendas WHERE data_entrega = (now() AT TIME ZONE 'America/Sao_Paulo')::date
                   AND status IN ('Pendente', 'Pronto') AND aviso_dia_em IS NULL) THEN RETURN; END IF;
  SELECT decrypted_secret INTO segredo FROM vault.decrypted_secrets WHERE name = 'guaxi_cron_secret' LIMIT 1;
  IF segredo IS NULL THEN RETURN; END IF;
  PERFORM net.http_post(
    url     := 'https://xhnzbmguobhfvcmwhhwi.supabase.co/functions/v1/whatsapp-webhook?acao=hoje',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-guaxi-segredo', segredo),
    body    := '{}'::jsonb
  );
END $$;
REVOKE ALL ON FUNCTION avisar_pedidos_do_dia() FROM public, anon, authenticated;

-- Agenda (rodar de novo só atualiza o mesmo agendamento)
SELECT cron.schedule('guaxi-lembrete-fim-do-dia', '*/10 * * * *', 'SELECT enviar_lembretes_push()');
SELECT cron.schedule('guaxi-pix-vencidos', '*/5 * * * *', 'SELECT cancelar_pix_vencidos()');
SELECT cron.schedule('guaxi-carrinhos', '*/10 * * * *', 'SELECT lembrar_carrinhos()');
SELECT cron.schedule('guaxi-pedidos-do-dia', '0 11 * * *', 'SELECT avisar_pedidos_do_dia()');   -- 8h em Brasília


-- =============================================================================
-- 7. AJUSTES DE DADOS (cada um só age uma vez; rodar de novo não muda nada)
-- =============================================================================

-- Prazo do Pix velho em pedido que já pagou (todo ou sinal): limpa (age uma vez)
UPDATE encomendas SET aguarda_pix_ate = NULL
 WHERE aguarda_pix_ate IS NOT NULL AND aguarda_pix_ate < now() AND (pgto = 'Pago' OR coalesce(sinal, 0) > 0 OR pix_pago_em IS NOT NULL);

-- Choux (nov/2026): massa crua → assadas 90% → reassadas, recheia na hora.
-- "Vitrine" deixou de existir; "cascas" passou a se chamar "Assadas 90%".
UPDATE prontidao_lotes SET etapa = 'reassadas' WHERE etapa = 'vitrine';
UPDATE produtos SET prontidao = jsonb_set(prontidao, '{etapas}',
    (coalesce(prontidao->'etapas', '{}'::jsonb) - 'vitrine')
    || jsonb_build_object('reassadas', jsonb_build_object('meta', 3), 'cascas', jsonb_build_object('meta', 10)))
  || jsonb_build_object('noPedido', 'bater o recheio e rechear na hora')
WHERE prontidao->>'fluxo' = 'choux' AND prontidao->'etapas' ? 'vitrine';

-- Atendimento (nov/2026): conversas antigas do WhatsApp ganham dono (app de uma loja só:
-- o dono dos produtos) e cada cliente vira um atendimento.
UPDATE agent_conversas SET user_id = (SELECT user_id FROM produtos WHERE user_id IS NOT NULL LIMIT 1)
WHERE user_id IS NULL;
INSERT INTO atendimentos (telefone, user_id, ultima_msg_em, ultima_msg_cliente_em, lido_em)
SELECT telefone, max(user_id::text)::uuid, max(created_at), max(created_at) FILTER (WHERE role = 'user'), max(created_at)
FROM agent_conversas WHERE user_id IS NOT NULL GROUP BY telefone
ON CONFLICT (telefone) DO NOTHING;

-- Já rodados no passado (ficam só de registro, não precisam rodar de novo):
--   UPDATE encomendas SET estoque_baixado = true WHERE status = 'Entregue';
--   DELETE FROM receitas WHERE user_id IS NULL;   -- receitas de exemplo sem dono


-- =============================================================================
-- 8. RECARREGAR A API (sempre por último: colunas/funções novas aparecem na hora)
-- =============================================================================
NOTIFY pgrst, 'reload schema';
