# AGENTS.md — Projeto Master

Este arquivo é o guia principal para agentes de código (e contribuidores) que
forem trabalhar no repositório do **Projeto Master**. Leia antes de modificar
qualquer parte do projeto.

## Visão geral

O Projeto Master recria o backend e as ferramentas do antigo app **Multiplayer
Master** (Minecraft Pocket Edition 0.15.x/1.x). A arquitetura é **P2P**:

- O **mundo do Minecraft roda no aparelho do jogador host**.
- O **servidor Rust** (`server-rs/`) é somente plano de controle: autenticação,
  salas/lobby, amigos, carteira/loja, comentários e sinalização Pomelo.
- **Não adicione hospedagem central de mundos/minijogos** nem processamento de
  gameplay no servidor. O servidor deve continuar leve o suficiente para rodar
  em máquinas modestas (inclusive notebook Celeron com 4 GB de RAM).
- O backend Node/TypeScript em `server/` é referência de contrato e suíte de
  testes; a produção é `server-rs/`.

## Regras obrigatórias

1. **Não hospedar gameplay no servidor**: nada de servidor de minigame central,
   relay obrigatório ou loop de simulação de mundo no backend sem decisão
   explícita do mantenedor.
2. **Preservar o PostgreSQL existente**: nunca recrie/drope o banco de produção
   em updates. Migrations ficam em `server/prisma/migrations/` e devem ser
   aditivas/compatíveis com os dados atuais.
3. **Nunca commitar segredos ou material pessoal**: `.env`, `server/.env*`
   (exceto `.env.example`), tokens, chaves privadas, keystores, APKs assinados,
   logs com credenciais e dumps locais não entram no git. Use placeholders nos
   arquivos versionados do app (`__PROJETO_MASTER_SERVER_URL__` e
   `__PROJETO_MASTER_SERVER_HOST__`).
4. **Nome do projeto**: use **Projeto Master** (não “Master Revive”).
5. **Compatibilidade do APK**: preservar Minecraft PE **1.1.5.1** e Android 14+
   (ARM). O app carrega assets/`libminecraftpe.so` do pacote instalado
   `com.mojang.minecraftpe`; não altere o APK do Minecraft do usuário.
6. **Segurança de autenticação**:
   - Nunca aceitar token Google falso quando `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_IDS`
     não estão configurados; rejeitar é o comportamento correto.
   - Um ID público de usuário (`uid`) não é credencial. Use a sessão/cookie
     (`mcboxkey`) ou token de sala validado.
   - Não logar tokens, `authToken`, `key`, senhas, cookies ou credenciais.
7. **Evidência antes de afirmar conclusão**: testes HTTP/sintéticos não provam
   jogo real. Só declare validado o que foi observado em runtime; registre
   claramente o que ficou pendente.
8. **Tudo gratuito para o jogador**: o servidor de produção concede VIP Master
   ativo, saldo livre (`FREE_BALANCE`) e todos os minigames desbloqueados
   (`miniGamePrivilege`). Compras via `/pay/consume` são gratuitas e não debitam
   saldo. Isso é decisão explícita do mantenedor; não reintroduza paywalls sem
   pedido dele.

## Estrutura do repositório

```text
app/             Cliente Android decompilado com apktool + correções
  smali/         Código Smali principal
  smali_classes2/ Smali multidex
  res/, assets/  Recursos e assets do app (endpoint em assets/ServerAreaConfig.json)
  lib/armeabi-v7a/ Bibliotecas nativas (libmccore.so corrigida + libgnustl_shared.so)
server-rs/       Backend de produção em Rust (Axum/Tokio/SQLx/PostgreSQL)
server/          Backend Node/TypeScript de referência + Prisma + testes live
tools/           configure_endpoint.py e testes/utilitários Python
docs/            Documentação técnica, protocolo e diário de engenharia reversa
docker-compose.yml  Servidor Rust + PostgreSQL
nginx/           Exemplo de proxy reverso
```

## Comandos frequentes

### Backend Rust

```bash
cd server-rs
cargo test                 # testes unitários (7/7 na última validação)
cargo build --release
cp target/release/projeto-master-server bin/projeto-master-server-linux-amd64

# Deploy no Docker (não recria o banco em updates normais)
docker compose build server
docker compose up -d --no-deps server
curl http://localhost:3000/health
```

`server-rs/Dockerfile` usa o binário pré-compilado em `bin/` (build rápido em
máquina pequena). `Dockerfile.source` faz build multi-stage quando houver RAM
suficiente.

### Backend Node de referência e testes

```bash
cd server
npm test                   # unitários com mocks
npm run build

# Integração live contra o servidor Rust + PostgreSQL reais
DATABASE_URL=postgresql://multiplayer:multiplayer_pass@db:5432/multiplayer_master \
PROJETO_MASTER_TEST_URL=http://127.0.0.1:3000 \
PROJETO_MASTER_POMELO_PORT=3010 \
node --test tests/integration/*.test.js
```

O caso `fastJoin` compara o IP peer observado; ele deve rodar de dentro do
namespace de rede do container Rust (ex.: `docker run --rm --network
container:projeto-master-server ...`) para passar. Última validação: `83/83`.

### APK Android

```bash
# 1) Configurar endpoint (os arquivos versionados usam placeholders)
python3 tools/configure_endpoint.py http://SEU_IP_OU_DOMINIO:3000
python3 tools/test_configure_endpoint.py

# 2) Compilar
apktool b app -o projetomaster.apk

# 3) Assinar com apksigner (v1+v2+v3) usando seu keystore local
```

Requisitos: JDK 17, apktool e Android Build Tools (`apksigner`). O aparelho
precisa ter **Minecraft PE 1.1.5.1** (`com.mojang.minecraftpe`) instalado.

## Conhecimento crítico do APK (não desfazer sem substituir por equivalente)

Estas correções foram necessárias para o app rodar em Android 14 ARM; todas
estão versionadas em `app/`:

1. **`app/smali/com/groundhog/multiplayermaster/core/g/b.smali`**
   - `a(GetTokenRsp)` usa `.locals 2`. Com `.locals 1` o `p0` era sobrescrito e
     o ART lançava `VerifyError`.
2. **`app/res/drawable-xhdpi-v4/float_voice_icon_6.png`**
   - O PNG original era inválido e quebrava o build do apktool; foi substituído
     por uma cópia válida.
3. **`app/smali/com/mojang/minecraftpe/MainActivity.smali`**
   - `fixNativeLibraryPathElements(String)` reconstrói
     `DexPathList.nativeLibraryPathElements` chamando
     `makePathElements(List)` via reflexão (o hack antigo de 3 argumentos não
     funciona no Android 14). Sem isso o `NativeActivity` falha com
     `Unable to find native library minecraftpe using classloader`.
   - A `libgnustl_shared.so` empacotada é carregada com
     `System.loadLibrary("gnustl_shared")` (antes o caminho apontava para o
     pacote do Minecraft, que no 1.1.5.1 não traz esse arquivo).
4. **`app/lib/armeabi-v7a/libgnustl_shared.so`**
   - Runtime GNU libstdc++ compartilhado necessário aos hooks do Master para
     resolver `_ZNSs4_Rep20_S_empty_rep_storageE`. Não remova do APK.
5. **`app/lib/armeabi-v7a/libmccore.so` (patch binário ARM)**
   - `sub_61590` (lookup ELF customizado) foi substituído por
     `movs r0,#0; bx lr`: no Android 14 o `soinfo` mudou e o cálculo
     `hash % nbucket` dividia por zero (SIGFPE) em `common/ect` e no
     `startAsHost`.
   - O wrapper `sub_63ED8` usa `dlsym(RTLD_DEFAULT, ...)` e não cai mais no
     fallback quebrado.
   - **Não substitua** esse arquivo pelo `libmccore.so` original/extraído de
     APK sem reaplicar os patches e revalidar login + host no celular.
6. **`core/jni/r.a(String,int,String)`**
   - Está no comportamento original (`common/ect`). O bypass antigo feito só
     para emulador x86 foi removido; não reintroduza sem necessidade.
7. **`core/McGameAgent.smali`**
   - Sem instrumentação de stack traces de debug; mantenha o código limpo.
8. **Emulador x86 não valida host**: o `libminecraftpe.so` é ARMv7 e não roda
   no emulador x86 comum. Testes de mundo real precisam de aparelho/emulador
   ARM autorizado. Em ARM Android 14, login local + criar sala + host do
   Minecraft 1.1.5.1 já foram validados; ainda falta validar **dois jogadores
   reais na mesma sala**.

## Endpoint e arquivos gerados

- Os arquivos versionados de `app/` usam placeholders de URL/host; rodar
  `tools/configure_endpoint.py` antes do build.
- `tools/test_configure_endpoint.py` deve continuar passando.
- Não commitar: `.tmp/`, `app/build/`, `*.apk`, `*.ap_`, `*.idsig`, `*.orig`,
  `server/node_modules/`, `server/dist/`, `server-rs/target/`, `.env`,
  keystores, logs e artefatos locais de depuração.

## Documentação e estilo

- Documentação em português, objetiva e baseada em evidências.
- Registre mudanças técnicas relevantes em `docs/` (protocolo Pomelo em
  `docs/pomelo-wire-compatibility.md`; autenticação em `docs/local-auth.md`).
- Preserve contratos existentes do APK ao alterar o servidor; ao mudar rotas ou
  formatos, adicione/ajuste testes de integração em `server/tests/`.
- Mudanças pequenas e verificáveis: rode os testes afetados antes de concluir e
  não altere serviços pessoais ou dados de produção fora do escopo.
