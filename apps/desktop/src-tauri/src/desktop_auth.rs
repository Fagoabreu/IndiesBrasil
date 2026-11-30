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
const PRODUCTION_ORIGIN: &str = "https://jogos.social.br";
const LOCAL_ORIGIN: &str = "http://127.0.0.1:3000";
const NETWORK_ERROR: &str = "Não foi possível conectar à conta. Tente novamente.";
const CALLBACK_LIMIT: Duration = Duration::from_secs(300);

#[derive(Default)]
pub struct DesktopSession {
    token: Mutex<Option<String>>,
    /// Marca de "há um login em andamento".
    ///
    /// Antes esse controle era feito guardando o próprio `Mutex` do token durante
    /// os até 5 minutos do fluxo do navegador. O efeito era pior do que o
    /// problema: `desktop_account` e `desktop_logout` ficavam bloqueados esperando
    /// o mesmo `Mutex`, então a janela parecia travada justamente enquanto a
    /// pessoa navegava para autorizar. Agora o token só é trancado nos instantes
    /// em que é lido ou escrito, e quem serializa os logins é esta flag.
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
    if !target.starts_with("/callback?") || !matches!(line.next(), Some("HTTP/1.1" | "HTTP/1.0")) || line.next().is_some() {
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
    if code.len() == 43 && code.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte)) {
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

async fn fetch_account(client: &Client, token: &str) -> Result<Option<Account>, String> {
    let res = client.get(format!("{}{API_PATH}", origin())).bearer_auth(token)
        .send().await.map_err(|_| NETWORK_ERROR)?;
    if matches!(res.status(), StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN) {
        return Ok(None);
    }
    let account = res.error_for_status().map_err(|_| NETWORK_ERROR)?
        .json().await.map_err(|_| NETWORK_ERROR)?;
    Ok(Some(account))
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
    if session.token.lock().await.is_some() {
        return Err("Saia da conta atual antes de iniciar outro login.".into());
    }
    let listener = TcpListener::bind(("127.0.0.1", 0)).await
        .map_err(|_| "Não foi possível receber o retorno do navegador.")?;
    let host = listener.local_addr().map_err(|_| NETWORK_ERROR)?.to_string();
    let redirect_uri = format!("http://{host}/callback");
    let verifier = random_token()?;
    let state = random_token()?;
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut authorize = Url::parse(&format!("{}/desktop/autorizar", origin())).map_err(|_| NETWORK_ERROR)?;
    authorize.query_pairs_mut()
        .append_pair("code_challenge", &challenge)
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("state", &state);
    app.opener().open_url(authorize.to_string(), None::<&str>)
        .map_err(|_| "Não foi possível abrir o navegador.")?;

    let code = receive_code(listener, &state, &host).await?;
    let res = client.post(format!("{}{API_PATH}", origin()))
        .json(&serde_json::json!({ "code": code, "code_verifier": verifier, "redirect_uri": redirect_uri }))
        .send().await.map_err(|_| NETWORK_ERROR)?;
    let access: SessionResponse = res.error_for_status().map_err(|_| "A autorização do aplicativo expirou ou foi recusada.")?
        .json().await.map_err(|_| NETWORK_ERROR)?;
    match fetch_account(&client, &access.access_token).await {
        Ok(Some(account)) => {
            // O `Mutex` é trancado só aqui, no fim: durante o fluxo do navegador
            // ele fica livre para `desktop_account` e `desktop_logout`.
            *session.token.lock().await = Some(access.access_token);
            Ok(account)
        }
        result => {
            let _ = revoke(&client, &access.access_token).await;
            Err(result.err().unwrap_or_else(|| "Esta conta não pode entrar no aplicativo.".into()))
        }
    }
}

#[tauri::command]
pub async fn desktop_account(
    client: State<'_, Client>,
    session: State<'_, DesktopSession>,
) -> Result<Option<Account>, String> {
    let Some(token) = session.token.lock().await.clone() else { return Ok(None) };
    let account = fetch_account(&client, &token).await?;
    if account.is_none() {
        // Só descarta se o token ainda for o que consultamos: se a pessoa saiu e
        // entrou de novo enquanto a rede respondia, a sessão nova não pode ser
        // apagada por causa da resposta atrasada da antiga.
        let mut credentials = session.token.lock().await;
        if credentials.as_deref() == Some(token.as_str()) {
            *credentials = None;
        }
    }
    Ok(account)
}

async fn revoke(client: &Client, token: &str) -> Result<(), String> {
    client.delete(format!("{}{API_PATH}", origin())).bearer_auth(token)
        .send().await.map_err(|_| NETWORK_ERROR)?
        .error_for_status().map_err(|_| NETWORK_ERROR)?;
    Ok(())
}

#[tauri::command]
pub async fn desktop_logout(client: State<'_, Client>, session: State<'_, DesktopSession>) -> Result<(), String> {
    let Some(token) = session.token.lock().await.clone() else { return Ok(()) };
    revoke(&client, &token).await?;
    let mut credentials = session.token.lock().await;
    if credentials.as_deref() == Some(token.as_str()) {
        *credentials = None;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{callback_code, resolve_origin, LOCAL_ORIGIN, PRODUCTION_ORIGIN};

    #[test]
    fn only_a_debug_build_can_point_at_the_local_app() {
        assert_eq!(resolve_origin(true, true), LOCAL_ORIGIN);
        assert_eq!(resolve_origin(true, false), PRODUCTION_ORIGIN);
        // O ponto do teste: em release a variável de ambiente não muda nada.
        assert_eq!(resolve_origin(false, true), PRODUCTION_ORIGIN);
        assert_eq!(resolve_origin(false, false), PRODUCTION_ORIGIN);
    }

    #[test]
    fn accepts_only_the_expected_callback() {
        let host = "127.0.0.1:51234";
        let code = "A".repeat(43);
        let valid = format!("GET /callback?state=expected&code={code} HTTP/1.1\r\nHost: {host}\r\n\r\n");
        assert_eq!(callback_code(&valid, "expected", host), Some(code));
        assert!(callback_code(&valid, "unexpected", host).is_none());
        assert!(callback_code(&valid, "expected", "127.0.0.1:51235").is_none());
        assert!(callback_code(&valid.replace("/callback?", "/?"), "expected", host).is_none());
        assert!(callback_code(&valid.replace("state=expected", "state=wrong&state=expected"), "expected", host).is_none());
    }
}
