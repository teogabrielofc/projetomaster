# Projeto Master

[![Licença: AGPL v3](https://img.shields.io/badge/licen%C3%A7a-AGPL--3.0-blue.svg)](LICENSE)
[![Servidor: Rust](https://img.shields.io/badge/servidor-Rust-orange.svg)](server-rs/)
[![Cliente: Android](https://img.shields.io/badge/cliente-Android%20%2F%20apktool-green.svg)](app/)

Recriação open-source do backend e das ferramentas do **Multiplayer Master**
(`com.groundhog.multiplayermaster`), o app de multiplayer para Minecraft Pocket
Edition / Bedrock legado que integrava salas, amigos, loja e um sistema de
convite P2P para mundos de Minecraft.

O objetivo é devolver à comunidade um servidor próprio e um cliente funcional
sem depender dos servidores originais desligados, mantendo a arquitetura
**P2P**: o mundo do Minecraft roda no aparelho de quem hospeda; o servidor do
Projeto Master cuida apenas do plano de controle (autenticação, salas, amigos,
carteira/loja, comentários e sinalização Pomelo).

## Estado atual

- **Servidor de produção em Rust** (`server-rs/`): Axum + Tokio + SQLx/PostgreSQL.
  Implementa os contratos HTTP do APK (incluindo respostas criptografadas XOR e
  cookie `mcboxkey`), Pomelo TCP, salas/lobby, amigos com presença, comentários,
  carteira, pedidos, loja e VIP. Roda em container leve, sem Node/Prisma em
  runtime, preservando o PostgreSQL e as migrations existentes.
- **APK Android** (`app/`, decompilado com apktool): login local pela interface,
  listagem de salas, Pomelo, criação de sala e **host real do Minecraft 1.1.5.1**
  validado em celular ARM com Android 14. Inclui correções de compatibilidade
  para Android 14 e para o runtime nativo do Minecraft 1.1.5.1.
- **Modo gratuito**: o servidor Rust concede **VIP Master** ativo, saldo livre
  (`FREE_BALANCE`) e todos os minigames desbloqueados (`miniGamePrivilege`);
  compras via `/pay/consume` são gratuitas e não debitam saldo.
- **Servidor Node/TypeScript** (`server/`): mantido como referência de contrato
  e suíte de testes de integração. Não é a imagem de produção.
- **Pendências conhecidas**:
  - validação ponta a ponta com **dois jogadores reais** na mesma sala
    (segundo aparelho) e definição do caminho de NAT/relay para fora da LAN;
  - fluxo completo de **Google OAuth** no cliente (o servidor já valida ID
    tokens quando `GOOGLE_CLIENT_IDS`/`GOOGLE_CLIENT_ID` estão configurados);
  - rotas Pomelo ainda sem handler completo (fila/matchmaking, atividades,
    skins e outras).

## Arquitetura

```text
┌─────────────────────────────┐        HTTP :3000        ┌──────────────────────┐
│  APK Projeto Master (ARM)   │ ───────────────────────▶ │                      │
│  app/ (apktool)             │                          │  server-rs/ (Rust)   │
│                             │        Pomelo TCP :3010  │  Axum + Tokio + SQLx │
│  └─ Minecraft 1.1.5.1       │ ───────────────────────▶ │                      │
│     (mundo local / host)    │                          └──────────┬───────────┘
└──────────────┬──────────────┘                                     │
               │  tráfego do mundo (P2P / LAN / futuro relay)       ▼
               ▼                                           ┌──────────────────────┐
        outro jogador                                      │ PostgreSQL           │
                                                           │ (schema Prisma)      │
                                                           └──────────────────────┘
```

O servidor **não hospeda mundos nem minigames** e foi dimensionado para rodar
com folga em máquinas modestas (inclusive notebooks com 4 GB de RAM).

## Estrutura do repositório

| Caminho | Conteúdo |
| --- | --- |
| `app/` | Projeto apktool do cliente Android (smali, recursos, assets, libs nativas e correções aplicadas) |
| `server-rs/` | Backend de produção em Rust |
| `server/` | Backend Node/TypeScript de referência, schema Prisma/migrations e testes de integração |
| `tools/` | Utilitários de configuração do endpoint do APK, testes e scripts auxiliares |
| `docs/` | Documentação técnica (protocolo Pomelo, autenticação local, pesquisa e diário de desenvolvimento) |
| `docker-compose.yml` | Orquestração do servidor Rust + PostgreSQL |
| `nginx/` | Exemplo de proxy reverso |
| `.env.example` | Modelo de variáveis de ambiente |

## Subir o servidor (Docker)

Pré-requisitos: Docker e Docker Compose. O binário Linux x86_64 pré-compilado
fica em `server-rs/bin/` para builds rápidos da imagem; para compilar do zero,
use `server-rs/Dockerfile.source` ou rode `cargo build --release` antes.

```bash
cp .env.example .env
# Edite .env: defina ROOM_AUTH_TOKEN_SECRET (>=32 bytes), GAME_SERVER_HOST
# (IP/DNS que o APK deve usar para alcançar o servidor), segredos etc.
docker compose up -d --build
curl http://localhost:3000/health
```

O PostgreSQL existente **não deve ser recriado** em atualizações normais. As
migrations ficam em `server/prisma/migrations/` e devem ser aplicadas com
`prisma migrate deploy` (ou pelo entrypoint do servidor de referência) de forma
aditiva, preservando os dados.

### Variáveis principais

| Variável | Descrição |
| --- | --- |
| `DATABASE_URL` | Conexão PostgreSQL (`postgresql://usuario:senha@host:5432/banco`) |
| `PORT` / `POMELO_PORT` | Portas HTTP (padrão `3000`) e Pomelo TCP (padrão `3010`) |
| `GAME_SERVER_HOST` | Host/IP anunciado nas respostas de login/sala para o APK |
| `GAME_SERVER_PORT` | Porta Pomelo anunciada ao APK (padrão `3010`) |
| `GAME_ROOM_HOST` / `GAME_ROOM_PORT` | Override opcional do endpoint UDP anunciado (padrão porta `19132`) |
| `ROOM_AUTH_TOKEN_SECRET` | Segredo >= 32 bytes para tokens de sala (obrigatório em produção) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_IDS` | Client IDs aceitos na validação de ID token Google |
| `RONGCLOUD_APP_KEY` / `JPUSH_APP_KEY` | Credenciais legadas de push (opcionais) |
| `SIGNATURE_KEY` | Chave legada de assinatura de respostas |

Consulte também [`server-rs/README.md`](server-rs/README.md) para detalhes do
backend Rust.

## Compilar e configurar o APK

Pré-requisitos: JDK 17, `apktool` e Android Build Tools (`apksigner`). O APK
requer o **Minecraft PE 1.1.5.1** instalado no aparelho (ele carrega os assets e
`libminecraftpe.so` do pacote `com.mojang.minecraftpe`).

Os arquivos versionados usam os placeholders
`__PROJETO_MASTER_SERVER_URL__` e `__PROJETO_MASTER_SERVER_HOST__`. Antes de
compilar, aponte o cliente para o seu servidor:

```bash
python3 tools/configure_endpoint.py http://SEU_IP_OU_DOMINIO:3000
# opcional: conferir sem alterar arquivos
python3 tools/configure_endpoint.py http://SEU_IP_OU_DOMINIO:3000 --dry-run
```

Depois compile e assine:

```bash
apktool b app -o projetomaster.apk
keytool -genkeypair -v -keystore debug.keystore -storepass android \
  -alias androiddebugkey -keypass android -keyalg RSA -keysize 2048 \
  -validity 10000 -dname "CN=Android Debug,O=Android,C=US"
apksigner sign --ks debug.keystore --ks-pass pass:android --key-pass pass:android \
  --ks-key-alias androiddebugkey --v1-signing-enabled true \
  --v2-signing-enabled true --v3-signing-enabled true \
  --out ProjetoMaster-signed.apk projetomaster.apk
```

Correções já aplicadas no projeto `app/` (não remova ao recompilar):

- `core/g/b.smali`: `.locals 2` no callback de `GetTokenRsp` (evita `VerifyError`).
- `res/drawable-xhdpi-v4/float_voice_icon_6.png`: PNG válido (o original estava
  corrompido e quebrava o build).
- `com/mojang/minecraftpe/MainActivity.smali`: `fixNativeLibraryPathElements`
  reconstrói `nativeLibraryPathElements` no Android 14 e carrega a
  `libgnustl_shared.so` empacotada.
- `lib/armeabi-v7a/libgnustl_shared.so`: runtime GNU libstdc++ necessário aos
  hooks nativos do Master quando o Minecraft 1.1.5.1 não a distribui.
- `lib/armeabi-v7a/libmccore.so`: patch ARM que evita o SIGFPE do lookup ELF
  customizado no Android 14 (detalhes em `AGENTS.md` e `docs/`).

## Testes

```bash
# Unitários do servidor Rust
cd server-rs && cargo test

# Testes unitários do backend Node de referência
cd server && npm test

# Integração live contra o servidor Rust + PostgreSQL reais
cd server
DATABASE_URL=postgresql://multiplayer:multiplayer_pass@db:5432/multiplayer_master \
PROJETO_MASTER_TEST_URL=http://127.0.0.1:3000 \
PROJETO_MASTER_POMELO_PORT=3010 \
node --test tests/integration/*.test.js

# Ferramentas Python
python3 tools/test_configure_endpoint.py
```

Resultados registrados na última validação: Rust `7/7`, integração live
`83/83` contra o container Rust (rodando o cliente de teste no namespace de rede
do container para o caso `fastJoin`), e host real do Minecraft validado em
aparelho ARM Android 14.

## Documentação

- [`docs/pomelo-wire-compatibility.md`](docs/pomelo-wire-compatibility.md) —
  detalhes do protocolo Pomelo do APK.
- [`docs/local-auth.md`](docs/local-auth.md) — autenticação local e limites do
  Google OAuth.
- [`AGENTS.md`](AGENTS.md) — guia para agentes de código e contribuidores que
  forem alterar o projeto.

## Licença e créditos

Distribuído sob a **GNU Affero General Public License v3.0 ou posterior**; veja
[`LICENSE`](LICENSE).

Créditos: [apktool](https://apktool.org/) para a engenharia reversa/recompilação
do cliente; Mojang/Microsoft pelo Minecraft Pocket Edition, que não é
redistribuído por este repositório; e à comunidade que preserva o histórico do
Multiplayer Master. Este é um projeto independente sem vínculo com a Mojang,
Microsoft ou os criadores originais do Multiplayer Master.
