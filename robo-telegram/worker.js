// Robô do Telegram → Notion da Lívia (Cloudflare Worker)
//
// - Anotação, link, foto, arquivo ou áudio  → base "📥 Caixa de entrada"
// - "pagar luz 150 dia 10" / "receber reembolso 300 dia 15" → item na página "Finanças <ano>", no mês certo
// - "paguei luz" / "recebi reembolso"  → marca o item como feito
// - "contas" → lista o que ainda falta no mês
//
// Variáveis (Cloudflare → Worker → Settings → Variables and Secrets):
//   TELEGRAM_TOKEN  (segredo) token do @BotFather
//   NOTION_TOKEN    (segredo) token da integração do Notion
//   CHAT_ID         o número que o robô mostra na primeira mensagem
// Opcionais: CAIXA_DB_ID, FINANCAS_PAGE_ID, TZ

const PADRAO = {
  CAIXA_DB_ID: "428a6570355c810f8d47eb9a5467421f",
  FINANCAS_PAGE_ID: "2cea6570355c80eda56fff620288c41a", // Finanças 2026
  FINANCAS_ANO: 2026,
  TZ: "America/Sao_Paulo",
};
const NOTION_VERSION = "2022-06-28";
const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/setup") return configurar(url, env);
    if (req.method === "GET") return new Response("Robô no ar ✅ Abra /setup para ligar ao Telegram.", { headers: { "content-type": "text/plain; charset=utf-8" } });
    if (req.method !== "POST") return new Response("", { status: 405 });
    if (req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== (await segredoWebhook(env.TELEGRAM_TOKEN))) {
      return new Response("", { status: 403 });
    }
    const update = await req.json();
    const trabalho = tratar(update, criarContexto(env)).catch(async (e) => {
      console.log("erro", e && e.stack);
      const chat = update.message && update.message.chat && update.message.chat.id;
      if (chat) await responder(env, chat, "⚠️ Não consegui salvar: " + esc(String(e && e.message || e)).slice(0, 500)).catch(() => {});
    });
    if (ctx && ctx.waitUntil) ctx.waitUntil(trabalho);
    else await trabalho;
    return new Response("ok");
  },
};

// ---------------------------------------------------------------- configuração

async function segredoWebhook(token) {
  const dig = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("webhook:" + (token || "")));
  return [...new Uint8Array(dig)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);
}

async function configurar(url, env) {
  const linhas = [];
  if (!env.TELEGRAM_TOKEN) linhas.push("❌ Falta a variável TELEGRAM_TOKEN.");
  if (!env.NOTION_TOKEN) linhas.push("❌ Falta a variável NOTION_TOKEN.");
  if (!linhas.length) {
    const r = await telegram(env, "setWebhook", {
      url: url.origin + "/",
      secret_token: await segredoWebhook(env.TELEGRAM_TOKEN),
      allowed_updates: ["message"],
      drop_pending_updates: false,
    });
    linhas.push(r.ok ? "✅ Telegram ligado ao robô." : "❌ Telegram recusou: " + r.description);
    await telegram(env, "setMyCommands", {
      commands: [
        { command: "contas", description: "O que falta pagar/receber este mês" },
        { command: "ajuda", description: "Como usar" },
      ],
    });
    const me = await telegram(env, "getMe", {});
    if (me.ok) linhas.push(`Agora abra https://t.me/${me.result.username} no celular e mande "oi".`);
    const n = await fetch("https://api.notion.com/v1/users/me", { headers: cabecalhoNotion(env) });
    linhas.push(n.ok ? "✅ Notion ligado." : "❌ Notion recusou o token (confira o NOTION_TOKEN).");
    linhas.push(env.CHAT_ID ? "✅ CHAT_ID configurado." : "ℹ️ Falta o CHAT_ID: o robô vai te mandar o número quando você falar com ele.");
  }
  return new Response(linhas.join("\n\n"), { headers: { "content-type": "text/plain; charset=utf-8" } });
}

function criarContexto(env) {
  return {
    env,
    caixa: (env.CAIXA_DB_ID || PADRAO.CAIXA_DB_ID).replace(/-/g, ""),
    financasPadrao: (env.FINANCAS_PAGE_ID || PADRAO.FINANCAS_PAGE_ID).replace(/-/g, ""),
    financasAno: Number(env.FINANCAS_ANO || PADRAO.FINANCAS_ANO),
    tz: env.TZ || PADRAO.TZ,
    hoje: hojeEm(env.TZ || PADRAO.TZ),
  };
}

// ---------------------------------------------------------------- roteamento

async function tratar(update, cx) {
  const msg = update.message;
  if (!msg || !msg.chat) return;
  const chat = msg.chat.id;
  if (!cx.env.CHAT_ID) {
    await responder(cx.env, chat, `Oi! Falta só um passo: no Cloudflare, crie a variável <b>CHAT_ID</b> com este número:\n\n<code>${chat}</code>`);
    return;
  }
  if (String(chat) !== String(cx.env.CHAT_ID).trim()) return; // robô particular

  const texto = (msg.text || msg.caption || "").trim();
  const n = norm(texto);
  const temArquivo = msg.photo || msg.document || msg.voice || msg.audio || msg.video || msg.video_note;

  if (!temArquivo) {
    if (/^\/?(start|ajuda|help)\b/.test(n) || n === "oi" || n === "ola") return responder(cx.env, chat, AJUDA);
    if (/^\/?(contas|falta|o que falta)\b/.test(n)) return responder(cx.env, chat, await listarContas(cx));
    const conta = lerConta(texto, cx.hoje);
    if (conta) return responder(cx.env, chat, await anotarConta(cx, conta));
    const baixa = lerBaixa(texto);
    if (baixa) return responder(cx.env, chat, await darBaixa(cx, baixa));
  }
  return responder(cx.env, chat, await salvarNaCaixa(cx, msg, texto));
}

const AJUDA = `Oi! Sou seu robô do Notion 🤖

<b>Anotações</b>: mande qualquer texto, link, foto, PDF ou áudio que eu guardo na 📥 Caixa de entrada.

<b>Contas</b> (vão pra página Finanças, no mês certo):
• <code>pagar luz 188,37 dia 10</code>
• <code>pagar zamix 105 dia 10 (picpay)</code>
• <code>receber salário 3744 dia 15</code>

<b>Dar baixa</b>:
• <code>paguei luz</code>
• <code>paguei luz no ifood</code> (o resto vira observação)
• <code>recebi salário</code>

<b>contas</b>: mostra o que falta este mês.`;

// ---------------------------------------------------------------- leitura das mensagens

function norm(s) {
  return (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}
function palavras(s) {
  return norm(s).replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
}

function hojeEm(tz) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const [a, m, d] = p.split("-").map(Number);
  return { ano: a, mes: m, dia: d };
}

function lerValor(s) {
  // "1.045,16" → 1045.16 ; "188,37" → 188.37 ; "188.37" → 188.37 ; "1.045" → 1045 ; "150" → 150
  s = s.replace(/\s/g, "");
  if (/,\d{1,2}$/.test(s)) return Number(s.replace(/\./g, "").replace(",", "."));
  if (/\.\d{1,2}$/.test(s)) return Number(s.replace(/,/g, ""));
  return Number(s.replace(/[.,]/g, ""));
}

function dinheiro(v) {
  const inteiro = Math.round(v * 100) % 100 === 0;
  return "R$ " + v.toLocaleString("pt-BR", { minimumFractionDigits: inteiro ? 0 : 2, maximumFractionDigits: 2 });
}

const dd = (n) => String(n).padStart(2, "0");

// "pagar luz 150 dia 10 (picpay)" → { tipo, descricao, valor, data:{dia,mes,ano}, obs }
function lerConta(texto, hoje) {
  const m = texto.match(/^\s*(a\s+pagar|pagar|conta|a\s+receber|receber)\b[\s:,-]*(.*)$/is);
  if (!m) return null;
  const tipo = /receb/i.test(m[1]) ? "receber" : "pagar";
  let resto = m[2].replace(/\s+/g, " ").trim();
  if (!resto) return null;

  let obs = "";
  resto = resto.replace(/\(([^)]*)\)/g, (_, o) => ((obs = (obs ? obs + "; " : "") + o.trim()), " "));

  let data = null;
  const reData = /\b(?:dia|vence|vencimento|venc\.?|em|at[eé]|p\/)\s*(\d{1,2})(?:\s*\/\s*(\d{1,2})(?:\s*\/\s*(\d{2,4}))?)?\b/i;
  const reDataFim = /(?:^|\s)(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*\/\s*(\d{2,4}))?\s*$/;
  let md = resto.match(reData) || resto.match(reDataFim);
  if (md) {
    const dia = Number(md[1]);
    let mes = md[2] ? Number(md[2]) : null;
    let ano = md[3] ? Number(md[3].length === 2 ? "20" + md[3] : md[3]) : null;
    if (dia >= 1 && dia <= 31 && (!mes || (mes >= 1 && mes <= 12))) {
      if (!mes) {
        mes = hoje.mes;
        ano = hoje.ano;
        if (dia < hoje.dia - 5) { mes++; if (mes > 12) { mes = 1; ano++; } } // dia que já passou → mês que vem
      } else if (!ano) {
        ano = hoje.ano;
        if (mes < hoje.mes - 2) ano++; // ex.: em dezembro, "05/01" é do ano que vem
      }
      data = { dia, mes, ano };
      resto = resto.replace(md[0], " ");
    }
  }

  let valor = null;
  const reRS = /r\$\s*(\d[\d.,]*)/i;
  const mr = resto.match(reRS);
  if (mr) {
    valor = lerValor(mr[1].replace(/[.,]$/, ""));
    resto = resto.replace(mr[0], " ");
  } else {
    // último número "de dinheiro" do texto (ignora coisas tipo 1/5)
    const nums = [...resto.matchAll(/(^|\s)(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?=\s|$)/g)];
    // números de 1 dígito (ex.: "faxina 2") só contam como valor se forem o único número
    const ult = nums.filter((x) => !/^\d$/.test(x[2]) || nums.length === 1).pop();
    if (ult) {
      valor = lerValor(ult[2]);
      resto = resto.slice(0, ult.index) + " " + resto.slice(ult.index + ult[0].length);
    }
  }

  let descricao = resto.replace(/\s+/g, " ").replace(/^[\s\-–:,]+|[\s\-–:,]+$/g, "").replace(/\s+(de|do|da|no|na|valor)$/i, "").trim();
  if (!descricao) return null;
  descricao = descricao.charAt(0).toUpperCase() + descricao.slice(1);
  const ifood = /ifood/i.test(texto);
  return { tipo, descricao, valor, data, obs, ifood };
}

// "paguei luz no picpay" → { tipo:"pagar", palavras:["luz","no","picpay"], original:[...] }
function lerBaixa(texto) {
  const m = texto.match(/^\s*(paguei|pago|quitei|recebi|recebido|caiu)\b[\s:,-]*(.+)$/is);
  if (!m) return null;
  const original = m[2].replace(/\s+/g, " ").trim().split(" ");
  return { tipo: /receb|caiu/i.test(m[1]) ? "receber" : "pagar", original };
}

// ---------------------------------------------------------------- Notion

function cabecalhoNotion(env) {
  return {
    Authorization: "Bearer " + env.NOTION_TOKEN,
    "Notion-Version": NOTION_VERSION,
    "content-type": "application/json",
  };
}

async function notion(cx, caminho, metodo = "GET", corpo) {
  for (let tentativa = 0; ; tentativa++) {
    const r = await fetch("https://api.notion.com/v1/" + caminho, {
      method: metodo,
      headers: cabecalhoNotion(cx.env),
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
    if (r.status === 429 && tentativa < 3) { await new Promise((ok) => setTimeout(ok, 1000 * (tentativa + 1))); continue; }
    const j = await r.json();
    if (!r.ok) {
      const dica = r.status === 404 ? " (a integração do Notion tem acesso a essa página?)" : "";
      throw new Error("Notion: " + (j.message || r.status) + dica);
    }
    return j;
  }
}

async function filhos(cx, id) {
  const todos = [];
  let cursor = null;
  do {
    const r = await notion(cx, `blocks/${id}/children?page_size=100` + (cursor ? "&start_cursor=" + cursor : ""));
    todos.push(...r.results);
    cursor = r.has_more ? r.next_cursor : null;
  } while (cursor);
  return todos;
}

const textoDe = (b) => ((b[b.type] && b[b.type].rich_text) || []).map((r) => r.plain_text).join("");

const cachePaginas = new Map();
async function paginaFinancas(cx, ano) {
  if (cachePaginas.has(ano)) return cachePaginas.get(ano);
  let id = null;
  const r = await notion(cx, "search", "POST", { query: "Finanças " + ano, filter: { property: "object", value: "page" }, page_size: 20 });
  for (const p of r.results) {
    if (p.archived || p.in_trash) continue;
    const t = Object.values(p.properties || {}).find((x) => x.type === "title");
    const titulo = t ? t.title.map((x) => x.plain_text).join("") : "";
    if (norm(titulo) === norm("Finanças " + ano)) { id = p.id; break; }
  }
  if (!id && ano === cx.financasAno) id = cx.financasPadrao;
  cachePaginas.set(ano, id);
  return id;
}

// Acha os toggles dos meses (dentro das colunas) da página Finanças.
async function togglesDosMeses(cx, paginaId) {
  const achados = [];
  async function andar(id, prof) {
    for (const b of await filhos(cx, id)) {
      if (b.type === "toggle") {
        const i = MESES.findIndex((m) => norm(m) === norm(textoDe(b)).replace(/[^a-z]/g, ""));
        if (i >= 0) achados.push({ id: b.id, mes: i + 1, pai: id });
      } else if ((b.type === "column_list" || b.type === "column") && prof < 3) {
        await andar(b.id, prof + 1);
      }
    }
  }
  await andar(paginaId, 0);
  return achados;
}

async function toggleDoMes(cx, ano, mes, criar) {
  const pagina = await paginaFinancas(cx, ano);
  if (!pagina) return { erro: `Não achei a página "Finanças ${ano}" no Notion. Crie ela (pode duplicar a do ano anterior) dentro da Sala de Controle.` };
  const meses = await togglesDosMeses(cx, pagina);
  const t = meses.find((x) => x.mes === mes);
  if (t) return { id: t.id };
  if (!criar) return { id: null };
  const antes = meses.filter((x) => x.mes < mes).pop() || meses[meses.length - 1];
  const pai = antes ? antes.pai : pagina;
  const r = await notion(cx, `blocks/${pai}/children`, "PATCH", {
    children: [{ type: "toggle", toggle: { rich_text: [{ type: "text", text: { content: MESES[mes - 1] }, annotations: { color: "yellow_background" } }] } }],
    ...(antes ? { after: antes.id } : {}),
  });
  return { id: r.results[0].id, criado: true };
}

// ---------------------------------------------------------------- contas

async function anotarConta(cx, c) {
  const ano = c.data ? c.data.ano : cx.hoje.ano;
  const mes = c.data ? c.data.mes : cx.hoje.mes;
  const t = await toggleDoMes(cx, ano, mes, true);
  if (t.erro) return "⚠️ " + esc(t.erro);

  let linha = c.descricao;
  if (c.valor != null && !isNaN(c.valor)) linha += " - " + dinheiro(c.valor);
  if (c.data) linha += ` - ${dd(c.data.dia)}/${dd(c.data.mes)}`;
  if (c.obs) linha += ` (${c.obs})`;
  const cor = c.tipo === "receber" ? "green" : c.ifood ? "red" : "orange";

  const itens = await filhos(cx, t.id);
  const ultimo = itens.filter((b) => b.type === "to_do").pop();
  await notion(cx, `blocks/${t.id}/children`, "PATCH", {
    children: [{ type: "to_do", to_do: { checked: false, rich_text: [{ type: "text", text: { content: linha }, annotations: { color: cor } }] } }],
    ...(ultimo ? { after: ultimo.id } : {}),
  });
  const emoji = c.tipo === "receber" ? "💰" : "🧾";
  return `${emoji} Anotei em <b>${MESES[mes - 1]}${ano !== cx.hoje.ano ? " " + ano : ""}</b>:\n${esc(linha)}` + (t.criado ? `\n\n(criei o mês ${MESES[mes - 1]} na página)` : "");
}

async function itensAbertos(cx, ano, mes) {
  const t = await toggleDoMes(cx, ano, mes, false);
  if (!t.id) return [];
  const lista = [];
  for (const b of await filhos(cx, t.id)) {
    if (b.type !== "to_do") continue;
    if (!b.to_do.checked) lista.push(b);
    if (b.has_children) for (const f of await filhos(cx, b.id)) if (f.type === "to_do" && !f.to_do.checked) lista.push(f);
  }
  return lista;
}

function mesesVizinhos(h) {
  const ant = h.mes === 1 ? { ano: h.ano - 1, mes: 12 } : { ano: h.ano, mes: h.mes - 1 };
  const prox = h.mes === 12 ? { ano: h.ano + 1, mes: 1 } : { ano: h.ano, mes: h.mes + 1 };
  return [{ ano: h.ano, mes: h.mes }, ant, prox];
}

// Acha o item que mais combina: tenta todas as palavras, depois vai tirando do fim.
function combinar(itens, baixa) {
  const pal = baixa.original.map((w) => palavras(w).join(" ")).filter(Boolean);
  for (let n = pal.length; n >= 1; n--) {
    const busca = pal.slice(0, n).join(" ").split(" ");
    const ok = itens.filter(({ b }) => {
      const ws = palavras(textoDe(b));
      return busca.every((p) => ws.some((w) => w === p || (p.length >= 3 && w.startsWith(p))));
    });
    if (ok.length) {
      // prefere a cor certa: verde = receber
      const certo = ok.find(({ b }) => (corDe(b) === "green") === (baixa.tipo === "receber"));
      return { item: certo || ok[0], resto: baixa.original.slice(n).join(" ") };
    }
  }
  return null;
}
const corDe = (b) => ((b.to_do.rich_text || []).find((r) => r.annotations && r.annotations.color !== "default") || { annotations: {} }).annotations.color;

async function darBaixa(cx, baixa) {
  const todos = [];
  for (const m of mesesVizinhos(cx.hoje)) {
    for (const b of await itensAbertos(cx, m.ano, m.mes).catch(() => [])) todos.push({ b, ...m });
    const achou = combinar(todos, baixa);
    if (achou) return marcar(cx, achou, baixa);
  }
  const abertos = todos.filter((x) => x.mes === cx.hoje.mes).map((x) => "☐ " + esc(textoDe(x.b))).slice(0, 25);
  return `🤔 Não achei "${esc(baixa.original.join(" "))}" nas contas em aberto.` + (abertos.length ? `\n\nEm aberto em ${MESES[cx.hoje.mes - 1]}:\n` + abertos.join("\n") : "");
}

async function marcar(cx, { item, resto }, baixa) {
  const b = item.b;
  const corpo = { to_do: { checked: true } };
  if (resto) {
    const rt = (b.to_do.rich_text || []).map((r) => {
      const o = { type: r.type, annotations: r.annotations };
      o[r.type] = r.type === "text" ? { content: r.text.content, link: r.text.link } : r[r.type];
      return o;
    });
    const ultimaCor = (rt[rt.length - 1] || {}).annotations;
    rt.push({ type: "text", text: { content: ` (${resto})` }, annotations: ultimaCor || {} });
    corpo.to_do.rich_text = rt;
  }
  await notion(cx, `blocks/${b.id}`, "PATCH", corpo);
  const verbo = baixa.tipo === "receber" ? "recebido" : "pago";
  const onde = item.mes !== cx.hoje.mes ? ` (em ${MESES[item.mes - 1]})` : "";
  return `✅ Marquei como ${verbo}${onde}:\n${esc(textoDe(b))}${resto ? " (" + esc(resto) + ")" : ""}`;
}

async function listarContas(cx) {
  const [atual, , proximo] = mesesVizinhos(cx.hoje);
  const meses = cx.hoje.dia >= 20 ? [atual, proximo] : [atual]; // no fim do mês já mostra o próximo
  const partes = [];
  for (const m of meses) {
    const itens = await itensAbertos(cx, m.ano, m.mes).catch(() => []);
    if (!itens.length) { partes.push(`🎉 Nada em aberto em ${MESES[m.mes - 1]}.`); continue; }
    const pagar = itens.filter((b) => corDe(b) !== "green").map((b) => "☐ " + esc(textoDe(b)));
    const receber = itens.filter((b) => corDe(b) === "green").map((b) => "☐ " + esc(textoDe(b)));
    let s = `<b>Em aberto em ${MESES[m.mes - 1]}</b>`;
    if (pagar.length) s += "\n🧾 A pagar:\n" + pagar.join("\n");
    if (receber.length) s += "\n💰 A receber:\n" + receber.join("\n");
    partes.push(s);
  }
  return partes.join("\n\n");
}

// ---------------------------------------------------------------- caixa de entrada

function acharLinks(msg) {
  const links = [];
  const ents = (msg.entities || []).concat(msg.caption_entities || []);
  const txt = msg.text || msg.caption || "";
  for (const e of ents) {
    if (e.type === "text_link") links.push(e.url);
    if (e.type === "url") links.push(txt.substr(e.offset, e.length));
  }
  for (const m of txt.matchAll(/https?:\/\/[^\s<>"]+/g)) links.push(m[0]);
  return [...new Set(links.map((l) => (/^https?:/i.test(l) ? l : "https://" + l)))];
}

async function tituloDoLink(url) {
  try {
    const r = await fetch(url, {
      headers: { "user-agent": "Mozilla/5.0 (compatible; NotionInboxBot/1.0)", accept: "text/html" },
      redirect: "follow",
      signal: AbortSignal.timeout(4000),
    });
    if (!r.ok || !/html/i.test(r.headers.get("content-type") || "")) return null;
    const html = (await r.text()).slice(0, 300000);
    const m = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i) ||
      html.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (!m) return null;
    return m[1].replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim().slice(0, 150) || null;
  } catch {
    return null;
  }
}

function pedacos(s, n = 1900) {
  const out = [];
  for (let i = 0; i < s.length; i += n) out.push(s.slice(i, i + n));
  return out;
}
const rt = (s, link) => pedacos(s).map((c) => ({ type: "text", text: { content: c, ...(link ? { link: { url: link } } : {}) } }));

async function baixarDoTelegram(cx, fileId) {
  const f = await telegram(cx.env, "getFile", { file_id: fileId });
  if (!f.ok) throw new Error("Telegram não deixou baixar o arquivo (limite de 20 MB).");
  const r = await fetch(`https://api.telegram.org/file/bot${cx.env.TELEGRAM_TOKEN}/${f.result.file_path}`);
  if (!r.ok) throw new Error("Falhou ao baixar o arquivo do Telegram.");
  return { dados: await r.arrayBuffer(), caminho: f.result.file_path };
}

async function subirProNotion(cx, dados, nome, tipo) {
  const criado = await notion(cx, "file_uploads", "POST", { filename: nome, content_type: tipo });
  const form = new FormData();
  form.append("file", new Blob([dados], { type: tipo }), nome);
  const r = await fetch(`https://api.notion.com/v1/file_uploads/${criado.id}/send`, {
    method: "POST",
    headers: { Authorization: "Bearer " + cx.env.NOTION_TOKEN, "Notion-Version": NOTION_VERSION },
    body: form,
  });
  if (!r.ok) throw new Error("Notion recusou o arquivo: " + ((await r.json().catch(() => ({}))).message || r.status));
  return criado.id;
}

function descreverArquivo(msg) {
  const quando = new Date(msg.date * 1000);
  const carimbo = quando.toISOString().slice(0, 19).replace(/[-:T]/g, "");
  if (msg.photo) { const p = msg.photo[msg.photo.length - 1]; return { id: p.file_id, nome: `foto-${carimbo}.jpg`, tipo: "image/jpeg", rotulo: "Foto", bloco: "image" }; }
  if (msg.voice) return { id: msg.voice.file_id, nome: `audio-${carimbo}.ogg`, tipo: "audio/ogg", rotulo: "Áudio", bloco: "audio" };
  if (msg.audio) return { id: msg.audio.file_id, nome: msg.audio.file_name || `audio-${carimbo}.mp3`, tipo: msg.audio.mime_type || "audio/mpeg", rotulo: "Áudio", bloco: "audio" };
  if (msg.video) return { id: msg.video.file_id, nome: msg.video.file_name || `video-${carimbo}.mp4`, tipo: msg.video.mime_type || "video/mp4", rotulo: "Arquivo", bloco: "video" };
  if (msg.video_note) return { id: msg.video_note.file_id, nome: `video-${carimbo}.mp4`, tipo: "video/mp4", rotulo: "Arquivo", bloco: "video" };
  if (msg.document) {
    const tipo = msg.document.mime_type || "application/octet-stream";
    const bloco = /^image\//.test(tipo) ? "image" : tipo === "application/pdf" ? "pdf" : "file";
    return { id: msg.document.file_id, nome: msg.document.file_name || `arquivo-${carimbo}`, tipo, rotulo: /^image\//.test(tipo) ? "Foto" : "Arquivo", bloco };
  }
  return null;
}

async function salvarNaCaixa(cx, msg, texto) {
  const links = acharLinks(msg);
  const arq = descreverArquivo(msg);
  const semLinks = links.reduce((s, l) => s.split(l).join(" "), texto).replace(/[ \t]+/g, " ").trim();
  const primeiraLinha = (semLinks.split("\n").find((l) => l.trim()) || "").trim();

  let titulo = primeiraLinha;
  if (!titulo && links.length) titulo = (await tituloDoLink(links[0])) || links[0].replace(/^https?:\/\/(www\.)?/, "").slice(0, 100);
  if (!titulo && arq) titulo = arq.rotulo + " " + new Date(msg.date * 1000).toLocaleString("pt-BR", { timeZone: cx.tz, dateStyle: "short", timeStyle: "short" });
  if (!titulo) titulo = "Anotação";
  if (titulo.length > 120) titulo = titulo.slice(0, 117) + "…";

  const props = {
    Nome: { title: rt(titulo) },
    Tipo: { select: { name: arq ? arq.rotulo : links.length ? "Link" : "Nota" } },
  };
  if (links.length) props.Link = { url: links[0] };
  if (texto) props.Texto = { rich_text: rt(texto.slice(0, 2000)) };

  const corpo = [];
  const origem = msg.forward_origin || (msg.forward_from || msg.forward_sender_name || msg.forward_from_chat ? {} : null);
  if (origem) {
    const quem = (origem.sender_user && origem.sender_user.first_name) || origem.sender_user_name || (origem.chat && origem.chat.title) ||
      (msg.forward_from && msg.forward_from.first_name) || msg.forward_sender_name || (msg.forward_from_chat && msg.forward_from_chat.title) || "alguém";
    corpo.push({ type: "callout", callout: { icon: { type: "emoji", emoji: "↪️" }, rich_text: rt("Encaminhado de " + quem) } });
  }
  for (const par of texto.split(/\n{2,}/).filter((p) => p.trim()).slice(0, 80)) {
    corpo.push({ type: "paragraph", paragraph: { rich_text: rt(par.trim()) } });
  }
  for (const l of links.slice(0, 5)) corpo.push({ type: "bookmark", bookmark: { url: l } });

  if (arq) {
    const { dados } = await baixarDoTelegram(cx, arq.id);
    const id1 = await subirProNotion(cx, dados, arq.nome, arq.tipo);
    props.Arquivos = { files: [{ type: "file_upload", file_upload: { id: id1 }, name: arq.nome }] };
    const id2 = await subirProNotion(cx, dados, arq.nome, arq.tipo); // uma cópia pra aparecer dentro da página
    corpo.unshift({ type: arq.bloco, [arq.bloco]: { type: "file_upload", file_upload: { id: id2 } } });
  }

  const pagina = await notion(cx, "pages", "POST", { parent: { database_id: cx.caixa }, properties: props, children: corpo.slice(0, 100) });
  return `📥 Guardei na Caixa de entrada: <a href="${esc(pagina.url)}">${esc(titulo)}</a>`;
}

// ---------------------------------------------------------------- Telegram

async function telegram(env, metodo, corpo) {
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/${metodo}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(corpo),
  });
  return r.json();
}

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

async function responder(env, chat, html) {
  return telegram(env, "sendMessage", { chat_id: chat, text: html, parse_mode: "HTML", link_preview_options: { is_disabled: true } });
}

// para testes locais (não afeta o robô)
globalThis.__roboTeste = { lerConta, lerBaixa, lerValor, dinheiro, combinar, palavras, tratar, criarContexto, segredoWebhook };
