# Guaxi App

## Git
- Repositório: `cebols/guaxi-app`
- Remote: `https://github.com/cebols/guaxi-app.git`
- Vercel deploy: https://guaxi-app.vercel.app

## Workflow
- Sempre mergear direto na main: `git push origin <branch>:main`
- Respostas curtas, objetivas. Sem overexplain.

## Configuração obrigatória no início de cada sessão
Container é efêmero — antes de qualquer push:
```
git remote set-url origin https://github.com/cebols/guaxi-app.git
echo "https://TOKEN:x-oauth-basic@github.com" > ~/.git-credentials
```
Token: usuário pede no início da sessão ou está no histórico da thread.

## SQL / Schema
- Toda mudança de schema (CREATE TABLE, ALTER, nova policy, nova função) deve ser adicionada ao `schema.sql` na raiz do projeto.
- `schema.sql` é a fonte da verdade — deve sempre refletir o estado atual do banco.
- O `schema.sql` roda INTEIRO a cada mudança (substituiu os SQLs avulsos) — Claude roda via API (abaixo); sem credencial, o usuário cola no SQL Editor. Por isso ele tem que continuar re-rodável: `IF NOT EXISTS`, `CREATE OR REPLACE`, `DROP POLICY IF EXISTS` antes de `CREATE POLICY`. Migração de dados só com guarda (age uma vez). Nada de `DELETE`/`DROP TABLE`. Nunca colocar segredo no arquivo (CRON_SECRET fica no Vault: `guaxi_cron_secret`).
- Colocar coisa nova na seção certa (tabela → seção 2, coluna nova → seção 3, policy → 4, função → 5, dados → 7).

## Supabase direto (Management API)
- Project ref `xhnzbmguobhfvcmwhhwi`. O token fica em Network secrets do ambiente (host `api.supabase.com`): mande `Authorization: Bearer` com um valor falso no formato do token (`sbp_` + 40 zeros); o proxy troca pelo real. Nunca peça o token no chat.
- SQL: `POST https://api.supabase.com/v1/projects/xhnzbmguobhfvcmwhhwi/database/query` com `{"query": <schema.sql>}` (monte o JSON com python). `read_only: true` não executa funções.
- Agente WhatsApp (Edge Function `whatsapp-webhook`, `supabase/functions/whatsapp-webhook/`): `POST .../functions/deploy?slug=whatsapp-webhook` multipart, `metadata={"entrypoint_path":"index.ts","name":"whatsapp-webhook","verify_jwt":false}` + um `file` por .ts. `verify_jwt` SEMPRE false (a Meta chama sem JWT).
- Respostas do Atendimento (Edge Function `whatsapp-enviar`, `supabase/functions/whatsapp-enviar/`): mesmo deploy, mas `verify_jwt: true` (o app chama logado).
- Mudou `schema.sql` ou a função → rodar/publicar e conferir; checar tipos antes com Deno (`npx deno@2.9.6 check`, fora do repo).

## Economia de tokens
- Não ler arquivo que já está na context window desta sessão.
- Se foi modificado por Edit/Write → estado já está no contexto, não re-ler.
- Só ler quando genuinamente não está no contexto ou precisa de seção ainda não vista.
- Respostas curtas. Sem overexplain. Caveman language.

## Lançar pelo chat (compras, gastos, contagem)
Usuário manda print/ditado → Claude grava via Management API (SQL acima). user_id `62d922d0-b6cc-403f-9c0d-e2f7887c1404`. Data = hoje BRT se não disser.
- Sempre: achar os itens (`select id,nome,unidade,peso_emb,custo_emb,custo_unit,estoque_atual from insumos where user_id=… and nome ilike '%x%'`), montar tabela do que vai gravar, **confirmar com o usuário antes de gravar**. Depois mostrar resultado (estoque antes→depois, custo antes→depois).
- Quantidade na unidade do item: `g`/`ml` (2 kg → 2000), `un` (ovos → unidades). Item não cadastrado: perguntar se cadastra (insert em insumos/embalagens) ou lança como despesa `ingredientes`/`embalagens`.
- **Compra** de insumo/embalagem cadastrado: `select chat_compra(uid, 'insumo'|'embalagem', item_id, qtd, total_pago, data, atualiza_preco, fornecedor, obs)` — registra em compras (origem chat), soma estoque (+ derivados), atualiza preço e histórico. `atualiza_preco=false` se preço for promoção/atípico.
- **Gasto** (frete por fora, gás, Uber, equipamento…): `insert into despesas (user_id, data, valor, categoria, descricao, fornecedor, pago_com, origem) values (…, 'chat')`. Categorias em `src/lib/despesas.js` (frete, transporte, ingredientes, embalagens, gas, contas, aluguel, equipamento, utensilios, manutencao, marketing, taxas, impostos, outros). pago_com: pix|credito|debito|dinheiro. Fretes Lalamove despachados pelo app já entram sozinhos (envios) — não lançar de novo.
- **Contagem**: `select chat_contagem(uid, 'insumos'|'embalagens'|'receitas', '[{"id":3,"qtd":5000}]')` — só os itens ditos; salva ponto de restauração antes/depois (Estoque › Histórico). Doces prontos = Prontidão (lotes por etapa), não aqui.
- **Perda**: `insert into perdas (user_id, produto_id, produto_nome, qtd, custo_unit, motivo, momento, obs)`.
- Tudo aparece na tela Caixa (`/caixa`) com etiqueta "chat". Errou: apagar a linha (compra não desfaz estoque/preço sozinha — corrigir à mão).
