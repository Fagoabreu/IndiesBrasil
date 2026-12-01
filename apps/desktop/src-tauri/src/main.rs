#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod desktop_auth;

use serde::Deserialize;
use std::time::Duration;

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Section {
    Games,
    Studios,
}

#[tauri::command]
async fn list_catalog(
    client: tauri::State<'_, reqwest::Client>,
    section: Section,
    page: u32,
    search: String,
) -> Result<serde_json::Value, String> {
    if page == 0 || search.chars().count() > 120 {
        return Err("Consulta inválida.".into());
    }

    let url = match section {
        Section::Games => "/api/v1/games",
        Section::Studios => "/api/v1/studios",
    };
    let request_failed = |_| "Falha ao consultar o catálogo.".to_string();
    let response = client
        .get(format!("{}{url}", desktop_auth::origin()))
        .query(&[
            ("page", page.to_string()),
            ("limit", "20".into()),
            ("search", search),
        ])
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(request_failed)?;
    response.json().await.map_err(request_failed)
}

fn main() {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("falha ao inicializar o cliente HTTP");
    tauri::Builder::default()
        .manage(client)
        .manage(desktop_auth::DesktopSession::default())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            list_catalog,
            desktop_auth::desktop_login,
            desktop_auth::desktop_account,
            desktop_auth::desktop_logout,
            desktop_auth::desktop_library
        ])
        .run(tauri::generate_context!())
        .expect("falha ao iniciar Jogos Social");
}
