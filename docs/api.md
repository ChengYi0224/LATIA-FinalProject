# API 規格

本文件記錄後端已實作的 API。所有回應皆帶 `Cache-Control: no-store`。

## 共用規則

- 房間代碼 `[code]` 會自動去掉空白並轉成大寫。格式不合法或房間不存在都回 `404`。
- 題目 `[id]` 必須是 UUID，且屬於網址上的房間。格式不合法、不存在、屬於其他房間都回 `404`。
- `x-vote-token`：每台裝置在每個房間產生的隨機投票代號，僅接受 16 到 128 碼的英文字母、數字、`_` 或 `-`。後端會先做 SHA-256，再傳給資料庫函式。
- `x-owner-key`：房主金鑰。放進 Header 而不是查詢參數，避免出現在存取紀錄。沒帶、空白或與雜湊不符都回 `403`。旅行房間的付款紀錄和收款帳號例外：沒帶是一般成員，帶了但不對才回 `403`。`GET /api/rooms/[code]` 帶錯不回 `403`。
- 錯誤回應格式：`{ "error": "<代碼>" }`。

## 狀態碼對照

| HTTP | `error` | 說明 |
|---|---|---|
| `400` | `invalid_vote_token` | `x-vote-token` 缺失或格式錯誤 |
| `400` | `invalid_input` | JSON 無法解析、答案不是 `yes` 或 `no`，或資料庫 `23514` |
| `403` | `forbidden` | 房主金鑰缺失或錯誤、旅行的付款紀錄或收款帳號不是自己能改的，或資料庫 `42501` |
| `404` | `not_found` | 房間不存在、題目不存在，或題目不屬於該房間 |
| `409` | `already_voted` | 同一題已投過，不能改答案或重複投票 |
| `409` | `revealed` | 題目已揭曉，不能投票 |
| `409` | `room_closed` | 房間已關閉，不能投票、認領品項、編輯房間、改花費、新增／修改／刪除付款紀錄、設定／清除收款帳號、改名單、切換結算方式、產生 AI 連結或揭曉未揭曉題目 |
| `404` | `item_not_found` | 旅行房間的花費不存在，或不屬於該房間 |
| `409` | `too_many_items` | 旅行房間的花費筆數已達上限 |
| `404` | `payment_not_found` | 旅行房間的付款紀錄不存在，或不屬於該房間 |
| `409` | `too_many_payments` | 旅行房間的付款紀錄筆數已達上限（200 筆） |
| `404` | `member_not_found` | 旅行房間的成員不存在，或不屬於該房間 |
| `409` | `duplicate_name` | 旅行房間的名字和同房其他人重複 |
| `409` | `too_many_members` | 旅行房間的人數已達 200，或人數乘花費筆數超過 1000 |
| `409` | `payments_exist` | 已有付款紀錄，切換結算方式未帶確認 |
| `409` | `full` | 此題投票人數已達上限 |
| `409` | `not_enough` | 票數少於 3 票，不能揭曉 |
| `409` | `claim_locked` | 認領會動到已收到款項的人的金額 |
| `409` | `amount_changed` | 房主勾「已收到」時，金額和他看到的不同 |
| `409` | `paid_changed` | 編輯後有已收到款項的人要重新收款，`members` 列出是誰 |
| `409` | `too_many_votes` | 編輯後的人數比已投的票少 |
| `409` | `question_locked` | 編輯動到有人投過或已揭曉的題目 |
| `409` | `gone` | 編輯送來的成員、品項或題目不在這間房 |
| `409` | `conflict` | 打開編輯之後別台裝置存過，要重新讀取再改。切換結算方式確認之後又有人記帳，要重新確認。或存的時候帳單一直在變，再試一次 |
| `429` | `too_many_rooms` | 同一個網路這小時建太多房間 |
| `429` | `too_many_changes` | 同一個網路這小時新增太多旅行花費、付款紀錄或旅行成員 |
| `500` | `internal_error` | 未預期的伺服器或資料庫錯誤 |

## 端點

### `POST /api/rooms`

建立分帳房間（`bill`）、匿名投票房間（`signal`）或旅行房間（`trip`）。寫入多張表透過資料庫函式 `public.create_room` 在單一交易內完成，旅行房間用 `public.create_trip_room`。

- 回傳房主金鑰 `ownerKey`，**只在建房當下回傳一次**；資料庫僅存 SHA-256 雜湊。
- 上限：成員 2 到 200 人（匿名投票與有題目的分帳房至少 3 人）、品項最多 100 筆、品項數乘以人數最多 1000、題目最多 20 題。
- 同一個網路每小時的額度是 5000 筆資料，一間房照寫入筆數扣，最少扣 30，所以最多約 160 間。超過回 `429`，下一個整點重算。
- 分帳房 `expectedTotal` 省略時預設等於 `members.length`；有填時必須相等。`payerIndex` 為 0-based 名單索引。
- 分帳房每個成員可選填 `roundUp`（布林值，預設 `false`），代表被捨去時是否改為無條件進位。付款人一律強制為 `false`。畫面上「差額處理」選「補到沒有缺額」或「無條件進位，會多付」時，由前端先算好每個人，後端只存結果。
- 品項可選填 `claimable`（布林值，預設 `false`），代表讓成員自己認領。設為 `true` 時 `splitMode` 必須是 `ratio`，`weights` 是先幫每個人填幾個，可以全部是 0。`quantity`（1 到 99 的整數，預設 1）是數量，只有讓大家認領時會影響金額。
- 題目支援啟用中的 `templateId` 或自訂 `text`（1 到 40 字），兩者互斥。門檻支援 `requiredVotes` 或 `thresholdPct`（1 到 100 整數，無條件進位）二選一；選模板且省略門檻時套用模板預設門檻。
- 匿名投票房不能帶 `members`、`items`、`payerIndex`、`serviceFeePct`、`payment`，`questions` 至少 1 題。
- 付款資訊 `payment` 須同時包含 3 碼數字 `bankCode` 與 4 到 20 碼數字 `account`，或省略／傳 `null`。
- `serviceFeePct` 為 `0` 到 `100`，最多兩位小數，省略時預設 `0`。

Request Body 範例（`bill`）：

```json
{
  "type": "bill",
  "name": "週五聚餐",
  "members": [{ "name": "小明" }, { "name": "小華", "roundUp": true }, { "name": "小美" }],
  "payerIndex": 0,
  "items": [
    { "name": "飲料", "price": 180, "splitMode": "ratio", "weights": [4, 1, 1] },
    { "name": "小菜", "price": 60, "splitMode": "ratio", "weights": [0, 0, 0], "claimable": true, "quantity": 6 }
  ],
  "serviceFeePct": 10,
  "payment": { "bankCode": "812", "account": "1234567890" },
  "questions": [{ "templateId": "20000000-0000-0000-0000-000000000001", "thresholdPct": 60 }]
}
```

Request Body 範例（`signal`）：

```json
{
  "type": "signal",
  "name": "匿名投票房",
  "expectedTotal": 6,
  "questions": [
    { "templateId": "20000000-0000-0000-0000-000000000001" },
    { "text": "要續攤嗎", "requiredVotes": 4 }
  ]
}
```

Request Body 範例（`trip`，只有名稱和名單，不接受其他欄位）：

```json
{
  "type": "trip",
  "name": "花蓮三天兩夜",
  "members": [{ "name": "阿義" }, { "name": "小華" }]
}
```

- 成功回應（`201`）：

```json
{
  "room": {
    "code": "K7M2QX",
    "name": "週五聚餐",
    "type": "bill",
    "status": "open"
  },
  "ownerKey": "<僅此一次回傳的房主金鑰>"
}
```

- 只接受從本站頁面送出的請求，別的網站代送回 `403`（`forbidden`）。
- 常見錯誤：`400`（`invalid_input`，含停用或不存在的題目模板、欄位違規）、`403`（`forbidden`）、`429`（`too_many_rooms`）、`500`（`internal_error`，含代碼重試用盡）

### `GET /api/templates`

取得建房頁可用的啟用中題目模板，任何人皆可呼叫，無須登入或金鑰。

- 固定依 `sort_order`、`key` 遞增排序。
- 只回傳啟用中的模板；不含台詞，也不含 `key`、`isActive`、`sortOrder` 等管理用欄位。
- 沒有啟用中的模板時回傳空陣列 `{ "templates": [] }`。
- 成功回應（`200`）：

```json
{
  "templates": [
    {
      "id": "10000000-0000-0000-0000-000000000001",
      "text": "該散了嗎",
      "defaultThresholdPct": 50
    }
  ]
}
```

- 常見錯誤：`500`（`internal_error`）

### `GET /api/rooms/[code]`

讀取房間狀態、題目清單與自己的答案。房間類型為 `bill` 時會額外回傳 `bill` 帳單欄位，`trip` 時額外回傳 `trip`，`signal` 都沒有。

- 選填 Header：`x-vote-token`（未帶時 `myAnswer` 一律為 `null`；有帶但格式錯誤回 `400`）
- 選填 Header：`x-owner-key`（僅在旅行房間驗證；帶了且與這間房的雜湊相符時 `trip.isOwner` 為 `true`，未帶或錯誤皆為 `false`，不會阻擋進房）
- 成功回應（`200`）：

```json
{
  "room": {
    "code": "K7M2QX",
    "name": "匿名投票房",
    "type": "signal",
    "status": "open"
  },
  "questions": [
    {
      "id": "10000000-0000-0000-0000-000000000001",
      "text": "該散了嗎",
      "status": "voting",
      "myAnswer": "yes"
    },
    {
      "id": "10000000-0000-0000-0000-000000000002",
      "text": "要續攤嗎",
      "status": "revealed",
      "outcome": "passed",
      "closingText": "那就續攤吧",
      "myAnswer": null
    }
  ]
}
```

- `room.type` 為 `"bill"` 時額外包含（品項 `shares` 為未進位到整數前的實際份額，最多兩位小數；`members[].roundUp` 為儲存的無條件進位設定，`canRoundUp` 為該成員是否符合被捨去且非付款人。`items[].claimable` 為是否讓大家認領，`quantity` 是數量，`weights` 是每個人認領幾個，還沒有人認領的部分 `shares` 算付款人的）：

```json
{
  "bill": {
    "members": [
      { "id": "30000000-0000-0000-0000-000000000001", "name": "A", "isPayer": true, "roundUp": false, "canRoundUp": false, "paidAt": null, "amount": 132 }
    ],
    "items": [
      {
        "id": "40000000-0000-0000-0000-000000000001",
        "name": "飲料",
        "price": 180,
        "splitMode": "ratio",
        "shares": { "30000000-0000-0000-0000-000000000001": 120 },
        "weights": { "30000000-0000-0000-0000-000000000001": 4 },
        "claimable": false,
        "quantity": 1
      }
    ],
    "payerMemberId": "30000000-0000-0000-0000-000000000001",
    "serviceFeePct": 10,
    "payment": { "bankCode": "812", "account": "1234567890" },
    "subtotal": 180,
    "serviceFee": 18,
    "total": 198
  }
}
```

- `room.type` 為 `"trip"` 時額外包含 `trip`。`isOwner` 代表這次請求帶的 `x-owner-key` 是否正確。`settlementMethod` 是結算方式：`"net"` 是互相抵銷（預設），`"direct"` 是還給付款的人。名單照加入順序排。`isActive` 是 `false` 代表已停用，停用之前的花費、負擔和結算都留著，也能繼續被選來分攤或付錢。`share` 是整數元，全部人加起來等於 `total`。`paid` 是先墊的花費總額，`sent` 是已付給別人的付款紀錄總額，`received` 是已收到別人付的付款紀錄總額。`balance` 是 `paid - share + sent - received`，正的代表別人要給他，負的代表他要給別人（付得比該付的多時會反過來）。`payment` 是該成員留的收款帳號（銀行代碼與帳號，未填為 `null`）。金額都是台幣，花費記外幣時 `currency`、`originalAmount`、`exchangeRate` 是原本的幣別、金額和匯率，`price` 是換算後的。`shares` 是實際份額，最多兩位小數。`editorMemberId` 是最後編輯的人，`revision` 是這筆的版本，每改一次加 1：

```json
{
  "trip": {
    "isOwner": true,
    "settlementMethod": "net",
    "members": [
      {
        "id": "30000000-0000-0000-0000-000000000001",
        "name": "阿義",
        "isActive": true,
        "paid": 1500,
        "share": 750,
        "sent": 0,
        "received": 300,
        "balance": 450,
        "payment": { "bankCode": "812", "account": "1234567890" }
      },
      {
        "id": "30000000-0000-0000-0000-000000000002",
        "name": "小華",
        "isActive": true,
        "paid": 0,
        "share": 750,
        "sent": 300,
        "received": 0,
        "balance": -450,
        "payment": null
      }
    ],
    "items": [
      {
        "id": "40000000-0000-0000-0000-000000000001",
        "name": "火車票",
        "price": 1500,
        "currency": "TWD",
        "originalAmount": null,
        "exchangeRate": null,
        "payerMemberId": "30000000-0000-0000-0000-000000000001",
        "editorMemberId": "30000000-0000-0000-0000-000000000002",
        "revision": 1,
        "splitMode": "equal",
        "shares": { "30000000-0000-0000-0000-000000000001": 750, "30000000-0000-0000-0000-000000000002": 750 },
        "weights": { "30000000-0000-0000-0000-000000000001": 1, "30000000-0000-0000-0000-000000000002": 1 }
      }
    ],
    "payments": [
      {
        "id": "50000000-0000-0000-0000-000000000001",
        "fromMemberId": "30000000-0000-0000-0000-000000000002",
        "toMemberId": "30000000-0000-0000-0000-000000000001",
        "amount": 300,
        "editorMemberId": "30000000-0000-0000-0000-000000000002",
        "revision": 1
      }
    ],
    "total": 1500,
    "transfers": [
      { "fromMemberId": "30000000-0000-0000-0000-000000000002", "toMemberId": "30000000-0000-0000-0000-000000000001", "amount": 450 }
    ]
  }
}
```

- 雙盲約束：不包含 `ownerKeyHash`、`expectedTotal`、`requiredVotes`、`turnout`、`yes`/`no` 人數或投票時間。`voting` 狀態不含 `outcome` 與 `closingText`。
- 房間已關閉時仍回 `200`，`room.status` 為 `"closed"`。

### `PUT /api/rooms/[code]/questions/[id]/vote`

送出自己對該題的回覆。同一題投過就不能再改答案或取消，重送回 `409`（`already_voted`），不覆蓋原本的答案。

- 必填 Header：`x-vote-token`
- Body：`{ "answer": "yes" | "no" }`
- 成功回應（`200`）：`{ "status": "ok", "myAnswer": "yes" }`
- 常見錯誤：`400`、`404`、`409`（`already_voted`、`room_closed`、`revealed`、`full`）

### `PUT /api/rooms/[code]/members/[id]/claims`

改一個成員在這些品項各認領幾個，沒列出來的品項不變。檢查和寫入都在資料庫函式 `public.claim_items` 的同一個交易內完成。

- Body：`{ "claims": [{ "itemId": "<品項 id>", "count": 2 }] }`，最多 100 個，可以是空陣列。`count` 是 0 到 99 的整數，0 是不認領，同一個品項只能寫一次。不接受其他欄位。
- 每個人付 `價格 × 自己的個數 ÷ 數量`。認領的總數超過 `quantity` 時，除數改成認領的總數。
- 不需要、也不使用 `x-vote-token`，伺服器才不會把成員和投票對起來。
- 只接受從本站頁面送出的請求，別的網站代送回 `403`（`forbidden`）。
- 只有實際改變的品項會檢查 `claim_locked`：成員自己已收到款項，或這次改動會讓已收到款項的人金額改變。付款人不算在內。
- 成功回應（`200`）：`{ "status": "ok" }`
- 常見錯誤：`400`（`invalid_input`，含品項不屬於這間房或不能認領）、`403`、`404`（成員不屬於這間房）、`409`（`room_closed`、`claim_locked`）

### `POST /api/rooms/[code]/items`

旅行房間新增一筆花費。拿到連結的人都能用，不用房主金鑰。

- Body：

```json
{
  "name": "晚餐",
  "price": 1200,
  "payerId": "30000000-0000-0000-0000-000000000001",
  "editorId": "30000000-0000-0000-0000-000000000002",
  "splitMode": "equal",
  "weights": { "30000000-0000-0000-0000-000000000001": 1, "30000000-0000-0000-0000-000000000002": 1 }
}
```

- 外幣不帶 `price`，改帶 `"currency": "JPY"`、`"originalAmount": 1500`、`"exchangeRate": 0.215`。`currency` 可以是 `JPY`、`USD`、`EUR`、`KRW`、`CNY`、`HKD`、`THB`，省略或 `TWD` 是台幣。`originalAmount` 是 0 到 100000000，最多兩位小數。`exchangeRate` 大於 0，最多 1000，最多六位小數。後端四捨五入換算成 `price`，超過 100000 回 `400`。
- `price` 是 0 到 100000 的整數。`weights` 的 key 必須是這間房的成員，不用分的填 0，至少一個人大於 0。`splitMode` 是 `equal` 時份數只能是 0 或 1，`ratio` 時是 0 到 99。
- 花費視窗開著時如果有人加進名單，`weights` 漏掉的新成員會自動補 0，不會存不進去。修改時如果漏掉原本份數大於 0 的成員仍回 `400`；版本不符則先回 `409`（`conflict`）。
- 停用的成員仍可當作付款人、編輯人或分攤對象。
- `editorId` 是記這筆的人。網站沒有登入，不檢查是不是本人。
- 每新增一筆，扣建房額度 1 加人數筆。5 人的房間一小時大約能新增 830 筆。筆數已滿或內容不合規定的不扣。
- 成功回應（`201`）：`{ "id": "<花費 id>" }`
- 只接受從本站頁面送出的請求，別的網站代送回 `403`（`forbidden`）。
- 常見錯誤：`400`、`403`、`404`（不是旅行房間也回 `not_found`）、`409`（`room_closed`、`too_many_items`）、`429`（`too_many_changes`）

### `PUT /api/rooms/[code]/items/[id]?revision=1`

把一筆花費整筆換成送來的內容。

- Body：和新增一樣。
- 網址要帶 `revision`，是打開這筆時的版本。
- 版本和現在不同代表有人先改過，不寫入，回 `409`（`conflict`）。
- 成功回應（`200`）：`{ "id": "<花費 id>" }`
- 常見錯誤：`400`、`403`、`404`（`item_not_found`，不是旅行房間時回 `not_found`）、`409`（`conflict`、`room_closed`）

### `DELETE /api/rooms/[code]/items/[id]?revision=1`

刪除一筆花費，刪掉就救不回來。網址要帶 `revision`，規則和修改一樣。

- 成功回應（`200`）：`{ "id": "<花費 id>" }`
- 常見錯誤：`400`、`403`、`404`（`item_not_found`，不是旅行房間時回 `not_found`）、`409`（`conflict`、`room_closed`）

### `POST /api/rooms/[code]/payments`

旅行房間新增一筆付款紀錄：誰付給誰、多少錢。隨時都能記，記了就從結算扣掉。

- 選填 Header：`x-owner-key`（有帶但空白或與雜湊不符回 `403`）。
- Body：

```json
{
  "fromMemberId": "30000000-0000-0000-0000-000000000002",
  "toMemberId": "30000000-0000-0000-0000-000000000001",
  "amount": 300,
  "editorId": "30000000-0000-0000-0000-000000000002"
}
```

- `amount` 是 `1` 到 `10000000` 的整數；`fromMemberId` 和 `toMemberId` 必須是同房的不同成員。
- 未帶 `x-owner-key` 時，`editorId` 必填且必須等於 `fromMemberId`（付錢的人自己記）。帶了正確 `x-owner-key`（房主）時可替任何人記，`editorId` 可省略或傳 `null`。網站沒有登入，一般成員由請求告知目前身分。
- 每新增一筆扣建房額度 `1` 筆。筆數已滿（200 筆）或一定存不進去的不扣。
- 成功回應（`201`）：`{ "id": "<付款紀錄 id>" }`
- 只接受從本站頁面送出的請求，別的網站代送回 `403`（`forbidden`）。
- 常見錯誤：`400`、`403`、`404`（不是旅行房間回 `not_found`）、`409`（`room_closed`、`too_many_payments`）、`429`（`too_many_changes`）

### `PUT /api/rooms/[code]/payments/[id]?revision=1`

修改一筆旅行付款紀錄。網址要帶打開這筆時的 `revision`。

- 選填 Header：`x-owner-key`（有帶但空白或與雜湊不符回 `403`）。
- Body：和新增一樣。
- 未帶 `x-owner-key` 時，`editorId` 必填，且必須是原本該筆的 `fromMemberId`（付款人）或 `toMemberId`（收款人），改完後的 `fromMemberId` 或 `toMemberId` 也必須包含自己。房主帶正確 `x-owner-key` 可以改任何欄位。
- 版本和現在不同代表有人先改過，不寫入，回 `409`（`conflict`）。
- 成功回應（`200`）：`{ "id": "<付款紀錄 id>" }`
- 只接受從本站頁面送出的請求，別的網站代送回 `403`（`forbidden`）。
- 常見錯誤：`400`、`403`、`404`（`payment_not_found`，不是旅行房間回 `not_found`）、`409`（`conflict`、`room_closed`）

### `DELETE /api/rooms/[code]/payments/[id]?revision=1&actorId=<成員 id>`

刪除一筆旅行付款紀錄。網址要帶打開這筆時的 `revision`。

- 選填 Header：`x-owner-key`（有帶但空白或與雜湊不符回 `403`）。
- 未帶 `x-owner-key` 時，Query `actorId` 必填，且必須是這筆付款的 `fromMemberId`（付款人）或 `toMemberId`（收款人）。房主帶正確 `x-owner-key` 可省略 `actorId`。
- 版本和現在不同代表有人先改過，不刪除，回 `409`（`conflict`）。
- 成功回應（`200`）：`{ "id": "<付款紀錄 id>" }`
- 只接受從本站頁面送出的請求，別的網站代送回 `403`（`forbidden`）。
- 常見錯誤：`400`、`403`、`404`（`payment_not_found`，不是旅行房間回 `not_found`）、`409`（`conflict`、`room_closed`）

### `PUT /api/rooms/[code]/members/[id]/account`

設定或清除旅行房間某位成員的收款帳號（銀行代碼和帳號）。

- 選填 Header：`x-owner-key`（有帶但空白或與雜湊不符回 `403`）。
- Body：`{ "payment": { "bankCode": "812", "account": "1234567890" }, "previous": null, "actorId": "<成員 id>" }`。`payment` 傳 `null` 代表清除。`previous` 是打開當下的帳號，沒填過就傳 `null`，和現在不同代表有人先改過，不寫入，回 `409`（`conflict`）。`bankCode` 須為 3 碼數字，`account` 須為 4 到 20 碼數字。
- 未帶 `x-owner-key` 時，`actorId` 必填且必須等於網址上的成員 `[id]`（本人自己填）。房主帶正確 `x-owner-key` 可代填任意成員，`actorId` 可省略或傳 `null`。網站沒有登入，一般成員由請求告知目前身分。
- 成功回應（`200`）：`{ "id": "<成員 id>" }`
- 只接受從本站頁面送出的請求，別的網站代送回 `403`（`forbidden`）。
- 常見錯誤：`400`、`403`、`404`（成員不存在或不屬於這間房，或不是旅行房間）、`409`（`conflict`、`room_closed`）

### `POST /api/rooms/[code]/members`

旅行房間新增一位成員。拿到連結的人都能加，不用房主金鑰。新成員排在名單最後，原本已有的花費會替他補上份數 0。

- Body：`{ "name": "小新" }`（自動去頭尾空白，1 到 12 字，不可含空字元，同房不可重複，不接受其他欄位）。
- 上限：總人數最多 200 人，且總人數乘上花費筆數最多 1000。
- 每新增一位成員，扣建房額度 1 加花費筆數筆。已知存不進去的（房間已關閉、重複名字、超過上限、格式錯誤）會先擋下不扣，併發同時送出時可能仍會扣除額度。
- 成功回應（`201`）：`{ "id": "<成員 id>" }`
- 只接受從本站頁面送出的請求，別的網站代送回 `403`（`forbidden`）。
- 常見錯誤：`400`、`403`、`404`（不是旅行房間也回 `not_found`）、`409`（`room_closed`、`duplicate_name`、`too_many_members`）、`429`（`too_many_changes`）

### `PATCH /api/rooms/[code]/members/[id]`

旅行房間改名、停用或重新啟用一位成員。拿到連結的人都能改，不用房主金鑰。沒有刪除端點。

- Body：`{ "name": "阿明", "isActive": false }`（兩欄皆選填，至少帶一欄，不接受其他欄位）。`name` 規則同新增，改回自己原本的名字不算重複。
- 停用不會刪掉過去的花費、負擔或結算，也能繼續選來分攤或付錢。
- 成功回應（`200`）：

```json
{
  "id": "30000000-0000-0000-0000-000000000002",
  "name": "阿明",
  "isActive": false
}
```

- 只接受從本站頁面送出的請求，別的網站代送回 `403`（`forbidden`）。
- 常見錯誤：`400`、`403`、`404`（`member_not_found`，不是旅行房間時回 `not_found`）、`409`（`room_closed`、`duplicate_name`）

### `GET /api/rooms/[code]/members/[id]/ai-link`

查詢旅行房間該成員自己目前有沒有啟用中的 AI 連結。不回傳連結內容或雜湊。

- 成功回應（`200`）：`{ "memberId": "30000000-0000-0000-0000-000000000001", "active": true }`
- 常見錯誤：`404`（房間不存在、不是旅行房間，或成員不屬於該房間）

### `POST /api/rooms/[code]/members/[id]/ai-link`

產生或重新產生旅行房間某位成員的 MCP 專用連結。每位成員同時只有一條，重新產生後舊連結立刻失效，不設到期時間。房主停用後本人仍可重新產生。資料庫只存 SHA-256 雜湊，完整連結只在這一次回應中回傳。

- 只接受從本站頁面送出的請求，別的網站代送回 `403`（`forbidden`）。
- 房間已關閉時回 `409`（`room_closed`）。
- 成功回應（`201`）：

```json
{
  "memberId": "30000000-0000-0000-0000-000000000001",
  "aiLink": "https://split.cyic.top/api/mcp?ai=<僅此一次回傳的代號>"
}
```

- 常見錯誤：`403`、`404`（房間不存在、不是旅行房間，或成員不屬於該房間）、`409`（`room_closed`）

### `DELETE /api/rooms/[code]/members/[id]/ai-link`

停用旅行房間該成員自己的 AI 連結。已經停用時仍回 `200`。房間關閉後仍可停用外流的連結。

- 只接受從本站頁面送出的請求，別的網站代送回 `403`（`forbidden`）。
- 成功回應（`200`）：`{ "status": "ok" }`
- 常見錯誤：`403`、`404`（房間不存在、不是旅行房間，或成員不屬於該房間）

### `GET /api/rooms/[code]/manage/ai-links`

房主查詢旅行房間每位成員目前是否有啟用中的 AI 連結（照加入順序排）。不回傳任何連結內容或雜湊。

- 必填 Header：`x-owner-key`
- 成功回應（`200`）：

```json
{
  "members": [
    { "id": "30000000-0000-0000-0000-000000000001", "name": "阿義", "aiLinkActive": true },
    { "id": "30000000-0000-0000-0000-000000000002", "name": "小華", "aiLinkActive": false }
  ]
}
```

- 常見錯誤：`403`、`404`（房間不存在或不是旅行房間）

### `DELETE /api/rooms/[code]/manage/members/[id]/ai-link`

房主停用旅行房間任一位成員的 AI 連結。已經停用時仍回 `200`。

- 必填 Header：`x-owner-key`
- 只接受從本站頁面送出的請求，別的網站代送回 `403`（`forbidden`）。
- 成功回應（`200`）：`{ "status": "ok" }`
- 常見錯誤：`403`、`404`（房間不存在、不是旅行房間，或成員不屬於該房間）

### `GET`、`POST`、`DELETE /api/mcp?ai=<代號>`

無狀態 MCP 端點，網址本身就是某位旅行成員的專屬連結，填入 AI 工具設定一次後即可使用。所有回應皆帶 `Cache-Control: no-store`，不留下連線狀態。

- 沒帶 `ai`、格式不對、重複參數、已失效或已停用時，仍回 HTTP `200` 照常連上，工具清單相同，給 AI 的說明與呼叫任何工具（含填錯欄位或不存在的工具）都回 `isError: true` 與「`這個 AI 連結無效或已停用，請本人重新產生。`」。不讀寫任何資料庫資料，也不透露房間、人名或連結存不存在。不接受一般房間連結、6 碼代碼或房主連結。
- 資料庫暫時失敗時回 HTTP `500`，不誤報成連結失效。
- 程式紀錄與錯誤訊息絕不輸出 `ai` 代號或完整請求網址。
- 所有工具都直接操作網址綁定的旅行房間與成員身分，不接受未定義的額外欄位：

| 工具 | 說明 |
|---|---|
| `get_trip` | 查詢房間總額、本人名稱（`me`）、每位成員（含收款帳號 `payment`，有填是 `{ bank_code, account }`、沒填是 `null`；只能看，不能填、改、刪）、每筆花費（`expenses`，含 `expense_id` 與 `revision`；外幣時 `amount` 是原幣金額，另有 `currency`、`exchange_rate` 與換算後的 `amount_twd`）和付款紀錄（`payments`，含 `payment_id` 與 `revision`）、每人金額與結算。房間關閉後仍可查詢 |
| `add_expense` | 新增一筆花費，外幣填 `currency` 和 `exchange_rate`（沒說匯率時 AI 應先問清楚），最後編輯者自動記為連結本人。`paid_by` 必填，未指定誰付款時 AI 應先問清楚。`split_with` 與 `shares` 都未填時，沒停用的人平分。新增一樣會扣建房額度 |
| `update_expense` | 修改一筆花費，只更新有填的欄位。原本是外幣且有填 `amount` 時一定要填 `currency`；換幣別時要一起填 `amount`，換成別的外幣也要填 `exchange_rate`；台幣不能填 `exchange_rate`。必帶 `expense_id` 與 `revision`，版本不符回衝突錯誤 |
| `delete_expense` | 刪除一筆花費。必帶 `expense_id` 與 `revision`，版本不符回衝突錯誤；成功後回傳最新房間狀態 |
| `add_payment` | 記一筆本人付給別人的錢。別人付的不能代記 |
| `update_payment`、`delete_payment` | 修改、刪除一筆本人付的或本人收的付款紀錄。必帶 `payment_id` 與 `revision` |
| `add_member`、`update_member` | 加人、改名、停用和重新啟用 |

- 寫入沒收到資料庫結果時，以 MCP `isError: true` 回覆中文訊息，請 AI 先用 `get_trip` 查詢有沒有存到再決定要不要重送。

### `GET /api/rooms/[code]/manage`

房主讀取房間與題目狀態。揭曉前每題回 `turnout`（已投人數）與自己的答案，揭曉後只回結果、台詞與自己的答案，不含任何人數。

- 必填 Header：`x-owner-key`
- 選填 Header：`x-vote-token`（未帶時 `myAnswer` 一律為 `null`；有帶但格式錯誤回 `400`）
- 成功回應（`200`）：

```json
{
  "room": {
    "code": "K7M2QX",
    "name": "匿名投票房",
    "type": "signal",
    "status": "open"
  },
  "questions": [
    {
      "id": "10000000-0000-0000-0000-000000000001",
      "text": "該散了嗎",
      "status": "voting",
      "turnout": 3,
      "myAnswer": "yes"
    },
    {
      "id": "10000000-0000-0000-0000-000000000002",
      "text": "要續攤嗎",
      "status": "revealed",
      "outcome": "passed",
      "closingText": "那就續攤吧",
      "myAnswer": null
    }
  ]
}
```

- 雙盲約束：不包含 `expectedTotal`、`requiredVotes`、`yes`/`no` 人數或他人的答案。揭曉後的題目不含 `turnout`。
- 房間類型為 `"bill"` 時額外回傳與 `GET /api/rooms/[code]` 相同結構的 `bill` 欄位（含每人負擔金額、付款人標記 `isPayer` 與已收款時間 `paidAt`）。`"signal"` 房間不含 `bill`。
- 旅行房間沒有房主頁，回 `404`。
- 常見錯誤：`400`、`403`、`404`

### `PUT /api/rooms/[code]/manage/settlement`

房主切換旅行房間的結算方式，全部人看到同一種。只有旅行房間有，其他房間回 `404`。

- 必填 Header：`x-owner-key`
- Body：`{ "method": "net" | "direct", "confirmed": [{ "fromMemberId": "<成員 id>", "toMemberId": "<成員 id>", "amount": 250 }] }`。`"net"` 是互相抵銷（預設），`"direct"` 是還給付款的人。不接受其他欄位。
- `confirmed` 選填，是房主在確認視窗看到的誰付給誰。已有付款紀錄且要換成不同方式時必須帶，沒帶回 `409`（`payments_exist`）。和現在算出來的不同，代表確認之後又有人記帳，不寫入，回 `409`（`conflict`）。
- 成功回應（`200`）：`{ "status": "ok", "settlementMethod": "direct" }`
- 只接受從本站頁面送出的請求，別的網站代送回 `403`（`forbidden`）。
- 常見錯誤：`400`（`invalid_input`）、`403`（`forbidden`）、`404`（`not_found`，非旅行房間也回 `not_found`）、`409`（`room_closed`、`payments_exist`、`conflict`）

### `POST /api/rooms/[code]/manage/questions/[id]/reveal`

房主揭曉題目。重複揭曉會回原本的結果與台詞，不會改變。

揭曉成功後，伺服器會透過 Supabase Realtime 廣播頻道 `room:<code>` 送出事件 `revealed`，內容為空物件 `{}`（不包含票數、結果或台詞）。前端收到後需重新呼叫 `GET /api/rooms/[code]` 或 `GET /api/rooms/[code]/manage` 取得最新狀態。廣播採 best-effort，若發送失敗仍會回傳 `200` 與已寫入的揭曉結果。

- 必填 Header：`x-owner-key`
- 成功回應（`200`）：

```json
{
  "outcome": "passed",
  "closingText": "可以散了"
}
```

- 雙盲約束：不包含票數、總人數或揭曉時間。
- 常見錯誤：`403`、`404`、`409`（`not_enough`、`room_closed`）

### `POST /api/rooms/[code]/manage/close`

房主關閉房間。關閉後仍可讀取帳單與狀態，但不能再投票或揭曉未揭曉題目。重複關閉具等冪性，不會覆蓋原本的 `closedAt`。

- 必填 Header：`x-owner-key`
- 成功回應（`200`）：

```json
{
  "status": "closed",
  "closedAt": "2026-12-20T13:00:00.000Z"
}
```

- 旅行房間沒有關閉，回 `404`。
- 常見錯誤：`403`、`404`

### `GET /api/rooms/[code]/manage/edit`

房主編輯房間需要的內容。旅行房間不能編輯，`GET` 和 `PUT` 都回 `404`。

- 必填 Header：`x-owner-key`
- 成功回應（`200`）：

```json
{
  "version": "5d41402abc4b2a76b9719d911017c592",
  "room": { "code": "K7M2QX", "name": "週五熱炒", "type": "bill", "status": "open" },
  "expectedTotal": 3,
  "questions": [
    {
      "id": "10000000-0000-4000-8000-000000000001",
      "text": "續攤嗎",
      "requiredVotes": 2,
      "locked": false
    }
  ],
  "bill": {}
}
```

- `version` 是房間內容的版本，儲存時要帶回去。大家認領、付款、投票不會改變它。
- `locked` 為 `true` 代表有人投過或已揭曉，不能改也不能刪。
- 房間類型為 `"bill"` 時有 `bill`，結構和 `GET /api/rooms/[code]` 相同。`"signal"` 房間不含 `bill`。
- 雙盲約束：`expectedTotal` 和 `requiredVotes` 是房主自己填的，只有這裡會回。不包含已投人數和任何答案。
- 常見錯誤：`403`、`404`

### `PUT /api/rooms/[code]/manage/edit`

把整間房換成送來的內容。透過資料庫函式 `public.update_room` 在單一交易內完成，失敗就全部不寫。

- 必填 Header：`x-owner-key`
- Body 和 `POST /api/rooms` 一樣，規則也一樣，多五個欄位：
  - `version`（必填）：`GET /manage/edit` 拿到的版本。和現在的不同代表別台裝置存過，回 `409`（`conflict`），不寫入。
  - `members`、`items`、`questions` 的每一筆可以帶 `id`。有帶的是修改原本那一筆，沒帶的是新增，原本有而沒送來的會刪掉。同一個 `id` 不能送兩次，回 `400`。不在這間房的回 `409`（`gone`）。
  - `unpaidMemberIds`（成員 id 陣列，預設空的）：房主確認過要取消「已收到」的人。改完會讓已收到款項的人金額變動、被刪掉，或付款人換了人時，那些人都要在裡面才會存。少了任何一個就回 `409`（`paid_changed`），`members` 是所有要重新收款的人（`id`、`name`）。
- 比原本多的筆數要扣建房額度，超過回 `429`。
- `type` 不能和原本的房間不同。
- 讓大家認領的品項，`keepClaims` 列出房主沒改過個數的人是名單的第幾個，從 0 開始。這些人存最新的認領，不看 `weights`。其他人照 `weights` 存。
- 讓大家認領的品項改回自己分時，`seenClaims` 是照著算的認領，每個人幾個。和現在存的不同就回 `409`（`conflict`），不寫入。
- 成功回應（`200`）：

```json
{ "status": "ok" }
```

- 常見錯誤：`400`、`403`、`404`、`409`（`paid_changed`、`too_many_votes`、`question_locked`、`room_closed`、`conflict`、`gone`）、`429`

### `PATCH /api/rooms/[code]/manage/members/[id]`

房主勾選或取消某位成員已收到款項。只有分帳房間有，其他房間回 `404`。

- 必填 Header：`x-owner-key`
- Body：`{ "paid": boolean, "amount": 120 }`。`amount` 選填，是房主勾選時看到的金額。勾選時金額已經不同，就不勾並回 `409`（`amount_changed`）。別台裝置已經勾好的不會被取消。
- 付款人不能勾，回 `400`。
- 確認帳單沒變和寫入，在資料庫函式 `public.mark_member_paid` 的同一個交易內完成。
- 成功回應（`200`）：

```json
{
  "id": "30000000-0000-0000-0000-000000000002",
  "name": "B",
  "paidAt": "2026-12-20T13:05:00.000Z"
}
```

- `paid` 為 `false` 時 `paidAt` 為 `null`。
- 常見錯誤：`400`、`403`、`404`（成員不存在、格式錯誤或不屬於該房間）、`409`（`amount_changed`）

## 後台端點（`/api/admin/*`）

後台端點皆透過 `@supabase/ssr` 讀取登入 cookie，以管理員自己的登入狀態呼叫資料庫。未登入回 `401`（`unauthorized`），已登入但非管理員回 `403`（`forbidden`）。新增、修改、刪除只接受從本站頁面送出的請求，別的網站代送回 `403`（`forbidden`）。若 session token 於請求中刷新，回應會附帶更新後的 `Set-Cookie` 與防快取標頭。

- 額外錯誤碼：`401 unauthorized`（未登入）、`409 conflict`（資料庫唯一鍵衝突，例如題目模板 `key` 重複）

### `GET /api/admin/templates`

列出全部題目模板（包含停用中），依 `sortOrder`、`key` 遞增排序。

- 成功回應（`200`）：

```json
{
  "templates": [
    {
      "id": "10000000-0000-0000-0000-000000000001",
      "key": "end",
      "text": "該散了嗎",
      "defaultThresholdPct": 50,
      "isActive": true,
      "sortOrder": 1
    }
  ]
}
```

### `POST /api/admin/templates`

新增題目模板。

- Body：`{ "key": "a-z0-9_ (1-30)", "text": "1-40 字", "defaultThresholdPct": 50, "isActive": true, "sortOrder": 0 }`（`defaultThresholdPct` 為 `1-100` 整數；後三欄選填，不接受未知欄位）
- 成功回應（`201`）：`{ "template": { ... } }`
- 常見錯誤：`400`、`401`、`403`、`409`（`conflict`，`key` 重複）

### `PATCH /api/admin/templates/[id]`

編輯題目模板、設預設門檻或啟用／停用。至少需帶入一個欄位。

- Body：`key`、`text`、`defaultThresholdPct`、`isActive`、`sortOrder`（皆選填，不接受未知欄位）
- 成功回應（`200`）：`{ "template": { ... } }`
- 常見錯誤：`400`、`401`、`403`、`404`、`409`（`conflict`，`key` 重複）

### `GET /api/admin/phrases`

列出全部台詞（包含停用中）。

- 選填 Query：`templateId`（UUID 或 `"null"` 代表通用台詞）、`outcome`（`"passed" | "failed"`）
- 成功回應（`200`）：

```json
{
  "phrases": [
    {
      "id": "20000000-0000-0000-0000-000000000001",
      "templateId": "10000000-0000-0000-0000-000000000001",
      "outcome": "passed",
      "text": "可以散了",
      "isActive": true
    }
  ]
}
```

- 常見錯誤：`400`（篩選參數格式錯誤）、`401`、`403`

### `POST /api/admin/phrases`

新增成立或不成立的台詞。

- Body：`{ "templateId": "UUID | null", "outcome": "passed" | "failed", "text": "1-60 字", "isActive": true }`（`templateId` 預設 `null`，`isActive` 預設 `true`，不接受未知欄位）
- 成功回應（`201`）：`{ "phrase": { ... } }`
- 常見錯誤：`400`（含不存在的 `templateId`）、`401`、`403`

### `PATCH /api/admin/phrases/[id]`

編輯台詞或啟用／停用。至少需帶入一個欄位。

- Body：`templateId`（可為 `null` 代表通用台詞）、`outcome`、`text`、`isActive`（皆選填，不接受未知欄位）
- 成功回應（`200`）：`{ "phrase": { ... } }`
- 常見錯誤：`400`（含不存在的 `templateId`）、`401`、`403`、`404`

### `DELETE /api/admin/phrases/[id]`

刪除台詞。

- 成功回應（`200`）：`{ "status": "ok", "id": "..." }`
- 常見錯誤：`401`、`403`、`404`

### `GET /api/admin/rooms`

列出全部房間與狀態，不含票數與房主金鑰雜湊。

- 成功回應（`200`）：

```json
{
  "rooms": [
    {
      "id": "30000000-0000-0000-0000-000000000001",
      "code": "K7M2QX",
      "name": "聚餐分帳",
      "type": "bill",
      "status": "open",
      "expectedTotal": 5,
      "memberCount": 5,
      "questionCount": 2,
      "revealedCount": 1,
      "createdAt": "2026-12-20T10:00:00Z",
      "closedAt": null
    }
  ]
}
```

- 常見錯誤：`401`、`403`

### `POST /api/admin/rooms/[id]/close`

手動關閉房間。重複關閉會保持原本的關閉時間並回 `200`。

- 成功回應（`200`）：`{ "status": "ok", "id": "...", "roomStatus": "closed" }`
- 常見錯誤：`401`、`403`、`404`

### `DELETE /api/admin/rooms/[id]`

刪除房間（連同成員、品項、題目與投票一併刪除）。

- 成功回應（`200`）：`{ "status": "ok", "id": "..." }`
- 常見錯誤：`401`、`403`、`404`

### `GET /api/admin/stats`

讀取後台數據摘要，不含票數。`passRate` 與 `avgSecondsToReveal` 僅統計已揭曉題目，無已揭曉題目時為 `null`。

- 成功回應（`200`）：

```json
{
  "billRooms": 3,
  "signalRooms": 2,
  "tripRooms": 1,
  "questions": [
    {
      "templateId": "10000000-0000-0000-0000-000000000001",
      "text": "該散了嗎",
      "uses": 5,
      "revealed": 4,
      "passRate": 0.75,
      "avgSecondsToReveal": 180
    }
  ]
}
```

- 常見錯誤：`401`、`403`
