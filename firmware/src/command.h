// ruido-nr15 — parser estrito do comando MQTT (módulo puro, testável).
//
// O comando chega em ruido-nr15/comando como JSON plano do painel:
//   {"acao":"silenciar","ts":"..."}
//   {"acao":"resetar_dose","ts":"..."}
//   {"acao":"cenario","valor":"fabrica","ts":"..."}  (firmware ignora)
//
// Parser ESTRITO de propósito: nada de busca por substring (um payload com
// "resetar_dose" dentro de outro campo NÃO pode zerar a dose). Regras:
// - objeto JSON plano, sem aninhamento, sem chaves duplicadas;
// - chaves só em allowlist: acao, valor, ts;
// - acao obrigatória e em allowlist; valor obrigatório só para "cenario"
//   (e em allowlist de cenários), proibido nas outras ações;
// - strings sem escapes/caracteres de controle, com teto de tamanho;
// - ts, quando presente, é string curta ou número (o painel manda ISO).
// Qualquer desvio = comando recusado inteiro (retorna false).
#pragma once

#include <stddef.h>

namespace ruidonr15 {

enum class CommandAction { kNone, kSilenciar, kResetarDose, kCenario };

struct Command {
  CommandAction action = CommandAction::kNone;
  char valor[32] = {0};  // cenário, quando action == kCenario
};

// Analisa `json[0..length)`. true + `out` preenchido só se for um comando
// válido e estrito; false em qualquer outro caso (out fica kNone).
bool parseCommand(const char* json, size_t length, Command& out);

}  // namespace ruidonr15
