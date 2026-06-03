# Wormhole 协议原理及应用（课程设计）

## 第一部分：本地 Wormhole 验证网络（devnet）搭建做了什么、为什么这样做

> 本文以本仓库 `wormhole-local-validator` 为实验环境，记录一次 `yarn start` 在本地架设 Wormhole devnet 的完整过程。
> 
> 目标：
> - 站在“系统搭建者”的视角回答：脚本到底启动了哪些组件、它们之间如何连接、每一步在 Wormhole 协议里对应什么概念。
> - 站在“协议学习者”的视角回答：Wormhole 的 Guardian/VAA/Core Bridge/Token Bridge/Emitter 分别是什么，为什么跨链必须依赖它们。

---

## 0. 结论先行：我们在本地跑起来了什么？

Wormhole 不是“某条链上的桥”，而是一套跨链消息协议。要在本地复刻 Wormhole 的最小闭环，至少需要三类组件：

1. **链（Chain）**：承载合约/程序与交易。
   - 本仓库启动了：
     - 1 条本地 EVM 链（Ganache，RPC `:8545`，`chainId=1337`）
     - 1 条本地 Solana 链（`solana-test-validator`，RPC `:8899`）

2. **Wormhole 链上实现（Core/Bridge Contracts & Programs）**：在链上完成“发布消息、验证 VAA、执行跨链动作”。
   - EVM：部署 Core Bridge + Token Bridge 合约
   - Solana：加载 Core Bridge + Token Bridge BPF 程序，并预置若干关键状态账户

3. **Guardian 网络（guardiand）**：观察链上事件并签名产生 **VAA**。
   - 本仓库用 Docker 启动 `guardiand`（开发模式 `--unsafeDevMode`），监听本地 EVM 与本地 Solana。

> 一句话理解：
> - 应用层负责“发起跨链动作 + 提交 VAA”。
> - 链上合约负责“真正的状态变更”。
> - Guardian 负责“给跨链消息出具签名证明（VAA）”。

---

## 1. 一键启动链路：`yarn start` 实际执行了什么

入口在根目录 `package.json`：

```json
"start": "yarn setup && yarn evm && yarn solana && yarn wormhole"
```

执行顺序与职责如下：

### 1.1 `yarn setup`：拉取 Wormhole 代码与初始化 devnet 常量

脚本：`setup.bash`

主要动作：
- 安装 Foundry（EVM 合约构建/部署工具链）
- 安装 Truffle/Typechain（工具链兼容/历史遗留）
- 拉取 Wormhole 官方 monorepo 到 `./wormhole/`
- 在 `wormhole/clients/js` 执行 `make install`（安装 Wormhole CLI 等工具）
- 运行 `wormhole/scripts/guardian-set-init.sh 1`：初始化 1 个 Guardian 的 devnet 配置（生成 Guardian 集合与注册用 VAA 等）

为什么要这样做：
- Wormhole 的“跨链可信性”来自 Guardian 集合签名。即使你只跑本地链，没有 Guardian 也无法形成 VAA，跨链就无法闭环。
- `guardian-set-init.sh` 会把“本地 devnet 的初始 Guardian 集合/治理参数/注册 VAAs”准备好，便于后续合约初始化与链间注册。

### 1.2 `yarn evm`：启动 Ganache 并部署 EVM 侧 Wormhole 合约

脚本：`evm.bash`

主要动作：
1) 用 PM2 启动 Ganache：
- RPC：`http://127.0.0.1:8545`
- `chainId=1337`
- 固定助记词：`myth like bonus scare over problem client lizard pioneer submit female collect`

2) 进入 `wormhole/ethereum` 执行：
- `make .env build`：准备 `.env` 与构建产物

3) 使用 Foundry 部署：
- Core Bridge（Wormhole 核心合约）
- Token Bridge（代币桥合约）

为什么要这样做：
- Wormhole 的消息验证与资产桥接最终都发生在链上：
  - Core Bridge 负责验证 VAA、管理 guardian set、执行治理等通用逻辑
  - Token Bridge 负责资产桥接的业务逻辑（锁定/铸造/赎回/包装资产管理）
- 本地链必须存在这些合约，后续应用层才有“可调用的协议入口”。

> 注意：
> - 本地 Guardian（`guardiand`）会按照配置去监听 **指定的 Core Bridge 合约地址**。因此“实际部署出来的地址”和 Guardian 配置必须一致，否则 Guardian 监听不到事件，也不会产生 VAA。

### 1.3 `yarn solana`：启动 Solana 本地验证器并加载 Wormhole 程序与预置账户

脚本：`solana-binary-deploy.bash`

主要动作：
- 用 PM2 启动 `solana-test-validator`（Solana 本地链）
- 通过 `--bpf-program` 与 `--account` 参数预置：
  - Core Bridge 程序（Program ID：`Bridge1p5g...`）
  - Token Bridge 程序（Program ID：`B6RHG3m...`）
  - 关键状态账户（guardian set、配置账户、各链 emitter 等）

为什么要这样做：
- Solana 的程序部署/初始化比“起一个本地节点”更重。
- 预置程序与账户的好处：
  - Program ID 固定，便于跨链识别与复现实验
  - 初始 guardian set、bridge 配置等状态固定，启动速度更快
  - 课程设计更容易展示“协议参数与状态”

### 1.4 `yarn wormhole`：启动本地 Guardian（guardiand）

脚本：`wormhole.bash`（入口） + `guardiand.bash`（实际 `docker run ...`）

主要动作：
- 先执行 `docker ps` 确认 Docker 可用
- 用 Docker 启动 `guardiand`，并将端口映射出来：
  - `7070`：public RPC
  - `7071`：public Web
  - `8999/udp`：P2P/网络相关端口（用于 Spy bootstrap 等）

`guardiand` 的协议意义：
- Guardian 节点会连接到各链 RPC（EVM/Solana 等），监听 Wormhole Core 合约/程序的事件。
- 一旦观测到符合规则的消息，它会对消息签名并形成 **VAA**。

为什么要这样做：
- **VAA 是 Wormhole 跨链可信性的核心产物**。没有 Guardian，就没有 VAA；没有 VAA，目标链就不会执行跨链消息。

---

## 2. 本地 devnet 的 RPC、端口与可观测性

### 2.1 端口一览

| 组件 | 作用 | 地址/端口 | 备注 |
|---|---|---|---|
| Ganache (EVM) | 本地 EVM 链 | `http://127.0.0.1:8545` | `chainId=1337` |
| Solana validator | 本地 Solana 链 | `http://127.0.0.1:8899` | `solana-test-validator` |
| guardiand public RPC | Guardian 对外接口 | `http://127.0.0.1:7070` | 用于查询/调试 |
| guardiand public Web | Guardian Web | `http://127.0.0.1:7071` | 基本状态页面/接口 |
| guardiand P2P | Guardian 网络层 | `udp/8999` | Spy 需要 |
| Spy RPC（可选） | 订阅消息/VAA | `http://127.0.0.1:7073` | 由 `spy.bash` 启动 |

> 说明：
> - 这些端口多数不是“网页应用”，用浏览器直接访问不一定有友好界面。
> - 推荐用 JSON-RPC / curl / 专用 CLI 来验证。

### 2.2 如何确认“本地开发网在跑”

1) 进程是否在线：
```bash
pm2 list
```

2) Solana RPC 健康检查：
```bash
curl -s http://127.0.0.1:8899 -H 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","id":1,"method":"getHealth"}'
```
预期：返回 `"ok"`。

3) EVM RPC 基本检查：
```bash
curl -s http://127.0.0.1:8545 -H 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'
```
预期：返回 `0x539`（十进制 1337）。

4) Guardian 是否在连接链：
```bash
pm2 logs guardiand
```
预期：能看到连接 EVM/Solana RPC 的日志，且不会持续报错重连。

---

## 3. 协议讲解：把脚本动作映射到 Wormhole 概念

### 3.1 Guardian、VAA：跨链“证明层”

- **Guardian**：一组独立节点，观察各链 Wormhole 合约/程序事件。
- **VAA（Verified Action Approval）**：Guardian 集合对某个跨链消息的签名证明。

关键点：
- 目标链不会“相信你说的跨链消息”，它只会相信“满足规则、且签名有效的 VAA”。
- VAA 里包含：源链编号、消息发送者（Emitter）、序列号、payload、签名等。

### 3.2 Core Bridge：通用的“消息层”

Core Bridge 负责：
- 发布跨链消息（message publication）
- 校验 VAA（签名 + guardian set + replay protection 等）
- 管理 guardian set（治理升级/轮换）

直观比喻：
- Core Bridge 像“跨链消息的公证处 + 规则引擎”。

### 3.3 Token Bridge：资产桥的“业务层”

Token Bridge 在 Core Bridge 之上，实现资产跨链：
- 源链：锁定/销毁资产 + 发布消息
- 目标链：验证 VAA + 铸造/解锁资产

课程设计里常见的误区：
- 以为“跨链=把币从 A 直接转到 B”。
- 实际上通常是：源链锁定/销毁 + 目标链铸造/解锁（wrapped asset），两端由 VAA 连接。

### 3.4 Emitter：消息“来自哪里”

Emitter 是 Wormhole 协议用来标识消息来源的关键字段：
- EVM：常见为合约地址
- Solana：常见为 program/派生账户体系下的 emitter 身份

为什么重要：
- 目标链 Token Bridge 验证 VAA 时，会检查 VAA 的 emitter 是否是“已注册的对端 TokenBridge”。
- 这就是为什么本地 Solana 会预置 `emitter_eth.json` 等账户：它们是链间互认配置的一部分。

### 3.5 两套链 ID：别把 EVM chainId 和 Wormhole Chain ID 混了

常见混淆：
- **EVM chainId**：`eth_chainId` 的值，用于交易签名防重放（本地常用 1337/31337）。
- **Wormhole Chain ID**：Wormhole 协议内部给每条链的编号（例如 Solana=1，Ethereum=2）。

它们都可能出现在初始化参数里，但语义完全不同。

---

## 4. 搭建为什么会“看起来很绕”？（设计动机总结）

本地 devnet 的设计目标是：**用最少的组件复刻 Wormhole 的跨链闭环**。

因此必须同时满足：
- 有至少两条链（源链 + 目标链）
- 两条链上有 Wormhole 合约/程序（Core + TokenBridge）
- 有 Guardian 能观察两条链并签名
- 有链间注册/配置（emitter、guardian set 等）保证消息可互认

脚本之所以拆成 setup/evm/solana/wormhole 四段，就是为了把上述依赖显式化、可重复化。

---

## 5. 常见问题与排错（建议写入报告“实验问题与解决”一节）

### 5.1 Docker permission denied

现象：`docker -v` 能跑，但 `docker ps` 需要 sudo。

原因：当前用户没权限访问 `/var/run/docker.sock`。

解决：加入 `docker` 组并重新登录（或 `newgrp docker`）。

### 5.2 Explorer mixed-content

现象：Solana Explorer 是 `https`，请求本地 `http` RPC 会被 Chrome 拦截。

解决：用 HTTPS 反向代理包装本地 RPC。

### 5.3 Guardian 配置的合约地址与实际部署不一致

现象：链上交易都发生了，但 Guardian 不出 VAA。

原因：Guardian 监听的 Core 合约地址写死/配置错误。

解决思路：
- 从 EVM 部署输出（Foundry broadcast 目录或日志）确认 Core 合约地址
- 同步更新 `guardiand` 的 `--ethContract` 等参数

---

## 6. 下一步（第二部分实验建议）：跑通一次跨链（不写新合约也能做）

建议实验路线（EVM ↔ Solana TokenBridge）：

1) 源链调用 TokenBridge 发起 transfer（产生 message）
2) Guardian 观察事件并产出 VAA
3) 目标链提交 VAA redeem（执行铸造/解锁）
4) 记录链上交易哈希、VAA 内容、redeem 前后余额变化

为了让第二部分更可控，建议你先决定：
- 用 Node/TS 还是直接用 CLI
- 跨链资产类型：ERC20 ↔ SPL（或仅消息）
- VAA 获取方式：Spy 订阅（推荐）还是 Guardian RPC 查询

> 你确认选择后，我可以继续输出“第二部分：最小可跑通实验步骤（含命令与检查点）”。

---

# 第二部分：使用 Node/TypeScript 调用 Wormhole SDK 跑通一次 EVM → Solana TokenBridge

本部分选择“Node/TS + SDK”的方式，跑通一个最小闭环：

1) 在本地 EVM（Ganache）上准备一个 ERC-20（测试币即可）
2) 通过 TokenBridge **attest** 该 ERC-20，到 Solana 侧创建 wrapped mint
3) 从 EVM 发起 `transferFromEth`，Guardian 产出 VAA
4) 在 Solana 上 `postVaaSolana` + `redeemOnSolana`，观察余额变化

为保证可复现性，仓库已提供一个独立的小工程（不影响 `yarn start`）：

- [experiments/ts-sdk/README.md](experiments/ts-sdk/README.md)

## 6.1 前置条件与检查点

- 本地 devnet 已启动：在仓库根目录执行过 `yarn start`（或至少 `yarn evm && yarn solana && yarn wormhole`）
- Docker 权限已生效：如果你刚执行过 `sudo usermod -aG docker $USER`，需要重新登录或 `newgrp docker` 后再试 `docker ps`
- Guardian 正在运行：`pm2 list` 中 `guardiand` 为 online

建议检查 RPC：

```bash
curl -s http://127.0.0.1:8545 -H 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'

curl -s http://127.0.0.1:8899 -H 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","id":1,"method":"getHealth"}'
```

## 6.2 如何提交 VAA 到 Solana（本次实验关键步骤）

在 Wormhole 中，VAA 由 Guardian 产生，但**必须由应用/脚本主动提交到目标链**才能生效。对 Solana 而言，通常分两步：

1) 获取 VAA（bytes）
  - 来源可以是 Guardian RPC 或 Spy 订阅得到的 Signed VAA。
2) 向 Solana 提交 VAA（post）并执行对应动作（redeem 或 create wrapped）
  - 具体调用为 SDK 的 `postVaaSolana` + `redeemOnSolana`（或 `createWrappedOnSolana`）。

在本仓库的实验流程中，这一步已经由 TS 示例脚本完成：
- Attest 流程会在 Solana 侧执行 `postVaaSolana` + `createWrappedOnSolana`
- Transfer 流程会在 Solana 侧执行 `postVaaSolana` + `redeemOnSolana`

对应代码入口在 [experiments/ts-sdk](experiments/ts-sdk)（命令行触发即可，无需手动拼接交易）。

补充说明（本次实验的“VAA 获取与 relayer 角色”）：

- **VAA 从哪里来**：脚本通过 Guardian RPC 拉取签名 VAA。默认地址为 `http://127.0.0.1:7071`，对应 `guardiand` 的 public web 端口。
- **谁在当 relayer**：TS 脚本本身就扮演 relayer 的角色：获取 VAA 后调用 `postVaaSolana`，再执行 `redeem/createWrapped`。
- **是否收取 gas / fee**：
  - EVM 侧 `approve/transfer` 的 gas 由 Ganache 的 unlocked 账户支付。
  - Solana 侧 `postVaa` 与 `redeem/createWrapped` 交易费用由本地 Solana keypair 支付；脚本会在余额不足时自动请求 airdrop。

## 6.3 安装与运行（最小步骤）

进入 TS 示例工程并安装依赖：

```bash
cd experiments/ts-sdk
yarn install
```

打印当前会用到的合约/程序地址（从 Foundry broadcast 文件解析 EVM 地址）：

```bash
yarn print:addrs
```

### 步骤 A：Attest（EVM ERC-20 → Solana wrapped mint）

```bash
yarn attest
```

你应该能在输出里看到：
- `Attest sequence: ...`
- `VAA bytes: ...`
- `createWrappedOnSolana tx: ...`（或提示已执行过，可忽略）

Attest 的协议含义：
- 在 EVM TokenBridge 上发布“Token Metadata Attestation”消息
- Guardian 对消息签名形成 VAA
- Solana TokenBridge 消费 VAA，创建 wrapped mint（及 metadata）

### 步骤 B：Transfer（EVM → Solana）

```bash
# 默认转 1 枚（18 decimals）
yarn transfer

# 自定义数量
AMOUNT=2.5 yarn transfer
```

你应该能在输出里看到：
- `Transfer sequence: ...`
- `redeem tx: ...`
- `Solana wrapped balance: X -> Y`

Transfer 的协议含义：
- EVM TokenBridge 锁定/托管（或销毁）源链资产并发布 transfer 消息
- Guardian 出具 VAA
- Solana 侧提交 VAA 并执行 complete transfer，目标地址余额增加

## 6.4 消息传递演示（EVM Core → Solana Core）

本次实验额外提供一个“纯消息”路径，用于说明 **不依赖 TokenBridge 也能跨链传递消息**。

运行命令：

```bash
cd experiments/ts-sdk

# 默认 payload
yarn message

# 自定义 payload
PAYLOAD="hello wormhole" yarn message
```

脚本流程：
- 使用 `IWormhole.publishMessage` 在 EVM Core Bridge 发布消息
- 通过 Guardian RPC 获取 VAA
- 在 Solana 侧 `postVaaSolana` 提交 VAA
- 读取 `PostedVAA` PDA 账户确认已上链

前端演示（可选）：
- 进入 message-demo 页面，输入任意字符串并点击“提交消息”
- 服务端会调用 `yarn message` 并将输入字符串作为 `PAYLOAD`

解析演示（从浏览器提取 payload）：

1) 在区块链浏览器中打开 `PostedVAA` 账户，复制账户 data（通常为 base64）。
2) 使用下面的命令解析出 payload：

```bash
node -e '
const { parseVaa } = require("./experiments/ts-sdk/node_modules/@certusone/wormhole-sdk/lib/cjs/vaa/wormhole");
const b64 = process.argv[1];
const buf = Buffer.from(b64, "base64");
const vaa = parseVaa(buf);
console.log("payload hex:", Buffer.from(vaa.payload).toString("hex"));
console.log("payload utf8:", Buffer.from(vaa.payload).toString("utf8"));
' "<PASTE_BASE64_HERE>"
```

说明：如果浏览器只提供十六进制字符串，请先转换为 bytes 再调用 `parseVaa`。

## 6.5 实验结果记录（本次实际跑通）

本次跑通的关键输出如下（本地 devnet）：

- ERC20 地址：`0xe982E462b094850F12AF94d21D470e21bE9D0E9C`
- EVM 发起账户：`0x90F8bf6A479f320ead074411a4B0e7944Ea8c9C1`
- Attest 序号：`0`
- Transfer 序号：`1`
- Solana ATA：`7zy4Z9xRJC6M1e8tMzAzM66gKS1U2A3QGEW2b5C3Gh5k`
- createWrapped Tx：`2B61ysuxfxeQjaXBGf8Pag2Q5SrmVozFW1U2dMLU5FADVAhwCuyta5gfSCBpuYGp7shRy6pEbnJAdoAZeDGFF727`
- completeWrapped Tx：`5Hujwr8CYZQHyMLGUNmg8NmzLFWqyAohKBAikSrZ99aYRezZq24SJuSzFtMKHXPZ9akmKYi4D4iWrSuKJx5YvWm5`
- Solana wrapped 余额变化：`0 -> 1`

> 说明：上述 tx 只能在**当前本地 Solana validator 实例**中查询；如果重启或 reset，旧签名会查不到。

## 6.6 字段含义说明

- ERC20 地址：源链被 attest/transfer 的代币合约地址。
- EVM 发起账户：在 Ganache 上发起 attest/transfer 的账户地址。
- Attest 序号：Core Bridge 为 attest 消息分配的序号（同一 emitter 下单调递增）。
- Transfer 序号：Core Bridge 为 transfer 消息分配的序号（同一 emitter 下单调递增）。
- Solana ATA：目标 Solana 收款人的关联代币账户（Associated Token Account）。
- createWrapped Tx：Solana TokenBridge 执行 create wrapped mint + metadata 的交易签名。
- completeWrapped Tx：Solana TokenBridge 完成 redeem、给 ATA 铸币的交易签名。
- Solana wrapped 余额变化：ATA 中 wrapped 资产的前后变化。

## 6.7 为什么 Solana 浏览器里会看到很多账户？

Solana 的一笔交易里通常会包含**多种程序账户与派生账户**，并不是只改动一个目标地址。常见账户来源如下：

1) **系统/运行时账户**（所有交易都会带）
- System Program：创建账户、分配 lamports
- Rent Sysvar：租金规则
- Token Program：SPL Token 相关指令

2) **Wormhole Core / Token Bridge 账户**（跨链协议必需）
- Core Bridge config/guardian set/fee collector 等状态账户
- Token Bridge config、mint authority、claim 账户（防重放）
- Posted VAA 账户：存放 VAA 数据

3) **Wrapped 相关账户**（createWrapped/completeWrapped 会用到）
- Wrapped mint：Solana 上的 wrapped 代币 mint
- Wrapped meta：Token Bridge 自身的 wrapped metadata 账户
- Metaplex metadata：`metadata` PDA（由 Metaplex 程序创建）
- ATA：收款人的关联代币账户

这些账户大多是**PDA（Program Derived Address）**，由特定 seed 计算得到（例如 `metadata` PDA 由 `metadata + mint` 计算）。
因此浏览器里会显示一长串“相关账户”，它们共同组成一次跨链消息的状态变更路径。

## 6.8 关键问题：为什么这里 EVM 不需要私钥？

本地 Ganache 提供了 **unlocked accounts**（节点代签名），因此 EVM 侧可以用 `ethers` 的 `JsonRpcSigner` 直接发交易。

Solana 侧仍然需要一个 Keypair（用于签名 Solana 交易），默认读取 `~/.config/solana/id.json`，并在余额不足时自动 airdrop。

## 6.9 如果卡住：排错顺序

1) `getSignedVAAWithRetry` 超时
  - `pm2 logs guardiand` 是否在持续报错（例如 RPC 连不上、合约地址不匹配）
2) `找不到 broadcast/.../run-latest.json`
  - 回根目录重新跑 `yarn evm`（会部署 core/tokenbridge 并生成 broadcast 文件）
3) Solana redeem 失败
  - 先确认 `yarn attest` 已成功（Solana 上存在 wrapped mint）
  - 确认本地 Solana RPC 没被 mixed-content/代理影响（脚本直接访问 HTTP，不走浏览器）
