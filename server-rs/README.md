# Projeto Master Server (Rust)

Porta Rust do backend do Projeto Master, compatível com os mesmos contratos HTTP,
criptografia legada, cookies, paginação, carteira/loja, comentários e protocolo
Pomelo TCP do APK original. Substitui o servidor Node/TypeScript em produção,
mantendo o PostgreSQL e o schema Prisma existentes.

## Por que Rust

- Binário nativo único (sem Node/npm/Prisma em runtime), baixo uso de memória.
- Tokio + Axum + SQLx (Postgres) com pool de conexões.
- Ideal para rodar no notebook Celeron/4 GB junto com o restante da stack.

## Build

```sh
cd server-rs
cargo build --release
cp target/release/projeto-master-server bin/projeto-master-server-linux-amd64
```

Para a imagem Docker local (usa o binário pré-compilado, build quase instantâneo):

```sh
docker compose -f ../docker-compose.yml build server
docker compose -f ../docker-compose.yml up -d --no-deps server
```

Em uma máquina com mais RAM, `Dockerfile.source` compila tudo dentro do container.

## Variáveis de ambiente

As mesmas do servidor Node:

- `PORT` (padrão 3000) e `POMELO_PORT`/`GAME_POMELO_PORT` (padrão 3010)
- `DATABASE_URL` (PostgreSQL existente; migrations continuam sendo as do Prisma)
- `ROOM_AUTH_TOKEN_SECRET` (obrigatório com >= 32 bytes em produção)
- `GAME_SERVER_HOST` / `GAME_SERVER_PORT` (endereço anunciado ao APK)
- `GAME_ROOM_HOST` / `GAME_ROOM_PORT` (override opcional do host da sala; 19132)
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_IDS` (validação real de ID token Google)
- `NODE_ENV`, `RUST_LOG`

## Testes

A suíte de integração live do projeto (`server/tests/integration/*.test.js`) passa
contra o servidor Rust usando o mesmo PostgreSQL:

```sh
cd server
PROJETO_MASTER_TEST_URL=http://127.0.0.1:3000 \
PROJETO_MASTER_POMELO_PORT=3010 \
DATABASE_URL=postgresql://multiplayer:multiplayer_pass@db:5432/multiplayer_master \
node --test tests/integration/*.test.js
```

O servidor Node em `../server` permanece no repositório como referência de
comportamento e para os testes unitários com mocks do Prisma.
