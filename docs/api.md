# API 規格

本文件記錄後端已實作的 API。所有回應皆帶 `Cache-Control: no-store`。

## 共用規則

- 房間代碼 `[code]` 會自動去掉空白並轉成大寫。格式不合法或房間不存在都回 `404`。
- 題目 `[id]` 必須是 UUID，且屬於網址上的房間。格式不合法、不存在、屬於其他房間都回 `404`。
- `x-vote-token`：每台裝置在每個房間產生的隨機投票代號，僅接受 16 到 128 碼的英文字母、數字、`_` 或 `-`。後端會先做 SHA-256，再傳給資料庫函式。
- `x-owner-key`：房主金鑰。放進 Header 而不是查詢參數，避免出現在存取紀錄。沒帶、空白或與雜湊不符都回 `403`。
- 錯誤回應格式：`{ "error": "<代碼>" }`。

## 狀態碼對照

| HTTP | `error` | 說明 |
|---|---|---|
| `400` | `invalid_vote_token` | `x-vote-token` 缺失或格式錯誤 |
| `400` | `invalid_input` | JSON 無法解析、答案不是 `yes` 或 `no`，或資料庫 `23514` |
| `403` | `forbidden` | 房主金鑰缺失或錯誤，或資料庫 `42501` |
| `404` | `not_found` | 房間不存在、題目不存在，或題目不屬於該房間 |
| `409` | `revealed` | 題目已揭曉，不能投票或取消 |
| `409` | `room_closed` | 房間已關閉，不能投票、取消或揭曉未揭曉題目 |
| `409` | `full` | 此題投票人數已達上限（已投過的人仍可改答案） |
| `409` | `not_enough` | 票數少於 3 票，不能揭曉 |
| `500` | `internal_error` | 未預期的伺服器或資料庫錯誤 |

## 端點

### `GET /api/rooms/[code]`

讀取房間狀態、題目清單與自己的答案。目前僅回傳基本房間與題目欄位，分帳欄位見下方尚未實作清單。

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

- 雙盲約束：不包含 `ownerKeyHash`、`expectedTotal`、`requiredVotes`、`turnout`、`yes`/`no` 人數或投票時間。`voting` 狀態不含 `outcome` 與 `closingText`。
- 房間已關閉時仍回 `200`，`room.status` 為 `"closed"`。

### `PUT /api/rooms/[code]/questions/[id]/vote`

送出或更新自己對該題的回覆。重送結果相同。

- 必填 Header：`x-vote-token`
- Body：`{ "answer": "yes" | "no" }`
- 成功回應（`200`）：`{ "status": "ok", "myAnswer": "yes" }`
- 常見錯誤：`400`、`404`、`409`（`room_closed`、`revealed`、`full`）

### `DELETE /api/rooms/[code]/questions/[id]/vote`

取消自己對該題的回覆。沒投過或重複取消一樣回 `200`。

- 必填 Header：`x-vote-token`
- 成功回應（`200`）：`{ "status": "ok", "myAnswer": null }`
- 常見錯誤：`400`、`404`、`409`（`room_closed`、`revealed`）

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
- 常見錯誤：`400`、`403`、`404`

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

## 尚未實作的端點

- `POST /api/rooms`（建房）
- `GET /api/rooms/[code]` 與 `GET /api/rooms/[code]/manage` 的分帳欄位
- `POST /api/rooms/[code]/manage/close`（關閉房間）
- `PATCH /api/rooms/[code]/manage/members/[id]`（勾選已收到）
- `/api/admin/*`（後台）
