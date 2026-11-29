export type Relogio = () => number;

export const relogioDoSistema: Relogio = () => Date.now();
