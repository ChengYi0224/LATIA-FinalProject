# 聚會分帳加雙盲暗號

<img src="docs/images/hero.webp" alt="一隻貓掛在寫著分帳的收據上，另一隻在旁邊睡著" width="100%">

飯吃完了，帳還沒算，而且每個人都想回家，但沒有人要先講。

這個網頁把三件事放在一起：傳一條分帳連結，大家點開看自己要付多少，順便偷偷投一票「該散了嗎」。沒有人知道是誰想走，所以沒有人是壞人。出去玩好幾天，也能開旅行房間大家一起記花費。

然後，裡面住了一隻很皮的貓。

線上版：https://split.cyic.top 或 https://latia-final-project.vercel.app

## 那隻貓

牠平常躲著。你不理牠，牠才跑出來。

<table>
<tr>
<td width="33%" align="center"><img src="docs/images/cat-pull.webp" alt="貓抓著收據往下扯" width="100%"><br>跳上去扯收據，<br>扯膩了就去撥紙團</td>
<td width="33%" align="center"><img src="docs/images/cat-scan.webp" alt="機器貓用藍光掃描" width="100%"><br>貼上收據就變成機器貓，<br>假裝很認真地讀</td>
<td width="33%" align="center"><img src="docs/images/cat-nope.webp" alt="貓探頭搖頭" width="100%"><br>打錯房間代碼，<br>牠探頭出來搖頭</td>
</tr>
<tr>
<td width="33%" align="center"><img src="docs/images/cat-gulp.webp" alt="貓把選票吞掉" width="100%"><br>投完票，選票被牠吞掉。<br>嘴很緊，套不出話</td>
<td width="33%" align="center"><img src="docs/images/cat-bye.webp" alt="貓背著包袱" width="100%"><br>投票成立，<br>背起包袱準備走人</td>
<td width="33%" align="center"><img src="docs/images/cat-sleep.webp" alt="貓趴著睡著" width="100%"><br>投票不成立，<br>直接睡著</td>
</tr>
</table>

複製讀收據的 Prompt 時，牠會來把紙條叼走。揭曉的時候牠憋不住，會把結果吐出來。

投「要」還是「不要」，牠的動作都一模一樣，想從牠身上看出答案是沒用的。

趕時間的話，讀收據和揭曉時點一下就能跳過。裝置開了「減少動態效果」，牠就會乖乖不出來。

## 長這樣

<img src="docs/images/screens.webp" alt="四個手機畫面：建立房間、讓貓讀收據、看自己要付多少、揭曉" width="100%">

## 主要功能

- **分帳**：可以平分，也可以按比例，喝酒的人自己付酒錢。不知道是誰點的品項，就開放讓大家掃碼進來自己認領。服務費和付款帳號都能放進去。懶得打字，就把收據丟給 AI，再把回覆整段貼回來。
- **差額處理**：100 元三個人分，永遠有 1 元沒人要認。可以讓付款人默默吸收，也可以指定誰多付。
- **旅行**：玩好幾天，花費一筆一筆加，也能記外幣。拿到連結的人都能記、都能改，隨時看得到誰要付給誰。結算能選「互相抵銷」或「還給付款的人」。還了錢記一筆，就從裡面扣掉。每個人可以留收款帳號，也能用自己的 AI 連結，讓 Claude 這類 AI 幫忙記花費和查帳。有人中途加入或先走，名單也能改。
- **匿名投票**：可以單獨開，也可以藏在分帳房間裡，一次問好幾題。投完只留一個小勾，坐旁邊的人看不出你投什麼。揭曉前，房主只知道幾個人投了。揭曉後，大家只看到成立或不成立，不會有人數。
- **管理後台**：在 `/admin`，管理題目、台詞和房間，也看得到使用數據。管理員一樣看不到票數。

不用註冊，不用登入，也不收集 Email、電話，不存 IP。建房間時只存每小時更換的加密代碼，用來限制次數。只有後台管理員需要登入。

## 技術架構

- 前端與 API：Next.js（App Router）、React、TypeScript、Tailwind CSS
- 資料庫與權限：Supabase Postgres、Row Level Security（RLS）、Supabase Realtime、Supabase Auth
- 測試、驗證與整合：Vitest、Playwright、Zod、ESLint、MCP（`@modelcontextprotocol/server`）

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

- 分帳建房：每一步的前進與返回、差額處理、沒按「新增」的品項和名字、用過的收款帳號、一次刪除、一次分好幾個品項
- 付錢的人：認領品項、改認領、已收到款項後不能改
- 首頁：打錯代碼後重打、掃描 QR code、回到自己開過的房間
- 房主頁：編輯房間、快速接著勾已收到、揭曉確認視窗、手機上看得到不能揭曉的原因
- 吉祥物：讀收據、揭曉結果、拖曳建立房間的紙張時的互動，以及不會洩漏投了什麼
- 建立房間頁：畫布紙張的拖曳、點擊與邊緣情況
- 每一頁的清單：名稱、金額和中心有沒有對齊
- 確認視窗：按鈕沒有疊在剛才按的按鈕上
- 旅行：建立房間、記花費、付款、收款帳號、名單、結算方式、AI 連結、外幣

```bash
npm run test:e2e
```

若本機已經啟動開發伺服器，可加上 `BASE_URL` 略過自動啟動：

```powershell
$env:BASE_URL="http://127.0.0.1:3000"; npm run test:e2e
```

只跑旅行的流程：

```powershell
$env:E2E_ONLY="trip"; npm run test:e2e
```

### 資料庫 SQL 測試

`supabase/tests/` 放的是資料表限制、RLS 權限與資料庫函式的 SQL 測試檔。將檔案整段貼到 Supabase 的 SQL Editor 執行，結尾出現 `PASS` 開頭的訊息代表通過。測試結束會自動透過例外還原，不會留下測試資料。

## 專案結構

```text
app/              頁面與 API 路由
components/       共用介面元件與前端工具
lib/bill/         分帳計算與收據匯入
lib/trip/         旅行房間的計算、結算與 MCP AI 記帳
lib/vote/         投票與雙盲處理
lib/db/           資料層，程式裡唯一碰資料庫的地方
lib/validation/   前後端共用的資料驗證規則
lib/rooms/        房間代碼與共用邏輯
lib/admin/        後台輔助邏輯
supabase/         資料表、RLS 權限、函式 migration 與 SQL 測試
tests/            Vitest 自動測試（unit、api、db）與瀏覽器流程測試（e2e）
docs/             使用說明、API 規格、設計交接、ADR、README 圖片與簡報素材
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
- [簡報素材與給 AI 的說明](docs/slides/README.md)
- [開 PR 與寫 commit 的規範](CONTRIBUTING.md)

## 組員

張呈義、黃博程，還有一隻不受控的貓。人類的分工寫在 [PLANS.md 第 14 節](PLANS.md#14-分工)。
