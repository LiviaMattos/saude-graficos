# Robô do Notion (atalho de voz no celular e/ou Telegram)

Substitui o "grupo comigo mesma" do WhatsApp. Duas entradas, que podem ser usadas juntas:

- **Atalho de voz no Android** (app HTTP Shortcuts): dita o texto, o atalho faz `POST /anotar` com o cabeçalho
  `X-Chave` e o texto no corpo, e mostra a resposta. O ditado é limpo antes ("150 reais" → 150, "dia 10 de dezembro" → 10/12).
- **Robô do Telegram**: texto, link, foto, PDF, áudio.

| Mensagem | O que acontece |
|---|---|
| texto, link, foto, PDF, áudio | nova linha na base **📥 Caixa de entrada** (link vira bookmark, foto/arquivo fica anexado) |
| `pagar luz 188,37 dia 10 no picpay` | linha na base **Lançamentos 2026**: O quê "Luz", Valor, Vencimento 10/12, Mês "12 Dezembro", Tipo Saída, Pago com PicPay |
| `receber salário ~3744 dia 15` | Tipo Entrada, com "Valor aproximado" marcado |
| `pagar ... ifood` | Tipo Saída iFood |
| `(texto entre parênteses)` | vira "Pago com" se for um banco/app conhecido, senão vai pra Obs |
| `paguei luz` / `recebi salário` | marca **Pago** (procura no mês atual, depois no anterior e no próximo) |
| `paguei luz 190 no itau` | marca Pago, acerta o Valor e o "Pago com" |
| `contas` | lista o que está em aberto no mês, sem os "Só controle" (depois do dia 20 mostra o próximo também) |

Contas de outro ano vão para uma base chamada **Lançamentos <ano>**, que precisa existir.

## Como roda

Um Cloudflare Worker gratuito (`worker.js`, arquivo único, sem dependências). O Telegram chama o Worker a cada
mensagem (webhook com token secreto) e o Worker grava no Notion pela API. Só responde ao `CHAT_ID` configurado.

Variáveis do Worker (*Settings → Variables and Secrets*):

- `TELEGRAM_TOKEN` (secret): token do @BotFather
- `NOTION_TOKEN` (secret): token de uma integração interna do Notion com permissão de ler, inserir e atualizar,
  conectada à página *Lívia's Sala de Controle*
- `CHAT_ID`: o número que o robô responde na primeira mensagem
- `CHAVE` (secret): senha do atalho do celular. Sem ela `/anotar` fica desligado.
- O Telegram é opcional: só com `NOTION_TOKEN` + `CHAVE` o atalho já funciona.
- opcionais: `CAIXA_DB_ID`, `LANCAMENTOS_DB_ID`, `LANCAMENTOS_ANO`, `TZ`

Depois de publicar, abrir `https://<worker>.workers.dev/setup` uma vez para ligar o webhook.

## Atualizar o código

Copie o conteúdo novo de `worker.js` no editor do Worker (*Edit code*) e clique em *Deploy*.
