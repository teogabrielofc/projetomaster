#!/bin/sh

mkdir -p data logs

echo "Gerando Prisma Client..."
npx prisma generate

echo "Aguardando PostgreSQL ficar pronto..."
MAX_WAIT=120
ELAPSED=0

while [ $ELAPSED -lt $MAX_WAIT ]; do
  if pg_isready -h db -p 5432 -U multiplayer -d multiplayer_master; then
    echo "PostgreSQL está pronto!"
    break
  fi
  
  ELAPSED=$((ELAPSED+5))
  echo "Aguardando PostgreSQL... (${ELAPSED}s/${MAX_WAIT}s)"
  sleep 5
done

if [ $ELAPSED -ge $MAX_WAIT ]; then
  echo "WARNING: PostgreSQL não ficou pronto após ${MAX_WAIT}s!"
  echo "Iniciando o servidor mesmo assim..."
else
  echo "Executando migrations do Prisma..."
  npx prisma migrate deploy
  if [ "${SEED_DATABASE:-true}" = "true" ]; then
    echo "Garantindo dados iniciais..."
    npx prisma db seed
  fi
fi

echo "Iniciando servidor..."
exec node dist/index.js
