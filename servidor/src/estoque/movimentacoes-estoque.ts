import type { LinhaEstoque } from "./consulta-estoque.ts";

export const LIMITE_MOVIMENTACOES = 100;

export type DirecaoMovimentacao = "subiu" | "desceu" | "igual";

export interface Movimentacao {
  id: number;
  horario: string;
  produtoId: number;
  texto: string;
  direcao: DirecaoMovimentacao;
  agrupada: boolean;
}

export type MovimentacaoSemIdentificacao = Omit<
  Movimentacao,
  "id" | "horario" | "agrupada"
>;

function direcaoDe(anterior: number, atual: number): DirecaoMovimentacao {
  if (atual > anterior) {
    return "subiu";
  }
  return atual < anterior ? "desceu" : "igual";
}

function descreverMudanca(
  anterior: LinhaEstoque,
  atual: LinhaEstoque,
): string | null {
  const disponivel = `disponível ${anterior.disponivel} → ${atual.disponivel}`;
  if (anterior.reservado !== atual.reservado) {
    return `Produto ${atual.nome}: reservado ${anterior.reservado} → ${atual.reservado}, ${disponivel}`;
  }
  if (anterior.total !== atual.total) {
    return `Produto ${atual.nome}: estoque total alterado ${anterior.total} → ${atual.total}, ${disponivel}`;
  }
  return null;
}

export function compararInstantaneos(
  anteriores: LinhaEstoque[],
  atuais: LinhaEstoque[],
): MovimentacaoSemIdentificacao[] {
  const porId = new Map(anteriores.map((linha) => [linha.id, linha]));
  const resultado: MovimentacaoSemIdentificacao[] = [];

  for (const atual of atuais) {
    const anterior = porId.get(atual.id);
    porId.delete(atual.id);
    if (anterior === undefined) {
      resultado.push({
        produtoId: atual.id,
        texto:
          `Produto ${atual.nome}: cadastrado com estoque total ${atual.total}, disponível ${atual.disponivel}`,
        direcao: "subiu",
      });
      continue;
    }
    const texto = descreverMudanca(anterior, atual);
    if (texto !== null) {
      resultado.push({
        produtoId: atual.id,
        texto,
        direcao: direcaoDe(anterior.disponivel, atual.disponivel),
      });
    }
  }

  for (const removido of porId.values()) {
    resultado.push({
      produtoId: removido.id,
      texto:
        `Produto ${removido.nome}: removido, disponível ${removido.disponivel} → 0`,
      direcao: "desceu",
    });
  }

  return resultado;
}

export class RegistroMovimentacoes {
  private readonly limite: number;
  private readonly itens: Movimentacao[] = [];
  private proximoId = 1;

  constructor(limite: number = LIMITE_MOVIMENTACOES) {
    this.limite = limite;
  }

  adicionar(
    novas: MovimentacaoSemIdentificacao[],
    horario: string,
    agrupada: boolean,
  ): Movimentacao[] {
    const criadas = novas.map((nova) => ({
      id: this.proximoId++,
      horario,
      produtoId: nova.produtoId,
      texto: nova.texto,
      direcao: nova.direcao,
      agrupada,
    }));
    this.itens.push(...criadas);
    if (this.itens.length > this.limite) {
      this.itens.splice(0, this.itens.length - this.limite);
    }
    return criadas.map((item) => ({ ...item }));
  }

  listar(): Movimentacao[] {
    return this.itens.map((item) => ({ ...item }));
  }

  limpar(): void {
    this.itens.length = 0;
  }
}
