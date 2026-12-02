import {
  CAMINHO_SESSOES,
  CAMINHO_USUARIOS,
} from "../utilitarios/caminhos-api.ts";
import { extrairCaminho, extrairSegmentoDoId } from "./caminho-requisicao.ts";

export function exigeAtualizacaoDeLogados(
  metodo: string,
  endereco: string,
  status: number,
): boolean {
  const caminho = extrairCaminho(endereco);
  if (caminho === null) {
    return false;
  }

  const metodoNormalizado = metodo.toUpperCase();

  if (caminho === CAMINHO_SESSOES) {
    return metodoNormalizado === "POST" && status === 201;
  }

  if (extrairSegmentoDoId(caminho, CAMINHO_SESSOES) !== null) {
    return metodoNormalizado === "DELETE" && status === 204;
  }

  if (extrairSegmentoDoId(caminho, CAMINHO_USUARIOS) === null) {
    return false;
  }

  if (metodoNormalizado === "DELETE") {
    return status === 204;
  }

  return (metodoNormalizado === "PUT" || metodoNormalizado === "PATCH") &&
    status === 200;
}
