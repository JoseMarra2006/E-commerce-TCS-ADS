/// <reference lib="deno.worker" />
import "../../src/pool/trabalhador.ts";

const postarOriginal = self.postMessage.bind(self);

function ehSinalDeEstoque(mensagem: unknown): boolean {
  return typeof mensagem === "object" && mensagem !== null &&
    (mensagem as Record<string, unknown>).tipo === "estoque_alterado";
}

function postarComFalhaNoSinal(mensagem: unknown): void {
  if (ehSinalDeEstoque(mensagem)) {
    throw new Error("Falha simulada ao enviar o sinal de estoque.");
  }
  postarOriginal(mensagem);
}

self.postMessage = postarComFalhaNoSinal;
