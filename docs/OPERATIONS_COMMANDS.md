# DocMind AI（智析知识库）运维命令手册

本文档整理了 **DocMind AI（智析知识库）** 在本地开发、测试构建、Docker 容器运行、接口巡检及磁盘维护中的常用运维命令。所有命令均以当前仓库实际配置为准（`package.json`、`frontend/package.json`、`backend/Dockerfile`、`scripts/check-backend.sh`、`backend/app/main.py`）。

---

## 1. 环境初始化与依赖安装

### 后端（Python 3.11+ / FastAPI）

```powershell
# Windows PowerShell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
# 如需静态检查/开发工具（ruff、mypy 等）
pip install -r requirements-dev.txt
Copy-Item .env.example .env
```

```bash
# Linux / macOS
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
pip install -r requirements-dev.txt
cp .env.example .env
```

### 前端（Node.js / React + Vite）

```powershell
# Windows PowerShell
cd frontend
npm install --legacy-peer-deps
Copy-Item .env.example .env
```

```bash
# Linux / macOS
cd frontend
npm install --legacy-peer-deps
cp .env.example .env
```

> 请在 `backend/.env` 中至少配置一个可用的 LLM Provider API Key（如 `OPENROUTER_API_KEY`、`GROQ_API_KEY`、`GEMINI_API_KEY` 等）。

---

## 2. 本地服务启动与停止

### 后端服务（默认端口 `8000`）

```powershell
# Windows PowerShell（开发模式，支持热重载；使用 python -m uvicorn 避免目录移动后 .exe 启动器路径失效）
cd backend
.\.venv\Scripts\Activate.ps1
python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000

# 生产模式（关闭热重载，信任反代转发头）
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --proxy-headers
```

```bash
# Linux / macOS
cd backend
source .venv/bin/activate
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

- Swagger API 文档：`http://127.0.0.1:8000/docs`

### 前端服务（默认端口 `5173`）

```powershell
cd frontend
npm run dev

# 构建并在本地预览生产包
npm run build
npm run preview
```

- Web UI：`http://localhost:5173`

---

## 3. 质量检查、测试与构建

### 前端检查与构建

```powershell
# TypeScript 类型检查 + ESLint 检查
npm run check:frontend

# ESLint 自动修复
npm --prefix frontend run lint:fix

# 生产构建（输出到 frontend/dist）
npm run build
```

### 后端检查与单元测试

```powershell
# Windows PowerShell
cd backend
.\.venv\Scripts\python.exe -m compileall -q app
.\.venv\Scripts\python.exe -m ruff check app
.\.venv\Scripts\python.exe -m mypy app
.\.venv\Scripts\python.exe -m unittest discover -s tests -p "test_*.py" -v
```

### 一键全量检查与构建（Linux / macOS / Git Bash）

```bash
# 前后端全量检查（包含前端 typecheck/lint + scripts/check-backend.sh）
npm run check

# 全量检查 + 前端生产构建
npm run build:all
```

---

## 4. Docker 容器化运维（后端）

基于 `backend/Dockerfile`：容器内默认端口 `PORT=3000`，以非 root 用户 `appuser` 运行，内置 `/health` 健康检查。

```bash
# 构建镜像
docker build -t docmind-ai-backend:latest ./backend

# 启动容器（挂载环境变量与持久化目录）
docker run -d \
  --name docmind-ai-backend \
  --restart unless-stopped \
  -p 3000:3000 \
  --env-file ./backend/.env \
  -e PORT=3000 \
  -v $(pwd)/uploads:/app/uploads \
  -v $(pwd)/faiss_index:/app/faiss_index \
  docmind-ai-backend:latest

# 查看容器运行状态与健康检查状态
docker ps --filter "name=docmind-ai-backend"
docker inspect --format='{{.State.Health.Status}}' docmind-ai-backend

# 查看实时日志
docker logs -f --tail 200 docmind-ai-backend

# 重启 / 停止 / 移除容器
docker restart docmind-ai-backend
docker stop docmind-ai-backend && docker rm docmind-ai-backend
```

> 更多 VPS / Coolify 容器化部署细节可参考 `docs/DOCKER_VPS_BACKEND_PLAYBOOK.md` 与 `docs/COOLIFY_PUBLIC_BACKEND_GUIDE.md`。

---

## 5. 接口健康检查与运行状态巡检

> 本地调试默认端口为 `8000`，Docker 容器默认端口为 `3000`，请按实际环境替换。

```powershell
# 存活健康检查
curl.exe -s http://127.0.0.1:8000/health

# 查看多厂商 LLM Provider 就绪状态与运行摘要
curl.exe -s http://127.0.0.1:8000/runtime-summary

# 查看当前可用模型列表
curl.exe -s http://127.0.0.1:8000/models

# 查询指定会话的文档清单（X-Chat-Session-Id 需为 UUID v4）
curl.exe -s -H "X-Chat-Session-Id: <session-uuid>" http://127.0.0.1:8000/documents

# 清空指定会话的全部文档与索引
curl.exe -s -X DELETE -H "X-Chat-Session-Id: <session-uuid>" http://127.0.0.1:8000/documents
```

---

## 6. 端口排查与磁盘/索引维护

### 排查端口占用与结束进程

```powershell
# Windows PowerShell：查看 8000 / 5173 端口占用
netstat -ano | Select-String ":8000|:5173"

# 按 PID 强制结束进程
Stop-Process -Id <PID> -Force
```

```bash
# Linux / macOS：查看端口占用
lsof -i :8000 -i :5173
# 或
ss -tulpn | grep -E ":(8000|5173)\b"
```

### 磁盘空间巡检与过期 FAISS 会话清理

后端启动时会自动根据 `.env` 中的 `FAISS_SESSION_MAX_AGE_DAYS` 与 `MAX_VECTOR_SESSIONS` 执行过期与 LRU 会话索引清理（详见 `backend/app/main.py`）。如需手动巡检或清理：

```powershell
# Windows PowerShell：统计 uploads 与 faiss_index 总占用空间
Get-ChildItem uploads, faiss_index -Recurse -ErrorAction SilentlyContinue |
  Measure-Object -Property Length -Sum |
  Select-Object Count, @{Name="MB";Expression={[math]::Round($_.Sum/1MB,2)}}

# 预览清理 7 天未更新的 FAISS 会话目录（确认无误后移除 -WhatIf 执行）
Get-ChildItem faiss_index\sessions -Directory -ErrorAction SilentlyContinue |
  Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-7) } |
  Remove-Item -Recurse -Force -WhatIf
```

```bash
# Linux / macOS：统计目录占用
du -sh uploads faiss_index

# 预览 7 天未更新的会话目录（确认无误后将 -print 改为 -exec rm -rf {} +）
find faiss_index/sessions -mindepth 1 -maxdepth 1 -type d -mtime +7 -print
```

---

## 7. 常见故障排查

### 项目目录重命名/移动后执行 `uvicorn` 或 `pip` 报 `Fatal error in launcher`

原因：Windows 下 `.venv\Scripts\*.exe` 内部硬编码了创建虚拟环境时的绝对路径。

- **临时快速启动**（无需重建环境）：
  ```powershell
  cd backend
  .\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
  ```
- **彻底修复**（重建 `.venv`）：
  ```powershell
  cd backend
  deactivate
  Remove-Item -Recurse -Force .venv
  python -m venv .venv
  .\.venv\Scripts\Activate.ps1
  python -m pip install -r requirements.txt
  ```
