# Robô do Telegram → Notion

Substitui o "grupo comigo mesma" do WhatsApp: tudo que a Lívia manda pro robô no Telegram vai pro Notion.

| Mensagem | O que acontece |
|---|---|
| texto, link, foto, PDF, áudio | nova linha na base **📥 Caixa de entrada** (link vira bookmark, foto/arquivo fica anexado) |
| `pagar luz 188,37 dia 10 (picpay)` | item laranja `Luz - R$ 188,37 - 10/12 (picpay)` no mês certo da página **Finanças <ano>** |
| `receber salário 3744 dia 15` | item verde no mês certo |
| `pagar ... ifood` | item vermelho (saída com benefício iFood) |
| `paguei luz` / `recebi salário` | marca o item como feito (procura no mês atual, depois no anterior e no próximo) |
| `paguei luz no ifood` | marca e acrescenta "(no ifood)" no fim do item |
| `contas` | lista o que está em aberto no mês (depois do dia 20 mostra o próximo também) |

Se o mês ainda não existir na página, o robô cria o toggle. Em dezembro, contas de janeiro vão para a página
**Finanças <ano seguinte>**, que precisa existir.

## Como roda

Um Cloudflare Worker gratuito (`worker.js`, arquivo único, sem dependências). O Telegram chama o Worker a cada
mensagem (webhook com token secreto) e o Worker grava no Notion pela API. Só responde ao `CHAT_ID` configurado.

Variáveis do Worker (*Settings → Variables and Secrets*):

- `TELEGRAM_TOKEN` (secret): token do @BotFather
- `NOTION_TOKEN` (secret): token de uma integração interna do Notion com permissão de ler, inserir e atualizar,
  conectada à página *Lívia's Sala de Controle*
- `CHAT_ID`: o número que o robô responde na primeira mensagem
- opcionais: `CAIXA_DB_ID`, `FINANCAS_PAGE_ID`, `FINANCAS_ANO`, `TZ`

Depois de publicar, abrir `https://<worker>.workers.dev/setup` uma vez para ligar o webhook.

## Atualizar o código

Copie o conteúdo novo de `worker.js` no editor do Worker (*Edit code*) e clique em *Deploy*.
