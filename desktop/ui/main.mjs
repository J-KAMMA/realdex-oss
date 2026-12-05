import { startApp } from "./app.mjs";

const tauri = window.__TAURI__;
void startApp({ document, invoke: tauri.core.invoke, listen: tauri.event.listen });
