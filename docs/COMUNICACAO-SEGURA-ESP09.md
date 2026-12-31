# Comunicação segura do aparelho em ruido-nr15

Registrado em 31/12/2026 sobre o HEAD base d8abc5dfb09f4f7ac5ab9174592581b0dd3a4273.
Referência: ETSI EN 303 645 V2.1.0, cláusula 5.5, provisões
5.5-1 a 5.5-8.

## Inventário de canais

MQTT do aparelho só com WiFiClientSecure, TLS obrigatório com autoridade configurada, usuário, senha e ACL no broker, e erro de compilação quando TLS é desligado com segredo real. Painel recusa broker fora do loopback sem mqtts e credencial em texto claro. Comando ao aparelho exige autenticação no broker e no painel. Algoritmo atualizável por firmware assinado.

## Critério conferido

Função por interface de rede que muda estado só após autenticação
nessa interface. Mudança de configuração relevante para a
segurança só com credencial do dono. Parâmetro crítico de
segurança não viaja legível em canal de saída. Criptografia de boa
prática corrente, sem ataque viável conhecido nas técnicas atuais,
com caminho de atualização pelo firmware assinado já existente.
