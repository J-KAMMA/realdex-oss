//! RealDEX desktop: the swap screen and its own device wallet, nothing else.
//!
//! One window, loaded from the bundled `ui/` folder. Its CSP allows no network origin: every
//! request goes through `realdex_fetch`, which reaches only the hosts in `ui/realdex-hosts.json`.
//! The window cannot navigate anywhere else. There is no server, account, telemetry or fee.

mod approval;
mod keystore;
mod realdex_fetch;
mod trezor;
mod wallet;

/// Commands answer only the app's own window showing the bundled page.
pub(crate) fn require_app_origin(window: &tauri::Webview) -> Result<(), String> {
    let url = window.url().map_err(|_| "app_window_required")?;
    if window.label() == "main" && is_app_url(&url) { Ok(()) } else { Err("app_window_required".into()) }
}

/// The bundled page's origin: tauri://localhost (macOS, Linux) or http(s)://tauri.localhost (Windows).
fn is_app_url(url: &tauri::Url) -> bool {
    match url.scheme() {
        "tauri" => url.host_str() == Some("localhost") && url.port().is_none(),
        "http" | "https" => url.host_str() == Some("tauri.localhost") && url.port().is_none(),
        _ => false,
    }
}

/// Passwords and secrets arrive in buffers that are wiped when dropped.
type Secret = zeroize::Zeroizing<String>;

fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> impl std::future::Future<Output = Result<T, String>> {
    async move { tauri::async_runtime::spawn_blocking(work).await.map_err(|_| "wallet_busy".to_string())? }
}

#[tauri::command]
fn wallet_status(window: tauri::Webview) -> Result<serde_json::Value, String> {
    require_app_origin(&window)?;
    wallet::status()
}

#[tauri::command]
async fn wallet_create(window: tauri::Webview, password: Secret) -> Result<wallet::Created, String> {
    require_app_origin(&window)?;
    blocking(move || wallet::create(&password)).await
}

#[tauri::command]
async fn wallet_import(window: tauri::Webview, secret: Secret, password: Secret) -> Result<serde_json::Value, String> {
    require_app_origin(&window)?;
    blocking(move || wallet::import(&secret, &password)).await
}

#[tauri::command]
async fn wallet_unlock(window: tauri::Webview, password: Secret) -> Result<serde_json::Value, String> {
    require_app_origin(&window)?;
    blocking(move || wallet::unlock(&password)).await
}

#[tauri::command]
fn wallet_lock(window: tauri::Webview) -> Result<(), String> {
    require_app_origin(&window)?;
    wallet::lock();
    Ok(())
}

#[tauri::command]
async fn wallet_remove(window: tauri::Webview, password: Secret) -> Result<(), String> {
    require_app_origin(&window)?;
    blocking(move || wallet::remove(&password)).await
}

#[tauri::command]
fn wallet_select_chain(window: tauri::Webview, chain_id: u64) -> Result<serde_json::Value, String> {
    require_app_origin(&window)?;
    wallet::select_chain(chain_id)
}

#[tauri::command]
async fn wallet_balance(window: tauri::Webview, chain_id: u64, token: Option<String>) -> Result<serde_json::Value, String> {
    require_app_origin(&window)?;
    wallet::balance(chain_id, token).await
}

#[tauri::command]
async fn wallet_send_contract(window: tauri::Webview, app: tauri::AppHandle, chain_id: u64, to: String, value_wei: String, data: String, summary: String) -> Result<String, String> {
    require_app_origin(&window)?;
    let summary = summary.trim();
    if summary.is_empty() || summary.chars().count() > 200 {
        return Err("wallet_params_invalid".into());
    }
    wallet::send_contract_confirmed(&app, chain_id, &to, &value_wei, &data, summary).await
}

#[tauri::command]
async fn trezor_accounts(window: tauri::Webview, start: u32, count: u32) -> Result<serde_json::Value, String> {
    require_app_origin(&window)?;
    wallet::trezor_accounts(start, count).await
}

#[tauri::command]
async fn trezor_use(window: tauri::Webview, index: u32) -> Result<serde_json::Value, String> {
    require_app_origin(&window)?;
    wallet::use_trezor(index).await
}

#[tauri::command]
fn wallet_use_device_key(window: tauri::Webview) -> Result<serde_json::Value, String> {
    require_app_origin(&window)?;
    wallet::use_device_key()
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("index.html".into()))
                .title("RealDEX")
                .inner_size(1180.0, 820.0)
                .min_inner_size(420.0, 560.0)
                // The page never leaves the bundle: links, redirects and drops to other places are refused.
                .on_navigation(|url| is_app_url(url))
                .disable_drag_drop_handler()
                .build()?;
            // Lock the device key after 15 minutes without use, and tell the page.
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                use tauri::Emitter;
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(20)).await;
                    if wallet::expire_if_idle(std::time::Instant::now()) {
                        let _ = handle.emit_to("main", "wallet-locked", ());
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            realdex_fetch::realdex_fetch,
            wallet_status,
            wallet_create,
            wallet_import,
            wallet_unlock,
            wallet_lock,
            wallet_remove,
            wallet_select_chain,
            wallet_balance,
            wallet_send_contract,
            trezor_accounts,
            trezor_use,
            wallet_use_device_key,
        ])
        .run(tauri::generate_context!())
        .expect("RealDEX failed to start");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_bundled_origin_counts_as_the_app() {
        for ok in ["tauri://localhost/index.html", "http://tauri.localhost/", "https://tauri.localhost/index.html"] {
            assert!(is_app_url(&tauri::Url::parse(ok).unwrap()), "{ok}");
        }
        for bad in ["https://evil.example/", "http://localhost:1430/", "http://tauri.localhost:8080/", "http://tauri.localhost.evil.example/", "file:///C:/x.html", "data:text/html,x", "about:blank"] {
            assert!(!is_app_url(&tauri::Url::parse(bad).unwrap()), "{bad}");
        }
    }

    #[test]
    fn the_csp_allows_no_network_origin() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let csp = conf["app"]["security"]["csp"].as_str().unwrap();
        for directive in csp.split(';') {
            let directive = directive.trim();
            for source in directive.split_whitespace().skip(1) {
                assert!(["'self'", "'none'", "ipc:", "http://ipc.localhost"].contains(&source), "{directive}");
            }
        }
        assert!(csp.contains("default-src 'self'"));
        assert!(csp.contains("connect-src ipc: http://ipc.localhost"));
        assert_eq!(conf["app"]["withGlobalTauri"], true);
    }
}
