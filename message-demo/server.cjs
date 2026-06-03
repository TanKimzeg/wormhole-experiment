const http = require("http");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const rootDir = __dirname;
const workspaceDir = path.resolve(rootDir, "..");
const tsSdkDir = path.join(workspaceDir, "experiments", "ts-sdk");
const statusFile = path.join(rootDir, "last-run.json");
const port = Number(process.env.PORT || 8080);

let isRunning = false;
let currentStatus = loadStatus();

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
};

function loadStatus() {
  try {
    const data = fs.readFileSync(statusFile, "utf8");
    return JSON.parse(data);
  } catch (err) {
    return {
      status: "idle",
      outputs: [],
      logs: [],
      commands: baseCommands(),
      messageCommands: messageCommands(),
    };
  }
}

function saveStatus(next) {
  currentStatus = next;
  fs.writeFileSync(statusFile, JSON.stringify(next, null, 2));
}

function baseCommands() {
  return [
    "bash solana-binary-deploy.bash",
    "cd experiments/ts-sdk",
    "yarn -s attest",
    "yarn -s transfer",
  ];
}

function messageCommands(payload) {
  const safePayload = payload || "hello wormhole";
  return [
    "cd experiments/ts-sdk",
    `PAYLOAD="${safePayload}" yarn -s message`,
  ];
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function sendFile(res, filePath) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": contentTypes[ext] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(data);
  });
}

function runCommand(command, args, cwd, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...(env || {}) },
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve(output);
      } else {
        reject(new Error(output || `Command failed with code ${code}`));
      }
    });
  });
}

function extractMatch(text, pattern) {
  const match = text.match(pattern);
  return match ? match[1] : "";
}

function buildOutputs(text) {
  const outputs = [];
  const erc20 = extractMatch(text, /Attesting ERC20:\s*(0x[a-fA-F0-9]+)/);
  const fromEvm = extractMatch(text, /From EVM:\s*(0x[a-fA-F0-9]+)/);
  const attestSeq = extractMatch(text, /Attest sequence:\s*(\d+)/);
  const transferSeq = extractMatch(text, /Transfer sequence:\s*(\d+)/);
  const ata = extractMatch(text, /To Solana ATA:\s*([A-Za-z0-9]+)/);
  const createTx = extractMatch(text, /createWrapped \(solitaire\) tx:\s*([A-Za-z0-9]+)/);
  const completeTx = extractMatch(text, /completeWrapped \(solitaire\) tx:\s*([A-Za-z0-9]+)/);
  const messageSeq = extractMatch(text, /Message sequence:\s*(\d+)/);
  const messagePayload = extractMatch(text, /Message payload:\s*(.+)$/m);
  const postedVaa = extractMatch(text, /Posted VAA account:\s*([A-Za-z0-9]+)/);
  const balance = text.match(/Solana wrapped balance:\s*([0-9]+)\s*->\s*([0-9]+)/);

  if (erc20) outputs.push({ label: "ERC20 地址", value: erc20 });
  if (fromEvm) outputs.push({ label: "EVM 发起账户", value: fromEvm });
  if (attestSeq) outputs.push({ label: "Attest 序号", value: attestSeq });
  if (transferSeq) outputs.push({ label: "Transfer 序号", value: transferSeq });
  if (ata) outputs.push({ label: "Solana ATA", value: ata });
  if (balance) outputs.push({ label: "Wrapped 余额", value: `${balance[1]} -> ${balance[2]}` });
  if (createTx) outputs.push({ label: "createWrapped Tx", value: createTx });
  if (completeTx) outputs.push({ label: "completeWrapped Tx", value: completeTx });
  if (messageSeq) outputs.push({ label: "Message 序号", value: messageSeq });
  if (messagePayload) outputs.push({ label: "Message Payload", value: messagePayload });
  if (postedVaa) outputs.push({ label: "Posted VAA", value: postedVaa });

  return outputs;
}

function buildLogs(text) {
  const lines = text.split(/\r?\n/).filter(Boolean);
  const focus = lines.filter((line) =>
    /(Attest sequence|Transfer sequence|To Solana ATA|createWrapped \(solitaire\) tx|completeWrapped \(solitaire\) tx|Solana wrapped balance|Message sequence|Message payload|Posted VAA account)/.test(
      line
    )
  );
  return focus.length ? focus.slice(-12) : lines.slice(-12);
}

async function runFlow() {
  const attestOut = await runCommand("yarn", ["-s", "attest"], tsSdkDir);
  const transferOut = await runCommand("yarn", ["-s", "transfer"], tsSdkDir);
  const combined = `${attestOut}\n${transferOut}`;

  return {
    status: "success",
    updatedAt: new Date().toLocaleString("zh-CN", { hour12: false }),
    outputs: buildOutputs(combined),
    logs: buildLogs(combined),
    commands: baseCommands(),
    messageCommands: messageCommands(),
  };
}

async function runMessageFlow(payload) {
  const env = { PAYLOAD: payload };
  const messageOut = await runCommand("yarn", ["-s", "message"], tsSdkDir, env);

  return {
    status: "success",
    updatedAt: new Date().toLocaleString("zh-CN", { hour12: false }),
    outputs: buildOutputs(messageOut),
    logs: buildLogs(messageOut),
    commands: baseCommands(),
    messageCommands: messageCommands(payload),
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString();
    });
    req.on("end", () => {
      if (!body) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch (err) {
        reject(err);
      }
    });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === "/api/status" && req.method === "GET") {
    sendJson(res, 200, currentStatus);
    return;
  }

  if (url.pathname === "/api/run" && req.method === "POST") {
    if (isRunning) {
      sendJson(res, 409, { status: "running", message: "Already running." });
      return;
    }

    isRunning = true;
    saveStatus({
      status: "running",
      updatedAt: new Date().toLocaleString("zh-CN", { hour12: false }),
      outputs: currentStatus.outputs || [],
      logs: ["Running demo..."],
      commands: baseCommands(),
      messageCommands: messageCommands(),
    });

    try {
      const result = await runFlow();
      saveStatus(result);
      sendJson(res, 200, result);
    } catch (err) {
      const errorResult = {
        status: "error",
        updatedAt: new Date().toLocaleString("zh-CN", { hour12: false }),
        outputs: [],
        logs: buildLogs(err.message || String(err)),
        commands: baseCommands(),
        messageCommands: messageCommands(),
      };
      saveStatus(errorResult);
      sendJson(res, 500, errorResult);
    } finally {
      isRunning = false;
    }
    return;
  }

  if (url.pathname === "/api/message" && req.method === "POST") {
    if (isRunning) {
      sendJson(res, 409, { status: "running", message: "Already running." });
      return;
    }

    let payload = "";
    try {
      const body = await readJsonBody(req);
      payload = String(body.payload || "").trim();
    } catch (err) {
      sendJson(res, 400, { status: "error", message: "Invalid JSON body." });
      return;
    }

    if (!payload) {
      sendJson(res, 400, { status: "error", message: "Payload is required." });
      return;
    }

    isRunning = true;
    saveStatus({
      status: "running",
      updatedAt: new Date().toLocaleString("zh-CN", { hour12: false }),
      outputs: currentStatus.outputs || [],
      logs: ["Running message demo..."],
      commands: baseCommands(),
      messageCommands: messageCommands(payload),
    });

    try {
      const result = await runMessageFlow(payload);
      saveStatus(result);
      sendJson(res, 200, result);
    } catch (err) {
      const errorResult = {
        status: "error",
        updatedAt: new Date().toLocaleString("zh-CN", { hour12: false }),
        outputs: [],
        logs: buildLogs(err.message || String(err)),
        commands: baseCommands(),
        messageCommands: messageCommands(payload),
      };
      saveStatus(errorResult);
      sendJson(res, 500, errorResult);
    } finally {
      isRunning = false;
    }
    return;
  }

  let filePath = url.pathname === "/" ? "/index.html" : url.pathname;
  filePath = path.join(rootDir, filePath);

  if (!filePath.startsWith(rootDir)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  sendFile(res, filePath);
});

server.listen(port, () => {
  console.log(`Message demo server running at http://0.0.0.0:${port}`);
});
