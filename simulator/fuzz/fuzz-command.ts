// fuzz-command.ts — A46 (fast-check): o despacho de comandos MQTT
// do simulador (src/simulator.ts + src/stateMachine.ts) recebe payload
// do broker — entrada não confiável (ver cli.ts: JSON.parse do payload
// + handleCommand). Propriedades:
// - handleCommand NUNCA lança exceção, qualquer que seja a ação/valor,
//   e devolve sempre uma string;
// - scenarioLevel para cenário conhecido devolve number finito ou null;
//   para cenário desconhecido devolve undefined (comportamento real:
//   o switch não tem default — registrado como achado, não como falha);
// - step (máquina de estados) NUNCA lança e devolve sempre um estado
//   válido, qualquer que seja o nível/dose.
// Roda SÓ no job `fuzz` (fuzz/vitest.fuzz.config.ts, a partir de
// simulator/): o `npm test` padrão não pega este arquivo (sem .test).
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  SCENARIOS,
  Simulator,
  scenarioLevel,
  type CommandAction,
  type Scenario,
} from '../src/simulator.js';
import { createMachine, step, type NoiseState } from '../src/stateMachine.js';

const NUM_RUNS = Number(process.env.FUZZ_RUNS ?? 1000);

const ESTADOS: NoiseState[] = ['normal', 'atencao', 'alerta', 'critico', 'falha'];

const ACAO_ARBITRARIA = fc.string({ minLength: 0, maxLength: 40 });
const ACAO_CONHECIDA = fc.constantFrom(
  'silenciar',
  'resetar_dose',
  'cenario',
  'desconhecida',
  '',
);

describe('fuzz: handleCommand (comando MQTT)', () => {
  it('nunca lança e devolve string, para ação/valor arbitrários', () => {
    fc.assert(
      fc.property(
        fc.tuple(ACAO_ARBITRARIA, fc.string({ maxLength: 40 })),
        ([acao, valor]) => {
          const sim = new Simulator({ now: () => 0 });
          // Invariante central: o despacho nunca lança — ação estranha
          // vira "ação desconhecida", nunca exceção.
          const r = sim.handleCommand(acao as CommandAction, valor);
          expect(typeof r).toBe('string');
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('nunca lança e devolve string, para ações conhecidas', () => {
    fc.assert(
      fc.property(
        fc.tuple(
          ACAO_CONHECIDA,
          fc.constantFrom('escritorio', 'fabrica', 'pico', 'sensor-fault', 'invalido', ''),
        ),
        ([acao, valor]) => {
          const sim = new Simulator({ now: () => 0 });
          const r = sim.handleCommand(acao as CommandAction, valor);
          expect(typeof r).toBe('string');
          if (acao === 'cenario') {
            expect(
              r.startsWith('cenário: ') || r.startsWith('cenário inválido: '),
            ).toBe(true);
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('cenário conhecido devolve nível finito ou null; desconhecido, undefined', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 20 }), (texto) => {
        const nivel = scenarioLevel(texto as Scenario, 42);
        if ((SCENARIOS as string[]).includes(texto)) {
          expect(nivel === null || (typeof nivel === 'number' && Number.isFinite(nivel))).toBe(true);
        } else {
          // Achado (pré-existente, sem crash): o switch não tem default
          // e o tipo declarado é `number | null` — cenário desconhecido
          // devolve undefined. Documentado, não tratado aqui.
          expect(nivel).toBeUndefined();
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('a máquina de estados nunca lança e devolve estado válido', () => {
    fc.assert(
      fc.property(
        fc.tuple(
          fc.double({ noNaN: true, min: -1000, max: 1000 }),
          fc.double({ noNaN: true, min: -1000, max: 1000 }),
          fc.boolean(),
        ),
        ([nivelDb, dosePct, sensorOk]) => {
          const ctx = createMachine();
          const estado = step(ctx, nivelDb, dosePct, sensorOk);
          expect(ESTADOS).toContain(estado);
          expect(ctx.state).toBe(estado);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('silenciar e resetar_dose respondem (sanidade)', () => {
    const sim = new Simulator({ now: () => 0 });
    expect(sim.handleCommand('silenciar')).toBe('buzzer silenciado por 5 min');
    expect(sim.handleCommand('resetar_dose')).toBe('dose zerada');
    expect(sim.handleCommand('cenario', 'fabrica')).toBe('cenário: fabrica');
    expect(sim.handleCommand('cenario', 'inexistente')).toContain('cenário inválido');
    expect(sim.handleCommand('qualquer-coisa' as CommandAction)).toContain(
      'ação desconhecida',
    );
  });
});
