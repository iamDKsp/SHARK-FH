// Teste rápido do núcleo puro: catálogo + renderizador.
// Rodar: npx tsx scripts/test-mensagens.ts
import assert from "node:assert/strict";
import {
  MENSAGENS, CONTEXTO_EXEMPLO, VARIAVEIS, chaveCobranca, getMensagemDef,
} from "../src/lib/mensagens/catalogo";
import {
  renderizar, validarTexto, normalizarTelefone, linkWhatsapp, extrairVariaveis, formatarBRL,
} from "../src/lib/mensagens/render";
import { renderizarComTemplates, type TemplateResolvido } from "../src/lib/mensagens/servidor";
import { toDateIsoBrasilia } from "../src/lib/dateUtils";

let ok = 0;
const t = (nome: string, fn: () => void) => { fn(); ok++; console.log("✓", nome); };

t("chaves únicas", () => {
  const chaves = MENSAGENS.map((m) => m.chave);
  assert.equal(new Set(chaves).size, chaves.length);
});

t("todo texto padrão só usa variáveis permitidas e existentes", () => {
  for (const m of MENSAGENS) {
    const v = validarTexto(m.textoPadrao, m.variaveis);
    assert.ok(v.ok, `${m.chave}: ${JSON.stringify(v)}`);
  }
});

t("variáveis do catálogo têm exemplo", () => {
  for (const k of Object.keys(VARIAVEIS)) assert.ok((CONTEXTO_EXEMPLO as any)[k]);
});

t("renderiza todas as mensagens padrão com dados de exemplo sem sobrar chaves", () => {
  for (const m of MENSAGENS) {
    const r = renderizar(m.textoPadrao, CONTEXTO_EXEMPLO);
    assert.ok(!/\{\w+\}/.test(r.texto), m.chave);
    assert.equal(r.vazias.length, 0, m.chave);
  }
});

t("variável sem valor vira vazio (nunca vaza {xyz})", () => {
  const r = renderizar("Oi {nome}, {inexistente} {valor}!", { nome: "Ana" });
  assert.equal(r.texto, "Oi Ana, !");
  assert.deepEqual(r.vazias.sort(), ["inexistente", "valor"]);
});

t("preserva quebras de linha e emojis", () => {
  const r = renderizar("💳 *Para pagar:*\nPix: {pix_chave}\n\nOk", { pix_chave: "123" });
  assert.equal(r.texto, "💳 *Para pagar:*\nPix: 123\n\nOk");
});

t("validação detecta desconhecida e fora de contexto", () => {
  const def = getMensagemDef("cobranca.atrasado.avista")!;
  const v = validarTexto("{nome} {num} {abc}", def.variaveis);
  assert.deepEqual(v.desconhecidas, ["abc"]);
  assert.deepEqual(v.foraDoContexto, ["num"]);
});

t("chaveCobranca", () => {
  assert.equal(chaveCobranca("atrasados", false), "cobranca.atrasado.parcelado");
  assert.equal(chaveCobranca("aVencer", true), "cobranca.avencer.avista");
  assert.equal(chaveCobranca("hoje", false), "cobranca.hoje.parcelado");
});

t("normalizarTelefone / wa.me", () => {
  assert.equal(normalizarTelefone("(14) 99118-5521"), "5514991185521");
  assert.equal(normalizarTelefone("5514991185521"), "5514991185521");
  assert.equal(normalizarTelefone("1433334444"), "551433334444");
  assert.equal(linkWhatsapp("14991185521", "Oi & tchau"), "https://wa.me/5514991185521?text=Oi%20%26%20tchau");
});

t("extrairVariaveis", () => {
  assert.deepEqual(extrairVariaveis("{a} {b} {a}"), ["a", "b"]);
});

t("formatarBRL", () => {
  assert.match(formatarBRL(1200), /R\$\s?1\.200,00/);
});

t("mensagens à vista seguem padrão do cliente com quitação e juros", () => {
  const templates = new Map<string, TemplateResolvido>([
    ["cobranca.rodape", { chave: "cobranca.rodape", texto: ".", ativo: false, personalizado: true }],
  ]);
  const ctx = {
    nome: "Katiele",
    valor: "R$ 1.400,00",
    valor_renovacao: "R$ 400,00",
    data: "03/12/2026",
  };
  for (const chave of ["cobranca.avencer.avista", "cobranca.hoje.avista", "cobranca.atrasado.avista"]) {
    const r = renderizarComTemplates(chave, ctx, templates, { anexarRodape: true });
    assert.ok(r.ativo, chave);
    assert.ok(r.texto.includes("Quitação R$ 1.400,00 ou juros R$ 400,00 pra renovar"), chave);
    assert.ok(r.texto.includes("54.240.232.0001.46"), chave);
  }
});

t("à vista sem juros mantém Quitação {valor} e remove só o trecho de juros", () => {
  const templates = new Map<string, TemplateResolvido>([
    ["cobranca.rodape", { chave: "cobranca.rodape", texto: ".", ativo: false, personalizado: true }],
  ]);
  const ctx = {
    nome: "Carlos",
    valor: "R$ 1.000,00",
    valor_renovacao: "",
    data: "03/12/2026",
  };
  const r = renderizarComTemplates("cobranca.avencer.avista", ctx, templates, { anexarRodape: true });
  assert.ok(r.texto.includes("Quitação R$ 1.000,00"), r.texto);
  assert.ok(!/pra renovar/i.test(r.texto), r.texto);
  assert.ok(!/ou juros/i.test(r.texto), r.texto);
});

t("parcelado usa formato de parcela no padrão do cliente sem renovação", () => {
  const templates = new Map<string, TemplateResolvido>([
    ["cobranca.rodape", { chave: "cobranca.rodape", texto: ".", ativo: false, personalizado: true }],
  ]);
  const ctx = {
    nome: "Maria",
    num: "2",
    valor: "R$ 500,00",
    data: "03/12/2026",
  };
  for (const chave of ["cobranca.avencer.parcelado", "cobranca.hoje.parcelado", "cobranca.atrasado.parcelado"]) {
    const r = renderizarComTemplates(chave, ctx, templates, { anexarRodape: true });
    assert.ok(r.texto.includes("Parcela nº 2 no valor de R$ 500,00"), chave);
    assert.ok(!/pra renovar/i.test(r.texto), chave);
  }
});

t("toDateIsoBrasilia preserva datas UTC meia-noite e ajusta timestamps para Brasília", () => {
  assert.equal(toDateIsoBrasilia(new Date("2026-12-01T00:00:00.000Z")), "2026-12-01");
  assert.equal(toDateIsoBrasilia(new Date("2026-12-31T00:00:00.000Z")), "2026-12-31");
  assert.equal(toDateIsoBrasilia(new Date("2026-12-01T01:30:00.000Z")), "2026-11-30");
  assert.equal(toDateIsoBrasilia(new Date("2026-12-31T23:59:59.000Z")), "2026-12-31");
});

console.log(`\n${ok} testes OK`);
