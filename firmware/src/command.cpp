// ruido-nr15 — parser estrito do comando MQTT (ver command.h).
#include "command.h"

#include <string.h>

namespace ruidonr15 {
namespace {

struct Parser {
  // Construtor explícito: o toolchain do ESP32 (gcc antigo, C++11) não
  // aceita aggregate-init em struct com inicializador de membro.
  Parser(const char* str, size_t length) : s(str), len(length), pos(0) {}
  const char* s;
  size_t len;
  size_t pos;

  void skipWs() {
    while (pos < len && (s[pos] == ' ' || s[pos] == '\t' || s[pos] == '\n' || s[pos] == '\r')) pos++;
  }
  bool consume(char c) {
    skipWs();
    if (pos < len && s[pos] == c) {
      pos++;
      return true;
    }
    return false;
  }
  // String JSON sem escapes nem controle, copiada para `out` (com '\0').
  bool parseString(char* out, size_t outSize) {
    skipWs();
    if (pos >= len || s[pos] != '"') return false;
    pos++;
    size_t n = 0;
    while (pos < len && s[pos] != '"') {
      const unsigned char c = static_cast<unsigned char>(s[pos]);
      if (c < 0x20 || c == '\\') return false;  // sem escape/controle
      if (n + 1 >= outSize) return false;       // teto de tamanho
      out[n++] = s[pos++];
    }
    if (pos >= len) return false;  // string não fechada
    pos++;                         // fecha aspas
    out[n] = '\0';
    return true;
  }
  // Número JSON simples (para ts numérico): -?dígitos(.dígitos)?([eE][+-]?dígitos)?
  bool parseNumber() {
    skipWs();
    if (pos < len && s[pos] == '-') pos++;
    bool digits = false;
    while (pos < len && s[pos] >= '0' && s[pos] <= '9') {
      pos++;
      digits = true;
    }
    if (!digits) return false;
    if (pos < len && s[pos] == '.') {
      pos++;
      bool frac = false;
      while (pos < len && s[pos] >= '0' && s[pos] <= '9') {
        pos++;
        frac = true;
      }
      if (!frac) return false;
    }
    if (pos < len && (s[pos] == 'e' || s[pos] == 'E')) {
      pos++;
      if (pos < len && (s[pos] == '+' || s[pos] == '-')) pos++;
      bool exp = false;
      while (pos < len && s[pos] >= '0' && s[pos] <= '9') {
        pos++;
        exp = true;
      }
      if (!exp) return false;
    }
    return true;
  }
};

bool isScenario(const char* v) {
  return strcmp(v, "escritorio") == 0 || strcmp(v, "fabrica") == 0 ||
         strcmp(v, "pico") == 0 || strcmp(v, "sensor-fault") == 0;
}

}  // namespace

bool parseCommand(const char* json, size_t length, Command& out) {
  out = Command{};
  if (json == nullptr || length == 0 || length > 256) return false;
  Parser p(json, length);
  if (!p.consume('{')) return false;

  char acao[32] = {0};
  char valor[32] = {0};
  bool seenAcao = false;
  bool seenValor = false;
  bool seenTs = false;

  if (p.consume('}')) return false;  // objeto vazio: sem acao
  while (true) {
    char key[16] = {0};
    if (!p.parseString(key, sizeof(key))) return false;
    if (!p.consume(':')) return false;
    if (strcmp(key, "acao") == 0) {
      if (seenAcao) return false;
      seenAcao = true;
      if (!p.parseString(acao, sizeof(acao))) return false;
    } else if (strcmp(key, "valor") == 0) {
      if (seenValor) return false;
      seenValor = true;
      if (!p.parseString(valor, sizeof(valor))) return false;
    } else if (strcmp(key, "ts") == 0) {
      if (seenTs) return false;
      seenTs = true;
      char ts[48] = {0};
      p.skipWs();
      const bool ok = (p.pos < p.len && p.s[p.pos] == '"') ? p.parseString(ts, sizeof(ts))
                                                           : p.parseNumber();
      if (!ok) return false;
    } else {
      return false;  // chave fora da allowlist
    }
    if (p.consume(',')) continue;
    if (p.consume('}')) break;
    return false;
  }
  p.skipWs();
  if (p.pos != p.len) return false;  // lixo depois do objeto
  if (!seenAcao) return false;

  if (strcmp(acao, "silenciar") == 0 || strcmp(acao, "resetar_dose") == 0) {
    if (seenValor) return false;  // valor só existe para cenario
    out.action = strcmp(acao, "silenciar") == 0 ? CommandAction::kSilenciar
                                                : CommandAction::kResetarDose;
    return true;
  }
  if (strcmp(acao, "cenario") == 0) {
    if (!seenValor || !isScenario(valor)) return false;
    out.action = CommandAction::kCenario;
    strncpy(out.valor, valor, sizeof(out.valor) - 1);
    return true;
  }
  return false;  // acao fora da allowlist
}

}  // namespace ruidonr15
