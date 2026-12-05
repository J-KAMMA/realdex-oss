// 署名の確認の下見。Rust が組み立てた本文（警告・ネットワーク・宛先・数量・承認の内容・ガス代・calldata）を
// 読むだけの形で見せる。承認するかどうかは OS の確認ダイアログだけが決め、このページは答えを返せない。

export function installConfirm({ document, listen }) {
  const dialog = document.createElement("dialog");
  dialog.className = "confirm";
  dialog.setAttribute("aria-labelledby", "confirm-title");
  const body = document.createElement("div");
  body.className = "confirm-body";
  const title = document.createElement("h2");
  title.className = "confirm-title"; title.id = "confirm-title"; title.textContent = "署名の確認";
  const note = document.createElement("p");
  note.className = "wallet-note confirm-note"; note.textContent = "別に開いた確認ダイアログで承認または取り消してください。";
  const detail = document.createElement("pre");
  detail.className = "confirm-detail";
  body.append(title, note, detail);
  dialog.append(body);
  document.body.append(dialog);

  const close = () => {
    if (dialog.open) dialog.close?.();
    dialog.removeAttribute("open");
    detail.textContent = "";
  };
  // Escape only hides the preview; the native dialog still decides.
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(); });

  const show = ({ detail: d }) => {
    detail.textContent = String(d ?? "");
    if (typeof dialog.showModal === "function") dialog.showModal(); else dialog.setAttribute("open", "");
  };

  const ready = Promise.all([
    listen("wallet-confirm-preview", (event) => show(event.payload ?? {})),
    listen("wallet-confirm-closed", () => close()),
  ]);
  return { dialog, ready, show, close };
}
