# Debug de Login com Google no App Android

## Comandos para Capturar Logs

### 1. Capturar logs do LoginActivity
```bash
adb logcat | grep -E "LoginActivity|Login.*box|onError|login.*fail|google"
```

### 2. Capturar todos os logs do app
```bash
adb logcat com.groundhog.multiplayermaster *:S
```

### 3. Salvar logs em arquivo
```bash
adb logcat > login_debug.log
```

## O Que Procurar nos Logs

- Procure por: `sion==>login box failed, code=`
- Procure por: `sion==>onError:`
- Procure por: `getUserId`
- Procure por: `lzh---user==>`
- Procure por erros de parsing JSON
- Procure por `getResult` com códigos negativos (-0x2, -0x3, -0x4)

## Instruções de Uso

1. Conecte o celular ao PC via USB
2. Habilite a depuração USB nas opções de desenvolvedor
3. Abra o terminal e execute um dos comandos acima
4. No app Android, tente fazer login com Google
5. Quando o erro aparecer, copie os logs relevantes
