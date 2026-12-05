//! The device wallet, reduced to what the swap screen needs: create, import, unlock and lock;
//! the address; the selected network; a balance read; and one contract call at a time, each
//! shown in full on the confirmation screen before it is signed.
//!
//! The transaction preparation, fee snapshot, EIP-1559 encoding and signing are taken from Hub
//! Desktop's wallet (apps/hub-desktop/src-tauri/src/desktop_wallet.rs, AGPL-3.0-only). The chain
//! reads go through `realdex_fetch::rpc_post`, so the wallet reaches only the RPCs listed in
//! `ui/realdex-hosts.json`. There is no server, no telemetry and no fee of any kind.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use k256::ecdsa::SigningKey;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

use crate::keystore::{self, address_of, keccak256};

const CONFIRM_TTL: Duration = Duration::from_secs(120);
const MAX_CONFIRM_TEXT_BYTES: usize = 131_072;
const MAX_CALLDATA_BYTES: usize = 32_768;

pub struct ChainInfo {
    pub id: u64,
    pub name: &'static str,
    pub symbol: &'static str,
    /// Public RPCs, each also in ui/realdex-hosts.json (checked by a test). Reads try them in order.
    pub rpcs: &'static [&'static str],
}

const DEFAULT_CHAIN: u64 = 43_114;

/// The chains the swap screen executes on (SWAP_CHAIN_IDS in ui/rail-swap.mjs, all inside the
/// engine's V2_EXECUTION_CHAIN_IDS). Mainnets only: there is no test-network switch here.
pub const CHAINS: &[ChainInfo] = &[
    ChainInfo { id: 43_114, name: "Avalanche C-Chain", symbol: "AVAX", rpcs: &["https://api.avax.network/ext/bc/C/rpc", "https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org"] },
    ChainInfo { id: 1, name: "Ethereum", symbol: "ETH", rpcs: &["https://ethereum-rpc.publicnode.com", "https://ethereum.reth.rs/rpc"] },
    ChainInfo { id: 8_453, name: "Base", symbol: "ETH", rpcs: &["https://mainnet.base.org", "https://base-rpc.publicnode.com"] },
    ChainInfo { id: 42_161, name: "Arbitrum One", symbol: "ETH", rpcs: &["https://arb1.arbitrum.io/rpc", "https://arbitrum-one-rpc.publicnode.com"] },
    ChainInfo { id: 10, name: "OP Mainnet", symbol: "ETH", rpcs: &["https://mainnet.optimism.io", "https://optimism-rpc.publicnode.com"] },
    ChainInfo { id: 137, name: "Polygon", symbol: "POL", rpcs: &["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org"] },
    ChainInfo { id: 130, name: "Unichain", symbol: "ETH", rpcs: &["https://mainnet.unichain.org", "https://unichain-rpc.publicnode.com"] },
    ChainInfo { id: 480, name: "World Chain", symbol: "ETH", rpcs: &["https://worldchain-mainnet.g.alchemy.com/public", "https://480.rpc.thirdweb.com"] },
    ChainInfo { id: 42_220, name: "Celo", symbol: "CELO", rpcs: &["https://forno.celo.org/", "https://celo.drpc.org/"] },
    ChainInfo { id: 7_777_777, name: "Zora", symbol: "ETH", rpcs: &["https://rpc.zora.energy/", "https://zora.drpc.org/"] },
    ChainInfo { id: 143, name: "Monad", symbol: "MON", rpcs: &["https://rpc.monad.xyz", "https://monad-mainnet.drpc.org"] },
    ChainInfo { id: 59_144, name: "Linea", symbol: "ETH", rpcs: &["https://rpc.linea.build", "https://linea-rpc.publicnode.com"] },
    ChainInfo { id: 57_073, name: "Ink", symbol: "ETH", rpcs: &["https://rpc-gel.inkonchain.com", "https://ink-rpc.publicnode.com"] },
    ChainInfo { id: 100, name: "Gnosis", symbol: "xDAI", rpcs: &["https://rpc.gnosischain.com/", "https://gnosis-rpc.publicnode.com/"] },
];

pub fn chain_info(chain_id: u64) -> Option<&'static ChainInfo> {
    CHAINS.iter().find(|chain| chain.id == chain_id)
}

// ------------------------------------------------------------- storage

/// Where the wallet file and the network choice live: %APPDATA%\RealDEX on Windows,
/// $XDG_CONFIG_HOME/realdex or ~/.config/realdex elsewhere. A debug build may be pointed at a
/// scratch folder with REALDEX_DATA_DIR so a test run never touches a real wallet.
fn data_dir() -> Option<std::path::PathBuf> {
    #[cfg(debug_assertions)]
    if let Some(dir) = std::env::var_os("REALDEX_DATA_DIR").filter(|d| !d.is_empty()) {
        return Some(std::path::PathBuf::from(dir));
    }
    if cfg!(windows) {
        return std::env::var_os("APPDATA").map(|base| std::path::PathBuf::from(base).join("RealDEX"));
    }
    std::env::var_os("XDG_CONFIG_HOME")
        .map(std::path::PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| std::path::PathBuf::from(home).join(".config")))
        .map(|base| base.join("realdex"))
}

fn wallet_path() -> Result<std::path::PathBuf, String> {
    data_dir().map(|dir| dir.join("wallet.json")).ok_or_else(|| "wallet_store_unavailable".into())
}

#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Settings {
    #[serde(rename = "chainId")]
    chain_id: u64,
}

impl Settings {
    const DEFAULT: Settings = Settings { chain_id: DEFAULT_CHAIN };
    fn parse(text: &str) -> Settings {
        serde_json::from_str::<Settings>(text).ok().filter(|s| chain_info(s.chain_id).is_some()).unwrap_or(Settings::DEFAULT)
    }
}

static SETTINGS: Mutex<Option<Settings>> = Mutex::new(None);
/// The decrypted key, only between unlock and lock (or exit).
static UNLOCKED: Mutex<Option<SigningKey>> = Mutex::new(None);
/// When the unlocked key was last used. After IDLE_LOCK without use the key is dropped.
static LAST_USE: Mutex<Option<Instant>> = Mutex::new(None);
pub const IDLE_LOCK: Duration = Duration::from_secs(15 * 60);
static CONFIRMED_OPERATION: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn settings_path() -> Option<std::path::PathBuf> {
    if cfg!(test) { None } else { data_dir().map(|dir| dir.join("settings.json")) }
}

fn settings() -> Settings {
    let mut slot = SETTINGS.lock().unwrap_or_else(|e| e.into_inner());
    *slot.get_or_insert_with(|| settings_path().and_then(|p| std::fs::read_to_string(p).ok()).map(|t| Settings::parse(&t)).unwrap_or(Settings::DEFAULT))
}

fn current_chain() -> u64 {
    settings().chain_id
}

pub fn select_chain(chain_id: u64) -> Result<Value, String> {
    chain_info(chain_id).ok_or("wallet_chain_unsupported")?;
    let next = Settings { chain_id };
    let mut slot = SETTINGS.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(path) = settings_path() {
        let dir = path.parent().ok_or("wallet_settings_unavailable")?;
        std::fs::create_dir_all(dir).map_err(|_| "wallet_settings_unavailable")?;
        let tmp = path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_string(&next).map_err(|_| "wallet_settings_unavailable")?).map_err(|_| "wallet_settings_unavailable")?;
        std::fs::rename(&tmp, &path).map_err(|_| "wallet_settings_unavailable")?;
    }
    *slot = Some(next);
    Ok(json!({ "chainId": chain_id }))
}

/// The caller names the chain it means; a different selected chain is never switched silently.
fn ensure_selected(chain_id: u64) -> Result<(), String> {
    chain_info(chain_id).ok_or("wallet_chain_unsupported")?;
    if current_chain() == chain_id { Ok(()) } else { Err(format!("wallet_chain_switch_required:{chain_id}")) }
}

// ------------------------------------------------------------- key life

fn stored() -> Result<Option<keystore::Sealed>, String> {
    keystore::read_file(&wallet_path()?)
}

fn unlocked_key() -> Option<SigningKey> {
    expire_if_idle(Instant::now());
    UNLOCKED.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

fn touch() {
    *LAST_USE.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
}

fn idle_expired(last: Option<Instant>, now: Instant) -> bool {
    last.is_none_or(|t| now.saturating_duration_since(t) >= IDLE_LOCK)
}

/// Locks the device key after IDLE_LOCK without use. Returns true if it locked just now.
pub fn expire_if_idle(now: Instant) -> bool {
    let mut key = UNLOCKED.lock().unwrap_or_else(|e| e.into_inner());
    if key.is_none() || !idle_expired(*LAST_USE.lock().unwrap_or_else(|e| e.into_inner()), now) { return false; }
    *key = None;
    true
}

/// The Trezor account in use, if the user chose one: its index and the address the device reported.
/// Public data only; nothing secret about a hardware wallet is ever stored.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TrezorAccount {
    pub index: u32,
    pub address: String,
}

static TREZOR: Mutex<Option<Option<TrezorAccount>>> = Mutex::new(None);

fn signer_path() -> Option<std::path::PathBuf> {
    if cfg!(test) { None } else { data_dir().map(|dir| dir.join("signer.json")) }
}

fn trezor_account() -> Option<TrezorAccount> {
    let mut slot = TREZOR.lock().unwrap_or_else(|e| e.into_inner());
    slot.get_or_insert_with(|| {
        signer_path().and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|t| serde_json::from_str::<TrezorAccount>(&t).ok())
            .filter(|a| a.index <= crate::trezor::MAX_INDEX && crate::trezor::normalize_address(&a.address).as_deref() == Ok(a.address.as_str()))
    }).clone()
}

fn set_trezor_account(account: Option<TrezorAccount>) -> Result<(), String> {
    let mut slot = TREZOR.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(path) = signer_path() {
        match &account {
            Some(a) => {
                std::fs::create_dir_all(path.parent().ok_or("wallet_settings_unavailable")?).map_err(|_| "wallet_settings_unavailable")?;
                std::fs::write(&path, serde_json::to_string(a).map_err(|_| "wallet_settings_unavailable")?).map_err(|_| "wallet_settings_unavailable")?;
            }
            None => match std::fs::remove_file(&path) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(_) => return Err("wallet_settings_unavailable".into()),
            },
        }
    }
    *slot = Some(account);
    Ok(())
}

/// Who signs: the Trezor account if one is chosen, else the device key (when unlocked).
enum Signer { Trezor(TrezorAccount), Key(SigningKey) }

fn active_signer() -> Result<Signer, String> {
    if let Some(account) = trezor_account() { return Ok(Signer::Trezor(account)); }
    unlocked_key().map(Signer::Key).ok_or_else(|| "wallet_locked".into())
}

pub fn status() -> Result<Value, String> {
    expire_if_idle(Instant::now());
    let sealed = stored()?;
    let selected = chain_info(current_chain()).unwrap_or(&CHAINS[0]);
    let key_locked = UNLOCKED.lock().unwrap_or_else(|e| e.into_inner()).is_none();
    let device = json!({ "exists": sealed.is_some(), "locked": key_locked, "address": sealed.as_ref().map(|s| s.address.clone()) });
    let trezor = trezor_account();
    let (exists, locked, address) = match &trezor {
        Some(account) => (true, false, Some(account.address.clone())),
        None => (sealed.is_some(), key_locked, sealed.map(|s| s.address)),
    };
    Ok(json!({
        "signer": if trezor.is_some() { "trezor" } else { "device" },
        "exists": exists,
        "locked": locked,
        "address": address,
        "trezor": trezor,
        "device": device,
        "chainId": selected.id,
        "chainName": selected.name,
        "symbol": selected.symbol,
        "chains": CHAINS.iter().map(|c| json!({ "chainId": c.id, "name": c.name, "symbol": c.symbol })).collect::<Vec<_>>(),
    }))
}

/// Addresses of Trezor accounts `start..start+count`, read from the device over USB.
pub async fn trezor_accounts(start: u32, count: u32) -> Result<Value, String> {
    let list = crate::trezor::with_usb(move |device| crate::trezor::accounts(device, start, count)).await?;
    Ok(json!(list.into_iter().map(|(index, address)| json!({ "index": index, "address": address })).collect::<Vec<_>>()))
}

/// Use Trezor account `index`. Its address is read from the device again at this moment.
pub async fn use_trezor(index: u32) -> Result<Value, String> {
    let address = crate::trezor::with_usb(move |device| {
        let list = crate::trezor::accounts(device, index, 1)?;
        Ok(list[0].1.clone())
    }).await?;
    set_trezor_account(Some(TrezorAccount { index, address }))?;
    status()
}

/// Back to the key kept on this device.
pub fn use_device_key() -> Result<Value, String> {
    set_trezor_account(None)?;
    status()
}

fn keep(key: SigningKey) {
    touch();
    *UNLOCKED.lock().unwrap_or_else(|e| e.into_inner()) = Some(key);
}

/// New wallet from a fresh 12-word phrase. The phrase is returned once so the user can write it
/// down; it is not stored anywhere (only the encrypted key is).
/// What create returns: the address and, once, the phrase. The phrase is wiped when this is dropped.
#[derive(serde::Serialize)]
pub struct Created {
    address: String,
    #[serde(serialize_with = "serialize_secret")]
    phrase: zeroize::Zeroizing<String>,
}

fn serialize_secret<S: serde::Serializer>(value: &zeroize::Zeroizing<String>, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.serialize_str(value.as_str())
}

pub fn create(password: &str) -> Result<Created, String> {
    keystore::check_password(password)?;
    let path = wallet_path()?;
    if keystore::read_file(&path)?.is_some() { return Err("wallet_exists".into()); }
    let (phrase, key) = keystore::new_phrase()?;
    keystore::write_new_file(&path, &keystore::seal(&key, password, keystore::PBKDF2_ROUNDS)?)?;
    let address = address_of(&key);
    keep(key);
    Ok(Created { address, phrase })
}

pub fn import(secret: &str, password: &str) -> Result<Value, String> {
    keystore::check_password(password)?;
    let path = wallet_path()?;
    if keystore::read_file(&path)?.is_some() { return Err("wallet_exists".into()); }
    let key = keystore::key_from_secret(secret)?;
    keystore::write_new_file(&path, &keystore::seal(&key, password, keystore::PBKDF2_ROUNDS)?)?;
    let address = address_of(&key);
    keep(key);
    Ok(json!({ "address": address }))
}

pub fn unlock(password: &str) -> Result<Value, String> {
    let sealed = stored()?.ok_or("wallet_missing")?;
    let key = keystore::open(&sealed, password)?;
    let address = address_of(&key);
    keep(key);
    Ok(json!({ "address": address }))
}

pub fn lock() {
    *UNLOCKED.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

/// Removes the wallet file from this device after the password proves it is the owner's.
/// The recovery phrase (or private key) is the only way back afterwards.
pub fn remove(password: &str) -> Result<(), String> {
    let path = wallet_path()?;
    let sealed = keystore::read_file(&path)?.ok_or("wallet_missing")?;
    keystore::open(&sealed, password)?;
    lock();
    std::fs::remove_file(&path).map_err(|_| "wallet_store_unavailable".into())
}

// ------------------------------------------------------------------ RPC

fn hex_encode(bytes: &[u8]) -> String {
    format!("0x{}", keystore::hex(bytes))
}

fn hex_decode_fixed<const N: usize>(input: &str) -> Option<[u8; N]> {
    keystore::unhex(input)?.try_into().ok()
}

async fn rpc_call_at(endpoint: &str, method: &str, params: Value) -> Result<Value, String> {
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params }).to_string();
    let (status, text) = crate::realdex_fetch::rpc_post(endpoint, body).await.map_err(|_| "rpc_unreachable".to_owned())?;
    if status == 429 { return Err("rpc_rate_limited".into()); }
    let body: Value = serde_json::from_str(&text).map_err(|_| "rpc_bad_response".to_owned())?;
    if let Some(error) = body.get("error") {
        if matches!(error.get("code").and_then(Value::as_i64), Some(429 | -32005)) { return Err("rpc_rate_limited".into()); }
        let message: String = error.get("message").and_then(Value::as_str).unwrap_or("rpc_error").chars().take(200).collect();
        return Err(format!("rpc:{message}"));
    }
    body.get("result").cloned().ok_or_else(|| "rpc_bad_response".to_owned())
}

/// Tries each endpoint in order; an endpoint counts only after it reports the expected chain id.
async fn read_rpc_from<C, F>(chain_id: u64, endpoints: &[&str], method: &str, params: Value, mut call: C) -> Result<(String, Value), String>
where C: FnMut(String, String, Value) -> F, F: std::future::Future<Output = Result<Value, String>> {
    let mut last = "rpc_unreachable".to_owned();
    for endpoint in endpoints {
        match call(endpoint.to_string(), "eth_chainId".into(), json!([])).await {
            Ok(value) if fee_quantity_u64(&value).ok() == Some(chain_id) => {}
            Ok(_) => { last = "wallet_chain_mismatch".into(); continue; }
            Err(error) => { last = error; continue; }
        }
        match call(endpoint.to_string(), method.to_owned(), params.clone()).await {
            Ok(value) => return Ok((endpoint.to_string(), value)),
            Err(error) => last = error,
        }
    }
    Err(last)
}

async fn read_rpc(chain_id: u64, method: &str, params: Value) -> Result<(String, Value), String> {
    let chain = chain_info(chain_id).ok_or("wallet_chain_unsupported")?;
    read_rpc_from(chain_id, chain.rpcs, method, params, |endpoint, method, params| async move { rpc_call_at(&endpoint, &method, params).await }).await
}

fn quantity_decimal(value: &Value) -> Result<String, String> {
    fee_quantity(value).map(|v| v.to_string()).map_err(|_| "rpc_bad_response".into())
}

fn token_amount(value: &Value) -> Result<String, String> {
    let word = value.as_str().and_then(hex_decode_fixed::<32>).ok_or("rpc_bad_response")?;
    let (high, low) = word.split_at(16);
    if high.iter().any(|b| *b != 0) { return Err("rpc_bad_response".into()); }
    Ok(u128::from_be_bytes(low.try_into().expect("16 bytes")).to_string())
}

fn balance_of_data(address: &str) -> Result<String, String> {
    let bytes = address.strip_prefix("0x").filter(|b| b.len() == 40).and_then(hex_decode_fixed::<20>).ok_or("wallet_params_invalid")?;
    Ok(format!("0x70a08231{}{}", "0".repeat(24), keystore::hex(&bytes)))
}

/// Balance of the wallet on `chain_id`: the native coin when `token` is None, else an ERC-20.
/// Read-only; works while locked (the address is stored in the clear next to the sealed key).
pub async fn balance(chain_id: u64, token: Option<String>) -> Result<Value, String> {
    chain_info(chain_id).ok_or("wallet_chain_unsupported")?;
    let address = match trezor_account() { Some(account) => account.address, None => stored()?.ok_or("wallet_missing")?.address };
    let raw = match token {
        None => quantity_decimal(&read_rpc(chain_id, "eth_getBalance", json!([address, "latest"])).await?.1)?,
        Some(token) => {
            hex_decode_fixed::<20>(token.strip_prefix("0x").filter(|t| t.len() == 40).ok_or("wallet_params_invalid")?).ok_or("wallet_params_invalid")?;
            let call = json!([{ "to": token.to_ascii_lowercase(), "data": balance_of_data(&address)? }, "latest"]);
            token_amount(&read_rpc(chain_id, "eth_call", call).await?.1)?
        }
    };
    Ok(json!({ "chainId": chain_id, "raw": raw }))
}

// -------------------------------------------------------------- RLP/tx

fn rlp_item(bytes: &[u8]) -> Vec<u8> {
    if bytes.len() == 1 && bytes[0] < 0x80 { return bytes.to_vec(); }
    if bytes.len() <= 55 {
        let mut out = vec![0x80 + bytes.len() as u8];
        out.extend_from_slice(bytes);
        return out;
    }
    let len = bytes.len().to_be_bytes();
    let len = &len[len.iter().position(|b| *b != 0).unwrap_or(len.len() - 1)..];
    let mut out = vec![0xb7 + len.len() as u8];
    out.extend_from_slice(len);
    out.extend_from_slice(bytes);
    out
}

fn rlp_list(items: &[Vec<u8>]) -> Vec<u8> {
    let payload: Vec<u8> = items.concat();
    if payload.len() <= 55 {
        let mut out = vec![0xc0 + payload.len() as u8];
        out.extend_from_slice(&payload);
        return out;
    }
    let len = payload.len().to_be_bytes();
    let len = &len[len.iter().position(|b| *b != 0).unwrap_or(len.len() - 1)..];
    let mut out = vec![0xf7 + len.len() as u8];
    out.extend_from_slice(len);
    out.extend_from_slice(&payload);
    out
}

fn rlp_uint(value: u128) -> Vec<u8> {
    if value == 0 { return rlp_item(&[]); }
    let bytes = value.to_be_bytes();
    let start = bytes.iter().position(|b| *b != 0).unwrap_or(bytes.len() - 1);
    rlp_item(&bytes[start..])
}

fn validate_transaction(chain_id: u64, to: &str, value_hex: &str, data_hex: &str) -> Result<([u8; 20], u128, Vec<u8>), String> {
    chain_info(chain_id).ok_or("wallet_chain_unsupported")?;
    let to_bytes = to.strip_prefix("0x").filter(|v| v.len() == 40).and_then(hex_decode_fixed::<20>).ok_or("wallet_params_invalid")?;
    let value = value_hex.strip_prefix("0x")
        .filter(|v| !v.is_empty() && v.len() <= 32 && (*v == "0" || !v.starts_with('0')) && v.bytes().all(|b| b.is_ascii_hexdigit()))
        .and_then(|v| u128::from_str_radix(v, 16).ok()).ok_or("wallet_params_invalid")?;
    let data = data_hex.strip_prefix("0x")
        .filter(|d| d.len() <= MAX_CALLDATA_BYTES * 2 && d.len() % 2 == 0 && d.bytes().all(|b| b.is_ascii_hexdigit()))
        .and_then(keystore::unhex).ok_or("wallet_params_invalid")?;
    Ok((to_bytes, value, data))
}

#[derive(Clone)]
struct PreparedTransaction {
    chain_id: u64,
    endpoint: String,
    from: String,
    nonce: u64,
    to: String,
    to_bytes: [u8; 20],
    value: u128,
    data_hex: String,
    data: Vec<u8>,
    fees: ExecutionFees,
    deadline: Instant,
}

#[derive(Clone, Debug, PartialEq)]
struct ExecutionFees {
    gas_limit: u64,
    priority: u128,
    max_fee: u128,
    execution_cap: u128,
    value_and_execution_cap: u128,
}

fn fee_quantity(value: &Value) -> Result<u128, String> {
    value.as_str().and_then(|v| v.strip_prefix("0x"))
        .filter(|v| !v.is_empty() && v.len() <= 32 && (*v == "0" || !v.starts_with('0')) && v.bytes().all(|b| b.is_ascii_hexdigit()))
        .and_then(|v| u128::from_str_radix(v, 16).ok()).ok_or_else(|| "wallet_fee_unavailable".into())
}

fn fee_quantity_u64(value: &Value) -> Result<u64, String> {
    u64::try_from(fee_quantity(value)?).map_err(|_| "wallet_fee_unavailable".into())
}

fn execution_fees(estimate: u64, gas_price: u128, priority: u128, value: u128) -> Result<ExecutionFees, String> {
    let unavailable = || "wallet_fee_unavailable".to_owned();
    if estimate == 0 || gas_price == 0 { return Err(unavailable()); }
    let gas_limit = u64::try_from((u128::from(estimate) * 6 + 4) / 5).map_err(|_| unavailable())?;
    let max_fee = gas_price.checked_mul(2).and_then(|fee| fee.checked_add(priority)).ok_or_else(unavailable)?;
    let execution_cap = u128::from(gas_limit).checked_mul(max_fee).ok_or_else(unavailable)?;
    let value_and_execution_cap = value.checked_add(execution_cap).ok_or_else(unavailable)?;
    Ok(ExecutionFees { gas_limit, priority, max_fee, execution_cap, value_and_execution_cap })
}

fn native_amount(wei: u128) -> String {
    format!("{}.{:018}", wei / 1_000_000_000_000_000_000, wei % 1_000_000_000_000_000_000)
}

/// The page's own description, made inert: no control characters or line breaks, at most 200 characters.
fn app_description(summary: &str) -> String {
    summary.chars().map(|c| if c.is_control() { ' ' } else { c }).take(200).collect::<String>().trim().to_owned()
}

/// What the confirmation shows, built in Rust only. The unaudited warning comes first, then the
/// facts read from the transaction itself (with any approval decoded here), and only at the end
/// the page's description, marked as such. `full_calldata` is for the page's preview; the native
/// dialog shows the size, selector and hash of the calldata instead of thousands of hex digits.
fn confirm_text(prepared: &PreparedTransaction, approval: Option<&crate::approval::Approval>, summary: &str, on_trezor: bool, full_calldata: bool) -> Result<String, String> {
    let chain = chain_info(prepared.chain_id).ok_or("wallet_chain_unsupported")?;
    let fees = &prepared.fees;
    let device = if on_trezor { "このあと Trezor の画面に同じ宛先・数量が出ます。本体で確かめて承認してください。\n" } else { "" };
    let approval = approval.map(crate::approval::describe).unwrap_or_default();
    let calldata = if full_calldata {
        format!("calldata {} bytes:\n{}", prepared.data.len(), prepared.data_hex)
    } else {
        let selector = prepared.data.get(..4).map(keystore::hex).unwrap_or_default();
        format!("calldata {} bytes (先頭 0x{selector}, keccak256 0x{})", prepared.data.len(), keystore::hex(&keccak256(&prepared.data)))
    };
    let detail = format!(
        "【未監査・本物の資産】RealDEX は未監査のプログラムです。本物の資産が動きます。ネットワーク・宛先・数量を確かめてから承認してください。\n{device}\nネットワーク {} (chain ID {})\n送信元 {}\n宛先 {}\n数量 {} wei ({} {})\n{approval}nonce {}\nガス上限 {}\n優先手数料 {} wei/gas\n最大手数料 {} wei/gas\n実行ガス代の上限 {} wei ({} {})\n数量と実行ガス代の合計上限 {} wei ({} {})\nガス代はネットワークに払う分だけです。RealDEX は手数料を取りません。L1データ料は含みません。\n{calldata}\n\nアプリの説明（参考）: {}",
        chain.name, chain.id, prepared.from, prepared.to, prepared.value, native_amount(prepared.value), chain.symbol, prepared.nonce,
        fees.gas_limit, fees.priority, fees.max_fee, fees.execution_cap, native_amount(fees.execution_cap), chain.symbol,
        fees.value_and_execution_cap, native_amount(fees.value_and_execution_cap), chain.symbol, app_description(summary),
    );
    if detail.len() > MAX_CONFIRM_TEXT_BYTES { return Err("wallet_params_invalid".into()); }
    Ok(detail)
}

#[allow(clippy::too_many_arguments)]
async fn prepare_transaction_with<R, F, N>(chain_id: u64, to: &str, value_hex: &str, data_hex: &str, endpoint: String, from: String, mut rpc: R, now: N) -> Result<PreparedTransaction, String>
where R: FnMut(&'static str, Value) -> F, F: std::future::Future<Output = Result<Value, String>>, N: FnOnce() -> Instant {
    let (to_bytes, value, data) = validate_transaction(chain_id, to, value_hex, data_hex)?;
    let unavailable = |_| "wallet_fee_unavailable".to_owned();
    let rpc_chain = fee_quantity_u64(&rpc("eth_chainId", json!([])).await.map_err(unavailable)?)?;
    if rpc_chain != chain_id { return Err("wallet_fee_unavailable".into()); }
    let nonce = fee_quantity_u64(&rpc("eth_getTransactionCount", json!([from.as_str(), "pending"])).await.map_err(unavailable)?)?;
    let gas_price = fee_quantity(&rpc("eth_gasPrice", json!([])).await.map_err(unavailable)?)?;
    if gas_price == 0 { return Err("wallet_fee_unavailable".into()); }
    let priority = rpc("eth_maxPriorityFeePerGas", json!([])).await.ok().and_then(|v| fee_quantity(&v).ok()).unwrap_or(gas_price / 5);
    let max_fee = gas_price.checked_mul(2).and_then(|fee| fee.checked_add(priority)).ok_or("wallet_fee_unavailable")?;
    let estimate = json!({ "from": from.as_str(), "to": to, "value": value_hex, "data": data_hex, "nonce": format!("0x{nonce:x}"), "type": "0x2", "maxFeePerGas": format!("0x{max_fee:x}"), "maxPriorityFeePerGas": format!("0x{priority:x}") });
    let gas = fee_quantity_u64(&rpc("eth_estimateGas", json!([estimate])).await.map_err(unavailable)?)?;
    let fees = execution_fees(gas, gas_price, priority, value)?;
    let deadline = now().checked_add(CONFIRM_TTL).ok_or("wallet_fee_unavailable")?;
    Ok(PreparedTransaction { chain_id, endpoint, from, nonce, to: to.to_ascii_lowercase(), to_bytes, value, data_hex: data_hex.to_owned(), data, fees, deadline })
}

async fn verified_endpoint(chain_id: u64) -> Result<String, String> {
    read_rpc(chain_id, "eth_chainId", json!([])).await.map(|(endpoint, _)| endpoint)
}

fn prepared_fields(prepared: &PreparedTransaction) -> Vec<Vec<u8>> {
    vec![rlp_uint(prepared.chain_id as u128), rlp_uint(prepared.nonce as u128), rlp_uint(prepared.fees.priority), rlp_uint(prepared.fees.max_fee), rlp_uint(prepared.fees.gas_limit as u128), rlp_item(&prepared.to_bytes), rlp_uint(prepared.value), rlp_item(&prepared.data), rlp_list(&[])]
}

fn unsigned_prepared(prepared: &PreparedTransaction) -> Vec<u8> {
    [vec![0x02], rlp_list(&prepared_fields(prepared))].concat()
}

fn rlp_integer_bytes(bytes: &[u8]) -> Vec<u8> {
    rlp_item(&bytes[bytes.iter().position(|b| *b != 0).unwrap_or(bytes.len())..])
}

fn signed_prepared_fields(prepared: &PreparedTransaction, r: &[u8], s: &[u8], odd: bool) -> Vec<Vec<u8>> {
    let mut fields = prepared_fields(prepared);
    fields.extend([rlp_uint(odd as u128), rlp_integer_bytes(r), rlp_integer_bytes(s)]);
    fields
}

fn sign_prepared(prepared: &PreparedTransaction, key: &SigningKey) -> Vec<u8> {
    let (signature, recovery) = key.sign_prehash_recoverable(&keccak256(&unsigned_prepared(prepared))).expect("signing cannot fail");
    let bytes = signature.to_bytes();
    let fields = signed_prepared_fields(prepared, &bytes[..32], &bytes[32..], recovery.is_y_odd());
    [vec![0x02], rlp_list(&fields)].concat()
}

/// Signs and submits only if the confirmation window is still open and the account and nonce are
/// still the ones that were shown.
async fn execute_prepared<R, RF, S, SF, T, TF, N>(prepared: &PreparedTransaction, read: R, sign: S, submit: T, now: N) -> Result<String, String>
where R: FnOnce() -> RF, RF: std::future::Future<Output = Result<(String, u64), String>>, S: FnOnce(&PreparedTransaction) -> SF, SF: std::future::Future<Output = Result<Vec<u8>, String>>, T: FnOnce(Vec<u8>) -> TF, TF: std::future::Future<Output = Result<String, String>>, N: Fn() -> Instant {
    if now() >= prepared.deadline { return Err("wallet_fee_expired".into()); }
    let (from, nonce) = read().await.map_err(|_| "wallet_fee_unavailable")?;
    if now() >= prepared.deadline { return Err("wallet_fee_expired".into()); }
    if from != prepared.from || nonce != prepared.nonce { return Err("wallet_fee_stale".into()); }
    let raw = sign(prepared).await?;
    submit(raw).await
}

/// The transaction as the Trezor receives it.
fn device_tx(prepared: &PreparedTransaction) -> crate::trezor::DeviceTx {
    use crate::trezor::minimal_be;
    crate::trezor::DeviceTx {
        chain_id: prepared.chain_id,
        nonce: minimal_be(u128::from(prepared.nonce)),
        gas_limit: minimal_be(u128::from(prepared.fees.gas_limit)),
        max_fee: minimal_be(prepared.fees.max_fee),
        max_priority_fee: minimal_be(prepared.fees.priority),
        to: prepared.to.clone(),
        value: minimal_be(prepared.value),
        data: prepared.data.clone(),
    }
}

/// The unsigned EIP-1559 payload built from what the device was sent (used to check its signature).
pub(crate) fn unsigned_from_device_tx(tx: &crate::trezor::DeviceTx) -> Vec<u8> {
    let to = tx.to.strip_prefix("0x").and_then(hex_decode_fixed::<20>).unwrap_or([0; 20]);
    let fields = vec![rlp_uint(u128::from(tx.chain_id)), rlp_integer_bytes(&tx.nonce), rlp_integer_bytes(&tx.max_priority_fee), rlp_integer_bytes(&tx.max_fee), rlp_integer_bytes(&tx.gas_limit), rlp_item(&to), rlp_integer_bytes(&tx.value), rlp_item(&tx.data), rlp_list(&[])];
    [vec![0x02], rlp_list(&fields)].concat()
}

/// Asks the device to sign exactly `prepared`, then accepts the signature only if it is for the
/// transaction that was shown and recovers to the account's address.
fn trezor_sign(device: &mut dyn crate::trezor::Device, account: &TrezorAccount, prepared: &PreparedTransaction) -> Result<Vec<u8>, String> {
    let tx = device_tx(prepared);
    let unsigned = unsigned_prepared(prepared);
    if unsigned_from_device_tx(&tx) != unsigned { return Err("trezor_failed".into()); }
    let (v, r, s) = device.sign_eip1559(&crate::trezor::path(account.index)?, &tx)?;
    let odd = crate::trezor::parity(v, prepared.chain_id)?;
    let signature = k256::ecdsa::Signature::from_scalars(r, s).map_err(|_| "trezor_signature_invalid")?;
    let recovery = k256::ecdsa::RecoveryId::new(odd, false);
    let recovered = k256::ecdsa::VerifyingKey::recover_from_prehash(&keccak256(&unsigned), &signature, recovery).map_err(|_| "trezor_signature_invalid")?;
    let public = recovered.to_encoded_point(false);
    if format!("0x{}", keystore::hex(&keccak256(&public.as_bytes()[1..])[12..])) != account.address {
        return Err("trezor_wrong_account".into());
    }
    Ok([vec![0x02], rlp_list(&signed_prepared_fields(prepared, &r, &s, odd))].concat())
}

async fn send_prepared(prepared: &PreparedTransaction) -> Result<String, String> {
    execute_prepared(prepared, || async {
        let from = match active_signer()? { Signer::Trezor(account) => account.address, Signer::Key(key) => address_of(&key) };
        let nonce = fee_quantity_u64(&rpc_call_at(&prepared.endpoint, "eth_getTransactionCount", json!([from.as_str(), "pending"])).await?)?;
        Ok((from, nonce))
    }, |prepared| {
        let signer = active_signer();
        let snapshot = prepared.clone();
        async move {
            match signer? {
                Signer::Key(key) => Ok(sign_prepared(&snapshot, &key)),
                Signer::Trezor(account) => crate::trezor::with_usb(move |device| trezor_sign(device, &account, &snapshot)).await,
            }
        }
    }, |raw| async move {
        rpc_call_at(&prepared.endpoint, "eth_sendRawTransaction", json!([hex_encode(&raw)])).await?
            .as_str().map(str::to_owned).ok_or_else(|| "rpc_bad_response".to_owned())
    }, Instant::now).await
}

/// One contract call (an approval for this amount, a swap, a bridge step). The swap screen builds
/// and re-proves the calldata on the device; the wallet only checks its shape, prepares fees,
/// shows everything and signs after an explicit approval.
pub async fn send_contract_confirmed(app: &AppHandle, chain_id: u64, to: &str, value_wei_hex: &str, data_hex: &str, summary: &str) -> Result<String, String> {
    ensure_selected(chain_id)?;
    let (_, _, data) = validate_transaction(chain_id, to, value_wei_hex, data_hex)?;
    let approval = crate::approval::check(to, &data)?;
    let _operation = CONFIRMED_OPERATION.try_lock().map_err(|_| "wallet_confirm_busy")?;
    let (from, on_trezor) = match active_signer()? { Signer::Trezor(account) => (account.address, true), Signer::Key(key) => (address_of(&key), false) };
    let endpoint = verified_endpoint(chain_id).await.map_err(|_| "wallet_fee_unavailable")?;
    let rpc_endpoint = endpoint.clone();
    let prepared = prepare_transaction_with(chain_id, to, value_wei_hex, data_hex, endpoint, from, |method, params| { let e = rpc_endpoint.clone(); async move { rpc_call_at(&e, method, params).await } }, Instant::now).await?;
    let preview = confirm_text(&prepared, approval.as_ref(), summary, on_trezor, true)?;
    let text = confirm_text(&prepared, approval.as_ref(), summary, on_trezor, false)?;
    // The page gets a read-only preview. It cannot answer: the decision is the native dialog's.
    let _ = app.emit_to("main", "wallet-confirm-preview", json!({ "summary": app_description(summary), "detail": preview }));
    let approved = native_confirm(app, text).await;
    let _ = app.emit_to("main", "wallet-confirm-closed", json!({}));
    if !approved || Instant::now() >= prepared.deadline {
        return Err(if approved { "wallet_fee_expired" } else { "wallet_user_rejected" }.into());
    }
    touch();
    send_prepared(&prepared).await
}

// ------------------------------------------------------- confirmation

/// The operating system's own message box, owned by the main window. Its text and buttons come
/// only from Rust; the page cannot see, press or answer it. Anything but OK refuses.
async fn native_confirm(app: &AppHandle, text: String) -> bool {
    use tauri::Manager;
    let window = app.get_webview_window("main");
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::MessageDialog::new()
            .set_level(rfd::MessageLevel::Warning)
            .set_title("RealDEX — 署名の確認")
            .set_description(format!("{text}\n\nOK を押すと署名して送信します。"))
            .set_buttons(rfd::MessageButtons::OkCancel);
        if let Some(window) = window.as_ref() { dialog = dialog.set_parent(window); }
        matches!(dialog.show(), rfd::MessageDialogResult::Ok)
    }).await.unwrap_or(false)
}

#[cfg(test)]
#[path = "wallet_tests.rs"]
mod tests;
