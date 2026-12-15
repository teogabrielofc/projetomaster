# Protocolo Pomelo do APK original

Análise em 15/10/2026 de `app/lib/armeabi-v7a/libmcnetwork.so`, SHA-256
`cf76f7f2aebf377dc84d193f59343674071c5b75440254981f8eed7d6ad30996`.

O binário não implementa exatamente o protocolo JSON da distribuição pública
libpomelo2. As observações abaixo são estáticas, obtidas das instruções ARM
Thumb com Capstone e dos símbolos ELF com readelf. Não substituem a validação
do aplicativo executando.

## Marcador do corpo

`pc_lib_strdup_json_with_type` em `0xc570` aloca tamanho + 2 bytes, escreve
`0x30` (ASCII `0`) na primeira posição, copia o JSON para a posição seguinte e
termina a string com NUL. O NUL não integra o tamanho transmitido.

`pc_default_msg_decode` em `0xea2c` distingue o marcador binário `0x31` em
`0xec5e`. No caminho JSON, em `0xecde`, chama `pc_body_json_decode` com
ponteiro do corpo + 1 e tamanho - 1. Portanto, enviar diretamente `{...}` faz
o cliente tentar interpretar `"code":...}` e explica o erro
`pc_body_json_decode - json decode error` observado no celular.

Resposta esperada: flag de resposta `04`, ID varint, `30`, JSON UTF-8.
O handshake continua sendo JSON normal dentro de um pacote tipo 1; o marcador
pertence ao corpo da mensagem de dados, não ao envelope de handshake.

## IDs

O decodificador nativo acumula grupos de sete bits com deslocamentos 0, 7, 14…
em `0xea70–0xea8a`. O servidor usava a ordem inversa. O teste TCP
`server/tests/pomeloWire.test.js` reproduziu uma resposta com ID 1 quando o
pedido tinha ID 128. Após a correção, cobre IDs 1, 127, 128, 16384 e uint32
máximo. O teste do marcador também falhou antes da correção (123 em vez de 48).

## Ferramentas e limitações

REA 6.4.0 estava instalado e foi executado pela CLI, com o provedor IDA
configurado localmente em `.tmp/rea-ida.json`, IDA 9.4 existente e supervisor
ida-pro-mcp `c133c385`. A tentativa retornou `unreadable_output`: o resultado
de abertura do supervisor não continha a sessão esperada. O arquivo original
não foi alterado. Essa tentativa não produziu pseudocódigo ou Evidence de uma
análise bem-sucedida; as observações acima vêm das ferramentas ELF/Capstone.

Depois, com autorização explícita do usuário, a licença do IDA Pro 9.4 foi
aceita e o modo headless carregou/decompilou `libmccore.so`. A análise estática
do bridge e da camada UDP gerou pseudocódigos locais em `.tmp/ida/`. Isso
resolveu o bloqueio de licença, mas não o acesso ao runtime: nenhum APK foi
executado nessa análise.

Os logs locais e resultados de testes estão em `.tmp/`. O objetivo de
multiplayer completo permanece pendente até os testes reais de autenticação,
criação, entrada e tráfego do Minecraft.

## Cobertura de rotas e smoke TCP — 15/10/2026

A tabela estática `app/smali/com/groundhog/multiplayermaster/serverapi/a/c.smali`
contém 49 nomes de rota. O switch de `server/src/pomeloServer.ts` reconhece 19
rótulos; destes, sete são respostas sem efeito de estado:
`connector.entryHandler.ping`, `pingV2`, `test`, `lobbyHandler.enterGame`,
`playerIn`, `playerOut` e `updatePlayerNum`. Restam 30 nomes no `default`, que
atualmente responde `code=200` genérico. O conjunto ausente é:

- Sala/conta/fila: `activityConsume`, `applyGameId`, `changeServer`,
  `gameByCreatorIds`, `gameHostStatus`, `gameListByIds`,
  `gameResult`, `getActivityInfo`, `getQueueRank`, `getQueueRank_v2`,
  `kickPlayer`, `loadGamePlayerBatch`, `lockGame`, `playerCancelQueue`,
  `playerCancelQueue_v2`, `playerList`, `playerQueue`, `playerQueue_v2`,
  `reportBadHost`, `returnToken`, `search` e `searchGameFromAllNet`.
- Loja: `market4DSkinList`, `marketItemList`, `packet4DSkinList`,
  `packetItemList`, `packageInsideGameList`.
- Minigames: `miniGamePrivilege`, `lobby.miniGameHandler.gameSkills`.
- Voz: `voiceReceive`.

A enumeração é estática: não prova que cada rota é exercitada no fluxo de
criação/entrada, nem revela por si só formato do payload ou resposta esperada.
O `default` de sucesso mascara essa cobertura incompleta e precisa ser
substituído por handlers compatíveis à medida que os contratos forem
confirmados. `gameDestoryed` é uma exceção recém-implementada: resolve o
`gameId` legado, revalida uma sessão Pomelo vigente associada à conexão (ou
credencial válida na chamada) e apaga somente se o autenticado for o criador,
com a condição de dono incluída na operação de exclusão. Testes live cobrem
chamada sem sessão, sessão expirada, não-dono e criador; as outras rotas seguem
pendentes até contrato e autorização estarem estabelecidos.

No servidor ativo, um cliente TCP de smoke (não o APK) chamou
`gate.gateHandler.queryEntry` e recebeu code 200, marcador ASCII `0`, host
`192.0.2.10`, porta 3010; `lobby.lobbyHandler.gameList` recebeu code 200 e
cinco salas. Na mesma verificação, não havia listener UDP no host em 19132 e o
Compose publicava apenas 3000/tcp e 3010/tcp. O backend anuncia esse endereço
como endpoint de sala, mas não foi encontrado/validado um servidor ou relay
RakNet/Minecraft; multiplayer jogável continua não demonstrado.

Uma chamada TCP read-only a `lobby.lobbyHandler.playerList` com `gameId=8387`
retornou somente `{code:200,desc:"success"}`. O modelo smali
`GamePlayersInfoRsp` declara `players`; o retorno não contém esse campo. Isso
reproduz ao vivo o problema do fallback, não um erro de framing ou de rede.

Os wrappers Java desserializados em `serverapi/a.smali` também revelam contratos
úteis para uma correção futura (observação estática, sem execução):

- `gameCreatedV2` recebe `GameConfigParams` e declara `CreateRoomRsp`. Os campos
  incluem `name`, `gameMap`, `gameMode`/`newGameMode`, `gameVer`, `maxPlayers`,
  `password`, `scope`, `locked`, `authToken`, `udpIp` e `udpPort`.
- `joinGameV2` envia `gameId`, `gameVer`, `authToken`; `JoinRoomRsp` tem os
  booleanos `available`, `online`, `match`, `deny` e `full`.
- `returnToken` envia `userId` e espera `GetTokenRsp.authToken`; o cliente salva
  esse valor como `key_auth_token`, depois o copia para `GameConfigParams` em
  `gameCreatedV2`. Hoje a rota não existe no servidor. O token deve ser emitido
  somente após validar a sessão e a correspondência do UID, não apenas a partir
  do identificador público.
- `gameDestoryed` envia `gameId`; `gameHostStatus` envia `gameid` e `errcnt`.
  `playerList` envia `gameId` e retorna `GamePlayersInfoRsp.players`.
- `kickPlayer` envia `gameId`, `playerId`, `deny`; `lockGame` envia `gameId`,
  `lock`, `playerIds`; `updatePlayerNum` envia `gameId`, `playerNum`.

Uma inspeção adicional do fluxo de entrada esclareceu como fazer essa validação
sem alterar o protocolo do APK: o token retornado pelo login é armazenado como
`key_pomelo_token`; `connector.entry` envia `token`, `ver`, `accessToken` e a
`key` recebida do gate. O servidor já procura `token` como sessão ou MCBoxKey
durante essa entrada. Assim, `returnToken` pode exigir o usuário autenticado na
conexão e conferir se o `userId` legado corresponde à mesma conta. Ainda não
está confirmado se o `authToken` da sala deve ser o próprio token de sessão ou
uma credencial separada; o cliente só valida que a resposta não está vazia e
depois repassa o valor em `gameCreatedV2`/`joinGameV2`. Por isso, a semântica do
token de sala continua pendente, assim como a aprovação do contrato seguro antes
de implementar a rota.

Há também uma diferença de validade: o middleware HTTP rejeita sessões com
`expires_at` vencido, mas `AuthService.getUserBySessionToken` e
`getUserByMcboxKey` usados pelo fallback genérico do Pomelo consultam apenas o
valor do token. `gameDestoryed` agora usa uma resolução separada que confere a
validade e reconsulta a sessão antes de excluir. A mesma proteção ainda precisa
ser aplicada às demais operações sensíveis, como `returnToken`, criação e
entrada de sala.

Hoje `findUserForSocket` também cai para `socket.pomeloUid`/`payload.uid` e, se
não encontrar usuário, cria uma conta. Portanto `socket.pomeloUser` sozinho não
prova autenticação. `gameDestoryed` exige estado de sessão validada; outras
rotas com efeitos de sala ainda precisam rejeitar esse fallback por UID público.

Esses campos reduzem a ambiguidade de payload para as operações de sala, mas
não substituem a captura de uma chamada real nem definem políticas de ownership,
autorização e efeitos colaterais. As novas rotas não foram implementadas com
base apenas nos nomes.

## Cobertura atual de rotas Pomelo — 16/10/2026

Esta seção supersede o snapshot de 15/10 acima, que descrevia um estado
anterior do código. A extração da tabela de rotas em
`serverapi/a/c.smali` encontrou 51 nomes; 36 têm `case` explícito em
`server/src/pomeloServer.ts`. Os outros 15 recebem o erro explícito
`501 route_not_implemented`, não um sucesso genérico.

Rotas ainda sem handler: `activityConsume`, `applyGameId`, `gameListByIds`,
`gameResult`, `getActivityInfo`, `getQueueRank`,
`getQueueRank_v2`, `loadGamePlayerBatch`, `packet4DSkinList`,
`packetItemList`, `playerCancelQueue`,
`playerCancelQueue_v2`, `playerQueue`, `playerQueue_v2` e `voiceReceive` (o
restante da lista está sob `lobby.lobbyHandler`). Em especial, fila/matchmaking, resultados de partidas,
compras/pagamentos e voz continuam fora da compatibilidade implementada.

`lobby.lobbyHandler.changeServer` agora responde com `gateIp`, `gatePort`,
`host` e `port` de configuração; `host`/`port` anunciam a conexão TCP Pomelo
aceita pelo processo. No Smali, `gateIp`/`gatePort` também seguem para
`com.netease.pomelo.Client.connect`; ambos os pares são endpoints Pomelo TCP
nesta APK, não o socket de jogo RakNet/UDP. A variante simples recebe apenas
os endereços.
Se a chamada inclui credencial, o servidor revalida a sessão, exige que
`userId` corresponda à conta e devolve o UID legado e a própria credencial
validada; UID público sozinho nunca autentica nem é refletido na resposta.
Testes de integração cobrem descoberta anônima, identidade válida, credencial
inválida/cruzada e renovação pela sessão do socket. Isso preenche a descoberta
de endpoint de controle do cliente, mas não implementa nem prova tráfego de jogo
RakNet/UDP ou conexão/troca de estado do Minecraft.
Após publicar a imagem, um smoke TCP no serviço ativo retornou code 200 com os
dois pares em `192.0.2.10:3010`; a sessão sintética foi removida e `/health`
permaneceu em 200. Nenhum aparelho Android foi usado nesta validação.

Neste ciclo foram implementadas as consultas read-only
`relation.relationHandler.getUserVipInfo` e
`relation.relationHandler.getUserAllVipInfo`. A APK envia o ID da conta atual;
o servidor exige sessão vigente e correspondência do ID legado, e responde com
os campos dos DTOs `GetUserVipInfo.DataBean` e `BaseOVipLeftResp.DataBean`.
Teste de integração local cobre VIP ativo/expirado, formatos escalar/lista,
ID malformado/cruzado e chamada sem sessão: 5/5 verificações passaram. A mesma
suíte passou contra o serviço publicado na porta 3010. O servidor respondeu
saúde HTTP 200 e o banco permaneceu saudável. Isso não valida execução no APK.

A rota read-only `lobby.lobbyHandler.marketItemList` também está ligada ao
catálogo estático já usado pela API HTTP. A análise estática de
`serverapi/a.smali` mostra que a APK envia `userId` e `scope` e desserializa
`ShopItemRsp`; o DTO declara a lista JSON `marketItemList` e itens com IDs,
preços, escopo e dados de produto. O handler devolve
`{code:200, desc:"success", marketItemList:[...]}`. `userId` e `scope` não
alteram o catálogo atual, pois não há regra de personalização nem catálogo por
escopo persistidos neste servidor; compras e pagamentos não são habilitados
por essa rota. Um teste TCP de integração valida a resposta completa contra o
DTO e os dois itens estáticos. É validação de protocolo no servidor, não execução
da tela no APK.

`lobby.lobbyHandler.market4DSkinList` envia `userId` e espera
`ShopFourDSkinListRsp.data`; a tela do floatwindow limpa a coleção e percorre
essa lista, inclusive quando vazia. Como não há skins 4D cadastradas nem
arquivos de produto neste projeto, a rota responde `data: []` em vez de
inventar itens, preços ou URLs. Isso fecha o envelope do endpoint, mas não
reativa a loja de skins nem habilita compras. Os dois contratos de catálogo
foram verificados por teste TCP no servidor.

`packageInsideGameList` envia `userId` e `scope`, espera
`BattleGamePackageRsp.data` e também limpa/itera a lista sem exigir elementos.
O banco tem pacotes genéricos de moedas, mas não ofertas de itens específicas
de batalha; por isso o handler devolve `data: []` até existir catálogo desse
tipo. Não infere produtos a partir de pacotes de moedas. O teste TCP cobre
esse envelope vazio; o catálogo de batalha continua ausente.

`miniGamePrivilege` é consultada durante a inicialização da tela principal. O
callback só conclui essa etapa quando `code == 200` e percorre `data` sem
exigir itens. Como o servidor não tem catálogo de privilégios nem fonte de
entitlements, responde `data: []`: o app pode continuar sem que o backend
conceda benefício ou invente preço/compra. Teste TCP valida o envelope; a
funcionalidade de privilégios continua indisponível.

`lobby.miniGameHandler.gameSkills` também foi ligada ao DTO
`TinyGameSkillsRsp.data`. O APK envia `gameMode` e só mescla scores remotos
quando a lista contém entradas; este servidor não persiste scores desses
minigames, então devolve `data: []`. O envelope está coberto por TCP, mas não
foram criadas nem restauradas habilidades/pontuações.

Os contratos de sala documentados no snapshot anterior também foram avançados
desde então: `returnToken` emite token de sala limitado à sessão, e criação e
entrada validam esse token. `leaveGame` agora exige sessão ativa no socket e
remove somente a associação do usuário autenticado; teste live confirma que
entrada pública por UID não consegue retirar outro participante. Destruição,
entrada/saída e outras mutações também têm testes live de identidade/ownership.
`lockGame` agora persiste lock 0/1 e a
lista CSV de IDs legados dos membros atuais (intersectada com membros reais);
somente o criador autenticado altera o estado. O `joinGameV2` recusa novos
usuários fora dessa lista enquanto a sala estiver bloqueada, sem expulsar
membros já registrados; desbloquear limpa a lista. O teste Pomelo live cobre
criação já bloqueada, chamadas sem sessão/não-dono, payload inválido, membro
permitido, estranho recusado e desbloqueio: 9/9 verificações passaram tanto
no servidor de teste quanto contra o serviço publicado na porta 3010. Isso
resolve IDs legados em todas as salas ativas, sem o limite antigo das 100 mais
recentes; quando a projeção numérica lossy colide, a operação falha fechada em
vez de alterar uma sala arbitrária. `lockGame.gameId` também exige o tipo
inteiro JSON que o Smali envia. Salas recém-criadas agora recebem um alias
numérico persistente e único, reservado pelo Postgres na faixa de
1.000.000.000 a 2.147.483.647, acima do intervalo da projeção antiga. Esses
limites e a sequência sem ciclo são definidos pela migração SQL; criação
concorrente e resolução do alias são cobertas por testes. Registros anteriores
ficam sem alias e continuam usando a projeção legada somente quando não há
colisão; em caso ambíguo, a mutação falha fechada, inclusive se uma chave numérica exata
estiver entre os candidatos. A migração não reescreve IDs existentes. Isso não
resolve o plano de dados do Minecraft.
Continua sem demonstração um
listener/relay RakNet UDP em 19132 e um teste ponta a ponta com dois clientes;
portanto multiplayer Minecraft jogável segue não comprovado.

Os 16 nomes restantes são apenas a enumeração da tabela do APK, não um contrato
para implementá-los: a maioria ainda exige rastrear payload, DTO, autorização
e efeitos no Smali antes de receber um handler.

Dois bloqueios ativos já têm parte do contrato rastreada. As telas
`BattleRuleActivity` e `SurvivorGameActivity` chamam `playerQueue_v2` com
`uid`, `gameType`, `clientId`, `area`, `gameVer` e `vipLevel`; o ACK é apenas
`BaseRsp`, enquanto o resultado de alocação chega no push
`onPlayerQueueUpdated` (`PlayerQueueInfo`: `ip`, `port`, `headcount`,
`playerNum`, `available`, `finish`). Não há fila persistente, alocador nem
fleet de servidores de jogo no serviço atual; responder sucesso sem conseguir
entregar um endpoint de jogo seria enganoso.

`gameResult` recebe `data` como string opaca e responde `GameRankRsp` com uma
lista de `GameRank` (`avatarUrl`, `boxId`, `matches`, `nickName`, `rank`,
`win`). O Smali não estabelece com segurança a semântica/regras de cálculo desse
payload; ele não deve ser convertido em recompensa nem estatística até o
formato real ser confirmado.

## Separação do plano de dados Minecraft — análise estática

O REA inventariou o APK fornecido `MCPE_0.15.10_txt1.15.apk` (SHA-256
`178afc3572babc1312d49f57c44a006664914dbefe106f5c563339eceb4043d7`). A
extração de strings da biblioteca nativa `lib/armeabi-v7a/libminecraftpe.so`
encontrou símbolos C++ de `RakNet`, `RakPeer`,
`MinecraftClient::joinMultiplayer`, `Minecraft::hostMultiplayer` e
`ServerNetworkHandler::allowIncomingConnections`. Isso confirma suporte do
cliente Minecraft a conexões de jogo via RakNet e a hospedagem local; não
confirma que o app Master chama esses caminhos corretamente nem que exista um
relay/NAT traversal compatível.

Em contraste, `app/lib/armeabi-v7a/libmcnetwork.so` exporta a API
`com.netease.pomelo.Client` e mensagens de conexão TCP do Pomelo. A presença de
funções UDP de libuv nessa biblioteca não prova transporte de jogo RakNet: o
binário do Master analisado é o cliente do control plane. O Compose continua
sem listener UDP publicado em 19132, enquanto o backend anuncia esse endpoint
como sala. Portanto, framing Pomelo correto e criação de registro de sala não
bastam: ainda falta identificar e validar como o endereço/porta do host
Minecraft se torna alcançável pelo outro jogador.

Estas observações são estáticas e referem-se ao APK Minecraft fornecido e ao
APK Master decompilado local; não são captura de tráfego nem teste ponta a ponta.

### Bridge nativo UDP — evidência estática adicional

No `libmccore.so` ARMv7 do APK Master, `McGameAgent.call` transforma o array de
strings recebido do Java em vetores C++ e o passa a um dispatcher interno. O
export JNI, por si só, não descreve o transporte de mundo; o mesmo ELF importa
`socket`, `bind`, `sendto` e `recvfrom` e contém uma camada UDP separada.

Os caminhos nativos de host (`sub_19663C`) e jogador (`sub_2250B8`) chamam
`sub_764B8` com o IP/porta configurados pela sala. Essa rotina cria um socket
UDP, envia ao endpoint um datagrama de 5 bytes (`tipo 1` + um inteiro de estado
de 32 bits) e instala o socket para recepção assíncrona. Isso confirma um
handshake UDP comum aos dois papéis, mas não define o significado do estado nem
prova que o endpoint retransmita pacotes Minecraft.

Há também sockets de descoberta local: o nativo de host liga em
`0.0.0.0:43211` e emite broadcast para `255.255.255.255:43211`; outro caminho
liga loopback em uma porta escolhida na faixa `19133–20133`. Os tipos de
mensagem e envelopes internos estão parcialmente mapeados nos pseudocódigos
locais, mas sem captura/runtime não há
contrato completo para pareamento, hole-punch ou relay. Não é seguro substituir
isso por um encaminhador UDP genérico. O teste de gameplay com dois clientes
continua pendente.

Uma inspeção adicional dos pseudocódigos já produzidos no IDA separa melhor
esses caminhos: `sub_2415C4` configura `SO_BROADCAST` e envia repetidamente um
datagrama de 5 bytes para `255.255.255.255:43211` (byte de tipo `0` mais um
valor de 32 bits). Isso é descoberta na LAN, não um relay de Internet. No
bridge de endpoint, `sub_241A20` despacha tipos `2`, `5`, `7`, `8`, `9` e `10`,
e os handlers consultados leem IDs/endpoints e em alguns casos reenviam
mensagens; porém, ainda não foi determinado o significado completo dos campos,
como os pares são associados, nem se há retransmissão de pacotes RakNet. Essa
classificação é inferência de análise estática ARMv7, não captura de rede nem
execução do APK. Portanto não justifica publicar um socket UDP genérico como
substituto do serviço original.

O `GameConfigParams` do APK inicializa `udpIp` como string vazia e `udpPort`
como `0`; não há escrita do endereço do anfitrião antes do envio de
`gameCreatedV2`. Após a resposta, `core/f$4` grava o endpoint recebido via
`setUdpHostPort`, e o caminho do convidado inicia o jogo com o `udpIp/udpPort`
da sala. Logo, a APK espera que o control plane forneça um endpoint de jogo;
não basta trocar a resposta para o IP do cliente. Hoje o servidor responde
`GAME_SERVER_HOST:19132`, mas o Compose não publica UDP/19132 e nenhum processo
escuta essa porta. Recriar esse encaminhamento exige identificar um relay
RakNet/protocolo de túnel compatível; um socket UDP genérico ou um endereço
fictício não demonstra nem entrega gameplay.

No Smali do Master, o callback de `CreateRoomRsp` lê `gameId`, `udpIp` e
`udpPort` e atualiza o estado local da sala. No caminho de criação, `core/f`
envia o comando nativo `game / startAsHost`; o callback `core/f$4` passa o
`udpIp/udpPort` retornado para `game / setUdpHostPort`. No caminho de entrada,
`core/k` lê `GameInfo.udpIp/udpPort` e passa o endpoint a
`core/jni/y.a(int, boolean, String, int, int)`, que forma `game / startAsPlayer`.
Os comandos são enviados pelo `McGameAgent` ao bridge nativo. Isso confirma que
o endereço retornado pela API participa dos dois caminhos de jogo. Não revela
se o mecanismo por trás de `setUdpHostPort` é relay, mapeamento de porta ou
outra integração nativa; também não prova que o bridge funcione no APK atual
nem que o destino anunciado esteja escutando ou seja alcançável. Essa parte
depende de análise do bridge e teste runtime com dois clientes e tráfego UDP.
