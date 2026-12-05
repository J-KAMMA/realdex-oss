//! Fixed-host network access. The webview CSP stays closed; the UI reaches only the hosts in
//! `ui/realdex-hosts.json` through `realdex_fetch`, and the wallet reaches its RPCs through
//! `rpc_post`, which applies the same list. Nothing else in the app opens a connection.

use std::sync::OnceLock;

const HOSTS_JSON: &str = include_str!("../../ui/realdex-hosts.json");
const MAX_POST_BODY: usize = 64 * 1024;
const MAX_RESPONSE: usize = 1024 * 1024;
const MAX_GET_URL: usize = 2048;

struct Hosts {
    rpc: Vec<String>,
    get: Vec<String>,
}

fn hosts() -> &'static Hosts {
    static HOSTS: OnceLock<Hosts> = OnceLock::new();
    HOSTS.get_or_init(|| {
        let v: serde_json::Value = serde_json::from_str(HOSTS_JSON).unwrap_or_default();
        let list = |k: &str| -> Vec<String> {
            v.get(k)
                .and_then(|a| a.as_array())
                .map(|a| a.iter().filter_map(|s| s.as_str().map(String::from)).collect())
                .unwrap_or_default()
        };
        Hosts { rpc: list("rpc"), get: list("get") }
    })
}

#[derive(Debug, PartialEq, Eq)]
enum Verb {
    Post,
    Get,
}

fn validate(
    h: &Hosts,
    method: &str,
    url: &str,
    body: Option<&str>,
) -> Result<Verb, String> {
    let refused = || "realdex_host_refused".to_string();
    match method {
        "POST" => {
            if !h.rpc.iter().any(|u| u == url) {
                return Err(refused());
            }
            let b = body.ok_or_else(refused)?;
            if b.len() > MAX_POST_BODY {
                return Err(refused());
            }
            match serde_json::from_str::<serde_json::Value>(b) {
                Ok(serde_json::Value::Object(_)) | Ok(serde_json::Value::Array(_)) => {}
                _ => return Err(refused()),
            }
            Ok(Verb::Post)
        }
        "GET" => {
            if body.is_some()
                || url.len() > MAX_GET_URL
                || !url.starts_with("https://")
                || url.contains('@')
                || url.contains('#')
                || url.contains("..")
                || url.chars().any(char::is_whitespace)
                || !h.get.iter().any(|p| url.starts_with(p.as_str()))
            {
                return Err(refused());
            }
            Ok(Verb::Get)
        }
        _ => Err(refused()),
    }
}

/// One client for every call: connections to the RPC hosts are reused (keep-alive), so a search
/// that makes hundreds of small reads does not pay a TCP and TLS handshake for each. The limits
/// stay per request: exact URLs (checked in `validate`), no redirects, 10 s, 1 MiB.
/// A User-Agent is required: KyberSwap's Cloudflare front answers 403 to a request without one.
/// It names the app and its version only.
const USER_AGENT: &str = concat!("realdex-desktop/", env!("CARGO_PKG_VERSION"));

fn client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .user_agent(USER_AGENT)
                .redirect(reqwest::redirect::Policy::none())
                .timeout(std::time::Duration::from_secs(10))
                .pool_max_idle_per_host(32)
                .build()
                .map_err(|_| "realdex_fetch_failed".to_string())
        })
        .as_ref()
        .map_err(Clone::clone)
}

async fn fetch_via(
    client: &reqwest::Client,
    verb: Verb,
    url: &str,
    body: Option<String>,
) -> Result<serde_json::Value, String> {
    let failed = |_| "realdex_fetch_failed".to_string();
    let req = match verb {
        Verb::Post => client
            .post(url)
            .header("content-type", "application/json")
            .body(body.unwrap_or_default()),
        Verb::Get => client.get(url),
    };
    let mut resp = req.send().await.map_err(failed)?;
    let status = resp.status().as_u16();
    if resp.content_length().is_some_and(|n| n > MAX_RESPONSE as u64) {
        return Err("realdex_response_too_large".into());
    }
    let mut buf: Vec<u8> = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(failed)? {
        if buf.len() + chunk.len() > MAX_RESPONSE {
            return Err("realdex_response_too_large".into());
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(serde_json::json!({
        "status": status,
        "body": String::from_utf8_lossy(&buf),
    }))
}

/// A JSON-RPC POST for the wallet, held to the same exact-URL list as the swap screen.
/// Returns the HTTP status and the body text.
pub(crate) async fn rpc_post(url: &str, body: String) -> Result<(u16, String), String> {
    let verb = validate(hosts(), "POST", url, Some(&body))?;
    let out = fetch_via(client()?, verb, url, Some(body)).await?;
    let status = out["status"].as_u64().and_then(|s| u16::try_from(s).ok()).unwrap_or(502);
    Ok((status, out["body"].as_str().unwrap_or_default().to_owned()))
}

/// True when `url` is an RPC endpoint the app may call.
#[cfg(test)]
pub(crate) fn rpc_allowed(url: &str) -> bool {
    hosts().rpc.iter().any(|u| u == url)
}

#[tauri::command]
pub async fn realdex_fetch(
    window: tauri::Webview,
    method: String,
    url: String,
    body: Option<String>,
) -> Result<serde_json::Value, String> {
    crate::require_app_origin(&window)?;
    let verb = validate(hosts(), &method, &url, body.as_deref())?;
    fetch_via(client()?, verb, &url, body).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn h() -> Hosts {
        Hosts {
            rpc: vec!["https://1rpc.io/eth".into(), "https://api.avax.network/ext/bc/C/rpc".into()],
            get: vec!["https://aggregator-api.kyberswap.com/".into()],
        }
    }
    const OK_BODY: &str = r#"{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}"#;

    #[test]
    fn realdex_accepts_exact_rpc_and_get_prefix() {
        assert_eq!(validate(&h(), "POST", "https://1rpc.io/eth", Some(OK_BODY)), Ok(Verb::Post));
        assert_eq!(validate(&h(), "POST", "https://1rpc.io/eth", Some("[]")), Ok(Verb::Post));
        assert_eq!(
            validate(&h(), "GET", "https://aggregator-api.kyberswap.com/ethereum/api/v1/routes?a=1", None),
            Ok(Verb::Get)
        );
    }

    #[test]
    fn realdex_refuses_near_miss_rpc() {
        for u in [
            "https://1rpc.io/eth/x",
            "http://1rpc.io/eth",
            "https://1rpc.io/ethx",
            "https://1rpc.io/eth/",
            "https://evil.example/eth",
            "https://1rpc.io/eth?x=1",
        ] {
            assert!(validate(&h(), "POST", u, Some(OK_BODY)).is_err(), "{u}");
        }
    }

    #[test]
    fn realdex_refuses_wrong_method_for_host() {
        assert!(validate(&h(), "GET", "https://1rpc.io/eth", None).is_err());
        assert!(validate(&h(), "POST", "https://aggregator-api.kyberswap.com/x", Some(OK_BODY)).is_err());
        assert!(validate(&h(), "PUT", "https://1rpc.io/eth", Some(OK_BODY)).is_err());
    }

    #[test]
    fn realdex_refuses_bad_get_urls() {
        let p = "https://aggregator-api.kyberswap.com/";
        for u in [
            format!("{p}a@b"),
            format!("{p}../x"),
            format!("{p}x#y"),
            format!("{p}x y"),
            format!("{p}{}", "a".repeat(2100)),
        ] {
            assert!(validate(&h(), "GET", &u, None).is_err(), "{u}");
        }
        assert!(validate(&h(), "GET", &format!("{p}x"), Some("{}")).is_err());
    }

    #[test]
    fn realdex_refuses_bad_post_bodies() {
        let big = format!("[\"{}\"]", "a".repeat(MAX_POST_BODY));
        assert!(validate(&h(), "POST", "https://1rpc.io/eth", Some(&big)).is_err());
        assert!(validate(&h(), "POST", "https://1rpc.io/eth", Some("not json")).is_err());
        assert!(validate(&h(), "POST", "https://1rpc.io/eth", Some("42")).is_err());
        assert!(validate(&h(), "POST", "https://1rpc.io/eth", None).is_err());
    }

    #[test]
    fn realdex_embedded_hosts_parse() {
        assert!(!hosts().rpc.is_empty());
        assert!(!hosts().get.is_empty());
        assert!(hosts().get.iter().all(|p| p.starts_with("https://")));
    }

    #[test]
    fn realdex_embedded_list_allows_only_its_own_entries() {
        let h = hosts();
        for u in &h.rpc {
            assert_eq!(validate(h, "POST", u, Some(OK_BODY)), Ok(Verb::Post), "{u}");
            assert!(rpc_allowed(u));
        }
        // Kyber is a GET prefix only (route hints); it is never an RPC and never a POST target.
        assert_eq!(validate(h, "GET", "https://aggregator-api.kyberswap.com/avalanche/api/v1/routes?tokenIn=0x1", None), Ok(Verb::Get));
        assert!(validate(h, "POST", "https://aggregator-api.kyberswap.com/avalanche/api/v1/route/build", Some(OK_BODY)).is_err());
        for u in [
            "https://example.com/",
            "https://api.kyberswap.com/",
            "https://aggregator-api.kyberswap.com.evil.example/",
            "http://aggregator-api.kyberswap.com/",
            "https://127.0.0.1/",
            "http://localhost:8080/",
        ] {
            assert!(validate(h, "GET", u, None).is_err(), "{u}");
            assert!(validate(h, "POST", u, Some(OK_BODY)).is_err(), "{u}");
            assert!(!rpc_allowed(u), "{u}");
        }
        // No telemetry or market-maker hosts, and every GET prefix is one of the four known ones.
        assert!(h.get.iter().all(|p| [
            "https://app.across.to/api/",
            "https://iris-api.circle.com/",
            "https://iris-api-sandbox.circle.com/",
            "https://aggregator-api.kyberswap.com/",
        ].contains(&p.as_str())), "{:?}", h.get);
        assert!(h.rpc.iter().all(|u| u.starts_with("https://") && !u.contains('?') && !u.contains('@')));
    }

    /// Local HTTP/1.1 keep-alive server: counts accepted connections and remembers the User-Agent.
    async fn serve(conns: std::sync::Arc<std::sync::atomic::AtomicUsize>, ua: std::sync::Arc<std::sync::Mutex<Vec<String>>>) -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            loop {
                let (mut sock, _) = listener.accept().await.unwrap();
                conns.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                let ua = ua.clone();
                tokio::spawn(async move {
                    let mut acc: Vec<u8> = Vec::new();
                    let mut tmp = [0u8; 4096];
                    loop {
                        let n = match sock.read(&mut tmp).await { Ok(0) | Err(_) => return, Ok(n) => n };
                        acc.extend_from_slice(&tmp[..n]);
                        while let Some(h) = acc.windows(4).position(|w| w == b"\r\n\r\n") {
                            let head = String::from_utf8_lossy(&acc[..h]).to_string();
                            let len = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
                            if acc.len() < h + 4 + len { break; }
                            if let Some(v) = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("user-agent:").map(|v| v.trim().to_string())) {
                                ua.lock().unwrap().push(v);
                            }
                            acc.drain(..h + 4 + len);
                            let body = b"{\"result\":\"0x1\"}";
                            let resp = format!("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n", body.len());
                            if sock.write_all(resp.as_bytes()).await.is_err() || sock.write_all(body).await.is_err() { return; }
                        }
                    }
                });
            }
        });
        format!("http://{addr}/rpc")
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn realdex_shared_client_reuses_connections_and_sends_a_user_agent() {
        use std::sync::{atomic::{AtomicUsize, Ordering}, Arc, Mutex};
        let conns = Arc::new(AtomicUsize::new(0));
        let uas = Arc::new(Mutex::new(Vec::new()));
        let url = serve(conns.clone(), uas.clone()).await;
        // Waves of 8 parallel POSTs, 10 waves: a client that opens a connection per call would need 80.
        for _ in 0..10 {
            let handles: Vec<_> = (0..8)
                .map(|_| {
                    let url = url.clone();
                    tokio::spawn(async move { fetch_via(client().unwrap(), Verb::Post, &url, Some(OK_BODY.into())).await })
                })
                .collect();
            for h in handles {
                let v = h.await.unwrap().unwrap();
                assert_eq!(v["status"], 200);
                assert_eq!(v["body"], "{\"result\":\"0x1\"}");
            }
        }
        assert!(conns.load(Ordering::SeqCst) <= 8, "connections: {}", conns.load(Ordering::SeqCst));
        let seen = uas.lock().unwrap();
        assert_eq!(seen.len(), 80);
        assert!(seen.iter().all(|u| u.starts_with("realdex-desktop/")), "{seen:?}");
    }
}
