# Padrão de codificação segura de ruido-nr15

Versão 1, registrada em 31/12/2026 sobre o HEAD base d8abc5dfb09f4f7ac5ab9174592581b0dd3a4273.
Produto: medição de dose de ruído ocupacional com relatório NR-15. Linguagens próprias: JavaScript do painel, TypeScript do simulador e C++ do firmware.
Referência: NIST SP 800-218, prática PW.5, tarefa PW.5.1.

## Regras por linguagem e ambiente

1. Entrada externa é validada na borda, com tipo, faixa e tamanho
   conferidos antes de qualquer cálculo ou gravação neste produto.
2. Saída para tela, arquivo ou resposta usa codificação do contexto
   e nunca monta marcação com texto de quem usa sem escape.
3. Função insegura conhecida da linguagem fica fora: sem avaliação
   dinâmica de código, sem comando de sistema montado com entrada e
   sem comparação de segredo que vaze por prefixo onde há segredo.
4. Erro devolve mensagem nomeada e curta para quem usa, sem caminho
   interno, sem pilha e sem dado de outra pessoa ou de outro tenant.
5. Registro e rastreio guardam evento e resultado, nunca senha,
   token, credencial ou dado pessoal desnecessário ao diagnóstico.
6. Vulnerabilidade comum da linguagem é conferida na revisão do
   próprio código e nas varreduras já ligadas no CI deste repositório.

## Cobrança automática no repositório

Analisador e formatador configurados: scripts/lint-real.mjs pelo npm run lint do painel e scripts/format-check.mjs. A entrega
reprova quando o analisador ou a conferência de formato apontam
violação, e o teste panel/server/a200-especialistas.test.mjs confere a presença deste padrão e da
configuração. Revisão de quem escreveu complementa a ferramenta e
não a substitui. O broker fora do loopback exige mqtts com TLS e credencial em texto claro é recusada pelo validador do painel.
