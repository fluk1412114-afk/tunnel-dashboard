import "./style.css";
import { invoke } from "@tauri-apps/api/core";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Desktop root element was not found");

app.innerHTML = `
  <main class="desktop">
    <header class="desktop-bar">
      <div class="brand"><span class="brand-mark">T</span><strong>Tunnel Dashboard</strong></div>
      <span id="connection" class="connection" role="status">กำลังเตรียมระบบ…</span>
    </header>
    <section id="startup" class="startup" aria-live="polite">
      <div class="spinner" aria-hidden="true"></div>
      <h1 id="startup-title">กำลังเริ่ม Tunnel Dashboard</h1>
      <p id="startup-detail">กำลังตรวจสอบ Backend และบริการภายในเครื่อง</p>
      <button id="retry" type="button" hidden>ลองอีกครั้ง</button>
    </section>
    <iframe id="dashboard" title="Tunnel Dashboard" hidden></iframe>
  </main>
`;

const startup = document.querySelector<HTMLElement>("#startup")!;
const title = document.querySelector<HTMLElement>("#startup-title")!;
const detail = document.querySelector<HTMLElement>("#startup-detail")!;
const connection = document.querySelector<HTMLElement>("#connection")!;
const frame = document.querySelector<HTMLIFrameElement>("#dashboard")!;
const retry = document.querySelector<HTMLButtonElement>("#retry")!;

let connecting = false;

async function connect() {
  if (connecting) return;
  connecting = true;
  retry.hidden = true;
  frame.hidden = true;
  startup.hidden = false;
  title.textContent = "กำลังเริ่ม Tunnel Dashboard";
  detail.textContent = "กำลังตรวจสอบ Backend และบริการภายในเครื่อง";
  connection.textContent = "กำลังเชื่อมต่อ";
  connection.className = "connection connecting";
  try {
    const url = await invoke<string>("ensure_backend");
    frame.src = url;
    frame.hidden = false;
    startup.hidden = true;
    connection.textContent = "Backend พร้อมใช้งาน";
    connection.className = "connection ready";
  } catch (error) {
    title.textContent = "เริ่ม Dashboard ไม่สำเร็จ";
    detail.textContent = String(error);
    connection.textContent = "ต้องตรวจสอบ";
    connection.className = "connection error";
    retry.hidden = false;
  } finally {
    connecting = false;
  }
}

window.addEventListener("message", (event: MessageEvent) => {
  if (event.source !== frame.contentWindow || event.origin !== "http://127.0.0.1:3211") return;
  if (event.data?.type === "td:restart-app") {
    void invoke("restart_app").catch((error) => {
      connection.textContent = `Restart ไม่สำเร็จ: ${String(error)}`;
      connection.className = "connection error";
    });
  }
});

retry.addEventListener("click", connect);
void connect();
