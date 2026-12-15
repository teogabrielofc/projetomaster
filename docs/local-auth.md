# Conta local e Google

A conta local é uma identidade do servidor recriado, **não** uma conta Google.
O botão “Entrar sem Google” usa `POST /api/m/mc/v4/user/login_local`.
O fallback de falha/cancelamento do Google usa o mesmo caminho, com um aviso
explícito de que Google não está conectado.

O cliente gera um segredo aleatório por instalação, salva-o em SharedPreferences
privadas e envia `localKey` (64 caracteres hexadecimais) e `nickname`.
O servidor guarda somente o SHA-256 normalizado como `User.uid = local_<digest>`.
Android ID, nome, e-mail e IDs sociais não são credenciais locais.
O segredo não deve aparecer em logs nem na resposta. Não compartilhe os dados
privados do aplicativo: quem tiver esse segredo poderá acessar a conta local.
Apagar os dados/desinstalar o app perde essa credencial; recuperação e vinculação
com outra identidade ainda não foram implementadas.

A resposta mantém `BoxUserInfoResp`, adiciona `authProvider: local` e fornece
cookie `mcboxkey` HttpOnly por 30 dias. O caminho seguinte `/api/auth` deve usar
essa sessão, não apenas o ID público. Para o laboratório HTTP em rede local,
o cookie acompanha o transporte usado; antes de exposição pública é obrigatório
configurar HTTPS para proteger a credencial em trânsito.

Google exige um ID token verificado e uma audiência configurada em
`GOOGLE_CLIENT_IDS`/`GOOGLE_CLIENT_ID`. Não há mais criação de identidade Google
fictícia por ausência de configuração. A validação atual consulta `tokeninfo`,
adequado ao laboratório; migração para a biblioteca oficial, OAuth próprio,
HTTPS e um teste real com conta Google continuam pendentes.
O APK também precisa de configuração OAuth própria para sua assinatura e de
solicitar o ID token ao cliente Google. Preencher apenas a variável no servidor
não corrige o aplicativo antigo nem valida uma conta Google.

Teste de integração (backend e PostgreSQL precisam estar ativos):

```sh
cd server
npm run test:integration:local-auth
```

Esse teste cria contas sintéticas isoladas. Falhas deliberadas de credenciais
consomem o limitador real de autenticação; não o desative para repetir testes.
O sucesso no servidor não prova funcionamento da tela Android nem do multiplayer.

No APK de laboratório, o callback de `login_local` salva o gate Pomelo
`192.0.2.10:3010` antes de tentar reconectar, e só então retorna
`RESULT_OK` e encerra `LoginActivity` — tudo apenas quando há token de sessão
não vazio. Ele usa uma instância marcada do callback; os fluxos
Facebook/Twitter/Google continuam com o comportamento anterior. Isso libera o
retorno ao `MainActivity` e permite a tentativa inicial de conexão, mas ainda
precisa de execução num Android real para comprovar a navegação e a sessão
Pomelo. O APK unsigned compilado fica em
`.tmp/projeto-master-local-login-unsigned.apk`.
