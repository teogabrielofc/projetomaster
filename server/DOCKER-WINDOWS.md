# 🚀 Docker no Windows - Multiplayer Master Server

## 📋 Pré-requisitos

1. **Docker Desktop** instalado
   - Baixe em: https://www.docker.com/products/docker-desktop
   - Instale e reinicie o PC

2. **Verifique se o Docker está rodando:**
   ```bash
   docker --version
   docker-compose --version
   ```

## 🚀 COMO USAR

### PASSO 1: Build da Imagem

**Opção A: Usar o script (Mais fácil):**
```batch
cd C:\Users\teoga\Desktop\pastas\dnvprojeotmaster\server
build.bat
```

**Opção B: Comando direto:**
```batch
cd C:\Users\teoga\Desktop\pastas\dnvprojeotmaster\server
docker build -t teogabriel/projetomaster .
```

### PASSO 2: Rodar o Servidor

**Opção A: Usar docker-compose (Recomendado):**
```batch
run.bat
```

**Opção B: Comando direto:**
```batch
docker-compose up -d
```

**Opção C: Docker run manual:**
```batch
docker run -d -p 3000:3000 -v %cd%/data:/app/data -v %cd%/logs:/app/logs -e NODE_ENV=production -e PORT=3000 -e DATABASE_URL=file:./data/dev.db -e JWT_SECRET=sua-chave-secreta --name projetomaster teogabriel/projetomaster
```

### PASSO 3: Verificar se está funcionando

**Testar health check:**
```batch
curl http://localhost:3000/health
```

**Ou visite no navegador:**
```
http://localhost:3000/health
```

**Deve retornar:**
```json
{
  "code": 200,
  "msg": "Server is healthy",
  "data": {
    "status": "ok",
    "timestamp": "2026-01-05T10:00:00.000Z",
    "version": "1.0.0"
  }
}
```

## 📝 Scripts Disponíveis

### build.bat
Builda a imagem Docker
```batch
build.bat
```

### run.bat
Inicia o servidor com docker-compose
```batch
run.bat
```

### stop.bat
Para o servidor
```batch
stop.bat
```

### logs.bat
Mostra logs em tempo real
```batch
logs.bat
```

### clean.bat
Limpa todo o cache do Docker
```batch
clean.bat
```

## 🐛 Comandos Úteis

### Ver containers rodando:
```batch
docker ps
```

### Ver logs do servidor:
```batch
docker-compose logs -f
```

### Ver últimos 100 logs:
```batch
docker-compose logs --tail=100
```

### Reiniciar o servidor:
```batch
docker-compose restart
```

### Parar e remover:
```batch
docker-compose down
```

### Entrar no container:
```batch
docker exec -it multiplayer-master-server sh
```

## 🗄️ Banco de Dados

O banco SQLite fica em:
```
C:\Users\teoga\Desktop\pastas\dnvprojeotmaster\server\data\dev.db
```

### Visualizar o banco:
- Baixe **DB Browser for SQLite**: https://sqlitebrowser.org/
- Abra o arquivo `data/dev.db`

### Backup do banco:
```batch
copy data\dev.db backup-dev.db
```

### Restaurar backup:
```batch
copy backup-dev.db data\dev.db
docker-compose restart
```

## 📊 Logs

Os logs ficam em:
```
C:\Users\teoga\Desktop\pastas\dnvprojeotmaster\server\logs\
```

### Arquivos de log:
- `combined.log` - Todos os logs
- `error.log` - Apenas erros

## 🔧 Troubleshooting

### Erro: "Cannot connect to Docker daemon"
- **Solução**: Verifique se o Docker Desktop está rodando
- Abra o Docker Desktop e espere ele inicializar completamente

### Erro: "Port 3000 is already allocated"
- **Solução**: Algo já está usando a porta 3000
```batch
# Descobrir o que está usando
netstat -ano | findstr :3000

# Mudar a porta no docker-compose.yml ou .env
```

### Erro: "Build failed"
- **Solução**: Limpe o cache e tente de novo
```batch
clean.bat
build.bat
```

### Erro: "Permission denied"
- **Solução**: Verifique as permissões das pastas
```batch
# Verifique as permissões da pasta data e logs
# Elas devem existir
```

### Container não inicia
```batch
# Ver logs para ver o erro
docker-compose logs

# Ver o status do container
docker ps -a
```

## 🔄 Atualizar o Servidor

Quando você mudar o código:

```batch
# 1. Parar o container
stop.bat

# 2. Rebuildar a imagem
build.bat

# 3. Iniciar de novo
run.bat
```

## 🌐 Acessar de Outro Dispositivo

Para acessar o servidor do celular ou outro PC na mesma rede:

1. **Descubra o IP do seu PC:**
```batch
ipconfig
```
Procure por "Endereço IPv4" em "Adaptador Ethernet" ou "Wi-Fi"
Ex: 192.168.1.100

2. **No app Android:**
   - Use o IP: `http://192.168.1.100:3000`
   - (Troque pelo seu IP real)

3. **Testar do celular:**
    - Abra o navegador no celular
    - Acesse: `http://192.168.1.100:3000/health`
    - Deve mostrar o JSON de sucesso

## 📊 Monitoramento

### Uso de recursos:
```batch
docker stats
```

### Informações do container:
```batch
docker inspect multiplayer-master-server
```

## 🔒 Firewall

Se o celular não consegue conectar:

1. **Windows Firewall:**
   - Painel de Controle > Firewall do Windows > Configurações Avançadas
   - Regras de Entrada > Nova Regra
   - Porta: TCP 8080
   - Permitir conexão
   - Nome: Multiplayer Master

2. **Ou temporariamente desabilite o firewall para testar**

## ✅ Checklist

- [ ] Docker Desktop instalado e rodando
- [ ] Build concluído (`build.bat`)
- [ ] Servidor rodando (`run.bat`)
- [ ] Health check funcionando (`curl http://localhost:3000/health`)
- [ ] Banco de dados criado em `data/dev.db`
- [ ] Logs sendo gerados em `logs/`
- [ ] Acessível de outro dispositivo na rede

## 🎉 Sucesso!

Se tudo está funcionando, seu servidor está pronto! 🚀

Próximo passo: Atualizar e compilar o app Android
