import type { AcaoEstoqueAposReserva } from "../paginas/resultado-reserva.ts";

export function proximaVersaoEstoque(versao: number, acao: AcaoEstoqueAposReserva): number {
  return acao === "recarregar_produtos" ? versao + 1 : versao;
}

export function estoqueMudou(versaoVista: number, versaoAtual: number): boolean {
  return versaoVista !== versaoAtual;
}
