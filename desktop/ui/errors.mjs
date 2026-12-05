// Error codes from the Rust side and the engine, in short Japanese. Unknown codes fall back to one line.
const MESSAGES = {
  wallet_locked: "ウォレットのロックを解除してください。",
  wallet_missing: "ウォレットがありません。",
  wallet_exists: "この端末にはもうウォレットがあります。",
  wallet_password_wrong: "パスワードが違います。",
  wallet_password_too_short: "パスワードは12文字以上にしてください。",
  wallet_approval_unlimited: "上限なしの承認には署名しません。",
  wallet_secret_invalid: "復元フレーズか秘密鍵が正しくありません。",
  wallet_store_invalid: "ウォレットのファイルが読めません。",
  wallet_store_unavailable: "ウォレットのファイルを保存できません。",
  wallet_user_rejected: "取り消しました。",
  wallet_confirm_busy: "確認画面がもう開いています。",
  wallet_fee_unavailable: "ガス代を読めませんでした。少し待ってからお試しください。",
  wallet_fee_expired: "確認の時間が切れました。もう一度お試しください。",
  wallet_fee_stale: "ウォレットの状態が変わりました。もう一度お試しください。",
  wallet_chain_unsupported: "このネットワークは使えません。",
  wallet_params_invalid: "取引の内容が正しくありません。",
  rpc_rate_limited: "ネットワークが混んでいます。少し待ってからお試しください。",
  rpc_unreachable: "ネットワークにつながりません。",
  realdex_fetch_failed: "ネットワークにつながりません。",
  realdex_host_refused: "許可していない宛先です。",
  trezor_missing: "Trezor が見つかりません。USB でつないでください。",
  trezor_not_unique: "Trezor を1台だけつないでください。",
  trezor_locked: "Trezor 本体でロックを解除してください。",
  trezor_rejected: "Trezor で取り消されました。",
  trezor_wrong_account: "Trezor の署名が選んだアカウントと合いません。送っていません。",
  trezor_signature_invalid: "Trezor の署名を確かめられません。送っていません。",
  trezor_index_invalid: "アカウントの番号が正しくありません。",
  trezor_failed: "Trezor とやりとりできませんでした。",
  CROSSCHAIN_NO_ROUTE: "経路が見つかりません。",
};

export function describeError(error) {
  const code = String(error?.message ?? error ?? "");
  if (code.startsWith("wallet_chain_switch_required")) return "ネットワークを切り替えてください。";
  if (code.startsWith("rpc:")) return "ネットワークが取引を受け付けませんでした。";
  return MESSAGES[code] ?? `うまくいきませんでした（${code.slice(0, 80) || "不明"}）。`;
}
