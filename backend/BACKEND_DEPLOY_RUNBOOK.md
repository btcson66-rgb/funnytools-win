# Conversion API 後端部署 Runbook

`https://api.funnytools.win` 的後端**不是**由這個 repo 的任何 GitHub workflow 部署的。
`deploy.yml` / `preflight.yml` / `seo-indexing.yml` 都只處理前端，
`conversion-api-smoke.yml` 打的是已經上線的 production。

> **合併 PR ≠ 後端已上線。**
> backend/ 的改動要生效，必須由擁有者手動執行下方的 `gcloud run deploy`。
> 在這份 runbook 的「驗證」步驟通過之前，任何文件都不得寫「production fixed」，
> 只能寫「fix prepared and CI verified」。

## 目前的 production 架構（2026-12-10 起：Google Cloud Run）

2026-12-10 前跑在擁有者本機 Docker Desktop＋Cloudflare Tunnel；老闆決定不再用本機資源，
搬到 Cloud Run。本機 Docker 與 tunnel 排程已停用，不再是 production。

| 項目 | 內容 |
|---|---|
| Runtime | Google Cloud Run，專案 `fable-gsc-ops-20260813`，區域 `asia-east1`（台灣） |
| Service | `funnytools-conversion-api` |
| Image | `gcloud run deploy --source backend` 由 Cloud Build 依 `backend/Dockerfile` 建置 |
| 伺服器 | Cloud Run 覆寫指令為 `hypercorn app:app --bind 0.0.0.0:8000 --workers 2`（h2c） |
| HTTP/2 | `--use-http2`。**必要**：Cloud Run 對 HTTP/1 請求本體上限 32 MiB，網站承諾單次 80 MB／批次 120 MB，只有端到端 HTTP/2 才解除上限。uvicorn 不支援 h2c，所以 Cloud Run 用 hypercorn；Dockerfile 預設的 uvicorn CMD 僅供本機 |
| 資源 | 2 vCPU / 2 GiB、concurrency 4、min 0（閒置縮到 0）、max 3、timeout 300s |
| 網域 | Cloud Run domain mapping `api.funnytools.win`；Cloudflare DNS `api` CNAME `ghs.googlehosted.com`，**DNS only（灰雲）**——橘雲會讓 Google 憑證無法續發 |
| 版本辨識 | 部署時 `--set-env-vars FUNNYTOOLS_REVISION=<sha>`，由 `GET /health` 回傳 |

## 版本辨識

```
GET /health -> {"ok": true, "version": "1.1.0", "revision": "<git sha>"}
```

Cloud Run 用 `--source` 建置時無法傳 Docker build-arg，所以 revision 改用環境變數
`FUNNYTOOLS_REVISION` 注入（會覆蓋 Dockerfile 的 ENV）。**每次部署都要傳**。

---

## 1. 部署前

```powershell
# 1-1 確認 checkout 乾淨，且停在要部署的 commit
git status --short          # 必須是空的
git log -1 --format=%H

# 1-2 記下目前服務中的 revision，出事要靠它回滾
gcloud run revisions list --service funnytools-conversion-api --region asia-east1 --limit 3
```

```powershell
# 1-3 本機測試（在 backend/ 目錄）
cd backend
python -m venv .venv
.venv\Scripts\pip install -r requirements-test.txt
.venv\Scripts\python -m pytest
```

pytest 必須全綠。`needs_tesseract` 在沒裝 tesseract 的本機 skip 是正常的（CI 上有裝）。

## 2. 部署

```powershell
# 必須是完整 40 字元 SHA：smoke 的 EXPECTED_BUILD_SHA 是全字串比對，短 SHA 會 IDENTITY_MISMATCH
$SHA = git rev-parse HEAD
gcloud run deploy funnytools-conversion-api `
  --source .\backend --region asia-east1 --allow-unauthenticated `
  --port 8000 --use-http2 `
  --command hypercorn --args "app:app,--bind,0.0.0.0:8000,--workers,2" `
  --cpu 2 --memory 2Gi --concurrency 4 --min-instances 0 --max-instances 3 --timeout 300 `
  --set-env-vars "FUNNYTOOLS_REVISION=$SHA"
```

- `--max-instances 3` 是費用上限護欄，不要拿掉。
- `--use-http2` 與 hypercorn 必須一起改；只拿掉其一，大檔上傳會 413 或服務起不來。
- **這份文件不記錄任何 secret 值。** 未來需要憑證用 Secret Manager，不要寫進這裡或任何 commit。

## 3. 驗證（全過才算部署完成）

```powershell
# 3-1 對外 /health：revision 必須等於這次的 SHA
curl.exe https://api.funnytools.win/health

# 3-2 輕量 production smoke（在 repo 根目錄）
npm run test:api

# 3-3 大檔路徑（>32 MiB 才驗得到 HTTP/2）：上傳一張約 40 MB 的 PNG 到
#     /api/images/compress-batch，必須 200 並回 ZIP（開頭 PK）
```

最後在 GitHub 手動觸發 `Conversion API production smoke` workflow，`expected_build_sha`
填完整 SHA；`/health.revision` 不相符會以 `IDENTITY_MISMATCH` 失敗。

## 4. 回滾

出現以下任一情況就回滾，不要現場除錯：

- `api.funnytools.win` 反覆 5xx
- 基本轉檔（`/api/pdf/table-preview`）失敗

```powershell
# <OLD_REVISION> = 步驟 1-2 記下的上一個 revision 名稱
gcloud run services update-traffic funnytools-conversion-api --region asia-east1 --to-revisions <OLD_REVISION>=100
curl.exe https://api.funnytools.win/health
```

接著把失敗現象寫進 `Company Vault/03_Incidents/`，不要直接重試同一版。

## 5. 部署後要更新的紀錄

- `Company Vault/99_System/Operations_Log.md`：一行摘要（時間、SHA、revision、結果）
- 若這次部署是為了修 production 問題：更新 `Company Vault/03_Incidents/` 對應事件報告
