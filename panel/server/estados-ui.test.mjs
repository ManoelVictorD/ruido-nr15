// Estados da UI (A95): carregando/vazio/erro reais e testados.
// Contrato sobre o App real do painel (sem runner de componente no
// panel; o navegador é exercitado pelo elevacao-ui/console no CI).
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');

describe('estados da UI — carregando, vazio e erro', () => {
  it('carregando: sem telemetria anuncia role=status/aria-busy', () => {
    assert.match(app, /Carregando a telemetria/);
    assert.match(app, /role="status" aria-busy="true"/);
    assert.match(app, /Sem dados — aguardando sensor ou simulador/);
  });

  it('vazio: nenhum evento ainda é estado explícito', () => {
    assert.match(app, /Nenhum evento ainda\./);
    assert.match(app, /aguardando dados/);
  });

  it('erro: falha de comando é anunciada com role=alert e recuperação', () => {
    assert.match(app, /Erro: painel sem conexão com o servidor\./);
    assert.match(app, /role=\{msg\.startsWith\("Erro"\) \? "alert" : "status"\}/);
  });
});
