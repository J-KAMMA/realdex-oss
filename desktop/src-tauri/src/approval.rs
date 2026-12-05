//! Approvals checked on the Rust side, whatever the page asked for. The swap screen builds exact
//! approvals; this module makes sure no transaction this app signs can grant an unlimited or
//! all-token allowance, even if the page's code were changed.
//!
//! Recognised calls (by selector, with the exact ABI length):
//! - ERC-20 `approve(address,uint256)` 0x095ea7b3 and `increaseAllowance(address,uint256)` 0x39509351
//! - Permit2 `approve(address token,address spender,uint160 amount,uint48 expiration)` 0x87517c45
//! - `setApprovalForAll(address,bool)` 0xa22cb465 (only `false`, i.e. revoking, is allowed)
//!
//! Refused amounts: 2^256-1, 2^160-1, and anything at or above 2^255.

pub const ERC20_APPROVE: [u8; 4] = [0x09, 0x5e, 0xa7, 0xb3];
pub const INCREASE_ALLOWANCE: [u8; 4] = [0x39, 0x50, 0x93, 0x51];
pub const PERMIT2_APPROVE: [u8; 4] = [0x87, 0x51, 0x7c, 0x45];
pub const SET_APPROVAL_FOR_ALL: [u8; 4] = [0xa2, 0x2c, 0xb4, 0x65];

#[derive(Debug, PartialEq)]
pub enum Approval {
    /// ERC-20 approve or increaseAllowance on `token` (the transaction's target).
    Token { kind: &'static str, token: String, spender: String, amount: [u8; 32] },
    /// Permit2's own allowance for `token`.
    Permit2 { token: String, spender: String, amount: [u8; 32], expiration: u64 },
    /// setApprovalForAll(operator, false).
    RevokeAll { collection: String, operator: String },
}

fn word(data: &[u8], index: usize) -> &[u8; 32] {
    <&[u8; 32]>::try_from(&data[4 + 32 * index..4 + 32 * (index + 1)]).expect("length checked")
}

fn address(word: &[u8; 32]) -> Result<String, String> {
    if word[..12].iter().any(|b| *b != 0) { return Err("wallet_params_invalid".into()); }
    Ok(format!("0x{}", crate::keystore::hex(&word[12..])))
}

/// True for the amounts that mean "no limit" in practice.
pub fn is_unlimited(amount: &[u8; 32]) -> bool {
    let max256 = amount.iter().all(|b| *b == 0xff);
    let max160 = amount[..12].iter().all(|b| *b == 0) && amount[12..].iter().all(|b| *b == 0xff);
    max256 || max160 || amount[0] & 0x80 != 0
}

/// Decodes an approval, or `None` for any other call. Refuses unlimited or all-token approvals
/// and malformed approval calldata.
pub fn check(to: &str, data: &[u8]) -> Result<Option<Approval>, String> {
    if data.len() < 4 { return Ok(None); }
    let selector: [u8; 4] = data[..4].try_into().expect("length checked");
    let invalid = || Err("wallet_params_invalid".to_string());
    let unlimited = || Err("wallet_approval_unlimited".to_string());
    match selector {
        ERC20_APPROVE | INCREASE_ALLOWANCE => {
            if data.len() != 4 + 64 { return invalid(); }
            let amount = *word(data, 1);
            if is_unlimited(&amount) { return unlimited(); }
            let kind = if selector == ERC20_APPROVE { "approve" } else { "increaseAllowance" };
            Ok(Some(Approval::Token { kind, token: to.to_ascii_lowercase(), spender: address(word(data, 0))?, amount }))
        }
        PERMIT2_APPROVE => {
            if data.len() != 4 + 128 { return invalid(); }
            let amount = *word(data, 2);
            if amount[..12].iter().any(|b| *b != 0) { return invalid(); }
            if is_unlimited(&amount) { return unlimited(); }
            let expiry = word(data, 3);
            if expiry[..26].iter().any(|b| *b != 0) { return invalid(); }
            let expiration = expiry[26..].iter().fold(0u64, |acc, b| (acc << 8) | u64::from(*b));
            Ok(Some(Approval::Permit2 { token: address(word(data, 0))?, spender: address(word(data, 1))?, amount, expiration }))
        }
        SET_APPROVAL_FOR_ALL => {
            if data.len() != 4 + 64 { return invalid(); }
            let flag = word(data, 1);
            if flag[..31].iter().any(|b| *b != 0) || flag[31] > 1 { return invalid(); }
            if flag[31] == 1 { return unlimited(); }
            Ok(Some(Approval::RevokeAll { collection: to.to_ascii_lowercase(), operator: address(word(data, 0))? }))
        }
        _ => Ok(None),
    }
}

/// A 256-bit big-endian integer in decimal.
pub fn decimal(amount: &[u8; 32]) -> String {
    let mut digits = Vec::new();
    let mut n = *amount;
    while n.iter().any(|b| *b != 0) {
        let mut rem = 0u32;
        for byte in n.iter_mut() {
            let cur = (rem << 8) | u32::from(*byte);
            *byte = (cur / 10) as u8;
            rem = cur % 10;
        }
        digits.push(b'0' + rem as u8);
    }
    if digits.is_empty() { return "0".into(); }
    digits.reverse();
    String::from_utf8(digits).expect("ascii digits")
}

/// The lines the confirmation shows for an approval.
pub fn describe(approval: &Approval) -> String {
    match approval {
        Approval::Token { kind, token, spender, amount } => format!("承認の内容 ({kind})\nトークン {token}\n使う相手 {spender}\n数量 {}（トークンの最小単位）\n", decimal(amount)),
        Approval::Permit2 { token, spender, amount, expiration } => format!("承認の内容 (Permit2)\nトークン {token}\n使う相手 {spender}\n数量 {}（トークンの最小単位）\n期限 UNIX {expiration}\n", decimal(amount)),
        Approval::RevokeAll { collection, operator } => format!("承認の取り消し (setApprovalForAll false)\nコントラクト {collection}\n相手 {operator}\n"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOKEN: &str = "0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e";
    const SPENDER: &str = "0x2222222222222222222222222222222222222222";

    fn addr_word(a: &str) -> Vec<u8> { let mut w = vec![0u8; 12]; w.extend(crate::keystore::unhex(&a[2..]).unwrap()); w }
    fn uint_word(v: u128) -> Vec<u8> { let mut w = vec![0u8; 16]; w.extend(v.to_be_bytes()); w }
    fn call(selector: [u8; 4], words: &[Vec<u8>]) -> Vec<u8> { let mut d = selector.to_vec(); for w in words { d.extend(w); } d }
    fn max160() -> Vec<u8> { let mut w = vec![0u8; 12]; w.extend([0xff; 20]); w }

    #[test]
    fn exact_approvals_are_decoded_for_the_dialog() {
        let a = check(TOKEN, &call(ERC20_APPROVE, &[addr_word(SPENDER), uint_word(1_000_000_000)])).unwrap().unwrap();
        assert_eq!(a, Approval::Token { kind: "approve", token: TOKEN.into(), spender: SPENDER.into(), amount: uint_word(1_000_000_000).try_into().unwrap() });
        let text = describe(&a);
        assert!(text.contains(TOKEN) && text.contains(SPENDER) && text.contains("数量 1000000000"));
        let a = check(TOKEN, &call(INCREASE_ALLOWANCE, &[addr_word(SPENDER), uint_word(5)])).unwrap().unwrap();
        assert!(matches!(a, Approval::Token { kind: "increaseAllowance", .. }));
        let p = check("0x000000000022d473030f116ddee9f6b43ac78ba3", &call(PERMIT2_APPROVE, &[addr_word(TOKEN), addr_word(SPENDER), uint_word(7), uint_word(1_800_000_000)])).unwrap().unwrap();
        assert_eq!(p, Approval::Permit2 { token: TOKEN.into(), spender: SPENDER.into(), amount: uint_word(7).try_into().unwrap(), expiration: 1_800_000_000 });
        assert!(describe(&p).contains("期限 UNIX 1800000000"));
        assert_eq!(check(TOKEN, &call(ERC20_APPROVE, &[addr_word(SPENDER), uint_word(0)])).unwrap().map(|a| describe(&a).contains("数量 0（")), Some(true));
    }

    #[test]
    fn unlimited_and_all_token_approvals_are_refused() {
        let refused = |d: Vec<u8>| assert_eq!(check(TOKEN, &d).unwrap_err(), "wallet_approval_unlimited");
        for selector in [ERC20_APPROVE, INCREASE_ALLOWANCE] {
            refused(call(selector, &[addr_word(SPENDER), vec![0xff; 32]]));
            refused(call(selector, &[addr_word(SPENDER), max160()]));
            let mut half = vec![0u8; 32]; half[0] = 0x80;
            refused(call(selector, &[addr_word(SPENDER), half]));
            let mut just_below = vec![0xffu8; 32]; just_below[0] = 0x7f;
            assert!(check(TOKEN, &call(selector, &[addr_word(SPENDER), just_below])).is_ok(), "below 2^255 is a number like any other");
        }
        refused(call(PERMIT2_APPROVE, &[addr_word(TOKEN), addr_word(SPENDER), max160(), uint_word(1)]));
        refused(call(SET_APPROVAL_FOR_ALL, &[addr_word(SPENDER), uint_word(1)]));
        assert!(matches!(check(TOKEN, &call(SET_APPROVAL_FOR_ALL, &[addr_word(SPENDER), uint_word(0)])).unwrap(), Some(Approval::RevokeAll { .. })));
    }

    #[test]
    fn malformed_approvals_are_refused_and_other_calls_pass_through() {
        let invalid = |d: Vec<u8>| assert_eq!(check(TOKEN, &d).unwrap_err(), "wallet_params_invalid");
        invalid(call(ERC20_APPROVE, &[addr_word(SPENDER)]));
        invalid(call(ERC20_APPROVE, &[addr_word(SPENDER), uint_word(1), uint_word(1)]));
        invalid(call(ERC20_APPROVE, &[vec![0xff; 32], uint_word(1)]));
        invalid(call(PERMIT2_APPROVE, &[addr_word(TOKEN), addr_word(SPENDER), vec![0x01; 32], uint_word(1)]));
        invalid(call(SET_APPROVAL_FOR_ALL, &[addr_word(SPENDER), uint_word(2)]));
        assert_eq!(check(TOKEN, &[0x12, 0x34]).unwrap(), None);
        assert_eq!(check(TOKEN, &call([0x41, 0x4b, 0xf3, 0x89], &[uint_word(1)])).unwrap(), None);
    }

    #[test]
    fn decimal_prints_256_bit_numbers() {
        assert_eq!(decimal(&[0; 32]), "0");
        assert_eq!(decimal(&uint_word(1_234_567_890).try_into().unwrap()), "1234567890");
        assert_eq!(decimal(&[0xff; 32]), "115792089237316195423570985008687907853269984665640564039457584007913129639935");
    }
}
