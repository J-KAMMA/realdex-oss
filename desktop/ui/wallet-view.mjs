// ウォレット画面：作る・読み込む・ロック解除、アドレスとコピー、ネットワーク、選んだトークンの残高。
// 鍵は Rust 側だけが持つ。この画面はパスワードと復元フレーズを Rust へ渡すだけで、保存も送信もしない。
// Trezor は Rust が USB で直接話す。この画面は番号を選ぶだけで、アドレスは本体から読む。
// 新しく作ったときの12語だけは、書き留めてもらうために一度だけ表示し、閉じたら画面から消す。

const el = (document, tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

/** 整数の文字列（最小単位）を、小数点つきの文字列にする。末尾の0は落とす。 */
export function formatUnits(raw, decimals) {
  const value = BigInt(raw);
  const base = 10n ** BigInt(decimals);
  const whole = value / base, frac = value % base;
  if (frac === 0n) return whole.toString();
  return `${whole}.${frac.toString().padStart(decimals, "0").replace(/0+$/, "")}`;
}

export const shortAddress = (address) => `${address.slice(0, 6)}…${address.slice(-4)}`;

export function createWalletView({ document, invoke, listTokens = async () => [], describeError = String, onChange = () => {}, copyText }) {
  const element = el(document, "section", "wallet-screen");
  element.setAttribute("aria-label", "ウォレット");
  let status = null, phrase = null, mode = null, tokenChoice = null, balanceSeq = 0;
  const copy = copyText ?? ((value) => document.defaultView?.navigator?.clipboard?.writeText(value));

  const errorLine = () => { const p = el(document, "p", "wallet-error"); p.setAttribute("role", "alert"); return p; };
  const field = (label, control) => { const node = el(document, "label", "wallet-field", label); node.append(control); return node; };
  const password = (placeholder) => { const input = el(document, "input", "wallet-input"); input.type = "password"; input.autocomplete = "new-password"; input.placeholder = placeholder; input.maxLength = 1024; return input; };
  const button = (label, className = "btn btn-primary") => { const b = el(document, "button", className, label); b.type = "button"; return b; };
  const busy = async (buttons, error, work) => {
    for (const b of buttons) b.disabled = true;
    error.textContent = "";
    try { await work(); } catch (e) { error.textContent = describeError(e); } finally { for (const b of buttons) b.disabled = false; }
  };

  function renderStart() {
    const make = button("新しく作る"), bring = button("読み込む", "btn btn-secondary");
    make.onclick = () => { mode = "create"; render(); };
    bring.onclick = () => { mode = "import"; render(); };
    const actions = el(document, "div", "wallet-actions"); actions.append(make, bring);
    element.replaceChildren(el(document, "strong", "rail-wallet-label", "ウォレット"), el(document, "p", "wallet-note", "この端末だけに鍵を置きます。"), actions, trezorButton());
  }

  function renderCreate(importing) {
    const secret = el(document, "textarea", "wallet-secret");
    secret.spellcheck = false; secret.autocomplete = "off"; secret.placeholder = "12語または24語、または 0x で始まる秘密鍵";
    const first = password("12文字以上"), again = password("もう一度");
    const error = errorLine();
    const go = button(importing ? "読み込む" : "作る"), back = button("戻る", "btn btn-secondary");
    back.onclick = () => { mode = null; render(); };
    go.onclick = () => busy([go, back], error, async () => {
      if (first.value !== again.value) throw new Error("パスワードが一致しません。");
      if (importing) {
        await invoke("wallet_import", { secret: secret.value, password: first.value });
        secret.value = "";
      } else {
        const made = await invoke("wallet_create", { password: first.value });
        phrase = String(made.phrase ?? "").split(" ");
      }
      first.value = again.value = "";
      mode = null;
      await refresh();
      onChange();
    });
    const actions = el(document, "div", "wallet-actions"); actions.append(back, go);
    element.replaceChildren(
      el(document, "strong", "rail-wallet-label", importing ? "ウォレットを読み込む" : "ウォレットを作る"),
      ...(importing ? [field("復元フレーズまたは秘密鍵", secret)] : []),
      field("この端末で使うパスワード", first), field("パスワード（確認）", again), error, actions,
    );
  }

  function renderPhrase() {
    const list = el(document, "ol", "wallet-phrase");
    list.setAttribute("aria-label", "復元フレーズ");
    for (const word of phrase) list.append(el(document, "li", "", word));
    const done = button("書き留めました");
    done.onclick = () => { phrase = null; list.replaceChildren(); render(); };
    element.replaceChildren(
      el(document, "strong", "rail-wallet-label", "復元フレーズ"),
      el(document, "p", "wallet-mainnet-warning", "この12語があれば、だれでもこのウォレットを使えます。紙に書いて保管し、人に見せないでください。"),
      list, done,
    );
  }

  const trezorButton = () => { const b = button("Trezor を使う", "btn btn-secondary wallet-trezor"); b.onclick = () => { mode = "trezor"; trezorStart = 0; render(); }; return b; };
  let trezorStart = 0;

  // Trezor：USB でつないだ本体から、m/44'/60'/0'/0/番号 のアドレスを5件ずつ読む。選んだ番号とアドレスだけを覚える。
  function renderTrezor() {
    const list = el(document, "div", "wallet-trezor-list");
    list.setAttribute("role", "list");
    const error = errorLine();
    const read = button("本体から読む"), more = button("次の5件", "btn btn-secondary"), back = button("戻る", "btn btn-secondary");
    more.hidden = true;
    back.onclick = () => { mode = null; render(); };
    const load = () => busy([read, more, back], error, async () => {
      const rows = await invoke("trezor_accounts", { start: trezorStart, count: 5 });
      list.replaceChildren(...rows.map((row) => {
        const line = el(document, "div", "wallet-row");
        line.setAttribute("role", "listitem");
        const address = el(document, "span", "wallet-address grow", `${row.index + 1}. ${row.address}`);
        address.title = `m/44'/60'/0'/0/${row.index}`;
        const use = button("使う", "btn btn-secondary");
        use.onclick = () => busy([use], error, async () => { await invoke("trezor_use", { index: row.index }); mode = null; await refresh(); onChange(); });
        line.append(address, use);
        return line;
      }));
      more.hidden = false;
    });
    read.onclick = () => { trezorStart = 0; load(); };
    more.onclick = () => { trezorStart += 5; load(); };
    const actions = el(document, "div", "wallet-actions"); actions.append(back, read);
    element.replaceChildren(el(document, "strong", "rail-wallet-label", "Trezor"), el(document, "p", "wallet-note", "USB でつなぎ、本体のロックを解除してください。"), actions, list, more, error);
  }

  const addressRow = () => {
    const row = el(document, "div", "wallet-row");
    const address = el(document, "span", "wallet-address grow", status.address);
    address.title = status.address;
    const copyButton = button("コピー", "btn btn-secondary wallet-copy");
    copyButton.onclick = async () => { try { await copy(status.address); copyButton.textContent = "コピーしました"; } catch { copyButton.textContent = "コピーできません"; } };
    row.append(address, copyButton);
    return row;
  };

  function renderLocked() {
    const secret = password("パスワード");
    secret.autocomplete = "current-password";
    const error = errorLine();
    const go = button("ロック解除");
    const submit = () => busy([go], error, async () => { await invoke("wallet_unlock", { password: secret.value }); secret.value = ""; await refresh(); onChange(); });
    go.onclick = submit;
    secret.onkeydown = (event) => { if (event.key === "Enter") submit(); };
    element.replaceChildren(el(document, "strong", "rail-wallet-label", "ロック中"), addressRow(), secret, error, go, trezorButton());
  }

  function renderOpen() {
    const network = el(document, "select", "wallet-select wallet-network");
    network.setAttribute("aria-label", "ネットワーク");
    for (const chain of status.chains ?? []) { const o = el(document, "option", "", chain.name); o.value = String(chain.chainId); network.append(o); }
    network.value = String(status.chainId);
    const error = errorLine();
    network.onchange = () => busy([network], error, async () => { await invoke("wallet_select_chain", { chainId: Number(network.value) }); tokenChoice = null; await refresh(); onChange(); });

    const tokenSelect = el(document, "select", "wallet-select wallet-token");
    tokenSelect.setAttribute("aria-label", "トークン");
    const amount = el(document, "div", "wallet-balance-amount", "…");
    amount.setAttribute("aria-live", "polite");
    const balance = el(document, "div", "wallet-balance");
    balance.append(amount);
    let tokens = [];
    const readBalance = async () => {
      const mine = ++balanceSeq, chainId = status.chainId;
      const t = tokens.find((x) => x.address === tokenSelect.value) ?? tokens[0];
      if (!t) { amount.textContent = ""; return; }
      tokenChoice = t.address;
      amount.textContent = "…";
      try {
        const out = await invoke("wallet_balance", { chainId, token: t.native ? null : t.address });
        if (mine !== balanceSeq || out?.chainId !== chainId) return;
        amount.textContent = `${formatUnits(out.raw, t.decimals)} ${t.symbol}`;
      } catch (e) { if (mine === balanceSeq) amount.textContent = describeError(e); }
    };
    tokenSelect.onchange = readBalance;
    void (async () => {
      const native = { symbol: status.symbol, address: "native", decimals: 18, native: true };
      let listed = [];
      try { listed = await listTokens(status.chainId); } catch { listed = []; }
      tokens = [native, ...listed.filter((t) => t.address !== native.address)];
      tokenSelect.replaceChildren(...tokens.map((t) => { const o = el(document, "option", "", t.symbol); o.value = t.address; return o; }));
      tokenSelect.value = tokens.some((t) => t.address === tokenChoice) ? tokenChoice : "native";
      await readBalance();
    })();

    const onTrezor = status.signer === "trezor";
    const actions = el(document, "div", "wallet-actions");
    if (onTrezor) {
      const again = button("選び直す", "btn btn-secondary");
      again.onclick = () => { mode = "trezor"; trezorStart = 0; render(); };
      const leave = button("この端末の鍵に戻す", "btn btn-secondary");
      leave.onclick = () => busy([leave], error, async () => { await invoke("wallet_use_device_key"); await refresh(); onChange(); });
      actions.append(again, leave);
    } else {
      const lockButton = button("ロック", "btn btn-secondary");
      lockButton.onclick = () => busy([lockButton], error, async () => { await invoke("wallet_lock"); await refresh(); onChange(); });
      actions.append(lockButton);
    }

    // この端末から消す：パスワードで本人と確かめてからファイルを消す。復元フレーズが無ければ戻せない。
    const forget = el(document, "details", "wallet-forget");
    forget.append(el(document, "summary", "", "この端末から消す"));
    const forgetPassword = password("パスワード");
    forgetPassword.autocomplete = "current-password";
    const forgetButton = button("消す", "btn btn-danger");
    forgetButton.onclick = () => busy([forgetButton], error, async () => { await invoke("wallet_remove", { password: forgetPassword.value }); forgetPassword.value = ""; await refresh(); onChange(); });
    forget.append(el(document, "p", "wallet-note", "復元フレーズか秘密鍵が無いと戻せません。"), forgetPassword, forgetButton);

    const who = el(document, "p", "wallet-note wallet-signer", onTrezor ? `Trezor · アカウント ${status.trezor.index + 1}` : "この端末の鍵");
    element.replaceChildren(network, who, addressRow(), tokenSelect, balance, error, actions, ...(onTrezor ? [] : [trezorButton(), forget]));
  }

  function render() {
    if (phrase) return renderPhrase();
    if (!status) { element.replaceChildren(el(document, "p", "wallet-note", "読み込んでいます…")); return; }
    if (mode === "trezor") return renderTrezor();
    if (!status.exists) return mode ? renderCreate(mode === "import") : renderStart();
    if (status.locked) return renderLocked();
    return renderOpen();
  }

  async function refresh() {
    try { status = await invoke("wallet_status"); }
    catch (e) { element.replaceChildren(el(document, "p", "wallet-error", describeError(e))); return status; }
    render();
    return status;
  }

  render();
  return { element, refresh, get status() { return status; } };
}
