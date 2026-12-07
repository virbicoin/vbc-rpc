<p align="center">
  <img src="public/VBC.svg" alt="VirBiCoin Logo" width="120" height="120">
</p>

<h1 align="center">RPC VirBiCoin</h1>

<p align="center">
  <strong>VirBiCoin RPC Node Status Dashboard & JSON-RPC Proxy</strong>
</p>

<p align="center">
  <a href="https://rpc.virbicoin.com">
    <img src="https://img.shields.io/badge/RPC-rpc.virbicoin.com-cyan?style=for-the-badge&logo=google-chrome&logoColor=white" alt="RPC">
  </a>
  <a href="https://explorer.virbicoin.com">
    <img src="https://img.shields.io/badge/Explorer-Live-green?style=for-the-badge&logo=ethereum&logoColor=white" alt="Explorer">
  </a>
  <a href="https://discord.virbicoin.com">
    <img src="https://img.shields.io/badge/Discord-Join-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="Discord">
  </a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-16-black?style=flat-square&logo=next.js" alt="Next.js">
  <img src="https://img.shields.io/badge/TypeScript-6-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Tailwind-4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS">
  <img src="https://img.shields.io/badge/ESLint-10-4B32C3?style=flat-square&logo=eslint&logoColor=white" alt="ESLint">
  <img src="https://img.shields.io/badge/Node.js-≥20.19-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js">
  <a href="https://opensource.org/licenses/MIT">
    <img src="https://img.shields.io/badge/License-MIT-yellow?style=flat-square" alt="License: MIT">
  </a>
</p>

---

## ✨ Features

- 🖥️ **Node Status Display** — Real-time block height, peer count, and version info
- 🌐 **JSON-RPC Endpoint** — With the Nginx setup below, POST requests go straight to a VirBiCoin node (not through this app)
- 🌙 **Dark/Light Theme** — System preference detection with manual toggle
- ⚡ **Fast Rendering** — Next.js App Router + Turbopack
- 📱 **Responsive** — Mobile-friendly dashboard UI

## 🚀 Quick Start

```bash
# Clone the repository
git clone https://github.com/virbicoin/rpc.virbicoin.com.git
cd rpc.virbicoin.com

# Install dependencies
npm install

# Start development server
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser.

## 🛠️ Available Scripts

| Command                | Description                            |
| ---------------------- | -------------------------------------- |
| `npm run dev`          | Development server (Turbopack)         |
| `npm run build`        | Production build                       |
| `npm start`            | Production server                      |
| `npm run check`        | All checks (lint + format + typecheck) |
| `npm test`             | Unit tests (Node's test runner)        |
| `npm run lint`         | ESLint check                           |
| `npm run lint:fix`     | ESLint auto-fix                        |
| `npm run typecheck`    | TypeScript type check                  |
| `npm run format`       | Prettier format                        |
| `npm run format:check` | Prettier check                         |

> **Tests** — `npm test` runs the TypeScript files in `tests/` with Node's own test runner and
> type stripping, without a build step or extra packages. It needs Node.js 22.18 or later
> (`.nvmrc` is 24).

> **Git pre-commit hook** — Running `npm install` configures a Git hook
> (`.githooks/pre-commit`) that automatically runs `npm run check` before each
> commit, so formatting and lint issues are caught locally before CI. Use
> `npm run format` / `npm run lint:fix` to auto-fix, or `git commit --no-verify`
> to bypass in an emergency.

## 🔌 API Endpoints

| Endpoint           | Method | Description                |
| ------------------ | ------ | -------------------------- |
| `/api/nodes`       | GET    | List node names            |
| `/api/nodes/:name` | GET    | Get specific node status   |
| `/health`          | GET    | Health check               |
| `/`                | POST   | JSON-RPC proxy (via Nginx) |

The status API asks the nodes on behalf of anyone who calls it, so it is guarded:

- **Cache** — a node's status is kept in memory for 5 seconds, and requests that arrive while it
  is being read share that one read. However many clients ask, a node gets one status read
  (four JSON-RPC requests, each tried up to three times) at a time and every 5 seconds.
- **Rate limit** — 120 requests a minute per client over `/api/nodes` and `/api/nodes/:name`
  together, then `429` with `Retry-After`. The client is the address in the header named by
  `TRUSTED_IP_HEADER` (default `X-Client-IP`), which the reverse proxy must set (see the Nginx
  example); `X-Forwarded-For` and `X-Real-IP` are not read. Requests without it are counted
  together, 600 a minute.
- **Errors** — an error is answered with a fixed text (`Node not found`,
  `Node temporarily unavailable`, `Too many requests`). Host names, URLs and connection errors
  of the nodes go to the server log only.

The page shows a node as **Offline** only when the API answered that the node did not respond.
When the page could not ask (a `429`, or an error of this service), the node is shown as
**Unknown**, and that answer is not kept in the browser: the page keeps a complete answer for
5 minutes and asks again on the next visit after an incomplete one.

## 📁 Project Structure

```
src/
├── app/                  # App Router (routes, layouts, pages)
│   ├── globals.css       # Tailwind global styles
│   ├── layout.tsx        # Root layout
│   ├── page.tsx          # Main dashboard
│   ├── api/
│   │   └── nodes/        # Node status API
│   │       ├── route.ts  # GET /api/nodes
│   │       ├── data.ts   # Node configuration (from env)
│   │       ├── status.ts # Reading a node's status, and its cache
│   │       ├── rate-limit.ts  # Per-client rate limit
│   │       └── [NODE_NAME]/
│   │           └── route.ts  # GET /api/nodes/:name
│   └── health/
│       └── route.ts      # Health check
├── components/           # Reusable React components
│   ├── Header.tsx
│   ├── NodeStatus.tsx
│   ├── ConnectionInfo.tsx
│   ├── SecurityInfo.tsx
│   ├── UsageGuide.tsx
│   ├── ThemeProvider.tsx
│   └── ThemeToggle.tsx
public/
├── favicon.ico
└── VBC.svg
tests/                    # Unit tests of the status API (npm test)
```

## ⚙️ Configuration

### Environment Variables

| Variable            | Description                                              | Default       |
| ------------------- | -------------------------------------------------------- | ------------- |
| `PORT`              | Server port                                              | `3000`        |
| `NODES`             | Node config (JSON: `{"Name": "URL", ...}`)               | None          |
| `TRUSTED_IP_HEADER` | Header in which the reverse proxy passes the client's IP | `X-Client-IP` |

Example `.env`:

```bash
PORT=4000
NODES='{"Node 1":"http://host1:8329","Node 2":"http://host2:8329"}'
```

## 🚢 Production Deployment

```bash
npm run build
PORT=4000 npm start
```

### Nginx Reverse Proxy Example

```nginx
server {
    server_name rpc.virbicoin.com;

    # Browser wallets and dApps call the RPC cross-origin: answer the preflight here and send
    # the CORS headers on every response (the node's own headers are replaced)
    proxy_hide_header Access-Control-Allow-Origin;
    proxy_hide_header Access-Control-Allow-Methods;
    proxy_hide_header Access-Control-Allow-Headers;
    add_header Access-Control-Allow-Origin "*" always;
    add_header Access-Control-Allow-Methods "GET, POST, OPTIONS" always;
    add_header Access-Control-Allow-Headers "Content-Type, Authorization" always;

    # Proxy _next/ static assets to Next.js
    location /_next/ {
        proxy_pass http://127.0.0.1:4000;
        proxy_set_header Host $host;
    }

    location / {
        if ($request_method = OPTIONS) {
            return 204;
        }
        # JSON-RPC (POST) → VirBiCoin node
        if ($request_method = POST) {
            proxy_pass http://127.0.0.1:8329;
            break;
        }
        # GET → Next.js dashboard
        proxy_pass http://127.0.0.1:4000$request_uri;
        proxy_set_header Host $host;
        # The status API limits requests per client by this header. Without it every visitor
        # counts as one client. Behind another proxy, pass the address that proxy reports.
        proxy_set_header X-Client-IP $remote_addr;
    }
}
```

The production hosts also send `/health` to a separate node health check used for DNS
failover (maintained outside this repository); the app's own `/health` route reports only
that the dashboard is up.

## 📦 Tech Stack

| Category  | Technology                                      |
| --------- | ----------------------------------------------- |
| Framework | [Next.js 16](https://nextjs.org) with Turbopack |
| Language  | [TypeScript 6](https://www.typescriptlang.org)  |
| Styling   | [Tailwind CSS 4](https://tailwindcss.com)       |
| Linting   | ESLint 10 + Prettier 3                          |

## 🌐 Network Resources

<table>
  <tr>
    <td align="center">
      <a href="https://explorer.virbicoin.com">
        <img src="https://img.shields.io/badge/🔍_Explorer-blue?style=for-the-badge" alt="Explorer">
      </a>
    </td>
    <td align="center">
      <a href="https://pool.virbicoin.com">
        <img src="https://img.shields.io/badge/⛏️_Mining_Pool-orange?style=for-the-badge" alt="Pool">
      </a>
    </td>
    <td align="center">
      <a href="https://stats.virbicoin.com">
        <img src="https://img.shields.io/badge/📊_Stats-green?style=for-the-badge" alt="Stats">
      </a>
    </td>
  </tr>
  <tr>
    <td align="center">
      <a href="https://rpc.virbicoin.com">
        <img src="https://img.shields.io/badge/🌐_RPC-teal?style=for-the-badge" alt="RPC">
      </a>
    </td>
    <td align="center">
      <a href="https://www.virbicoin.com">
        <img src="https://img.shields.io/badge/🏠_Website-gray?style=for-the-badge" alt="Website">
      </a>
    </td>
    <td align="center">
      <a href="https://www.virbicoin.com/whitepaper">
        <img src="https://img.shields.io/badge/📄_Whitepaper-slateblue?style=for-the-badge" alt="Whitepaper">
      </a>
    </td>
  </tr>
</table>

## 💬 Community

<p>
  <a href="https://discord.virbicoin.com">
    <img src="https://img.shields.io/badge/Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="Discord">
  </a>
  <a href="https://x.com/VirBiCoin">
    <img src="https://img.shields.io/badge/X_(Twitter)-000000?style=for-the-badge&logo=x&logoColor=white" alt="X">
  </a>
  <a href="https://bitcointalk.org/index.php?topic=5546988.0">
    <img src="https://img.shields.io/badge/Bitcointalk-F7931A?style=for-the-badge&logo=bitcoin&logoColor=white" alt="Bitcointalk">
  </a>
  <a href="https://coinpaprika.com/coin/vbc-virbicoin/">
    <img src="https://img.shields.io/badge/CoinPaprika-00d4aa?style=for-the-badge" alt="CoinPaprika">
  </a>
</p>

## 📄 License

MIT License - see [LICENSE](LICENSE) for details.

---

<p align="center">
  <sub>Built with ❤️ by the VirBiCoin Team</sub>
</p>
