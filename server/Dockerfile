FROM node:20-alpine

RUN apk add --no-cache openssl openssl-dev postgresql-client curl wget

WORKDIR /app

ARG DATABASE_URL=postgresql://multiplayer:multiplayer_pass@db:5432/multiplayer_master
ARG NODE_ENV=production
ARG PORT=3000
ARG GOOGLE_CLIENT_ID=321574634377-bhkcai4sn0h3cum993sgnestva758i68.apps.googleusercontent.com

ENV DATABASE_URL=$DATABASE_URL
ENV NODE_ENV=$NODE_ENV
ENV PORT=$PORT
ENV GOOGLE_CLIENT_ID=$GOOGLE_CLIENT_ID

COPY package*.json ./
RUN npm ci --silent

COPY . .

RUN mkdir -p data logs

RUN npx prisma generate
RUN npm run build

EXPOSE 3000

CMD ["sh", "docker-entrypoint.sh"]
