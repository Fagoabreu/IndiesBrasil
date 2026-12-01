use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use reqwest::{Client, StatusCode, Url};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::Mutex,
    time::timeout,
};

const API_PATH: &str = "/api/v1/desktop/session";
const REFRESH_PATH: &str = "/api/v1/desktop/refresh";
/// Biblioteca do aplicativo: jogos seguidos e cursos inscritos.
const LIBRARY_PATH: &str = "/api/v1/desktop/library";
const PRODUCTION_ORIGIN: &str = "https://jogos.social.br";
const LOCAL_ORIGIN: &str = "http://127.0.0.1:3000";
const NETWORK_ERROR: &str = "Não foi possível conectar à conta. Tente novamente.";
const CALLBACK_LIMIT: Duration = Duration::from_secs(300);

/// Cofre do sistema operacional (Credential Manager no Windows).
///
/// O par fica numa entrada **só**, com o JSON inteiro: gravar token de acesso e
/// de renovação em duas entradas deixaria a janela em que uma foi escrita e a
/// outra não — e um refresh descasado do access é sessão que não renova nem
/// encerra.
const KEYRING_SERVICE: &str = "br.social.jogos.desktop";
const KEYRING_ENTRY: &str = "session";

/// Rótulo de reserva, quando o sistema não diz como a máquina se chama.
///
/// O servidor recusa nome acima de 60 caracteres e plataforma acima de 40, e
/// recusar significa **não entrar** — por isso o teste `device_label_fits...`
/// abaixo existe: se isto crescer, o login quebra com 400.
const DEVICE_NAME: &str = "Jogos Social Desktop";

/// Limite do servidor para `device.name` (ver `parseDevice` em
/// `apps/web/pages/api/v1/desktop/session.js`).
const DEVICE_NAME_MAX_LEN: usize = 60;

/// Nome do dispositivo que vai para `desktop_devices`.
///
/// O nome da máquina entra porque a lista de dispositivos existe para responder
/// "onde esta conta está logada": duas máquinas do mesmo usuário com o mesmo
/// rótulo fixo seriam indistinguíveis, e o login novo de uma delas revogaria a
/// sessão da outra (o servidor reaproveita o dispositivo pelo nome).
///
/// `COMPUTERNAME` no Windows, `HOSTNAME` no Linux e no macOS — variáveis de
/// ambiente em vez de uma dependência nova só para perguntar o nome do
/// computador. O corte é por **caracteres**, não bytes: nome com acento existe, e
/// cortar no meio de um `ç` produziria texto inválido.
fn device_name() -> String {
    let hostname = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());

    match hostname {
        Some(name) => clamp_device_name(&name),
        None => DEVICE_NAME.to_string(),
    }
}

/// Corta o nome no limite do servidor, contando caracteres.
fn clamp_device_name(name: &str) -> String {
    name.trim().chars().take(DEVICE_NAME_MAX_LEN).collect()
}

/// O que o aplicativo precisa para continuar logado entre execuções.
///
/// O token de acesso vive 1 hora e o de renovação acompanha a sessão de 8 horas.
/// Guardar os dois é o que permite abrir o aplicativo no dia seguinte e continuar
/// dentro da conta sem passar pelo navegador de novo.
#[derive(Clone, Deserialize, Serialize)]
struct Credentials {
    access_token: String,
    refresh_token: String,
}

#[derive(Default)]
pub struct DesktopSession {
    credentials: Mutex<Option<Credentials>>,
    /// Marca de "há um login em andamento".
    ///
    /// Antes esse controle era feito guardando o próprio `Mutex` do token durante
    /// os até 5 minutos do fluxo do navegador. O efeito era pior do que o
    /// problema: `desktop_account` e `desktop_logout` ficavam bloqueados esperando
    /// o mesmo `Mutex`, então a janela parecia travada justamente enquanto a
    /// pessoa navegava para autorizar. Agora as credenciais só são trancadas nos
    /// instantes em que são lidas ou escritas, e quem serializa os logins é esta
    /// flag.
    login_in_flight: AtomicBool,
}

/// Liberta a flag de login mesmo quando o fluxo retorna cedo ou entra em pânico.
///
/// Sem o `Drop`, um `return` antes do fim (erro de rede, janela fechada, pânico)
/// deixaria `login_in_flight` em `true` para sempre — e o botão "entrar" do
/// aplicativo ficaria morto até reiniciar o programa.
struct LoginInFlight<'a>(&'a AtomicBool);

impl Drop for LoginInFlight<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[derive(Deserialize, Serialize)]
pub struct Account {
    id: String,
    username: String,
}

#[derive(Deserialize)]
struct SessionResponse {
    access_token: String,
    refresh_token: String,
}

#[derive(Deserialize)]
struct RefreshResponse {
    access_token: String,
    refresh_token: String,
}

/// O que o servidor respondeu sobre o token apresentado.
///
/// Separar "venceu" de "não vale" é o que permite renovar sem renovar à toa: um
/// token de acesso de 1 hora que venceu se renova, enquanto conta bloqueada ou
/// sem permissão (`403`) não volta a valer com token novo nenhum.
enum AccountState {
    Active(Account),
    Expired,
    Forbidden,
}

/// Endereço da aplicação web que o aplicativo usa para login e catálogo.
///
/// O binário de release fica **preso** à produção: `JOGOS_SOCIAL_DESKTOP_LOCAL=1`
/// só tem efeito em build de desenvolvimento (`cfg!(debug_assertions)`). Essa
/// amarração é intencional — uma variável de ambiente pode ser definida por
/// atalho, script de instalação ou processo pai, e sem ela qualquer coisa no
/// sistema poderia desviar o token de acesso e o catálogo para outro servidor.
///
/// A consequência prática é que o login NÃO se testa com o binário de
/// `npm run desktop:build`: ele abre `https://jogos.social.br/desktop/autorizar`
/// e, se essa rota ainda não estiver publicada, o navegador mostra 404. O teste
/// manual de autorização é em `npm run desktop:dev:local`, que liga a variável
/// só no processo do Tauri (`scripts/desktop-dev-local.js`).
pub fn origin() -> &'static str {
    resolve_origin(
        cfg!(debug_assertions),
        std::env::var("JOGOS_SOCIAL_DESKTOP_LOCAL").as_deref() == Ok("1"),
    )
}

/// Separa a decisão de ambiente do `std::env` para que ela possa ser testada.
fn resolve_origin(debug: bool, local: bool) -> &'static str {
    if debug && local {
        LOCAL_ORIGIN
    } else {
        PRODUCTION_ORIGIN
    }
}

fn random_token() -> Result<String, String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(|_| "Não foi possível iniciar a autorização.")?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

fn callback_code(request: &str, expected_state: &str, host: &str) -> Option<String> {
    let mut headers = request.split("\r\n");
    let mut line = headers.next()?.split_ascii_whitespace();
    if line.next()? != "GET" {
        return None;
    }
    let target = line.next()?;
    if !target.starts_with("/callback?")
        || !matches!(line.next(), Some("HTTP/1.1" | "HTTP/1.0"))
        || line.next().is_some()
    {
        return None;
    }
    let mut hosts = headers
        .take_while(|line| !line.is_empty())
        .filter_map(|line| line.split_once(':'))
        .filter(|(name, _)| name.eq_ignore_ascii_case("host"));
    if hosts.next()?.1.trim() != host || hosts.next().is_some() {
        return None;
    }

    let url = Url::parse(&format!("http://{host}{target}")).ok()?;
    let mut code = None;
    let mut state = None;
    for (name, value) in url.query_pairs() {
        match name.as_ref() {
            "state" if state.is_none() => state = Some(value),
            "code" if code.is_none() => code = Some(value),
            _ => return None,
        }
    }
    if state.as_deref() != Some(expected_state) {
        return None;
    }
    let code = code?;
    if code.len() == 43
        && code
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte))
    {
        return Some(code.into_owned());
    }
    None
}

async fn read_callback(socket: &mut TcpStream, state: &str, host: &str) -> Option<String> {
    let mut request = [0; 4096];
    let mut offset = 0;
    while offset < request.len() {
        let received = socket.read(&mut request[offset..]).await.ok()?;
        if received == 0 {
            break;
        }
        offset += received;
        if request[..offset].windows(4).any(|part| part == b"\r\n\r\n") {
            return callback_code(std::str::from_utf8(&request[..offset]).ok()?, state, host);
        }
    }
    None
}

async fn receive_code(listener: TcpListener, state: &str, host: &str) -> Result<String, String> {
    timeout(CALLBACK_LIMIT, async {
        loop {
            let (mut socket, _) = listener.accept().await.map_err(|_| "Não foi possível receber a autorização.")?;
            let code = timeout(Duration::from_secs(2), read_callback(&mut socket, state, host))
                .await
                .ok()
                .flatten();
            let (status, message) = if code.is_some() {
                ("200 OK", "Autorização recebida. Volte ao Jogos Social Desktop.")
            } else {
                ("400 Bad Request", "Solicitação de autorização inválida.")
            };
            let reply = format!(
                "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{message}",
                message.len()
            );
            let _ = timeout(Duration::from_secs(2), socket.write_all(reply.as_bytes())).await;
            if let Some(code) = code {
                return Ok(code);
            }
        }
    })
    .await
    .map_err(|_| "O tempo para autorizar no navegador terminou. Tente novamente.".to_string())?
}

/// Texto para uma resposta que não é a esperada.
///
/// `429` tem frase própria porque nenhuma das mensagens genéricas serve: não é
/// falha de rede nem sessão encerrada, é o servidor pedindo uma pausa. Dizer
/// "sua sessão terminou" manda a pessoa entrar de novo na hora — e cada tentativa
/// conta no mesmo limite, então a mensagem errada prolonga o bloqueio.
fn unexpected_status(status: StatusCode, fallback: &str) -> String {
    if status == StatusCode::TOO_MANY_REQUESTS {
        "Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente novamente.".to_string()
    } else {
        fallback.to_string()
    }
}

async fn fetch_account(client: &Client, token: &str) -> Result<AccountState, String> {
    let res = client
        .get(format!("{}{API_PATH}", origin()))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| NETWORK_ERROR)?;
    match res.status() {
        StatusCode::UNAUTHORIZED => Ok(AccountState::Expired),
        StatusCode::FORBIDDEN => Ok(AccountState::Forbidden),
        status if !status.is_success() => Err(unexpected_status(status, NETWORK_ERROR)),
        _ => {
            let account = res.json().await.map_err(|_| NETWORK_ERROR)?;
            Ok(AccountState::Active(account))
        }
    }
}

/// Troca o token de renovação guardado por um par novo.
///
/// `Ok(None)` é fim de sessão segundo o servidor (`401`): token já usado,
/// vencido, ou sessão encerrada por logout/troca de senha. Isso não é erro de
/// rede e não deve virar mensagem de falha — o aplicativo só precisa pedir login
/// de novo.
async fn renew(client: &Client, refresh_token: &str) -> Result<Option<Credentials>, String> {
    let res = client
        .post(format!("{}{REFRESH_PATH}", origin()))
        .json(&serde_json::json!({ "refresh_token": refresh_token }))
        .send()
        .await
        .map_err(|_| NETWORK_ERROR)?;
    let status = res.status();
    if status == StatusCode::UNAUTHORIZED {
        return Ok(None);
    }
    if !status.is_success() {
        return Err(unexpected_status(status, NETWORK_ERROR));
    }
    let body: RefreshResponse = res.json().await.map_err(|_| NETWORK_ERROR)?;
    Ok(Some(Credentials {
        access_token: body.access_token,
        refresh_token: body.refresh_token,
    }))
}

/// Entrada do cofre do sistema operacional.
fn keyring_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_ENTRY)
        .map_err(|_| "Cofre do sistema indisponível.".to_string())
}

/// Lê o par guardado no sistema, se houver.
///
/// Qualquer falha do cofre vira `None`: plataforma sem cofre (Linux sem keyutils
/// ou secret-service), política corporativa, entrada corrompida. O aplicativo
/// funciona sem lembrar a sessão — é melhor do que não abrir.
fn read_keychain() -> Option<Credentials> {
    keyring_entry()
        .ok()?
        .get_password()
        .ok()
        .and_then(|payload| serde_json::from_str(&payload).ok())
}

/// Grava (ou apaga) o par no cofre. Melhor esforço, de propósito.
///
/// No Windows isto é o Credential Manager. Falhar aqui não pode derrubar um
/// login que o servidor já aceitou: a sessão continua válida em memória, só não
/// sobrevive a fechar o aplicativo.
fn write_keychain(credentials: Option<&Credentials>) {
    let Ok(entry) = keyring_entry() else { return };
    match credentials {
        Some(credentials) => {
            if let Ok(payload) = serde_json::to_string(credentials) {
                let _ = entry.set_password(&payload);
            }
        }
        // `NoEntry` também cai nesta linha: apagar o que não existe é o mesmo
        // estado final, e não há o que relatar.
        None => {
            let _ = entry.delete_credential();
        }
    }
}

/// Lê o cofre fora do runtime async: o Credential Manager é bloqueante e
/// seguraria uma thread do runtime durante uma chamada do sistema.
async fn read_keychain_async() -> Option<Credentials> {
    tauri::async_runtime::spawn_blocking(read_keychain)
        .await
        .ok()
        .flatten()
}

/// Persiste em segundo plano.
///
/// Não espera o cofre responder: fechar o aplicativo logo depois de entrar não
/// pode ficar preso atrás do Credential Manager, e o `JoinHandle` descartado não
/// cancela a tarefa de bloqueio.
fn persist(credentials: Option<Credentials>) {
    let _ = tauri::async_runtime::spawn_blocking(move || write_keychain(credentials.as_ref()));
}

/// Credenciais atuais: memória primeiro, cofre depois.
///
/// O cofre só é consultado quando a memória está vazia — ou seja, na primeira
/// chamada depois de abrir o aplicativo. É o que faz a sessão de 8 horas
/// atravessar o fechamento da janela sem passar pelo navegador de novo.
async fn load_credentials(session: &DesktopSession) -> Option<Credentials> {
    if let Some(cached) = session.credentials.lock().await.clone() {
        return Some(cached);
    }
    let restored = read_keychain_async().await?;
    let mut slot = session.credentials.lock().await;
    if slot.is_none() {
        *slot = Some(restored);
    }
    slot.clone()
}

/// Troca o par **se** ainda for o que acabamos de usar.
///
/// A comparação existe porque a rede demora: se a pessoa saiu e entrou de novo
/// durante a renovação, gravar o par renovado da sessão antiga por cima da nova
/// deixaria o aplicativo com credenciais que o servidor já revogou.
async fn replace_credentials(
    session: &DesktopSession,
    expected: &Credentials,
    renewed: Credentials,
) {
    let mut slot = session.credentials.lock().await;
    if slot
        .as_ref()
        .is_some_and(|current| current.access_token == expected.access_token)
    {
        *slot = Some(renewed.clone());
        persist(Some(renewed));
    }
}

/// Esquece a sessão local, em memória e no cofre.
async fn forget_credentials(session: &DesktopSession, expected: &Credentials) {
    let mut slot = session.credentials.lock().await;
    if slot
        .as_ref()
        .is_some_and(|current| current.access_token == expected.access_token)
    {
        *slot = None;
        persist(None);
    }
}

/// Devolve a conta da sessão atual, renovando o token de acesso se ele venceu.
///
/// É o caminho de toda abertura do aplicativo: o token de acesso guardado tem
/// 1 hora, então na maioria das vezes ele já venceu e o par é trocado aqui, sem
/// que a pessoa perceba. Só quando o servidor recusa a renovação (8 horas
/// cumpridas, logout em outro lugar, troca de senha) é que a sessão local é
/// descartada e a tela volta a pedir login.
async fn confirm_account(
    client: &Client,
    session: &DesktopSession,
) -> Result<Option<Account>, String> {
    let Some(current) = load_credentials(session).await else {
        return Ok(None);
    };

    match fetch_account(client, &current.access_token).await? {
        AccountState::Active(account) => Ok(Some(account)),
        // Bloqueio, suspensão ou perda de `read:session`: token novo não resolve,
        // e manter o par no disco só faria o aplicativo tentar a cada abertura.
        AccountState::Forbidden => {
            forget_credentials(session, &current).await;
            Ok(None)
        }
        AccountState::Expired => {
            let Some(renewed) = renew(client, &current.refresh_token).await? else {
                forget_credentials(session, &current).await;
                return Ok(None);
            };
            // Antes da próxima chamada, pelo mesmo motivo de `authorized_get`: o
            // refresh antigo já foi gasto no servidor.
            replace_credentials(session, &current, renewed.clone()).await;
            match fetch_account(client, &renewed.access_token).await? {
                AccountState::Active(account) => Ok(Some(account)),
                // Renovou e a conta mesmo assim não entra (bloqueada entre uma
                // coisa e outra): o par novo também não serve para nada.
                _ => {
                    forget_credentials(session, &renewed).await;
                    Ok(None)
                }
            }
        }
    }
}

/// Encerra a sessão no servidor, tolerando token de acesso vencido.
///
/// O token de acesso vive 1 hora e a sessão 8: sair depois de uma hora parado é
/// o caso normal, e um `DELETE` com token vencido levaria `401`. Nesse caso o
/// token de renovação ainda vale, então vale trocar antes de encerrar — sem
/// isso, "Sair" deixaria a sessão viva no servidor até o prazo.
///
/// Falha de rede não impede o logout local: o par sai do cofre de qualquer
/// forma, e o que sobrar no servidor expira sozinho. Devolver erro faria a tela
/// dizer "não consegui sair" depois de a pessoa já ter saído deste computador.
async fn logout_on_server(client: &Client, credentials: &Credentials) {
    match revoke(client, &credentials.access_token).await {
        Ok(StatusCode::UNAUTHORIZED) => {
            if let Ok(Some(renewed)) = renew(client, &credentials.refresh_token).await {
                let _ = revoke(client, &renewed.access_token).await;
            }
        }
        _ => {}
    }
}

#[tauri::command]
pub async fn desktop_login(
    app: AppHandle,
    client: State<'_, Client>,
    session: State<'_, DesktopSession>,
) -> Result<Account, String> {
    if session.login_in_flight.swap(true, Ordering::SeqCst) {
        return Err("Já há uma operação de conta em andamento.".into());
    }
    let _in_flight = LoginInFlight(&session.login_in_flight);
    // Já existe sessão guardada? Então "Entrar" confirma o que está no cofre em
    // vez de recusar. Recusar deixava a janela num beco: a abertura pode não ter
    // conseguido falar com o servidor (e o botão volta a "Entrar"), aí o clique
    // esbarrava em "Saia da conta atual antes de iniciar outro login" — sem saída
    // a não ser fechar o aplicativo. Se o servidor disser que a sessão acabou, o
    // par sai do cofre e o fluxo segue para o navegador, que é o que a pessoa
    // pediu.
    if load_credentials(&session).await.is_some() {
        match confirm_account(&client, &session).await {
            // Devolver a conta em vez de abrir o navegador: quem já está dentro
            // não precisa autorizar de novo.
            Ok(Some(account)) => return Ok(account),
            Ok(None) => {}
            Err(error) => return Err(error),
        }
    }
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|_| "Não foi possível receber o retorno do navegador.")?;
    let host = listener
        .local_addr()
        .map_err(|_| NETWORK_ERROR)?
        .to_string();
    let redirect_uri = format!("http://{host}/callback");
    let verifier = random_token()?;
    let state = random_token()?;
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut authorize =
        Url::parse(&format!("{}/desktop/autorizar", origin())).map_err(|_| NETWORK_ERROR)?;
    authorize
        .query_pairs_mut()
        .append_pair("code_challenge", &challenge)
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("state", &state);
    app.opener()
        .open_url(authorize.to_string(), None::<&str>)
        .map_err(|_| "Não foi possível abrir o navegador.")?;

    let code = receive_code(listener, &state, &host).await?;
    let res = client
        .post(format!("{}{API_PATH}", origin()))
        .json(&serde_json::json!({
            "code": code,
            "code_verifier": verifier,
            "redirect_uri": redirect_uri,
            // O servidor grava isto em `desktop_devices`: é o que responde
            // "onde esta conta está logada?" e o que a revogação por reuso
            // derruba de uma vez.
            "device": { "name": device_name(), "platform": std::env::consts::OS },
        }))
        .send()
        .await
        .map_err(|_| NETWORK_ERROR)?;
    let status = res.status();
    if !status.is_success() {
        return Err(unexpected_status(
            status,
            "A autorização do aplicativo expirou ou foi recusada.",
        ));
    }
    let exchanged: SessionResponse = res.json().await.map_err(|_| NETWORK_ERROR)?;
    let credentials = Credentials {
        access_token: exchanged.access_token,
        refresh_token: exchanged.refresh_token,
    };

    match fetch_account(&client, &credentials.access_token).await {
        Ok(AccountState::Active(account)) => {
            // O `Mutex` é trancado só aqui, no fim: durante o fluxo do navegador
            // ele fica livre para `desktop_account` e `desktop_logout`.
            *session.credentials.lock().await = Some(credentials.clone());
            persist(Some(credentials));
            Ok(account)
        }
        result => {
            let _ = revoke(&client, &credentials.access_token).await;
            Err(match result {
                Err(error) => error,
                Ok(_) => "Esta conta não pode entrar no aplicativo.".into(),
            })
        }
    }
}

#[tauri::command]
pub async fn desktop_account(
    client: State<'_, Client>,
    session: State<'_, DesktopSession>,
) -> Result<Option<Account>, String> {
    confirm_account(&client, &session).await
}

/// Encerra a sessão no servidor e devolve o status.
///
/// `401` volta como valor, não como erro: quem chama precisa distinguir "o token
/// de acesso venceu" (dá para renovar e encerrar) de "não consegui falar com o
/// servidor".
async fn revoke(client: &Client, token: &str) -> Result<StatusCode, String> {
    let res = client
        .delete(format!("{}{API_PATH}", origin()))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| NETWORK_ERROR)?;
    let status = res.status();
    if status == StatusCode::UNAUTHORIZED {
        return Ok(status);
    }
    res.error_for_status().map_err(|_| NETWORK_ERROR)?;
    Ok(status)
}

#[tauri::command]
pub async fn desktop_logout(
    client: State<'_, Client>,
    session: State<'_, DesktopSession>,
) -> Result<(), String> {
    let Some(current) = load_credentials(&session).await else {
        return Ok(());
    };
    logout_on_server(&client, &current).await;
    forget_credentials(&session, &current).await;
    Ok(())
}

/// `GET` autenticado que devolve `None` quando o servidor recusa o token.
///
/// `401` vira valor em vez de erro porque é o sinal de "vale renovar" — tratar
/// como falha faria a tela mostrar erro de conexão a cada hora, que é justamente
/// o intervalo em que o token de acesso vence.
async fn get_json(
    client: &Client,
    path: &str,
    token: &str,
) -> Result<Option<serde_json::Value>, String> {
    let res = client
        .get(format!("{}{path}", origin()))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| NETWORK_ERROR)?;
    let status = res.status();
    if status == StatusCode::UNAUTHORIZED {
        return Ok(None);
    }
    if !status.is_success() {
        return Err(unexpected_status(
            status,
            "Não foi possível carregar a biblioteca.",
        ));
    }
    let value = res
        .json()
        .await
        .map_err(|_| "Não foi possível carregar a biblioteca.".to_string())?;
    Ok(Some(value))
}

/// Leitura autenticada do aplicativo, renovando o par no máximo uma vez.
///
/// Sem isto as telas que leem dados dependeriam de o token de acesso estar
/// fresco. Ele vive uma hora e é o mesmo caminho de `confirm_account`, com uma
/// diferença que importa: aqui **não** se apaga o par só porque a primeira
/// chamada levou `401` — primeiro se tenta renovar, e só o `renew` decide se a
/// sessão acabou de verdade.
pub(crate) async fn authorized_get(
    client: &Client,
    session: &DesktopSession,
    path: &str,
) -> Result<serde_json::Value, String> {
    let Some(current) = load_credentials(session).await else {
        return Err("Entre no aplicativo para continuar.".into());
    };

    if let Some(value) = get_json(client, path, &current.access_token).await? {
        return Ok(value);
    }

    // Recusado: ou o token de acesso venceu, ou a sessão morreu (8 horas, logout
    // em outro lugar, troca de senha). Só o `renew` distingue os dois casos.
    let Some(renewed) = renew(client, &current.refresh_token).await? else {
        forget_credentials(session, &current).await;
        return Err("Sua sessão terminou. Entre novamente.".into());
    };

    // Guardar já, antes da segunda chamada: o servidor trocou o par e considera o
    // refresh antigo gasto. Se a leitura seguinte falhasse por rede e o par novo
    // ficasse só em memória, o próximo arranque apresentaria o token gasto e
    // pediria login com a sessão ainda válida.
    replace_credentials(session, &current, renewed.clone()).await;

    match get_json(client, path, &renewed.access_token).await? {
        Some(value) => Ok(value),
        // Renovou e o servidor recusou de novo: o par novo também não vale, e
        // guardá-lo só faria o aplicativo tentar a cada abertura.
        None => {
            forget_credentials(session, &renewed).await;
            Err("Sua sessão terminou. Entre novamente.".into())
        }
    }
}

#[tauri::command]
pub async fn desktop_library(
    client: State<'_, Client>,
    session: State<'_, DesktopSession>,
) -> Result<serde_json::Value, String> {
    authorized_get(&client, &session, LIBRARY_PATH).await
}

#[cfg(test)]
mod tests {
    use super::{
        callback_code, clamp_device_name, device_name, origin, receive_code, resolve_origin,
        unexpected_status, Credentials, API_PATH, DEVICE_NAME, DEVICE_NAME_MAX_LEN, LIBRARY_PATH,
        LOCAL_ORIGIN, PRODUCTION_ORIGIN, REFRESH_PATH,
    };
    use reqwest::StatusCode;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::{TcpListener, TcpStream},
    };

    #[test]
    fn a_rate_limit_is_not_reported_as_an_expired_session() {
        // O `429` das rotas do aplicativo era traduzido como "a autorização
        // expirou" (ou "problema de conexão"). Quem lia isso tentava de novo na
        // hora, e cada tentativa consumia mais do mesmo limite — o bloqueio se
        // renovava sozinho. A frase própria corta esse ciclo.
        assert_eq!(
            unexpected_status(StatusCode::TOO_MANY_REQUESTS, "outro texto"),
            "Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente novamente."
        );
        assert_eq!(
            unexpected_status(StatusCode::BAD_REQUEST, "outro texto"),
            "outro texto"
        );
    }

    #[test]
    fn only_a_debug_build_can_point_at_the_local_app() {
        assert_eq!(resolve_origin(true, true), LOCAL_ORIGIN);
        assert_eq!(resolve_origin(true, false), PRODUCTION_ORIGIN);
        // O ponto do teste: em release a variável de ambiente não muda nada.
        assert_eq!(resolve_origin(false, true), PRODUCTION_ORIGIN);
        assert_eq!(resolve_origin(false, false), PRODUCTION_ORIGIN);
    }

    #[test]
    fn device_label_fits_the_server_limits() {
        // O servidor recusa nome com mais de 60 caracteres e plataforma com mais
        // de 40 — e recusar significa não entrar. Se estas constantes crescerem,
        // o login vira 400 sem nenhuma pista na tela.
        assert!(DEVICE_NAME.chars().count() <= DEVICE_NAME_MAX_LEN);
        assert!(device_name().chars().count() <= DEVICE_NAME_MAX_LEN);
        assert!(std::env::consts::OS.len() <= 40);
    }

    #[test]
    fn a_long_hostname_is_cut_by_character_not_by_byte() {
        // Nome de máquina com acento existe. Cortar em byte no meio de um `ç`
        // geraria texto inválido no JSON e o login falharia com 400.
        let long = "ç".repeat(DEVICE_NAME_MAX_LEN + 20);
        let clamped = clamp_device_name(&long);
        assert_eq!(clamped.chars().count(), DEVICE_NAME_MAX_LEN);
        assert!(clamped.is_char_boundary(clamped.len()));
        assert_eq!(
            clamp_device_name("  pc-do-escritorio  "),
            "pc-do-escritorio"
        );
    }

    #[test]
    fn api_paths_join_the_origin_with_a_single_slash() {
        // Toda chamada monta o endereço com `format!("{}{path}", origin())`. Se
        // `origin()` terminasse com `/` ou um caminho não começasse com `/`, a
        // chamada viraria 404 e a tela diria "não foi possível carregar" — sem
        // nenhuma pista de que o problema é uma barra.
        assert!(!origin().ends_with('/'));
        for path in [API_PATH, REFRESH_PATH, LIBRARY_PATH] {
            assert!(path.starts_with("/api/v1/"), "{path}");
            assert!(!path.starts_with("//"), "{path}");
            assert!(!path.contains('?'), "{path}");
        }
    }

    #[test]
    fn credentials_survive_the_keychain_payload() {
        // O cofre guarda o par em JSON. Se o formato mudar de um lado só, a
        // sessão restaurada some sem erro nenhum — o aplicativo só pede login
        // de novo, e ninguém descobre por quê.
        let credentials = Credentials {
            access_token: "a".repeat(96),
            refresh_token: "b".repeat(96),
        };
        let payload = serde_json::to_string(&credentials).unwrap();
        let restored: Credentials = serde_json::from_str(&payload).unwrap();
        assert_eq!(restored.access_token, credentials.access_token);
        assert_eq!(restored.refresh_token, credentials.refresh_token);
    }

    /// O caminho que o navegador percorre de facto, com socket e `accept` reais.
    ///
    /// O teste abaixo usa a versão mínima do pedido (linha de pedido + `Host`),
    /// então qualquer header que o navegador acrescente ficava por provar. Se
    /// este caminho quebrar, o clique em "Autorizar aplicativo" mostraria
    /// "solicitação inválida" no navegador enquanto o aplicativo continua
    /// esperando — o pior sintoma possível, porque nenhum dos dois lados diz o
    /// que falhou.
    #[test]
    fn a_real_browser_request_completes_the_callback() {
        let state = "S".repeat(43);
        let code = "B".repeat(43);

        let received = tauri::async_runtime::block_on(async {
            let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            let host = listener.local_addr().unwrap().to_string();

            let listener_state = state.clone();
            let listener_host = host.clone();
            let accepted = tauri::async_runtime::spawn(async move {
                receive_code(listener, &listener_state, &listener_host).await
            });

            let request = format!(
                "GET /callback?code={code}&state={state} HTTP/1.1\r\n\
                 Host: {host}\r\n\
                 Connection: keep-alive\r\n\
                 Cache-Control: max-age=0\r\n\
                 Upgrade-Insecure-Requests: 1\r\n\
                 User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36\r\n\
                 Accept: text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8\r\n\
                 Sec-Fetch-Site: cross-site\r\n\
                 Sec-Fetch-Mode: navigate\r\n\
                 Sec-Fetch-User: ?1\r\n\
                 Sec-Fetch-Dest: document\r\n\
                 sec-ch-ua: \"Chromium\";v=\"142\", \"Not_A Brand\";v=\"99\"\r\n\
                 sec-ch-ua-mobile: ?0\r\n\
                 sec-ch-ua-platform: \"Windows\"\r\n\
                 Accept-Encoding: gzip, deflate, br, zstd\r\n\
                 Accept-Language: pt-PT,pt;q=0.9,en;q=0.8\r\n\
                 \r\n"
            );

            let mut socket = TcpStream::connect(&host).await.unwrap();
            socket.write_all(request.as_bytes()).await.unwrap();
            let mut reply = String::new();
            socket.read_to_string(&mut reply).await.unwrap();

            assert!(reply.starts_with("HTTP/1.1 200 OK"), "{reply}");
            accepted.await.unwrap().unwrap()
        });

        assert_eq!(received, code);
    }

    #[test]
    fn accepts_only_the_expected_callback() {
        let host = "127.0.0.1:51234";
        let code = "A".repeat(43);
        let valid =
            format!("GET /callback?state=expected&code={code} HTTP/1.1\r\nHost: {host}\r\n\r\n");
        assert_eq!(callback_code(&valid, "expected", host), Some(code));
        assert!(callback_code(&valid, "unexpected", host).is_none());
        assert!(callback_code(&valid, "expected", "127.0.0.1:51235").is_none());
        assert!(callback_code(&valid.replace("/callback?", "/?"), "expected", host).is_none());
        assert!(callback_code(
            &valid.replace("state=expected", "state=wrong&state=expected"),
            "expected",
            host
        )
        .is_none());
    }
}
