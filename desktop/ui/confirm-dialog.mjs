// 署名の確認。Rust が組み立てた本文（警告・ネットワーク・宛先・数量・ガス代・calldata）をそのまま見せ、
// 「承認して署名」か「取り消す」の答えだけを返す。時間切れ（120秒）は Rust 側でも否決になる。

export function installConfirm({ document, invoke, listen, now = () => Date.now() }) {
  const dialog = document.createElement("dialog");
  dialog.className = "confirm";
  dialog.setAttribute("aria-labelledby", "confirm-title");
  const body = document.createElement("div");
  body.className = "confirm-body";
  const title = document.createElement("h2");
  title.className = "confirm-title"; title.id = "confirm-title"; title.textContent = "署名の確認";
  const summary = document.createElement("p");
  summary.className = "confirm-summary";
  const detail = document.createElement("pre");
  detail.className = "confirm-detail";
  const left = document.createElement("p");
  left.className = "wallet-note confirm-left";
  const actions = document.createElement("div");
  actions.className = "wallet-actions";
  const deny = document.createElement("button");
  deny.type = "button"; deny.className = "btn btn-secondary confirm-deny"; deny.textContent = "取り消す";
  const approve = document.createElement("button");
  approve.type = "button"; approve.className = "btn btn-primary confirm-approve"; approve.textContent = "承認して署名";
  actions.append(deny, approve);
  body.append(title, summary, detail, left, actions);
  dialog.append(body);
  document.body.append(dialog);

  let current = null, timer = null;
  const close = () => {
    current = null;
    if (timer) clearInterval(timer);
    timer = null;
    if (dialog.open) dialog.close?.();
    dialog.removeAttribute("open");
  };
  const answer = (approved) => {
    if (!current) return;
    const id = current;
    close();
    void invoke("wallet_confirm_respond", { id, approved }).catch(() => {});
  };
  deny.onclick = () => answer(false);
  approve.onclick = () => answer(true);
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); answer(false); });

  const show = ({ id, summary: s, detail: d, expiresAt }) => {
    if (current) answer(false);
    current = id;
    summary.textContent = String(s ?? "");
    detail.textContent = String(d ?? "");
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((Number(expiresAt) - now()) / 1000));
      left.textContent = `残り ${seconds}秒`;
      if (seconds === 0) answer(false);
    };
    timer = setInterval(tick, 1000);
    if (typeof dialog.showModal === "function") dialog.showModal(); else dialog.setAttribute("open", "");
    deny.focus();
    tick(); // an already expired request is refused at once (and closes the dialog it just opened)
  };

  const ready = Promise.all([
    listen("wallet-confirm-request", (event) => show(event.payload ?? {})),
    listen("wallet-confirm-closed", (event) => { if (current && event.payload?.id === current) close(); }),
  ]);
  return { dialog, ready, show, answer };
}
