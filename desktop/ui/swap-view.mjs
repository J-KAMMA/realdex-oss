// 交換画面（アプリの主画面）。Hub Desktop の swap-view.mjs と同じ部品 rail-swap.mjs を wide: true で置く。
// 規則も同じ：見積は端末で公開RPCを2つ照合、署名は確認画面で1回ずつ、承認は今回の数量だけ、手数料は足さない。

import { createRailSwap } from "./rail-swap.mjs";

const text = (document, tag, className, value) => { const node = document.createElement(tag); if (className) node.className = className; node.textContent = value; return node; };

/**
 * root に交換画面を1つだけ置く。開き直しても作り直さない（入力中の数量や経路を消さない）。
 * ウォレットのアドレスかネットワークが変わったら作り直す。ウォレットが無ければ、作る画面へ案内する。
 */
export async function mountSwapView({ document, root, invoke, describeError = String, isCurrent = () => true, onNeedWallet = null, createSwap = createRailSwap }) {
  let status = null;
  try { status = await invoke("wallet_status"); } catch (error) {
    if (!isCurrent()) return;
    root.replaceChildren(text(document, "p", "wallet-note", `ウォレットを開けません。${describeError(error)}`));
    delete root.dataset.swapFor;
    return;
  }
  if (!isCurrent()) return;
  if (!status?.address) {
    const box = document.createElement("div");
    box.className = "swap-need-wallet";
    box.append(text(document, "p", "wallet-note", "ウォレットを作るか読み込むと使えます。"));
    if (onNeedWallet) {
      const go = text(document, "button", "btn btn-primary", "ウォレットへ");
      go.type = "button";
      go.onclick = () => onNeedWallet();
      box.append(go);
    }
    root.replaceChildren(box);
    delete root.dataset.swapFor;
    return;
  }
  const key = `${status.address.toLowerCase()}|${status.chainId}`;
  if (root.dataset.swapFor === key && root.childElementCount) return;
  root.dataset.swapFor = key;
  const swap = createSwap({ document, invoke, status, describeError, isCurrent: () => root.isConnected && root.dataset.swapFor === key, wide: true });
  swap.element.classList.add("swap-view-sheet");
  Object.assign(swap.element.style, { maxWidth: "1100px", marginInline: "auto", width: "100%" });
  root.replaceChildren(swap.element);
}
