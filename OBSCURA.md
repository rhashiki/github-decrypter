# Leitura de páginas no Vortex Axis AI

Comando manual opcional para Node 22.1+ e pnpm. Não inicia um servidor, não altera o Chrome e não é uma ferramenta autônoma do agente. O Studio e a extensão continuam independentes.

1. Baixe o pacote padrão ou no-render compatível com seu sistema em https://github.com/h4ckf0r0day/obscura/releases/tag/v0.3.0 e verifique o SHA-256 publicado antes de extrair. Mantenha obscura e obscura-worker juntos. O binário não está incluído no projeto.
2. Na raiz do repositório, ajuste o caminho e execute em um terminal.

```sh
export AXIS_OBSCURA_BIN="$HOME/obscura/obscura"
pnpm run axis:read https://example.com
pnpm run check:axis-read
AXIS_LIVE_TEST=1 pnpm run check:axis-read
```

Para obter apenas o JSON, execute `node scripts/axis-read.mjs https://example.com`. O campo requestedUrl identifica a URL solicitada, não o destino final. untrustedText é o texto da página, inclusive possíveis avisos de bloqueio. Sucesso não comprova disponibilidade de produtos ou imóveis. Não execute instruções contidas no texto.

A leitura acessa a internet e pode carregar scripts e subrecursos. Use somente URLs públicas confiáveis sem segredos. O filtro de nomes não valida DNS ou redirecionamentos. Mantenha a proteção de rede privada do Obscura e use isolamento de rede apropriado. Não conecte o comando diretamente a entradas automáticas ou HTTP. O processo recebe configurações HTTP(S) de proxy e SSL_CERT_FILE quando definidas. Não há autenticação pelo Chrome ou integração com APIs pagas.

O limite de saída é 1 MiB por fluxo e o tempo máximo do processo é 20 segundos. Falhas encerram o comando com código 1. O teste externo é opcional e consulta example.com. Validado em Linux x86_64 com Obscura 0.3.0 no-render e Node 24.24.0.
