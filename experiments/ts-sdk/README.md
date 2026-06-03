# Node/TypeScript + Wormhole SDK（本地 devnet）

这个目录提供一个最小可跑通的示例：

- `attest`：把本地 EVM 的一个 ERC-20 通过 Wormhole TokenBridge **attest** 到本地 Solana（创建 wrapped mint）
- `transfer`：把该 ERC-20 从本地 EVM **转 1 枚** 到本地 Solana（redeem 后余额增加）
- `message`：在 EVM Core Bridge 上发布一条消息，并将 VAA 提交到 Solana Core Bridge（演示消息传递）

> 依赖前提：你已经在仓库根目录跑过 `yarn start`（或至少 `yarn evm && yarn solana && yarn wormhole`）。

## 0. 安装依赖

```bash
cd experiments/ts-sdk
yarn install
```

## 1. 确认本地地址解析正常

```bash
yarn print:addrs
```

它会从 `wormhole/ethereum/broadcast/**/run-latest.json` 读取 EVM Core/TokenBridge 地址；Solana 程序地址使用本仓库固定的 devnet Program ID。

## 2. Attest（EVM ERC-20 → Solana wrapped mint）

```bash
yarn attest
```

说明：
- 脚本会在缺少 `DeployTestToken` broadcast 文件时，自动调用 `forge script DeployTestToken... --unlocked` 在 Ganache 上部署一个测试 ERC20（不需要你提供私钥）。
- 然后调用 Wormhole SDK：`attestFromEth` → 取 sequence → `getSignedVAAWithRetry` → `postVaaSolana` → `createWrappedOnSolana`。

## 3. Transfer（EVM → Solana）
## 4. Message（EVM Core → Solana Core）

```bash
yarn message
```

脚本会：
- 使用 `IWormhole.publishMessage` 在 EVM Core Bridge 发布消息
- 通过 Guardian RPC 拉取 VAA
- 调用 `postVaaSolana` 提交到 Solana Core Bridge
- 读取 Posted VAA PDA，确认消息已被链上接收


```bash
# 默认转 1（18 decimals）
yarn transfer

# 自定义转账金额（人类可读，默认 1）
AMOUNT=2.5 yarn transfer
```

脚本会：
- 确认 Solana 上已经存在 wrapped mint（否则提示先跑 `yarn attest`）
- 确保接收方 ATA 存在
- `approveEth` → `transferFromEth` → 获取 VAA → `postVaaSolana` → `redeemOnSolana`

## 5. 常用环境变量（可选）

默认值适配本仓库脚本：
- `EVM_RPC_URL`：默认 `http://127.0.0.1:8545`
- `SOLANA_RPC_URL`：默认 `http://127.0.0.1:8899`
- `GUARDIAN_RPC_URL`：默认 `http://127.0.0.1:7071`
- `SOLANA_KEYPAIR`：默认 `~/.config/solana/id.json`
- `ERC20_ADDRESS`：默认读取 `DeployTestToken` 输出；你也可以手动指定
- `INIT_EVM_CHAIN_ID`：默认 `1337`

## 6. 常见报错

- 找不到 `wormhole/ethereum/broadcast/.../run-latest.json`
  - 说明还没部署 core/tokenbridge（先回仓库根目录运行 `yarn evm` 或 `yarn start`）

- `getSignedVAAWithRetry` 一直重试/超时
  - 确认 `guardiand` 在跑：`pm2 logs guardiand`
  - 确认 Docker 权限已生效（加入 docker 组后要重新登录或 `newgrp docker`）
  - 确认 `guardiand` 监听的 EVM core 地址与 broadcast 解析一致
