# 聚會分帳加雙盲暗號

給聚餐、開會或一起買東西的人用的網頁工具。把分帳和匿名投票放在同一條連結裡，算完帳的同時，也能讓大家用雙盲方式表決要不要散場或續攤，不用有人先當壞人開口。

線上版：https://latia-final-project.vercel.app

## 主要功能

- 分帳房間：建立品項、名單與付款人，支援平分與按比例分攤，可選填服務費、付款資訊，也能匯入 AI 讀取收據後的 JSON 或 CSV。金額除不盡時，可以選誰來多付差額。
- 匿名投票：可單獨開投票房，或在分帳房裡附加多道題目。投完後只顯示中性記號且不能更改，揭曉前房主只能看到已投人數，揭曉後所有人同步看到結果與台詞，不顯示任何人數。
- 吉祥物：一隻貓會在各頁面偶爾出現，也會演出讀收據和揭曉結果。裝置開啟「減少動態效果」時不會演出。
- 管理後台：位於 `/admin`，透過 Supabase Auth 登入管理題目模板、結果台詞、房間狀態與使用數據。

前台不需登入，也不收集姓名、Email、電話或 IP。只有後台管理員需要登入。

## 技術架構

- 前端與 API：Next.js（App Router）、React、TypeScript、Tailwind CSS
- 資料庫與權限：Supabase Postgres、Row Level Security（RLS）、Supabase Realtime、Supabase Auth
- 測試與驗證：Vitest、Playwright、Zod、ESLint

## 本機執行

### 環境需求

- Node.js 22.12 以上與 npm
- 一個 Supabase 專案

### 1. 安裝套件

```bash
npm install
```

### 2. 設定環境變數

複製根目錄的 `.env.example` 並命名為 `.env.local`：

```bash
cp .env.example .env.local
```

Windows PowerShell 可用：

```powershell
Copy-Item .env.example .env.local
```

填入自己的 Supabase 專案設定，詳細說明見下方「環境變數」一節。

### 3. 套用資料庫 migration

將 `supabase/migrations/` 底下的所有 `.sql` 檔，依檔名時間順序在 Supabase 的 SQL Editor 執行，或使用 Supabase CLI 推送到專案資料庫。

### 4. 啟動開發伺服器

```bash
npm run dev
```

啟動後在瀏覽器打開 `http://localhost:3000`。

如果要建置並以正式模式在本機啟動：

```bash
npm run build
npm run start
```

## 環境變數

範例檔在 `.env.example`。所有變數都要放在 `.env.local`（本機）或部署平台的環境變數設定裡，不可將真實金鑰提交到 Git。

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_xxxxxxxxxxxxxxxx
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key_here
```

| 變數名稱 | 用途 | 取得位置 |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase 專案網址 | Supabase 專案的 Project Settings → API |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | 前端使用的公開金鑰，供 Realtime 與後台登入驗證使用 | Supabase 專案的 Project Settings → API |
| `SUPABASE_SERVICE_ROLE_KEY` | 伺服器專用的 service role 金鑰，只用在後端資料層。不可加上 `NEXT_PUBLIC_` 前綴，也不可放進前端程式 | Supabase 專案的 Project Settings → API |

## 執行測試

### 自動測試

執行 `tests/` 底下的所有 Vitest 測試，包含單元測試、API 路由測試與資料庫公開金鑰權限測試：

```bash
npm test
```

若只想跑單一測試檔，可指定路徑：

```bash
npx vitest run tests/unit/bill-calculate.test.ts
```

`tests/db/anon-access.test.ts` 會使用 `.env.local` 的 `NEXT_PUBLIC_SUPABASE_URL` 與 `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` 驗證公開金鑰無法直接存取受保護資料表。若未設定這兩個變數，該測試檔會自動略過，其餘測試不連真資料庫即可執行。

### 型別與程式碼檢查

```bash
npm run typecheck
npm run lint
```

### 瀏覽器流程測試（Playwright）

使用假 API 回應，不連真實資料庫，需先安裝 Python Playwright。測試範圍：

- 分帳建房：每一步的前進與返回、差額處理、沒按「新增」的品項和名字
- 首頁：打錯代碼後重打
- 房主頁：揭曉確認視窗、手機上看得到不能揭曉的原因
- 吉祥物：讀收據、揭曉結果，以及不會洩漏投了什麼

```bash
npm run test:e2e
```

若本機已經啟動開發伺服器，可加上 `BASE_URL` 略過自動啟動：

```powershell
$env:BASE_URL="http://127.0.0.1:3000"; npm run test:e2e
```

### 資料庫 SQL 測試

`supabase/tests/` 放的是資料表限制、RLS 權限與資料庫函式的 SQL 測試檔。將檔案整段貼到 Supabase 的 SQL Editor 執行，結尾出現 `PASS` 開頭的訊息代表通過。測試結束會自動透過例外還原，不會留下測試資料。

## 專案結構

```text
app/              頁面與 API 路由
components/       共用介面元件與前端工具
lib/bill/         分帳計算與收據匯入
lib/vote/         投票與雙盲處理
lib/db/           資料層，程式裡唯一碰資料庫的地方
lib/validation/   前後端共用的資料驗證規則
lib/rooms/        房間代碼與共用邏輯
lib/admin/        後台輔助邏輯
supabase/         資料表、RLS 權限、函式 migration 與 SQL 測試
tests/            Vitest 自動測試（unit、api、db）與瀏覽器流程測試（e2e）
docs/             使用說明、API 規格、設計交接與 ADR
README.md         專案說明與本機執行方式
PLANS.md          產品設計、系統規格與分工
CONTRIBUTING.md   開 PR 與寫 commit 的規範
TESTS.md          測試項目的入口
VERIFY.md         上線前手動驗證清單
features.json     功能與邊界情況驗收清單
```

資料層分層原則：

- SQL 只放在 `supabase/`：資料表、權限、函式放在 `supabase/migrations/`，資料庫測試放在 `supabase/tests/`。
- 應用程式裡只有 `lib/db/` 會碰資料庫。API 路由只呼叫 `lib/db/`，不自己寫查詢，也不直接呼叫資料庫函式。

## 相關文件

- [產品設計與規格](PLANS.md)
- [API 規格](docs/api.md)
- [使用說明](docs/使用說明.md)
- [上線前手動驗證清單](VERIFY.md)
- [功能清單](features.json)
- [開 PR 與寫 commit 的規範](CONTRIBUTING.md)

## 組員

張呈義、黃博程。分工寫在 [PLANS.md 第 14 節](PLANS.md#14-分工)。
