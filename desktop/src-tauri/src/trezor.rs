//! Trezor hardware wallet, over USB from this process only (trezor-client, WebUSB transport).
//! No bridge, no emulator port, no web popup and no third-party server.
//!
//! Accounts are m/44'/60'/0'/0/<index>. The app keeps only the chosen index and the public
//! address the device reported. Every signature is made on the device after the user approves
//! it on the device screen; the app then checks that the signature recovers to that address
//! before it broadcasts anything. A missing, locked or refusing device fails closed.

use std::sync::Mutex;

/// The fields of an EIP-1559 transaction as the device receives them (big-endian, no leading zeros).
#[derive(Clone, Debug, PartialEq)]
pub struct DeviceTx {
    pub chain_id: u64,
    pub nonce: Vec<u8>,
    pub gas_limit: Vec<u8>,
    pub max_fee: Vec<u8>,
    pub max_priority_fee: Vec<u8>,
    pub to: String,
    pub value: Vec<u8>,
    pub data: Vec<u8>,
}

/// What the app asks of a device. The real one is USB; tests use an in-memory one.
pub trait Device {
    fn address(&mut self, path: &[u32]) -> Result<String, String>;
    /// Returns (v, r, s) as the device reports them.
    fn sign_eip1559(&mut self, path: &[u32], tx: &DeviceTx) -> Result<(u64, [u8; 32], [u8; 32]), String>;
}

const H: u32 = 0x8000_0000;
pub const MAX_INDEX: u32 = 1_000;

pub fn path(index: u32) -> Result<Vec<u32>, String> {
    if index > MAX_INDEX { return Err("trezor_index_invalid".into()); }
    Ok(vec![44 | H, 60 | H, H, 0, index])
}

pub fn minimal_be(value: u128) -> Vec<u8> {
    let bytes = value.to_be_bytes();
    bytes[bytes.iter().position(|b| *b != 0).unwrap_or(bytes.len())..].to_vec()
}

/// The y-parity of an EIP-1559 signature from the device's v. trezor-client turns 0/1 into the
/// legacy EIP-155 form (v + 2 * chain_id + 35); 27/28 is accepted too. Anything else is refused.
pub fn parity(v: u64, chain_id: u64) -> Result<bool, String> {
    let base = chain_id.checked_mul(2).and_then(|x| x.checked_add(35)).ok_or("trezor_signature_invalid")?;
    match v {
        0 | 1 => Ok(v == 1),
        27 | 28 => Ok(v == 28),
        _ if v == base || v == base + 1 => Ok(v == base + 1),
        _ => Err("trezor_signature_invalid".into()),
    }
}

pub fn normalize_address(address: &str) -> Result<String, String> {
    let lower = address.trim().to_ascii_lowercase();
    match lower.strip_prefix("0x") {
        Some(body) if body.len() == 40 && body.bytes().all(|b| b.is_ascii_hexdigit()) => Ok(lower),
        _ => Err("trezor_failed".into()),
    }
}

/// Addresses for `count` accounts from `start`, read from the device (nothing is shown on it).
pub fn accounts(device: &mut dyn Device, start: u32, count: u32) -> Result<Vec<(u32, String)>, String> {
    if count == 0 || count > 10 || start.checked_add(count).is_none_or(|end| end > MAX_INDEX + 1) {
        return Err("trezor_index_invalid".into());
    }
    (start..start + count).map(|index| Ok((index, normalize_address(&device.address(&path(index)?)?)?))).collect()
}

// ------------------------------------------------------------- USB device

/// One device conversation at a time.
static USB: Mutex<()> = Mutex::new(());

fn map_error(error: trezor_client::Error) -> String {
    use trezor_client::Error as E;
    match error {
        E::NoDeviceFound => "trezor_missing".into(),
        E::DeviceNotUnique => "trezor_not_unique".into(),
        // trezor-client answers a host-side PIN matrix request (Trezor One) with this variant.
        E::UnsupportedNetwork => "trezor_locked".into(),
        E::FailureResponse(failure) => {
            let code = format!("{:?}", failure.code());
            if code.contains("Cancelled") { "trezor_rejected".into() }
            else if code.contains("Pin") { "trezor_locked".into() }
            else { "trezor_failed".into() }
        }
        E::TransportConnect(_) | E::TransportBeginSession(_) | E::TransportEndSession(_) | E::TransportSendMessage(_) | E::TransportReceiveMessage(_) => "trezor_missing".into(),
        _ => "trezor_failed".into(),
    }
}

pub struct Usb(trezor_client::Trezor);

impl Usb {
    /// Exactly one Trezor on USB, initialised. The UDP emulator transport is never tried.
    pub fn open() -> Result<Usb, String> {
        let mut devices = trezor_client::transport::webusb::WebUsbTransport::find_devices(false).map_err(|_| "trezor_missing".to_string())?;
        let device = match devices.len() {
            0 => return Err("trezor_missing".into()),
            1 => devices.remove(0),
            _ => return Err("trezor_not_unique".into()),
        };
        let mut client = device.connect().map_err(map_error)?;
        client.init_device(None).map_err(map_error)?;
        Ok(Usb(client))
    }
}

impl Device for Usb {
    fn address(&mut self, path: &[u32]) -> Result<String, String> {
        self.0.ethereum_get_address(path.to_vec()).map_err(map_error)
    }

    fn sign_eip1559(&mut self, path: &[u32], tx: &DeviceTx) -> Result<(u64, [u8; 32], [u8; 32]), String> {
        let signature = self.0.ethereum_sign_eip1559_tx(
            path.to_vec(), tx.nonce.clone(), tx.gas_limit.clone(), tx.to.clone(), tx.value.clone(), tx.data.clone(),
            Some(tx.chain_id), tx.max_fee.clone(), tx.max_priority_fee.clone(), Vec::new(),
        ).map_err(map_error)?;
        Ok((signature.v, signature.r, signature.s))
    }
}

/// Runs `work` against the USB device on a blocking thread, one at a time.
pub async fn with_usb<T: Send + 'static>(work: impl FnOnce(&mut dyn Device) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _one = USB.lock().unwrap_or_else(|e| e.into_inner());
        let mut usb = Usb::open()?;
        work(&mut usb)
    })
    .await
    .map_err(|_| "trezor_failed".to_string())?
}

#[cfg(test)]
pub mod mock {
    //! An in-memory Trezor: keys from the standard test phrase, an optional failure, and a log.
    use super::*;
    use k256::ecdsa::SigningKey;

    pub struct Mock {
        pub fail: Option<&'static str>,
        /// Sign with this key instead of the path's (a device that is not the one the app expects).
        pub wrong_key: Option<SigningKey>,
        pub seen: Vec<DeviceTx>,
        pub eip155_v: bool,
    }

    impl Mock {
        pub fn new() -> Mock { Mock { fail: None, wrong_key: None, seen: Vec::new(), eip155_v: true } }
        pub fn key(index: u32) -> SigningKey {
            // A distinct, fixed key per index (not a real derivation; the mock only needs stable keys).
            let mut bytes = [0x11u8; 32];
            bytes[31] = index as u8 + 1;
            SigningKey::from_slice(&bytes).unwrap()
        }
    }

    impl Device for Mock {
        fn address(&mut self, path: &[u32]) -> Result<String, String> {
            if let Some(code) = self.fail { return Err(code.into()); }
            Ok(crate::keystore::address_of(&Mock::key(path[4])))
        }
        fn sign_eip1559(&mut self, path: &[u32], tx: &DeviceTx) -> Result<(u64, [u8; 32], [u8; 32]), String> {
            if let Some(code) = self.fail { return Err(code.into()); }
            self.seen.push(tx.clone());
            let key = self.wrong_key.clone().unwrap_or_else(|| Mock::key(path[4]));
            let digest = crate::keystore::keccak256(&crate::wallet::unsigned_from_device_tx(tx));
            let (signature, recovery) = key.sign_prehash_recoverable(&digest).unwrap();
            let bytes = signature.to_bytes();
            let parity = recovery.is_y_odd() as u64;
            let v = if self.eip155_v { parity + 2 * tx.chain_id + 35 } else { parity };
            Ok((v, bytes[..32].try_into().unwrap(), bytes[32..].try_into().unwrap()))
        }
    }
}
