//! Wallet tests. Fixed or generated in-memory keys only; no network, no real settings or wallet file.

use super::*;
use std::future::ready;

const ADDRESS: &str = "0x1111111111111111111111111111111111111111";

fn fixture(chain_id: u64, now: Instant) -> PreparedTransaction {
    PreparedTransaction {
        chain_id, endpoint: "https://frozen.invalid".into(), from: ADDRESS.into(), nonce: 7,
        to: ADDRESS.into(), to_bytes: [0x11; 20], value: 100, data_hex: "0x1234".into(), data: vec![0x12, 0x34],
        fees: execution_fees(21000, 20_000_000_000, 2_000_000_000, 100).unwrap(), deadline: now + CONFIRM_TTL,
    }
}

#[test]
fn chains_are_the_swap_chains_and_every_rpc_is_on_the_fetch_list() {
    let source = include_str!("../../ui/rail-swap.mjs");
    let line = source.lines().find(|l| l.starts_with("export const SWAP_CHAIN_IDS = [")).unwrap();
    let mut swap: Vec<u64> = line[line.find('[').unwrap() + 1..line.find(']').unwrap()].split(',').map(|n| n.trim().parse().unwrap()).collect();
    let mut ours: Vec<u64> = CHAINS.iter().map(|c| c.id).collect();
    swap.sort();
    ours.sort();
    assert_eq!(ours, swap);
    let engine = include_str!("../../engine/v2-route.ts");
    let line = engine.lines().find(|l| l.starts_with("export const V2_EXECUTION_CHAIN_IDS")).unwrap();
    let execution: Vec<u64> = line[line.find("([").unwrap() + 2..line.find("])").unwrap()].split(',').map(|n| n.trim().parse().unwrap()).collect();
    for chain in CHAINS {
        assert!(execution.contains(&chain.id), "{} is not an execution chain", chain.id);
        assert!(chain.rpcs.len() >= 2, "{}", chain.id);
        for rpc in chain.rpcs {
            assert!(crate::realdex_fetch::rpc_allowed(rpc), "{rpc}");
        }
    }
    assert_eq!(chain_info(DEFAULT_CHAIN).unwrap().name, "Avalanche C-Chain");
}

#[test]
fn stored_settings_fall_back_to_avalanche() {
    assert_eq!(Settings::parse("{\"chainId\":8453}").chain_id, 8453);
    for text in ["", "{}", "{\"chainId\":43113}", "{\"chainId\":56}", "{\"chainId\":8453,\"developer\":true}"] {
        assert_eq!(Settings::parse(text), Settings::DEFAULT, "{text}");
    }
}

#[test]
fn a_call_for_another_chain_is_never_switched_silently() {
    let selected = current_chain();
    let other = CHAINS.iter().find(|c| c.id != selected).unwrap().id;
    assert_eq!(ensure_selected(other).unwrap_err(), format!("wallet_chain_switch_required:{other}"));
    assert_eq!(ensure_selected(56).unwrap_err(), "wallet_chain_unsupported");
    assert!(ensure_selected(selected).is_ok());
}

#[test]
fn fees_match_independent_literal_rlp_reference_and_decimal_cap() {
    let prepared = fixture(80002, Instant::now());
    assert_eq!(hex_encode(&unsigned_prepared(&prepared)), "0x02ed830138820784773594008509c765240082627094111111111111111111111111111111111111111164821234c0");
    assert_eq!(prepared.fees.gas_limit, 25200);
    assert_eq!(prepared.fees.max_fee, 42_000_000_000);
    assert_eq!(prepared.fees.execution_cap, 1_058_400_000_000_000);
    assert_eq!(native_amount(prepared.fees.execution_cap), "0.001058400000000000");
    let mut one = [0; 32];
    one[31] = 1;
    let mut s_scalar = [0; 32];
    s_scalar[31] = 0x80;
    let fields = signed_prepared_fields(&prepared, &one, &s_scalar, true);
    assert_eq!(hex_encode(&[vec![0x02], rlp_list(&fields)].concat()), "0x02f1830138820784773594008509c765240082627094111111111111111111111111111111111111111164821234c001018180");
}

#[test]
fn fee_overflows_and_noncanonical_quantities_fail_closed() {
    for (gas, price, priority, value) in [(0, 1, 0, 0), (1, 0, 0, 0), (u64::MAX, 1, 0, 0), (1, u128::MAX, 0, 0), (1, 1, 0, u128::MAX)] {
        assert_eq!(execution_fees(gas, price, priority, value).unwrap_err(), "wallet_fee_unavailable");
    }
    for value in [json!("0x"), json!("0x00"), json!("0x01"), json!(" 0x1"), json!("0X1"), json!(1), Value::Null] {
        assert!(fee_quantity(&value).is_err(), "{value}");
    }
}

#[test]
fn every_chain_signs_its_own_id_and_the_signer_is_recoverable() {
    let key = SigningKey::random(&mut rand::rngs::OsRng);
    for chain in CHAINS {
        let prepared = fixture(chain.id, Instant::now());
        let unsigned = unsigned_prepared(&prepared);
        let raw = sign_prepared(&prepared, &key);
        assert_eq!(raw[0], 0x02);
        // The signature recovers to the key's address over the unsigned digest, which starts with the chain id.
        let (sig, rec) = key.sign_prehash_recoverable(&keccak256(&unsigned)).unwrap();
        let recovered = k256::ecdsa::VerifyingKey::recover_from_prehash(&keccak256(&unsigned), &sig, rec).unwrap();
        assert_eq!(recovered, *key.verifying_key());
        assert_eq!(&unsigned[2..2 + rlp_uint(u128::from(chain.id)).len()], rlp_uint(u128::from(chain.id)).as_slice(), "{}", chain.id);
    }
}

#[test]
fn the_confirmation_text_puts_the_unaudited_warning_first_and_states_everything() {
    for chain in CHAINS {
        let prepared = fixture(chain.id, Instant::now());
        let detail = confirm_text(&prepared, None, "交換・ブリッジ：交換（Avalanche）\n【偽の見出し】", false, true).unwrap();
        assert!(detail.starts_with("【未監査・本物の資産】"), "{}", chain.id);
        assert!(detail.ends_with("アプリの説明（参考）: 交換・ブリッジ：交換（Avalanche） 【偽の見出し】"), "the page's text is last, on one line");
        assert_eq!(detail.matches("【未監査").count(), 1);
        assert!(detail.contains(&format!("ネットワーク {} (chain ID {})", chain.name, chain.id)));
        assert!(detail.contains(&format!("宛先 {ADDRESS}")));
        assert!(detail.contains(&format!("数量 100 wei (0.000000000000000100 {})", chain.symbol)));
        assert!(detail.contains("RealDEX は手数料を取りません"));
        assert!(detail.contains("calldata 2 bytes:\n0x1234\n"));
        let native = confirm_text(&prepared, None, "s", false, false).unwrap();
        assert!(native.contains(&format!("calldata 2 bytes (先頭 0x, keccak256 0x{})", keystore::hex(&keccak256(&[0x12, 0x34])))));
    }
}

#[test]
fn the_native_dialog_shows_the_approval_decoded_in_rust() {
    let mut prepared = fixture(43_114, Instant::now());
    let mut data = crate::approval::ERC20_APPROVE.to_vec();
    data.extend([0u8; 12]); data.extend([0x22u8; 20]);
    data.extend([0u8; 28]); data.extend(1_000_000u32.to_be_bytes());
    let approval = crate::approval::check(&prepared.to, &data).unwrap();
    prepared.data_hex = format!("0x{}", keystore::hex(&data)); prepared.data = data;
    let text = confirm_text(&prepared, approval.as_ref(), "承認", false, false).unwrap();
    let decoded = text.find("承認の内容 (approve)").unwrap();
    assert!(text.find("【未監査").unwrap() < decoded && decoded < text.find("アプリの説明").unwrap());
    assert!(text.contains(&format!("トークン {ADDRESS}")) && text.contains("使う相手 0x2222222222222222222222222222222222222222") && text.contains("数量 1000000（"));
    assert!(text.contains("先頭 0x095ea7b3"));
}

#[test]
fn the_device_key_locks_after_fifteen_idle_minutes() {
    let now = Instant::now();
    assert!(idle_expired(None, now));
    assert!(!idle_expired(Some(now), now + IDLE_LOCK - Duration::from_secs(1)));
    assert!(idle_expired(Some(now), now + IDLE_LOCK));
}

#[test]
fn malformed_transactions_never_reach_confirmation() {
    assert!(validate_transaction(43_114, ADDRESS, "0x0", "0x").is_ok());
    for (chain, to, value, data) in [
        (56, ADDRESS, "0x0", "0x"),
        (43_113, ADDRESS, "0x0", "0x"),
        (43_114, "0x11", "0x0", "0x"),
        (43_114, ADDRESS, "0x00", "0x"),
        (43_114, ADDRESS, "1", "0x"),
        (43_114, ADDRESS, "0x0", "0x1"),
        (43_114, ADDRESS, "0x0", "0xzz"),
    ] {
        assert!(validate_transaction(chain, to, value, data).is_err(), "{chain} {to} {value} {data}");
    }
    let too_long = format!("0x{}", "00".repeat(MAX_CALLDATA_BYTES + 1));
    assert!(validate_transaction(43_114, ADDRESS, "0x0", &too_long).is_err());
}

#[tokio::test]
async fn preparation_refuses_an_rpc_on_another_chain() {
    let reply = |chain: &'static str| move |method: &'static str, _| ready(Ok(json!(match method {
        "eth_chainId" => chain,
        "eth_getTransactionCount" => "0x3",
        "eth_gasPrice" => "0x4a817c800",
        "eth_maxPriorityFeePerGas" => "0x77359400",
        "eth_estimateGas" => "0x5208",
        _ => panic!("unexpected {method}"),
    })));
    let ok = prepare_transaction_with(43_114, ADDRESS, "0x64", "0x", "e".into(), ADDRESS.into(), reply("0xa86a"), Instant::now).await.unwrap();
    assert_eq!((ok.nonce, ok.fees.gas_limit), (3, 25200));
    let wrong = prepare_transaction_with(43_114, ADDRESS, "0x64", "0x", "e".into(), ADDRESS.into(), reply("0x1"), Instant::now).await;
    assert_eq!(wrong.err().unwrap(), "wallet_fee_unavailable");
}

#[tokio::test]
async fn reads_skip_endpoints_on_the_wrong_chain_and_fail_closed_when_none_match() {
    let call = |endpoint: String, method: String, _| ready(match (endpoint.as_str(), method.as_str()) {
        ("a", "eth_chainId") => Ok(json!("0x1")),
        ("b", "eth_chainId") => Err("rpc_rate_limited".into()),
        ("c", "eth_chainId") => Ok(json!("0xa86a")),
        ("c", _) => Ok(json!("0x10")),
        _ => Err("rpc_unreachable".into()),
    });
    let (endpoint, value) = read_rpc_from(43_114, &["a", "b", "c"], "eth_getBalance", json!([]), call).await.unwrap();
    assert_eq!((endpoint.as_str(), value), ("c", json!("0x10")));
    assert!(read_rpc_from(43_114, &["a", "b"], "eth_getBalance", json!([]), call).await.is_err());
}

#[tokio::test]
async fn signing_needs_the_same_account_and_nonce_inside_the_window() {
    let now = Instant::now();
    let prepared = fixture(43_114, now);
    let sent = execute_prepared(&prepared, || ready(Ok((ADDRESS.to_owned(), 7))), |_| ready(Ok(vec![1])), |raw| ready(Ok(format!("{raw:?}"))), || now).await;
    assert_eq!(sent.unwrap(), "[1]");
    let stale = execute_prepared(&prepared, || ready(Ok((ADDRESS.to_owned(), 8))), |_| -> std::future::Ready<Result<Vec<u8>, String>> { panic!("must not sign") }, |_| ready(Ok(String::new())), || now).await;
    assert_eq!(stale.unwrap_err(), "wallet_fee_stale");
    let late = execute_prepared(&prepared, || ready(Ok((ADDRESS.to_owned(), 7))), |_| -> std::future::Ready<Result<Vec<u8>, String>> { panic!("must not sign") }, |_| ready(Ok(String::new())), || now + CONFIRM_TTL).await;
    assert_eq!(late.unwrap_err(), "wallet_fee_expired");
}

#[test]
fn balance_helpers_reject_malformed_answers() {
    assert_eq!(token_amount(&json!(format!("0x{:064x}", 5u8))).unwrap(), "5");
    assert!(token_amount(&json!(format!("0x{}", "f".repeat(64)))).is_err());
    assert!(token_amount(&json!("0x05")).is_err());
    assert_eq!(balance_of_data(ADDRESS).unwrap(), format!("0x70a08231{}{}", "0".repeat(24), &ADDRESS[2..]));
    assert!(balance_of_data("0x11").is_err());
}

// ---------------------------------------------------------------- Trezor (mock transport)

use crate::trezor::{self, mock::Mock};

fn trezor_account_for(index: u32) -> TrezorAccount {
    TrezorAccount { index, address: address_of(&Mock::key(index)) }
}

fn prepared_from(account: &TrezorAccount, chain_id: u64, data: Vec<u8>) -> PreparedTransaction {
    PreparedTransaction {
        chain_id, endpoint: "https://frozen.invalid".into(), from: account.address.clone(), nonce: 300,
        to: ADDRESS.into(), to_bytes: [0x11; 20], value: 0, data_hex: hex_encode(&data), data,
        fees: execution_fees(150_000, 25_000_000_000, 1_000_000_000, 0).unwrap(), deadline: Instant::now() + CONFIRM_TTL,
    }
}

#[test]
fn trezor_accounts_use_the_standard_path_and_report_lower_case_addresses() {
    assert_eq!(trezor::path(0).unwrap(), vec![0x8000_002c, 0x8000_003c, 0x8000_0000, 0, 0]);
    assert_eq!(trezor::path(7).unwrap()[4], 7);
    assert!(trezor::path(trezor::MAX_INDEX + 1).is_err());
    let mut device = Mock::new();
    let list = trezor::accounts(&mut device, 0, 3).unwrap();
    assert_eq!(list.iter().map(|(i, _)| *i).collect::<Vec<_>>(), vec![0, 1, 2]);
    assert_eq!(list[1].1, address_of(&Mock::key(1)));
    assert!(trezor::accounts(&mut device, 0, 0).is_err());
    assert!(trezor::accounts(&mut device, 0, 11).is_err());
    assert!(trezor::accounts(&mut device, trezor::MAX_INDEX, 2).is_err());
}

#[test]
fn a_trezor_signature_is_checked_and_assembled_into_the_shown_transaction() {
    let account = trezor_account_for(2);
    // An exact-amount ERC-20 approve: approve(spender, 1000 USDC).
    let mut data = hex_decode_fixed::<4>("0x095ea7b3").unwrap().to_vec();
    data.extend([0u8; 12]); data.extend([0x22u8; 20]);
    data.extend([0u8; 16]); data.extend(1_000_000_000u128.to_be_bytes());
    for chain in CHAINS {
        for eip155_v in [true, false] {
            let prepared = prepared_from(&account, chain.id, data.clone());
            let mut device = Mock::new();
            device.eip155_v = eip155_v;
            let raw = trezor_sign(&mut device, &account, &prepared).unwrap();
            // The device saw exactly the transaction that was shown: same chain, nonce, fees, recipient, value and calldata.
            assert_eq!(device.seen.len(), 1);
            assert_eq!(unsigned_from_device_tx(&device.seen[0]), unsigned_prepared(&prepared));
            assert_eq!(device.seen[0].data, data);
            assert_eq!(device.seen[0].chain_id, chain.id);
            // The broadcast bytes are the shown fields plus a signature that recovers to the account.
            let key_raw = sign_prepared(&prepared, &Mock::key(2));
            assert_eq!(raw, key_raw, "{} {eip155_v}", chain.id);
        }
    }
}

#[test]
fn a_trezor_that_signs_for_another_account_or_fails_is_refused() {
    let account = trezor_account_for(0);
    let prepared = prepared_from(&account, 43_114, vec![]);
    let mut other = Mock::new();
    other.wrong_key = Some(Mock::key(5));
    assert_eq!(trezor_sign(&mut other, &account, &prepared).unwrap_err(), "trezor_wrong_account");
    for code in ["trezor_missing", "trezor_locked", "trezor_rejected", "trezor_not_unique"] {
        let mut device = Mock::new();
        device.fail = Some(code);
        assert_eq!(trezor_sign(&mut device, &account, &prepared).unwrap_err(), code);
        assert_eq!(trezor::accounts(&mut device, 0, 1).unwrap_err(), code);
    }
}

#[test]
fn trezor_v_values_outside_the_two_known_forms_are_refused() {
    assert_eq!(trezor::parity(0, 1), Ok(false));
    assert_eq!(trezor::parity(1, 1), Ok(true));
    assert_eq!(trezor::parity(27, 1), Ok(false));
    assert_eq!(trezor::parity(28, 1), Ok(true));
    assert_eq!(trezor::parity(43_114 * 2 + 35, 43_114), Ok(false));
    assert_eq!(trezor::parity(43_114 * 2 + 36, 43_114), Ok(true));
    for v in [2, 26, 29, 37, 43_114 * 2 + 37] {
        assert!(trezor::parity(v, 43_114).is_err(), "{v}");
    }
}

#[test]
fn the_trezor_confirmation_says_the_device_screen_comes_next() {
    let account = trezor_account_for(0);
    let detail = confirm_text(&prepared_from(&account, 43_114, vec![]), None, "s", true, false).unwrap();
    assert!(detail.starts_with("【未監査・本物の資産】"));
    assert!(detail.contains("Trezor の画面"));
    assert!(!confirm_text(&prepared_from(&account, 43_114, vec![]), None, "s", false, false).unwrap().contains("Trezor"));
}

#[test]
fn the_stored_trezor_choice_is_public_data_only() {
    let account = trezor_account_for(3);
    let text = serde_json::to_string(&account).unwrap();
    assert_eq!(text, format!("{{\"index\":3,\"address\":\"{}\"}}", account.address));
    assert!(serde_json::from_str::<TrezorAccount>("{\"index\":3,\"address\":\"0x1\",\"xpub\":\"x\"}").is_err());
}
