# 线上 Docker 部署指南（腾讯云 OpenCloudOS + 宿主机 Nginx）

本文档说明如何在已运行多个 Docker 服务的 **腾讯云 OpenCloudOS** 线上服务器上，以 **多服务共存、端口隔离、宿主机 Nginx 前置反代** 的方式部署 **DocMind AI（智析知识库）**。

提供两套方案：
- **方案 A（推荐，适合 2核2G / 美国硅谷节点 / 个人作品展示）**：极简轻量单容器模式（`docker-compose.lite.yml`），后端不含 Torch（仅占 ~150MB 内存、~350MB 磁盘），前端本机打包由宿主机 Nginx 直出。
- **方案 B（适合 2核4G 及以上）**：完整双容器模式（`docker-compose.yml`），前后端均容器化并内置本地 MiniLM 向量模型。

---

## 方案 A：2核2G 极简轻量部署（单后端容器 + 宿主机 Nginx 直出前端，最新推荐）

适合 **2核2G、已有多个 Docker 服务、磁盘余量有限** 的线上服务器（当前实测目标：腾讯云 **美国硅谷 OpenCloudOS**）：
- **最稳高性价比组合**：
  - **主对话模型**：`DEEPSEEK_API_KEY`（`DEFAULT_PROVIDER=deepseek`、`DEFAULT_MODEL=deepseek-chat`），首字 1–2 秒、无免费池 429 排队、中文效果最佳；前端 `/chat` 默认模型已同步对齐为 `deepseek-chat`。
  - **云端语义向量（\$0 免费）**：Google AI Studio 免费 `GOOGLE_API_KEY`（`GeminiEmbeddings / gemini-embedding-001`），美国硅谷节点直连毫秒级，彻底免装 `torch` / `sentence-transformers`（省 600MB+ 内存、2.5GB+ 磁盘）。
  - **自动容灾兜底（可选）**：保留 `OPENROUTER_API_KEY`（或 `GROQ_API_KEY`），后端已配置 `timeout=15s` 与 `max_retries=0` 快速切换，不会因单个上游异常长时间卡顿。
- **零线上构建冲击**：前端在本机打包 `dist/` 上传（< 1MB），宿主机 Nginx 直接静态托管，仅运行 **1 个轻量 `docmind-backend` 容器**（`mem_limit: 512m`，常驻约 150MB，绑定 `127.0.0.1:18082:3000`）。

相关仓库文件：
- [docker-compose.lite.yml](../docker-compose.lite.yml)
- [backend/Dockerfile.lite](../backend/Dockerfile.lite)
- [backend/requirements-lite.txt](../backend/requirements-lite.txt)
- [deploy/nginx-host-docmind-lite.conf.example](../deploy/nginx-host-docmind-lite.conf.example)

### A.1 服务器拉取代码（若磁盘较紧可先清理无用旧镜像）

```bash
# 可选：先看剩余资源，若磁盘接近 80% 可先清理悬空镜像与旧构建缓存
free -h && df -h /
# docker image prune -f && docker builder prune -f

git clone <你的仓库地址> /opt/docmind-ai
cd /opt/docmind-ai
```

### A.2 在本机打包前端并上传 `dist/`（注意传入 `VITE_API_BASE_URL=/api`）

```bash
cd frontend
VITE_API_BASE_URL=/api npm run build
# 将生成的 frontend/dist/ 上传到服务器 /opt/docmind-ai/frontend/dist
scp -r dist root@<你的服务器IP>:/opt/docmind-ai/frontend/
```

### A.3 服务器配置 `backend/.env`

```bash
cd /opt/docmind-ai
cp backend/.env.example backend/.env
vim backend/.env
```

美国硅谷节点实测推荐配置（DeepSeek 主对话 + 免费 GeminiEmbeddings + 可选 OpenRouter 容灾）：

```env
# 1. DeepSeek 主对话模型（稳、快、中文最佳，切勿将真实 Key 提交到 Git）
DEEPSEEK_API_KEY=sk-your_real_deepseek_key
DEFAULT_PROVIDER=deepseek
DEFAULT_MODEL=deepseek-chat

# 2. Google AI Studio 免费云端语义 Embedding（https://aistudio.google.com/apikey）
GOOGLE_API_KEY=AIzaSy_your_real_gemini_api_key

# 3. 可选容灾兜底（不用请务必保持注释，避免占位符被误判为已启用）
# OPENROUTER_API_KEY=sk-or-v1-your_real_openrouter_key
# GROQ_API_KEY=gsk_your_groq_key

# 4. 线上前端访问域名、会话数与防刷限流
CORS_ORIGINS=https://docmind.example.com
MAX_VECTOR_SESSIONS=16
DAILY_BUDGET_USD=1.0
DAILY_MAX_ASK_GLOBAL=500
DAILY_ASK_LIMIT_PER_IP=40
DAILY_UPLOAD_LIMIT_PER_IP=10
BUDGET_ALERT_THRESHOLD=0.8
```

### A.4 启动单轻量后端容器（绑定 `127.0.0.1:18082`）

```bash
cd /opt/docmind-ai
docker compose -f docker-compose.lite.yml up -d --build
docker compose -f docker-compose.lite.yml ps
```

### A.5 配置宿主机 Nginx 直出前端并反代 `/api/`

```bash
sudo cp /opt/docmind-ai/deploy/nginx-host-docmind-lite.conf.example /etc/nginx/conf.d/docmind.conf
sudo vim /etc/nginx/conf.d/docmind.conf   # 修改 server_name 与 HTTPS 证书路径
sudo nginx -t && sudo nginx -s reload
```

### A.6 上线验收检查（4 条命令确认全链路打通）

```bash
# 1. 验证后端存活与默认模型（应看到 default_model: deepseek-chat）
curl -s http://127.0.0.1:18082/health && echo ""
curl -s http://127.0.0.1:18082/models && echo ""

# 2. 加载演示文档（同时看 docker logs 确认命中 gemini / gemini-embedding-001）
curl -s -X POST "http://127.0.0.1:18082/documents/load-demo?lang=zh" \
  -H "X-Chat-Session-Id: 11111111-1111-4111-8111-111111111111" && echo ""
docker compose -f docker-compose.lite.yml logs --tail=20 backend

# 3. 验证 DeepSeek RAG 问答与相似度
curl -s -X POST "http://127.0.0.1:18082/ask" \
  -H "Content-Type: application/json" \
  -H "X-Chat-Session-Id: 11111111-1111-4111-8111-111111111111" \
  -d '{"question":"你们的30天退换货政策是什么？"}' && echo ""
```

> 说明：后端已内置 `embedding_meta.json` 持久化与旧索引失配自动重建自愈逻辑；若后续在 `.env` 切换了 Embedding 渠道，历史会话首次提问时会自动用新 Embedding 重建索引，无需手工清空 `docmind-faiss` 卷。

### A.7 后续更新
- 更新后端：`cd /opt/docmind-ai && git pull && docker compose -f docker-compose.lite.yml up -d --build`
- 更新前端：本机重新 `VITE_API_BASE_URL=/api npm run build` 并 `scp -r dist root@<服务器IP>:/opt/docmind-ai/frontend/` 覆盖即可（无需重启 Nginx 或容器）。

---

## 方案 B：完整双容器部署（2核4G 及以上）

### 1. 部署架构与隔离设计

```text
用户浏览器 / 第三方网站 (widget.js)
        │  HTTPS (443)
        ▼
宿主机 Nginx（已有前置反代，负责域名路由与 SSL 终结）
        │  http://127.0.0.1:18082
        ▼
docmind-frontend 容器（Nginx，仅绑定 127.0.0.1:18082:80）
  ├── /              → 静态 SPA + /widget.js + /widget-embed-demo.html
  ├── /api/oversight → http://backend:3000/api/oversight
  └── /api/*         → http://backend:3000/*（关闭 proxy_buffering 支持 SSE 流式输出）
        │  Docker 私有网络 docmind-net（后端不暴露宿主机端口）
        ▼
docmind-backend 容器（FastAPI 单 worker，内存上限 2g）
  └── 命名卷：docmind-faiss / docmind-data (SQLite) / docmind-hf-cache
```

- **不抢占 `80` / `443`**：前端容器仅绑定宿主机回环地址 `127.0.0.1:18082`（可通过 `DOCMIND_PORT` 覆盖），不直接暴露公网端口。
- **独立网络与数据卷**：使用专属网络 `docmind-net` 与命名卷 `docmind-faiss`、`docmind-data`、`docmind-hf-cache`，与同机其他 Docker 服务完全隔离。
- **资源与日志限额**：后端容器默认 `mem_limit: 2g`，日志轮转单文件上限 `20m`、最多保留 3 份，避免影响同机其他业务。

相关仓库文件：
- [docker-compose.yml](../docker-compose.yml)
- [backend/Dockerfile](../backend/Dockerfile)
- [frontend/Dockerfile](../frontend/Dockerfile)
- [frontend/nginx.conf](../frontend/nginx.conf)
- [deploy/nginx-host-docmind.conf.example](../deploy/nginx-host-docmind.conf.example)

---

## 2. 服务器环境准备（若已安装 Docker 可跳过）

在腾讯云 OpenCloudOS 上安装 Docker CE、Compose v2 与腾讯云内网镜像加速：

```bash
# 1. 安装基础工具并配置国内 Docker 源
sudo dnf install -y dnf-utils git
sudo dnf config-manager --add-repo https://mirrors.aliyun.com/docker-ce/linux/centos/docker-ce.repo

# 2. 安装 Docker CE 与 Compose 插件
sudo dnf install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin

# 3. 配置腾讯云内网镜像加速（加速拉取 python / node / nginx 基础镜像）
sudo mkdir -p /etc/docker
sudo tee /etc/docker/daemon.json > /dev/null <<'EOF'
{
  "registry-mirrors": [
    "https://mirror.ccs.tencentyun.com"
  ]
}
EOF

# 4. 启动并设开机自启
sudo systemctl enable --now docker
docker --version && docker compose version
```

---

## 3. 拉取代码并配置生产环境变量

```bash
git clone <你的仓库地址> /opt/docmind-ai
cd /opt/docmind-ai

cp backend/.env.example backend/.env
vim backend/.env
```

`backend/.env` 生产环境重点配置项：

```env
# 1. 模型与 API Key（以 DeepSeek 为例，切勿将真实 Key 提交到 Git）
# OPENROUTER_API_KEY=...  # 若不用 OpenRouter 请务必保持注释状态
DEEPSEEK_API_KEY=sk-your_real_deepseek_key
DEFAULT_PROVIDER=deepseek
DEFAULT_MODEL=deepseek-chat

# 2. 国内机器首次下载本地 MiniLM 向量模型建议开启镜像加速
HF_ENDPOINT=https://hf-mirror.com

# 3. 线上前端访问域名（按实际域名修改）
CORS_ORIGINS=https://docmind.example.com

# 4. 线上防刷限流与预算熔断（按需调整）
DAILY_BUDGET_USD=1.0
DAILY_MAX_ASK_GLOBAL=500
DAILY_ASK_LIMIT_PER_IP=40
DAILY_UPLOAD_LIMIT_PER_IP=10
BUDGET_ALERT_THRESHOLD=0.8
```

---

## 4. 构建并启动 Docker 服务

```bash
cd /opt/docmind-ai

# 构建镜像并后台启动（如需自定义宿主机端口，可在前面加 DOCMIND_PORT=18082）
docker compose up -d --build

# 检查容器状态（确认 backend 与 frontend 均为 healthy）
docker compose ps

# 验证宿主机回环端口是否正常响应
curl -I http://127.0.0.1:18082/
curl http://127.0.0.1:18082/api/health
```

---

## 5. 配置宿主机 Nginx 前置反代

将仓库内置模板复制到宿主机 Nginx 配置目录，替换域名和 SSL 证书路径后重载：

```bash
sudo cp /opt/docmind-ai/deploy/nginx-host-docmind.conf.example /etc/nginx/conf.d/docmind.conf
sudo vim /etc/nginx/conf.d/docmind.conf
sudo nginx -t && sudo nginx -s reload
```

核心反代配置要点（模板中已包含）：
- `proxy_pass http://127.0.0.1:18082;`
- `client_max_body_size 55m;`（匹配后端 50MB 文档上传限制）
- `proxy_buffering off;` 与 `proxy_cache off;`（**必须关闭**，否则 `/api/ask/stream` 的 SSE 流式打字机效果会被缓冲卡顿）
- `proxy_read_timeout 300s;`（避免长文档解析或长回答触发 504）
- `X-Real-IP` / `X-Forwarded-For`（确保后端按真实访客 IP 执行限流）
- **HTTPS 证书**：如果计划通过 1 行代码把 `widget.js` 嵌入到其他 HTTPS 网站，DocMind 域名**必须启用 HTTPS**，否则浏览器会拦截混合内容。

---

## 6. 日常运维、更新与排障

### 版本更新（保留工单、索引与模型缓存）

```bash
cd /opt/docmind-ai
git pull
docker compose up -d --build
```

### 查看日志

```bash
cd /opt/docmind-ai
docker compose logs -f --tail=100 backend
docker compose logs -f --tail=100 frontend
```

### 常见注意事项

1. **保持单 Worker 运行**：FAISS 会话索引和内存 IP 限流为单进程状态，请保持 `backend/Dockerfile` 默认的单 worker 启动方式，不要添加 `--workers 4`。
2. **内存与 Swap**：加载本地 MiniLM + Torch 约占 600MB–1GB 内存；若服务器总内存较紧张，建议开启 2GB Swap 或将 `docker-compose.yml` 中 `backend` 的 `mem_limit` 按实际情况微调。
3. **停止并卸载服务（不影响同机其他容器）**：
   ```bash
   cd /opt/docmind-ai
   docker compose down        # 保留持久化数据卷
   # docker compose down -v   # 如需同时清除 FAISS/SQLite/模型缓存卷
   ```

---

## 7. 多作品统一 HTTPS：泛域名解析 + `acme.sh` 自动续期证书（推荐）

如果同一台服务器托管了多个演示作品（如 `docmind.example.com`、`bidscout.example.com`、`aicode.example.com`），无需为每个子域名分别配解析和手动续期证书——只需 **1 条泛域名解析 + 1 张自动续期的泛域名免费证书**，所有项目共用同一份 SSL 配置，零代码改造。

### 7.1 添加 1 条泛域名 DNS 解析（腾讯云 DNSPod）

在域名解析后台新增一条 `A` 记录：
- 主机记录：`*`
- 记录类型：`A`
- 记录值：`<服务器公网 IP>`

### 7.2 使用 `acme.sh` 签发泛域名免费证书并开启自动续期

`acme.sh` 为纯 Shell 脚本（零常驻内存占用），自动配置 crontab 每 60 天静默续期并重载 Nginx：

```bash
# 1. 安装 acme.sh（替换为你的邮箱）
curl https://get.acme.sh | sh -s email=you@example.com
source ~/.bashrc

# 2. 在腾讯云 DNSPod 控制台申请 DNSPod Token（ID + Key），配置环境变量（acme.sh 会自动持久化）
export DP_Id="你的DNSPod_ID"
export DP_Key="你的DNSPod_Key"

# 3. 签发 *.example.com 泛域名免费证书（Let's Encrypt）
~/.acme.sh/acme.sh --set-default-ca --server letsencrypt
~/.acme.sh/acme.sh --issue --dns dns_dp -d example.com -d "*.example.com"

# 4. 安装到宿主机 Nginx 目录并绑定续期后自动 reload
sudo mkdir -p /etc/nginx/ssl/wildcard
~/.acme.sh/acme.sh --install-cert -d example.com \
  --fullchain-file /etc/nginx/ssl/wildcard/fullchain.pem \
  --key-file       /etc/nginx/ssl/wildcard/privkey.pem \
  --reloadcmd      "sudo nginx -s reload"
```

### 7.3 抽离公共 SSL 片段与全局 HTTP → HTTPS 跳转

1. 创建公共 SSL 片段 `/etc/nginx/snippets/wildcard-ssl.conf`：

```bash
sudo mkdir -p /etc/nginx/snippets
sudo tee /etc/nginx/snippets/wildcard-ssl.conf > /dev/null <<'EOF'
ssl_certificate     /etc/nginx/ssl/wildcard/fullchain.pem;
ssl_certificate_key /etc/nginx/ssl/wildcard/privkey.pem;
ssl_protocols       TLSv1.2 TLSv1.3;
ssl_session_cache   shared:SSL:10m;
EOF
```

2. 创建全局 80 端口跳转 `/etc/nginx/conf.d/00-redirect-https.conf`（以后每个新项目只需写 `443` 块，无需重复写 `listen 80`）：

```nginx
server {
    listen 80;
    server_name example.com *.example.com;
    return 301 https://$host$request_uri;
}
```

3. 各作品站点复用该片段（以其他新项目为例，DocMind 的 `443` 块同样只需将 `ssl_*` 替换为 `include /etc/nginx/snippets/wildcard-ssl.conf;`）：

```nginx
server {
    listen 443 ssl http2;
    server_name newproject.example.com;
    include /etc/nginx/snippets/wildcard-ssl.conf;

    location / {
        proxy_pass http://127.0.0.1:18083;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

修改完成后统一校验并重载：

```bash
sudo nginx -t && sudo nginx -s reload
```

---

## 8. 本地 Mac 免密直连腾讯云服务器（SSH / SCP / rsync）

配置好本地 SSH 公钥免密登录与别名后，无需再开腾讯云网页终端，可直接在本地命令行执行远程运维命令或一键上传 `frontend/dist`。

### 8.1 生成本地 SSH 密钥（在本地 Mac 执行）

```bash
# 若已有 id_ed25519.pub 可直接复用；没有则生成一对（一路回车即可）
ls ~/.ssh/id_ed25519.pub || ssh-keygen -t ed25519 -C "mac-to-tencent"
```

### 8.2 将公钥配置到腾讯云服务器（任选一种）

- **方式 A（服务器支持密码登录，最快捷）**：
  ```bash
  ssh-copy-id -i ~/.ssh/id_ed25519.pub root@<服务器公网IP>
  ```
- **方式 B（在腾讯云网页终端手动写入）**：
  先在本地执行 `cat ~/.ssh/id_ed25519.pub` 复制输出，再在服务器执行：
  ```bash
  mkdir -p ~/.ssh && chmod 700 ~/.ssh
  echo "粘贴你的 ssh-ed25519 公钥内容" >> ~/.ssh/authorized_keys
  chmod 600 ~/.ssh/authorized_keys
  ```
- **方式 C（复用腾讯云控制台下载的 `.pem` 私钥）**：
  ```bash
  chmod 400 ~/Downloads/你的密钥.pem
  ```

### 8.3 配置本地 `~/.ssh/config` 别名（推荐）

编辑本地 Mac 的 `~/.ssh/config`（若不存在则新建）：

```sshconfig
Host tencent-us
  HostName <服务器公网IP>
  User root
  Port 22
  IdentityFile ~/.ssh/id_ed25519
  ServerAliveInterval 60
```

> 若使用方式 C 的 `.pem` 文件，将 `IdentityFile` 改为 `~/Downloads/你的密钥.pem`；若服务器修改过 SSH 端口，同步修改 `Port`。

### 8.4 常用直连与一键发布命令

```bash
# 1. 免密登录服务器交互终端
ssh tencent-us

# 2. 不进入终端，直接远程查看容器状态与资源
ssh tencent-us "docker compose -f /opt/docmind-ai/docker-compose.lite.yml ps && free -h && df -h /"

# 3. 本地打包前端并同步覆盖至服务器（推荐 rsync --delete，避免残留旧哈希文件）
cd frontend
VITE_API_BASE_URL=/api npm run build
rsync -avz --delete dist/ tencent-us:/opt/docmind-ai/frontend/dist/
# 或使用 scp：
# scp -r dist tencent-us:/opt/docmind-ai/frontend/

# 4. 远程一键拉取最新代码并重建轻量后端容器
ssh tencent-us "cd /opt/docmind-ai && git pull && docker compose -f docker-compose.lite.yml up -d --build"

# 5. 远程校验并重载宿主机 Nginx
ssh tencent-us "sudo nginx -t && sudo nginx -s reload"
```

**常见排坑提醒**：
1. 腾讯云安全组需放行入站 `22` 端口（或自定义 SSH 端口）。
2. 若不使用别名而手动指定非 22 端口，`scp` 端口参数为**大写 `-P`**（例如 `scp -P 2222 -r dist root@<IP>:/opt/docmind-ai/frontend/`）。



