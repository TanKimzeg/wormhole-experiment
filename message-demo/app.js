const demoData = {
  steps: [
    {
      badge: "步骤 1",
      title: "EVM 上做 Attest",
      detail: "触发 ERC20 的 attest 事件并生成 VAA。",
    },
    {
      badge: "步骤 2",
      title: "VAA 上链到 Solana",
      detail: "将签名后的 VAA 写入 Wormhole core bridge。",
    },
    {
      badge: "步骤 3",
      title: "创建 Wrapped Mint",
      detail: "Token Bridge 调用 Metaplex CPI 创建元数据。",
    },
    {
      badge: "步骤 4",
      title: "转账 + Redeem",
      detail: "EVM 转账后在 Solana 侧完成赎回入账。",
    },
  ],
  outputs: [],
  logs: [],
  commands: [
    "bash solana-binary-deploy.bash",
    "cd experiments/ts-sdk",
    "yarn -s attest",
    "yarn -s transfer",
  ],
  messageCommands: [
    "cd experiments/ts-sdk",
    "PAYLOAD=\"hello wormhole\" yarn -s message",
  ],
};

const pollIntervalMs = 3000;
const statusUrl = "/api/status";
const runUrl = "/api/run";
const messageUrl = "/api/message";

const timeline = document.getElementById("timeline");
const keyOutputs = document.getElementById("keyOutputs");
const logSummary = document.getElementById("logSummary");
const commands = document.getElementById("commands");
const statusText = document.getElementById("statusText");
const statusPill = document.getElementById("statusPill");
const statusTime = document.getElementById("statusTime");
const runDemo = document.getElementById("runDemo");
const runMessage = document.getElementById("runMessage");
const payloadInput = document.getElementById("payloadInput");
const messageCommands = document.getElementById("messageCommands");
const parseVaaBtn = document.getElementById("parseVaa");
const vaaInput = document.getElementById("vaaInput");
const vaaOutputs = document.getElementById("vaaOutputs");

function renderSteps() {
  demoData.steps.forEach((step, index) => {
    const node = document.createElement("article");
    node.className = "step";
    node.style.animationDelay = `${index * 0.12}s`;
    node.innerHTML = `
      <div class="step-badge">${step.badge}</div>
      <div>
        <h4>${step.title}</h4>
        <p>${step.detail}</p>
      </div>
    `;
    timeline.appendChild(node);
  });
}

function renderOutputs() {
  keyOutputs.innerHTML = "";
  const rows = demoData.outputs.length
    ? demoData.outputs
    : [{ label: "提示", value: "点击“运行演示”获取最新结果" }];
  rows.forEach((item) => {
    const row = document.createElement("div");
    row.className = "kv-row";
    row.innerHTML = `<span>${item.label}</span><strong>${item.value}</strong>`;
    keyOutputs.appendChild(row);
  });
}

function renderLogs() {
  logSummary.textContent = demoData.logs.length
    ? demoData.logs.join("\n")
    : "等待运行输出...";
}

function renderCommands() {
  commands.textContent = demoData.commands.join("\n");
  messageCommands.textContent = demoData.messageCommands.join("\n");
}

function renderVaaOutputs(rows) {
  vaaOutputs.innerHTML = "";
  const data = rows.length
    ? rows
    : [{ label: "提示", value: "请输入 PostedVAA base64 数据" }];
  data.forEach((item) => {
    const row = document.createElement("div");
    row.className = "kv-row";
    row.innerHTML = `<span>${item.label}</span><strong>${item.value}</strong>`;
    vaaOutputs.appendChild(row);
  });
}

function parseVaaFromBytes(bytes) {
  const sigStart = 6;
  const numSigners = bytes[5];
  const sigLength = 66;
  const bodyStart = sigStart + sigLength * numSigners;
  const body = bytes.slice(bodyStart);

  const emitterChain = (body[8] << 8) | body[9];
  const emitterAddress = body.slice(10, 42);
  const sequence =
    (BigInt(body[42]) << 56n) |
    (BigInt(body[43]) << 48n) |
    (BigInt(body[44]) << 40n) |
    (BigInt(body[45]) << 32n) |
    (BigInt(body[46]) << 24n) |
    (BigInt(body[47]) << 16n) |
    (BigInt(body[48]) << 8n) |
    BigInt(body[49]);
  const payload = body.slice(51);

  return {
    emitterChain,
    emitterAddress,
    sequence: sequence.toString(),
    payload,
  };
}

function parsePostedVaaAccount(bytes) {
  const magic = new TextDecoder().decode(bytes.slice(0, 3));
  if (![["vaa"], ["msg"], ["msu"]].some((v) => v[0] === magic)) {
    throw new Error("not posted_vaa");
  }

  let offset = 3;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const vaaVersion = bytes[offset];
  offset += 1;
  const consistencyLevel = bytes[offset];
  offset += 1;
  const vaaTime = view.getUint32(offset, true);
  offset += 4;
  const signatureAccount = bytes.slice(offset, offset + 32);
  offset += 32;
  const submissionTime = view.getUint32(offset, true);
  offset += 4;
  const nonce = view.getUint32(offset, true);
  offset += 4;
  const sequence = view.getBigUint64(offset, true);
  offset += 8;
  const emitterChain = view.getUint16(offset, true);
  offset += 2;
  const emitterAddress = bytes.slice(offset, offset + 32);
  offset += 32;
  const payloadLen = view.getUint32(offset, true);
  offset += 4;
  const payload = bytes.slice(offset, offset + payloadLen);

  return {
    type: "posted_vaa",
    magic,
    vaaVersion,
    consistencyLevel,
    vaaTime,
    signatureAccount,
    submissionTime,
    nonce,
    sequence: sequence.toString(),
    emitterChain,
    emitterAddress,
    payload,
  };
}

function base64ToBytes(input) {
  let cleaned = input.replace(/\s+/g, "");
  cleaned = cleaned.replace(/-/g, "+").replace(/_/g, "/");
  const pad = cleaned.length % 4;
  if (pad) {
    cleaned += "=".repeat(4 - pad);
  }
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function hexToBytes(input) {
  const cleaned = input.replace(/\s+/g, "").toLowerCase();
  if (!/^[0-9a-f]+$/.test(cleaned) || cleaned.length % 2 !== 0) {
    throw new Error("invalid hex");
  }
  const bytes = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < cleaned.length; i += 2) {
    bytes[i / 2] = parseInt(cleaned.slice(i, i + 2), 16);
  }
  return bytes;
}

function bytesToHex(bytes) {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function tryDecodeUtf8(bytes) {
  try {
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
}

function wireCopy() {
  const copyBtns = document.querySelectorAll(".copy");
  copyBtns.forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mode = btn.dataset.copy;
      const text =
        mode === "message"
          ? demoData.messageCommands.join("\n")
          : demoData.commands.join("\n");
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = "已复制";
        setTimeout(() => {
          btn.textContent = "复制";
        }, 1600);
      } catch (err) {
        btn.textContent = "失败";
        setTimeout(() => {
          btn.textContent = "复制";
        }, 1600);
      }
    });
  });
}

function setStatus(state, updatedAt) {
  const map = {
    idle: { text: "等待运行", pill: "未运行" },
    running: { text: "运行中", pill: "执行中" },
    success: { text: "成功", pill: "成功" },
    error: { text: "失败", pill: "失败" },
  };
  const next = map[state] || map.idle;
  statusText.textContent = next.text;
  statusPill.textContent = next.pill;
  statusPill.classList.remove("success", "error");
  if (state === "success") statusPill.classList.add("success");
  if (state === "error") statusPill.classList.add("error");
  statusTime.textContent = updatedAt ? `最近更新：${updatedAt}` : "最近更新：-";
}

async function fetchStatus() {
  try {
    const res = await fetch(statusUrl, { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    demoData.outputs = data.outputs || [];
    demoData.logs = data.logs || [];
    demoData.messageCommands = data.messageCommands || demoData.messageCommands;
    renderCommands();
    renderOutputs();
    renderLogs();
    setStatus(data.status || "idle", data.updatedAt || null);
  } catch (err) {
    setStatus("error", null);
  }
}

async function runDemoFlow() {
  runDemo.disabled = true;
  setStatus("running", null);
  try {
    const res = await fetch(runUrl, { method: "POST" });
    const data = await res.json();
    demoData.outputs = data.outputs || [];
    demoData.logs = data.logs || [];
    demoData.messageCommands = data.messageCommands || demoData.messageCommands;
    renderCommands();
    renderOutputs();
    renderLogs();
    setStatus(data.status || "idle", data.updatedAt || null);
  } catch (err) {
    setStatus("error", null);
  } finally {
    runDemo.disabled = false;
  }
}

async function runMessageFlow() {
  const payload = (payloadInput?.value || "").trim();
  if (!payload) {
    payloadInput.focus();
    payloadInput.placeholder = "请输入 payload 文本";
    return;
  }

  runMessage.disabled = true;
  setStatus("running", null);
  try {
    const res = await fetch(messageUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ payload }),
    });
    const data = await res.json();
    demoData.outputs = data.outputs || [];
    demoData.logs = data.logs || [];
    demoData.messageCommands = data.messageCommands || demoData.messageCommands;
    renderCommands();
    renderOutputs();
    renderLogs();
    setStatus(data.status || "idle", data.updatedAt || null);
  } catch (err) {
    setStatus("error", null);
  } finally {
    runMessage.disabled = false;
  }
}

renderSteps();
renderOutputs();
renderLogs();
renderCommands();
renderVaaOutputs([]);
wireCopy();
runDemo.addEventListener("click", runDemoFlow);
runMessage.addEventListener("click", runMessageFlow);
parseVaaBtn.addEventListener("click", () => {
  const input = (vaaInput?.value || "").trim();
  if (!input) {
    renderVaaOutputs([]);
    return;
  }

  try {
    let bytes;
    try {
      bytes = base64ToBytes(input);
    } catch (err) {
      bytes = hexToBytes(input);
    }
    let parsed;
    try {
      parsed = parsePostedVaaAccount(bytes);
    } catch (err) {
      parsed = { type: "vaa", ...parseVaaFromBytes(bytes) };
    }
    const payloadHex = bytesToHex(parsed.payload);
    const payloadUtf8 = tryDecodeUtf8(parsed.payload);
    renderVaaOutputs([
      { label: "类型", value: parsed.type === "posted_vaa" ? "PostedVAA" : "Signed VAA" },
      { label: "Emitter Chain", value: String(parsed.emitterChain) },
      { label: "Emitter Address", value: bytesToHex(parsed.emitterAddress) },
      { label: "Sequence", value: parsed.sequence },
      { label: "Payload Hex", value: payloadHex || "-" },
      { label: "Payload UTF-8", value: payloadUtf8 || "-" },
    ]);
  } catch (err) {
    renderVaaOutputs([
      {
        label: "解析失败",
        value: "请确认是 base64/base64url 或 hex 的 VAA/PostedVAA 数据",
      },
    ]);
  }
});
fetchStatus();
setInterval(fetchStatus, pollIntervalMs);
