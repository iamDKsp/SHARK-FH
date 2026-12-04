import { prisma } from "@/lib/db";
import { hojeEmBrasilia, toDateIsoBrasilia } from "@/lib/dateUtils";
import FaturamentoView, {
  type AbaFiltro,
  type EmprestimoSaida,
  type LancamentoFaturamento,
  type PeriodoKey,
  type PotencialMensal,
} from "./FaturamentoView";

export const revalidate = 0;

const PERIODOS_VALIDOS: PeriodoKey[] = [
  "hoje",
  "7d",
  "30d",
  "mes_atual",
  "mes_passado",
  "mes_especifico",
  "personalizado",
];

const ABAS_VALIDAS: AbaFiltro[] = [
  "todos",
  "renovacoes",
  "diarias",
  "parcelas",
  "emprestados",
];

export default async function FaturamentoPage({
  searchParams,
}: {
  searchParams: Promise<{ periodo?: string; aba?: string; mes?: string }>;
}) {
  const params = await searchParams;
  const hojeUTC = hojeEmBrasilia();
  const hojeStr = `${hojeUTC.getUTCFullYear()}-${String(hojeUTC.getUTCMonth() + 1).padStart(2, "0")}-${String(hojeUTC.getUTCDate()).padStart(2, "0")}`;

  const [parcelasPagas, emprestimosAtivos, todosEmprestimos] = await Promise.all([
    prisma.parcela.findMany({
      where: {
        status: {
          in: ["pago", "pago_com_atraso", "pago_renovacao"],
        },
      },
      select: {
        id: true,
        numero: true,
        valor: true,
        valor_pago: true,
        status: true,
        data_pagamento: true,
        data_vencimento: true,
        criado_em: true,
        emprestimo: {
          select: {
            id: true,
            tipo_pagamento: true,
            valor_emprestado: true,
            taxa_juros: true,
            cliente: {
              select: {
                id: true,
                nome: true,
              },
            },
          },
        },
      },
      orderBy: [{ data_pagamento: "desc" }, { criado_em: "desc" }],
    }),
    prisma.emprestimo.findMany({
      where: { status: "ativo" },
      select: {
        id: true,
        tipo_pagamento: true,
        valor_emprestado: true,
        taxa_juros: true,
        parcelas: {
          where: { status: "aberto" },
          select: {
            numero: true,
            valor: true,
            data_vencimento: true,
          },
          orderBy: { numero: "asc" },
        },
      },
    }),
    prisma.emprestimo.findMany({
      select: {
        id: true,
        valor_emprestado: true,
        taxa_juros: true,
        tipo_pagamento: true,
        status: true,
        data_inicio: true,
        criado_em: true,
        cliente: {
          select: {
            id: true,
            nome: true,
          },
        },
        parceiro: {
          select: {
            id: true,
            nome: true,
          },
        },
      },
      orderBy: [{ data_inicio: "desc" }, { criado_em: "desc" }],
    }),
  ]);

  // 1. Previsão mensal ("se todos os ativos renovarem + pagarem a parcela do mês")
  let jurosRenovacaoTotal = 0;
  let countRolagem = 0;
  let parcelasAcordosMes = 0;
  let countParcelados = 0;
  let avistaSemJurosTotal = 0;
  let countAVista = 0;

  for (const emp of emprestimosAtivos) {
    const principal = Number(emp.valor_emprestado);
    const taxa = Number(emp.taxa_juros);

    if (emp.tipo_pagamento === "a_vista_juros" && taxa > 0) {
      const jurosMes = Number((principal * (taxa / 100)).toFixed(2));
      jurosRenovacaoTotal += jurosMes;
      countRolagem++;
    } else if (emp.tipo_pagamento === "parcelado" || emp.tipo_pagamento === "parcela_juros_mes") {
      const prox = emp.parcelas[0];
      if (prox) {
        parcelasAcordosMes += Number(prox.valor);
        countParcelados++;
      }
    } else {
      const aberto = emp.parcelas.reduce((acc, p) => acc + Number(p.valor), 0);
      if (aberto > 0) {
        avistaSemJurosTotal += aberto;
        countAVista++;
      }
    }
  }

  const potencial: PotencialMensal = {
    jurosRenovacaoTotal: Number(jurosRenovacaoTotal.toFixed(2)),
    countRolagem,
    parcelasAcordosMes: Number(parcelasAcordosMes.toFixed(2)),
    countParcelados,
    avistaSemJurosTotal: Number(avistaSemJurosTotal.toFixed(2)),
    countAVista,
    totalRecorrenteMes: Number((jurosRenovacaoTotal + parcelasAcordosMes).toFixed(2)),
  };

  // 2. Histórico real de recebimentos (renovações, parcelas/quitações e diárias de atraso)
  const toIsoDate = (d: Date | null | undefined) => {
    if (!d) return hojeStr;
    return toDateIsoBrasilia(d);
  };

  const lancamentos: LancamentoFaturamento[] = parcelasPagas.map((p) => {
    const valorBase = Number(p.valor);
    const valorPago = p.valor_pago != null ? Number(p.valor_pago) : valorBase;
    const diariaAtraso = Math.max(0, Number((valorPago - valorBase).toFixed(2)));
    const isRenovacao = p.status === "pago_renovacao";

    return {
      id: p.id,
      emprestimoId: p.emprestimo.id,
      clienteId: p.emprestimo.cliente.id,
      clienteNome: p.emprestimo.cliente.nome,
      numeroParcela: p.numero,
      tipo: isRenovacao ? "renovacao" : "parcela",
      status: p.status,
      dataPagamento: toIsoDate(p.data_pagamento ?? p.data_vencimento),
      valorBase,
      diariaAtraso,
      valorTotal: valorPago,
    };
  });

  // 3. Capital emprestado (saídas de capital puro, independente se o contrato já foi quitado)
  const emprestimosSaida: EmprestimoSaida[] = todosEmprestimos.map((e) => ({
    id: e.id,
    clienteId: e.cliente.id,
    clienteNome: e.cliente.nome,
    parceiroNome: e.parceiro?.nome ?? null,
    valorEmprestado: Number(e.valor_emprestado),
    taxaJuros: Number(e.taxa_juros),
    tipoPagamento: e.tipo_pagamento,
    status: e.status,
    dataInicio: toIsoDate(e.data_inicio ?? e.criado_em),
  }));

  const initialPeriodo: PeriodoKey = PERIODOS_VALIDOS.includes(params?.periodo as PeriodoKey)
    ? (params.periodo as PeriodoKey)
    : "mes_atual";

  const initialAba: AbaFiltro = ABAS_VALIDAS.includes(params?.aba as AbaFiltro)
    ? (params.aba as AbaFiltro)
    : "todos";

  const initialMes =
    typeof params?.mes === "string" && /^\d{4}-\d{2}$/.test(params.mes)
      ? params.mes
      : hojeStr.slice(0, 7);

  return (
    <FaturamentoView
      hojeStr={hojeStr}
      potencial={potencial}
      lancamentos={lancamentos}
      emprestimosSaida={emprestimosSaida}
      initialPeriodo={initialPeriodo}
      initialAba={initialAba}
      initialMes={initialMes}
    />
  );
}
