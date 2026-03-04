# React + TypeScript + Vite

## 方案3：部署后实时读取本地日志（已实现）

这个仓库现在支持两种实时模式：

- `本地文件`：浏览器 `showOpenFilePicker` 授权后直接轮询文件
- `在线源`：`本地 agent` 读取日志文件，推送到 `realtime-server`，网页通过 SSE 实时订阅

### 1. 启动前端

```bash
npm run dev
```

### 2. 启动实时服务（可部署到线上）

```bash
npm run realtime:server
```

默认监听 `http://127.0.0.1:8787`。可选环境变量：

- `REALTIME_PORT`：端口（默认 `8787`）
- `REALTIME_TOKEN`：静态全局 token（可选）
- `REALTIME_BOOTSTRAP_TOKEN`：开启后，`/api/v1/agent/token` 需要此 token 才能签发动态 token
- `REALTIME_SESSION_TTL_MS`：动态 token 有效期（默认 6 小时）
- `REALTIME_INVALIDATE_VIEWER_ON_DISCONNECT`：`true/1` 时浏览器断开即失效（默认关闭，避免自动重连 401）
- `REALTIME_BUFFER_SIZE`：每个 source 的回放行数（默认 `5000`）

### 3. 在日志所在机器启动 agent

```bash
npm run realtime:agent -- \
  --file "/path/to/app.log" \
  --server "http://127.0.0.1:8787" \
  --source "prod-worker-1" \
  --interval 1000
```

`--server` 支持三种写法，都会自动转换为 ingest/stream：

- `http://host`
- `http://host/api/v1/`
- `http://host/api/v1/sources?token=xxx`（query token 会自动用于推送和订阅）

也可以直接走配置文件（推荐）：

```bash
npm run realtime:agent -- --config ./agent/config.json
```

建议公开仓库时保留 `agent/config.example.json`，在本地复制为 `agent/config.json` 再填写真实值。

或使用脚本别名：

```bash
npm run realtime:agent:config
```

agent 启动后会自动打印“前端可粘贴配置”（在线服务/源ID/Token）。
默认会先调用后端 `/api/v1/agent/token` 申请一组新 token（agentToken/viewerToken）。

`file` 支持 `{latest}` 模板，例如：

`/path/to/your/logs/{latest}/collect.log`

agent 会自动从日期目录中选择最新且存在的 `collect.log`，目录切换时自动跟随。

可选参数：

- `--token <token>`：和服务端 `REALTIME_TOKEN` 对应
- `--autoToken true|false`：是否启动时自动向后端申请动态 token（默认 `true`）
- `--bootstrapToken <token>`：申请动态 token 时使用的 bootstrap token
- `--start start|end`：从文件头或尾开始（默认 `end`）
- `--batch`、`--maxReadBytes`、`--maxPendingLines`
- `--config`：读取 JSON 配置文件（CLI 参数会覆盖配置项）

### 4. 网页使用在线模式

1. 顶部模式切到 `在线源`
2. 点顶部的 `在线配置`
3. 在弹层里填 `在线服务`、`源ID`、`Token`（可选）
4. 或直接粘贴 agent 控制台输出，点击“解析并填充”
5. 点 `实时`

前端会自动本地记忆在线配置。

### 5. 在线服务 / 源ID 到底在哪配置

配置发生在两端，必须一致：

- Agent 端（日志所在机器）
  - `server`：在 `agent/config.local.json` 的 `server` 字段（或 CLI `--server`）
  - `source`：在 `agent/config.local.json` 的 `source` 字段（或 CLI `--source`）
- 前端页面（在线源模式）
  - 打开顶部 `在线配置` 弹层
  - `在线服务`：填写 Agent 输出里的“在线服务”
  - `源ID`：填写 Agent 的 `source`（必须与 Agent 完全一致）
  - `Token`：填写 Agent 输出里的 Token（可选）

建议流程：

1. 先启动 agent（`npm run realtime:agent`）
2. 复制 agent 控制台输出里的 “front-end paste values”
3. 在网页“在线源配置”里使用“粘贴 Agent 输出自动填充”

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Babel](https://babeljs.io/) (or [oxc](https://oxc.rs) when used in [rolldown-vite](https://vite.dev/guide/rolldown)) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type-aware lint rules:

```js
export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...

      // Remove tseslint.configs.recommended and replace with this
      tseslint.configs.recommendedTypeChecked,
      // Alternatively, use this for stricter rules
      tseslint.configs.strictTypeChecked,
      // Optionally, add this for stylistic rules
      tseslint.configs.stylisticTypeChecked,

      // Other configs...
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```

You can also install [eslint-plugin-react-x](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-x) and [eslint-plugin-react-dom](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-dom) for React-specific lint rules:

```js
// eslint.config.js
import reactX from 'eslint-plugin-react-x'
import reactDom from 'eslint-plugin-react-dom'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...
      // Enable lint rules for React
      reactX.configs['recommended-typescript'],
      // Enable lint rules for React DOM
      reactDom.configs.recommended,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```
