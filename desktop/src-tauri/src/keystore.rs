//! The device wallet's key at rest. One secp256k1 key, encrypted with a password the user
//! chooses (PBKDF2-HMAC-SHA256, then AES-256-GCM bound to the address), written to one file in
//! the user's application-data folder. The private key is decrypted only into memory on unlock
//! and dropped on lock. It is never sent anywhere, printed or logged.
//!
//! A new wallet starts from a 12-word recovery phrase (BIP-39) and uses the first standard
//! Ethereum account (m/44'/60'/0'/0/0), so the same phrase opens the same address in other
//! wallets. An existing wallet can be brought in from a 12/24-word phrase or a raw private key.

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use hmac::{Hmac, Mac};
use k256::ecdsa::SigningKey;
use sha2::{Sha256, Sha512};
use sha3::{Digest, Keccak256};
use zeroize::Zeroizing;

pub const PBKDF2_ROUNDS: u32 = 600_000;
pub const MIN_PASSWORD_CHARS: usize = 12;
const VERSION: u32 = 1;

#[derive(Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Sealed {
    pub version: u32,
    pub address: String,
    pub rounds: u32,
    pub salt: String,
    pub nonce: String,
    pub ciphertext: String,
}

pub fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

pub fn unhex(text: &str) -> Option<Vec<u8>> {
    let body = text.strip_prefix("0x").unwrap_or(text);
    if body.len() % 2 != 0 || !body.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    Some((0..body.len() / 2).map(|i| u8::from_str_radix(&body[i * 2..i * 2 + 2], 16).unwrap()).collect())
}

pub fn keccak256(data: &[u8]) -> [u8; 32] {
    let mut hasher = Keccak256::new();
    hasher.update(data);
    hasher.finalize().into()
}

/// Lower-case 0x address of a key.
pub fn address_of(key: &SigningKey) -> String {
    let public = key.verifying_key().to_encoded_point(false);
    let digest = keccak256(&public.as_bytes()[1..]);
    format!("0x{}", hex(&digest[12..]))
}

fn derive_key(password: &str, salt: &[u8], rounds: u32) -> Zeroizing<[u8; 32]> {
    let mut out = Zeroizing::new([0u8; 32]);
    pbkdf2::pbkdf2_hmac::<Sha256>(password.as_bytes(), salt, rounds, out.as_mut());
    out
}

pub fn check_password(password: &str) -> Result<(), String> {
    if password.chars().count() < MIN_PASSWORD_CHARS || password.len() > 1024 {
        return Err("wallet_password_too_short".into());
    }
    Ok(())
}

/// Encrypts `key` under `password`. `rounds` is a parameter only so tests stay fast.
pub fn seal(key: &SigningKey, password: &str, rounds: u32) -> Result<Sealed, String> {
    use rand::RngCore;
    check_password(password)?;
    let mut salt = [0u8; 16];
    let mut nonce = [0u8; 12];
    rand::rngs::OsRng.fill_bytes(&mut salt);
    rand::rngs::OsRng.fill_bytes(&mut nonce);
    let address = address_of(key);
    let kek = derive_key(password, &salt, rounds);
    let cipher = Aes256Gcm::new_from_slice(kek.as_ref()).map_err(|_| "wallet_store_failed")?;
    let secret = Zeroizing::new(key.to_bytes().to_vec());
    let ciphertext = cipher
        .encrypt(Nonce::from_slice(&nonce), Payload { msg: &secret, aad: address.as_bytes() })
        .map_err(|_| "wallet_store_failed")?;
    Ok(Sealed { version: VERSION, address, rounds, salt: hex(&salt), nonce: hex(&nonce), ciphertext: hex(&ciphertext) })
}

/// Decrypts. A wrong password, a changed address or any changed byte gives `wallet_password_wrong`.
pub fn open(sealed: &Sealed, password: &str) -> Result<SigningKey, String> {
    let wrong = || "wallet_password_wrong".to_string();
    if sealed.version != VERSION || sealed.rounds < 1 || sealed.rounds > 10_000_000 {
        return Err("wallet_store_invalid".into());
    }
    let salt = unhex(&sealed.salt).filter(|s| s.len() == 16).ok_or("wallet_store_invalid")?;
    let nonce = unhex(&sealed.nonce).filter(|n| n.len() == 12).ok_or("wallet_store_invalid")?;
    let ciphertext = unhex(&sealed.ciphertext).filter(|c| c.len() == 48).ok_or("wallet_store_invalid")?;
    let kek = derive_key(password, &salt, sealed.rounds);
    let cipher = Aes256Gcm::new_from_slice(kek.as_ref()).map_err(|_| wrong())?;
    let secret = Zeroizing::new(
        cipher
            .decrypt(Nonce::from_slice(&nonce), Payload { msg: &ciphertext, aad: sealed.address.as_bytes() })
            .map_err(|_| wrong())?,
    );
    let key = SigningKey::from_slice(&secret).map_err(|_| "wallet_store_invalid")?;
    if address_of(&key) != sealed.address {
        return Err("wallet_store_invalid".into());
    }
    Ok(key)
}

type HmacSha512 = Hmac<Sha512>;

fn hmac512(key: &[u8], data: &[u8]) -> Zeroizing<[u8; 64]> {
    let mut mac = <HmacSha512 as Mac>::new_from_slice(key).expect("HMAC takes any key length");
    mac.update(data);
    let mut out = Zeroizing::new([0u8; 64]);
    out.copy_from_slice(&mac.finalize().into_bytes());
    out
}

/// BIP-32 private derivation along m/44'/60'/0'/0/0.
pub fn derive_eth_account(seed: &[u8]) -> Result<SigningKey, String> {
    use k256::elliptic_curve::PrimeField;
    let bad = || "wallet_secret_invalid".to_string();
    let master = hmac512(b"Bitcoin seed", seed);
    let mut key = Zeroizing::new(<[u8; 32]>::try_from(&master[..32]).unwrap());
    let mut chain = Zeroizing::new(<[u8; 32]>::try_from(&master[32..]).unwrap());
    const H: u32 = 0x8000_0000;
    for index in [44 | H, 60 | H, H, 0, 0] {
        let mut data = Zeroizing::new(Vec::with_capacity(37));
        if index & H != 0 {
            data.push(0);
            data.extend_from_slice(key.as_ref());
        } else {
            let parent = SigningKey::from_slice(key.as_ref()).map_err(|_| bad())?;
            data.extend_from_slice(parent.verifying_key().to_encoded_point(true).as_bytes());
        }
        data.extend_from_slice(&index.to_be_bytes());
        let i = hmac512(chain.as_ref(), &data);
        let tweak = Option::<k256::Scalar>::from(k256::Scalar::from_repr((*<&[u8; 32]>::try_from(&i[..32]).unwrap()).into())).ok_or_else(bad)?;
        let parent = Option::<k256::Scalar>::from(k256::Scalar::from_repr((*key).into())).ok_or_else(bad)?;
        let child = tweak + parent;
        if bool::from(child.is_zero()) {
            return Err(bad());
        }
        key.copy_from_slice(&child.to_bytes());
        chain.copy_from_slice(&i[32..]);
    }
    SigningKey::from_slice(key.as_ref()).map_err(|_| bad())
}

/// A new recovery phrase (12 words) and the key it gives.
pub fn new_phrase() -> Result<(Zeroizing<String>, SigningKey), String> {
    use rand::RngCore;
    let mut entropy = Zeroizing::new([0u8; 16]);
    rand::rngs::OsRng.fill_bytes(entropy.as_mut());
    let mnemonic = bip39::Mnemonic::from_entropy(entropy.as_ref()).map_err(|_| "wallet_store_failed")?;
    let phrase = Zeroizing::new(mnemonic.to_string());
    let key = key_from_phrase(&phrase)?;
    Ok((phrase, key))
}

fn key_from_phrase(phrase: &str) -> Result<SigningKey, String> {
    let mnemonic = bip39::Mnemonic::parse_in_normalized(bip39::Language::English, phrase).map_err(|_| "wallet_secret_invalid")?;
    let seed = Zeroizing::new(mnemonic.to_seed_normalized(""));
    derive_eth_account(seed.as_ref())
}

/// Reads what the user typed to bring in a wallet: a 12/15/18/21/24-word phrase, or a 64-hex private key.
pub fn key_from_secret(secret: &str) -> Result<SigningKey, String> {
    let trimmed = secret.trim();
    let body = trimmed.strip_prefix("0x").unwrap_or(trimmed);
    if body.len() == 64 && body.bytes().all(|b| b.is_ascii_hexdigit()) {
        let bytes = Zeroizing::new(unhex(body).ok_or("wallet_secret_invalid")?);
        return SigningKey::from_slice(&bytes).map_err(|_| "wallet_secret_invalid".into());
    }
    let words: Zeroizing<Vec<String>> = Zeroizing::new(trimmed.split_whitespace().map(str::to_lowercase).collect());
    if ![12, 15, 18, 21, 24].contains(&words.len()) {
        return Err("wallet_secret_invalid".into());
    }
    let joined = Zeroizing::new(words.join(" "));
    key_from_phrase(&joined)
}

// ------------------------------------------------------------------ file

pub fn read_file(path: &std::path::Path) -> Result<Option<Sealed>, String> {
    match std::fs::read_to_string(path) {
        Ok(text) => serde_json::from_str::<Sealed>(&text).map(Some).map_err(|_| "wallet_store_invalid".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err("wallet_store_unavailable".into()),
    }
}

/// Writes a new wallet file. Refuses to replace an existing one.
pub fn write_new_file(path: &std::path::Path, sealed: &Sealed) -> Result<(), String> {
    use std::io::Write;
    let dir = path.parent().ok_or("wallet_store_unavailable")?;
    std::fs::create_dir_all(dir).map_err(|_| "wallet_store_unavailable")?;
    let text = serde_json::to_string_pretty(sealed).map_err(|_| "wallet_store_failed")?;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options
        .open(path)
        .map_err(|error| if error.kind() == std::io::ErrorKind::AlreadyExists { "wallet_exists".to_string() } else { "wallet_store_unavailable".to_string() })?;
    file.write_all(text.as_bytes()).and_then(|_| file.sync_all()).map_err(|_| {
        let _ = std::fs::remove_file(path);
        "wallet_store_unavailable".to_string()
    })?;
    // Make the new directory entry durable too (Windows has no directory handle for this).
    #[cfg(unix)]
    std::fs::File::open(dir).and_then(|d| d.sync_all()).map_err(|_| "wallet_store_unavailable".to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const HARDHAT_PHRASE: &str = "test test test test test test test test test test test junk";
    const HARDHAT_ADDRESS: &str = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
    const HARDHAT_KEY: &str = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

    #[test]
    fn the_standard_phrase_gives_the_standard_first_account() {
        assert_eq!(address_of(&key_from_secret(HARDHAT_PHRASE).unwrap()), HARDHAT_ADDRESS);
        assert_eq!(address_of(&key_from_secret(&format!("  {}  ", HARDHAT_PHRASE.to_uppercase())).unwrap()), HARDHAT_ADDRESS);
        assert_eq!(address_of(&key_from_secret(HARDHAT_KEY).unwrap()), HARDHAT_ADDRESS);
        assert_eq!(address_of(&key_from_secret(&HARDHAT_KEY[2..]).unwrap()), HARDHAT_ADDRESS);
    }

    #[test]
    fn bad_secrets_are_refused() {
        for s in ["", "test", "test test test test test test test test test test test test", "0x00", &"0".repeat(64), &"g".repeat(64)] {
            assert!(key_from_secret(s).is_err(), "{s}");
        }
    }

    #[test]
    fn a_new_phrase_round_trips_to_its_key() {
        let (phrase, key) = new_phrase().unwrap();
        assert_eq!(phrase.split(' ').count(), 12);
        assert_eq!(address_of(&key_from_secret(&phrase).unwrap()), address_of(&key));
    }

    #[test]
    fn sealing_opens_only_with_the_password_and_the_same_bytes() {
        let key = key_from_secret(HARDHAT_KEY).unwrap();
        let sealed = seal(&key, "correct horse", 10).unwrap();
        assert_eq!(sealed.address, HARDHAT_ADDRESS);
        assert!(!sealed.ciphertext.contains(&HARDHAT_KEY[2..]));
        assert_eq!(address_of(&open(&sealed, "correct horse").unwrap()), HARDHAT_ADDRESS);
        assert_eq!(open(&sealed, "correct horsE").unwrap_err(), "wallet_password_wrong");
        let mut moved = Sealed { address: "0x1111111111111111111111111111111111111111".into(), ..serde_json::from_str(&serde_json::to_string(&sealed).unwrap()).unwrap() };
        assert_eq!(open(&moved, "correct horse").unwrap_err(), "wallet_password_wrong");
        moved.address = sealed.address.clone();
        let mut flipped = unhex(&moved.ciphertext).unwrap();
        flipped[0] ^= 1;
        moved.ciphertext = hex(&flipped);
        assert_eq!(open(&moved, "correct horse").unwrap_err(), "wallet_password_wrong");
        assert_eq!(seal(&key, "short", 10).unwrap_err(), "wallet_password_too_short");
        assert_eq!(seal(&key, "elevenchars", 10).unwrap_err(), "wallet_password_too_short", "12 characters at least");
        assert!(seal(&key, "twelve chars", 10).is_ok());
    }

    #[test]
    fn the_file_holds_no_plain_key_and_is_never_replaced() {
        let dir = std::env::temp_dir().join(format!("realdex-wallet-test-{}", uuid::Uuid::new_v4()));
        let path = dir.join("wallet.json");
        let key = key_from_secret(HARDHAT_KEY).unwrap();
        assert_eq!(read_file(&path).unwrap(), None);
        write_new_file(&path, &seal(&key, "correct horse", 10).unwrap()).unwrap();
        #[cfg(unix)]
        assert_eq!(std::os::unix::fs::PermissionsExt::mode(&std::fs::metadata(&path).unwrap().permissions()) & 0o777, 0o600);
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(!text.contains(&HARDHAT_KEY[2..]));
        assert_eq!(write_new_file(&path, &seal(&key, "other password", 10).unwrap()).unwrap_err(), "wallet_exists");
        let back = read_file(&path).unwrap().unwrap();
        assert!(open(&back, "correct horse").is_ok());
        std::fs::write(&path, "{\"version\":1}").unwrap();
        assert_eq!(read_file(&path).unwrap_err(), "wallet_store_invalid");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
