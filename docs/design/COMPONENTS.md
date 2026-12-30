# 共用元件清單

新增或調整共用元件時，請同步更新這份文件。使用前先檢查是否已有對應元件，不重複實作。

## List、ListRow、ListFull、NamesRow

- 檔案：[components/list.tsx](../../components/list.tsx)
- 用途：房間裡所有的清單。`List` 決定有哪些欄，`ListRow` 是一列，`ListFull` 放輸入框這種佔滿整列的內容，`NamesRow` 是右邊一串名字的列。
- 欄位由左到右：`lead` 勾選框，或名單上標記付款人的圓點、`name` 名稱和 `tag` 小字（`tagTone` 有 `faint`、`ok`、`bad`）、`values` 金額、`trail` 單選圓點、勾選框，或自己可以點的 `actions` 按鈕。列下方要固定顯示區塊時用 `footer`（例如旅行結算車票裡的收款帳號與「付款」按鈕）。
- 規則：
  - 不在別的檔案自己寫清單的列、欄寬和分隔線。
  - 有任何一列有勾選框就加 `lead`，沒有的列會自己留空位。
  - 同一欄有小數時用 `formatColumn`，小數位才會一樣多。
  - 點開看內容的列用 `expand`，箭頭在名稱後面，金額才會和其他列對齊。右邊沒有金額的列，箭頭可以自己放在 `trail`，加 `hideArrow`。
  - 每一列自己是一張時加 `separate`，中間留空隙，不畫分隔線。旅行的結算用。
  - 瀏覽器測試用 `assert_aligned` 檢查，新的清單也要加。
- 目前使用：品項、AI 讀收據的預覽、名單、分帳和分配視窗、每人金額、差額處理、選身分、我的品項、帳單、旅行的花費、結算、名單、付款紀錄、花費、付款、收款帳號和 AI 連結視窗。
- 沒有用的：後台的表格，最近的房間、題目模板、用過的帳號這三個彈出選單。

## Tooltip

- 檔案：[components/tooltip.tsx](../../components/tooltip.tsx)
- 用途：滑鼠移入、鍵盤聚焦或手機輕點時顯示一句以內的短說明，包住停用按鈕時仍可觸發。
- 取代：瀏覽器內建 `title` 提示、寫在畫面上的常駐說明小字。
- 目前使用：房主頁停用的「揭曉」按鈕、IconToggle。

## IconToggle、SplitModeButton

- 檔案：[components/icon-toggle.tsx](../../components/icon-toggle.tsx)
- 用途：只有圖示的切換按鈕。平分和按比例一律用 `SplitModeButton`，圖示是現在的分法。
- 目前使用：分帳頁和一次分好幾個品項的視窗、依品項與依名單、旅行的花費視窗。

## Popover

- 檔案：[components/popover.tsx](../../components/popover.tsx)
- 用途：點一下展開、點外部或按 Escape 收起的小型操作選單。
- 取代：把不常用的按鈕整排攤開。
- 選單裡的每一項用 `PopoverItem`，不能復原的動作加 `danger`。幾項裡面選一項時加 `checked`，外面包 `PopoverGroup`。題目模板的選單有勾選狀態和百分比，不用。
- 「複製連結」用 `components/copy-link-item.tsx`。
- 目前使用：房主頁和旅行房間右上角「⋯」選單、建房頁題目模板篩選選單。

## Modal

- 檔案：[components/modal.tsx](../../components/modal.tsx)
- 用途：底部滑出的確認視窗（支援 Escape 與點遮罩關閉）。
- 規則：
  - 掛在 `document.body` 底下，遮罩才會蓋滿整個畫面，不受頁面外框限制。
  - 確認才執行的視窗要加 `confirm`。按鈕會避開剛才按的那顆，視窗改放中間或上面。
  - 瀏覽器測試用 `click_to_confirm` 打開確認視窗，會檢查有沒有疊到。
  - 內容本身看得出是什麼時加 `hideTitle`，標題只唸給讀螢幕軟體。確認視窗不能用。標題右邊要放淡色小字時用 `titleAside`（`hideTitle` 時不顯示）。
  - 連按防護（`useDoubleTapGuard`）也共用在 PaymentFields。
- 取代：瀏覽器內建 `alert`、`confirm`。
- 目前使用：房主頁揭曉確認、關閉房間確認、品項和分帳的全部清除確認、一次把好幾個品項分給好幾個人、編輯要重新收款的確認、後台的題目與房間管理、首頁的 QR code 掃描、旅行的花費視窗、付款視窗、它們的刪除確認、收款帳號、結算方式確認、AI 連結和重新產生確認。

## Collapsible

- 檔案：[components/collapsible.tsx](../../components/collapsible.tsx)
- 用途：可收合區塊，支援箭頭展開（`chevron`）與開關展開（`switch`），預設收起。
- 取代：把低頻設定直接攤開在畫面上。
- 目前使用：建房頁每題的「門檻」設定、分帳建房的「AI 讀收據」、確認明細（差額處理、服務費、匿名投票、付款資訊）。清單裡點開的列用 `ListRow` 的 `expand`，展開的動畫是同一份 `CollapsePanel`。

## CheckBox

- 檔案：[components/check-box.tsx](../../components/check-box.tsx)
- 用途：勾選框的外觀，放在 `role="checkbox"` 的按鈕裡，整列都可以點。`checked="mixed"` 是一次選好幾個品項時，有的有分給他、有的沒有。勾誰付過錢時加 `paid`，勾起來是綠底打勾。
- 目前使用：品項和分帳的選取、分帳頁勾選每個人和「開放認領」、付錢的人的「我的品項」、差額處理逐人改、PaidRow、旅行花費的分攤。

## RadioDot

- 檔案：[components/radio-dot.tsx](../../components/radio-dot.tsx)
- 用途：單選圓點的外觀，放在 `role="radio"` 的按鈕裡，整列都可以點。選單裡用 `PopoverItem` 的 `checked`。
- 目前使用：選身分、名單標記付款人、差額處理的方式、旅行花費的付款人、付款紀錄的付款人和收款人、收款帳號的收款人、旅行的結算方式。

## Switch

- 檔案：[components/switch.tsx](../../components/switch.tsx)
- 用途：開關。清單裡每一列都有開關時加 `small`，打開時是低飽和的綠色。
- 目前使用：Collapsible 的開關展開、後台題目與台詞的啟用。

## Stepper

- 檔案：[components/stepper.tsx](../../components/stepper.tsx)
- 用途：「− 數字 ＋」微調元件，支援上下限、動畫與可選的直接輸入模式。一次改好幾個、原本各不相同時加 `mixed`，顯示「—」。
- 目前使用：建房頁的預計人數、成立門檻、分帳按比例時的個人份數、開放認領的品項數量、「我的品項」各自幾個、旅行花費按比例的份數、後台題目模板的門檻和排序。

## TextButton、SelectAllButton

- 檔案：[components/text-button.tsx](../../components/text-button.tsx)
- 用途：清單上方的文字按鈕。
- 「全選」和「取消全選」一律用 `SelectAllButton`。選取模式勾了哪些列，用 `components/client/use-picked-ids.ts`。
- 目前使用：品項頁、分帳頁和「我的品項」的「選取」「全選」「取消全選」「全部清除」「取消」，題目的「加一題」、付款紀錄的「新增」、旅行名單和 AI 連結視窗的「停用」。

## RowIconButton

- 檔案：[components/row-icon-button.tsx](../../components/row-icon-button.tsx)
- 用途：清單每一列右邊只有圖示的按鈕。
- 目前使用：移除品項、編輯和移除名字、移除題目、旅行建房和旅行名單頁。

## SplitCell

- 檔案：[components/split-cell.tsx](../../components/split-cell.tsx)
- 用途：一個人在一個品項的份數。平分是勾選框，按比例和認領是 Stepper。
- 目前使用：分帳頁依品項、依名單，一次分好幾個品項的視窗，旅行的花費視窗。

## Copyable

- 檔案：[components/copyable.tsx](../../components/copyable.tsx)
- 用途：點擊複製到剪貼簿，支援遮蔽顯示文字（例如房主連結）與置中代碼條樣式（`variant="code"`），完成後顯示勾選動畫與 Toast。
- 目前使用：建房分享頁的房間代碼、房間連結、房主連結、AI 讀收據 prompt、旅行的 AI 連結、帳單頁、旅行結算車票和收款帳號視窗的銀行代碼與帳號、後台房間清單的代碼。

## Toast

- 檔案：[components/toast.tsx](../../components/toast.tsx)
- 用途：透過 `ToastProvider` 與 `useToast()` 顯示短暫的操作結果提示，1.8 秒後自動消失。有視窗開著時改在畫面上緣，才不會蓋到視窗的按鈕。
- 取代：改按鈕文字表示完成、把結果文字長期留在畫面上。
- 目前使用：複製成功、儲存成功、操作失敗提示。

## Banner

- 檔案：[components/banner.tsx](../../components/banner.tsx)
- 用途：需要使用者留意或處理才會消失的提示條（`warning`、`neutral`、`error`）。
- 取代：用 Toast 閃一下就消失的重要狀態。
- 目前使用：房間已關閉狀態、收據品項加總不符提示、表單與請求錯誤提示。

## EmptyState

- 檔案：[components/empty-state.tsx](../../components/empty-state.tsx)
- 用途：沒有資料或尚未開放時的空狀態區塊，避免整塊空白。
- 目前使用：找不到房間、沒有權限、沒有品項、沒有花費、沒有付款紀錄、沒有名單、沒有題目、沒有台詞、沒有房間、尚無統計、相機無法使用。

## Mascot

- 檔案：[components/mascot.tsx](../../components/mascot.tsx)
- 用途：揭曉結果卡片上披著收據的塗鴉貓。純裝飾，不配說明文字。
  - 打開已經揭曉的房間時才用。開著頁面時揭曉的，由 EggCat 演。
- 規則：
  - 只有揭曉結果才披收據，其他地方不披。
- 目前使用：揭曉結果卡片。

## EggCat

- 檔案：[components/egg-cat.tsx](../../components/egg-cat.tsx)
- 用途：會自己走動的彩蛋貓。平常在畫面外，沒人操作時才偶爾出現。
- 用法：
  - 放在 `relative` 容器的第一層。
  - 容器裡用 `data-cat="home"` 標出牠可以站的邊。
  - `cue` 是要牠現在做的事，同一件事要再做一次就把 `cueKey` 加大。
  - `kind="none"` 不會自己出現，放上去就馬上演 `cue`。
  - `onLand` 在結果吐到卡片上時呼叫。
- 規則：
  - 純裝飾，不接收點擊，不佔版面，關閉動態效果時不出現。
  - 選「要」和「不要」的動作、位置、節奏必須完全相同。
  - 揭曉的結果最多等 5 秒，點一下就直接顯示，不能只靠貓演完。
  - 投票的人那一頁，別人投票時牠不能有反應。人數夠了只在房主頁提示。
- 目前使用：入口、分帳各步驟、匿名投票建房、分享頁、房間頁、房主頁、旅行的建房、花費、結算和名單、揭曉確認視窗、揭曉結果卡片。

## PageTitle、BottomBar

- 檔案：[components/page-title.tsx](../../components/page-title.tsx)、[components/bottom-bar.tsx](../../components/bottom-bar.tsx)
- 用途：頁面最上面的大標題，和固定在畫面底部的按鈕列。
- 目前使用：分帳四個步驟、匿名投票的設定、我的品項、房間頁、房主頁、旅行的建房、花費、結算和名單。分享頁、選身分頁、分帳的房間頁、房主頁和旅行的結算、名單沒有底部按鈕列。
- 沒有用的：後台登入頁的標題置中，樣子不一樣。

## 導覽與視覺輔助元件

| 元件 | 檔案 | 用途 |
|---|---|---|
| QuestionRevealCard | [components/question-reveal-card.tsx](../../components/question-reveal-card.tsx) | 揭曉結果卡片，只顯示題目、成立或不成立與台詞，共用在房間頁與房主頁。開著頁面時揭曉的題目加 `live`，由貓把結果吐出來 |
| QuestionDraftList | [components/question-draft-list.tsx](../../components/question-draft-list.tsx) | 題目草稿與模板篩選選單，共用在匿名投票建房與分帳確認明細。有人投過的題目只能看 |
| BillItemsTable / BillMembersTable / BillPaymentInfo | [components/bill-view.tsx](../../components/bill-view.tsx) | 帳單明細表（兩欄房主版與三欄付錢的人版）和分開複製的付款資訊（`hideTitle` 可省略標題），共用在房間頁、房主頁、旅行結算車票與收款帳號視窗。BillMembersTable 是房主頁的名單 |
| BillRoomFlow | [components/bill-room-flow.tsx](../../components/bill-room-flow.tsx) | 分帳四個步驟，建房和編輯房間共用。草稿放在外面傳進來 |
| BillSplitStep | [components/bill-split-step.tsx](../../components/bill-split-step.tsx) | 分帳頁。可以逐個品項分、逐個人勾，或選取好幾個品項一次分 |
| BillItemEditor / BillMemberEditor | [components/bill-row-editor.tsx](../../components/bill-row-editor.tsx) | 直接在那一列改品項的名稱和價格（分帳品項頁）、改名字（分帳名單頁和旅行名單頁），填對就套用 |
| TripScreen | [components/trip-screen.tsx](../../components/trip-screen.tsx) | 旅行房間的花費頁、結算頁和名單頁，開房的人和朋友共用 |
| TripMembersScreen | [components/trip-members-screen.tsx](../../components/trip-members-screen.tsx) | 旅行房間的名單頁，可加人、改名、停用和重新啟用 |
| TripItemsTable / TripMembersTable / TripTransfers / TripPaymentsTable / TripPair | [components/trip-view.tsx](../../components/trip-view.tsx) | 旅行的花費清單、名單（付款、負擔）、結算車票（自己要付的那張可展開收款帳號與付款按鈕，結算方式確認也用）和付款紀錄清單，以及停用排最後的 `sortTripMembers` |
| TripSettlementMethodItems / TripSettlementMethodModal | [components/trip-settlement-method.tsx](../../components/trip-settlement-method.tsx) | 旅行結算頁「⋯」裡的「結算方式」和換之前的確認，只給開房的人 |
| TripItemModal | [components/trip-item-modal.tsx](../../components/trip-item-modal.tsx) | 新增和編輯花費，整張是車票（`.ticket-sheet`），含收起來的幣別和刪除確認 |
| TripRecordModal / TripMemberRow / useTripRecord | [components/trip-record-modal.tsx](../../components/trip-record-modal.tsx) | 花費和付款視窗共用車票外框與刪除確認；TripMemberRow 和 useTripRecord 也用在收款帳號視窗 |
| useTripMemberEdits / createSaveQueue | [components/client/use-trip-member-edits.ts](../../components/client/use-trip-member-edits.ts)、[components/client/save-queue.ts](../../components/client/save-queue.ts) | 旅行名單的改名和停用。同一個人連改好幾次時排隊存，房主頁勾「已收到」也用同一個排隊 |
| useModalHistory | [components/client/use-modal-history.ts](../../components/client/use-modal-history.ts) | 打開視窗時多留一筆瀏覽器紀錄，手機返回鍵只關視窗。儲存中不關 |
| TripPaymentModal | [components/trip-payment-modal.tsx](../../components/trip-payment-modal.tsx) | 新增和編輯付款紀錄，整張是車票（`.ticket-sheet`），含刪除確認 |
| TripAccountModal | [components/trip-account-modal.tsx](../../components/trip-account-modal.tsx) | 旅行結算頁「⋯」裡的收款帳號。自動帶入上次用過的，還沒存進這間房時標題右邊標「未儲存」，房主可以換成別人代填；房間關閉後只能看和複製 |
| TripAiLinkModal | [components/trip-ai-link-modal.tsx](../../components/trip-ai-link-modal.tsx) | 旅行花費頁「⋯」裡的 AI 連結，產生、複製、重新產生（含確認）和停用。開房的人可以停用其他人的 |
| AmountInput | [components/amount-input.tsx](../../components/amount-input.tsx) | 金額輸入框，邊打邊加千分位逗號並維持游標位置，外幣加 `decimal` 可以打小數，共用在旅行的花費與付款視窗 |
| TripRoomFlow | [components/trip-room-flow.tsx](../../components/trip-room-flow.tsx) | 建立旅行房間 |
| PaidRow | [components/paid-row.tsx](../../components/paid-row.tsx) | 房主頁名單上勾誰付過錢的一列 |
| RoomNameField | [components/room-name-field.tsx](../../components/room-name-field.tsx) | 房間名稱的欄位和錯誤文字，三種房間的建房和編輯共用 |
| MemberNameInput / MemberNameError / useMemberNameInput | [components/member-name-input.tsx](../../components/member-name-input.tsx) | 名單最後一列打名字加人，含共用的輸入檢查和錯誤文字，用在分帳名單、旅行建房和旅行名單頁 |
| SignalRoomForm | [components/signal-room-form.tsx](../../components/signal-room-form.tsx) | 匿名投票房間的表單，建房和編輯房間共用 |
| ClaimPicker | [components/claim-picker.tsx](../../components/claim-picker.tsx) | 付錢的人選完身分後，勾選開放認領的品項哪些是自己的，各幾個 |
| PaymentFields | [components/payment-fields.tsx](../../components/payment-fields.tsx) | 銀行代碼和帳號，點帳號會列出用過的，可以選或逐筆刪除。共用在分帳確認明細與旅行結算的收款帳號 |
| BackButton | [components/back-button.tsx](../../components/back-button.tsx) | 上一頁按鈕（站內導覽優先 `router.back()`，直接開網址則回退並搭配 `nav-back` 轉場動畫） |
| PageTransition | [components/page-transition.tsx](../../components/page-transition.tsx) | 頁面外框，整合 React `ViewTransition` 與載入進場動畫，支援 `wide` 寬版容器給後台使用 |
| AdminLoginScreen | [components/admin-login-screen.tsx](../../components/admin-login-screen.tsx) | 後台 Email 加密碼登入畫面 |
| AdminForbiddenScreen | [components/admin-forbidden-screen.tsx](../../components/admin-forbidden-screen.tsx) | 已登入但非管理員時的無權限畫面與登出按鈕 |
| AdminShell | [components/admin-shell.tsx](../../components/admin-shell.tsx) | 後台框架、文字頁籤切換與右上角「登出」按鈕 |
| AdminTemplatesPanel | [components/admin-templates-panel.tsx](../../components/admin-templates-panel.tsx) | 題目模板與成立／不成立台詞管理面板 |
| AdminRoomsPanel | [components/admin-rooms-panel.tsx](../../components/admin-rooms-panel.tsx) | 房間清單、狀態篩選、關閉與刪除面板（不含票數） |
| AdminStatsPanel | [components/admin-stats-panel.tsx](../../components/admin-stats-panel.tsx) | 房間總數與各題目使用次數、成立率、平均揭曉時間統計 |
| QrCode | [components/qr-code.tsx](../../components/qr-code.tsx) | 依據 [components/client/qr.ts](../../components/client/qr.ts) 繪製可掃描的 SVG QR code |
| QrScanner | [components/qr-scanner.tsx](../../components/qr-scanner.tsx) | 首頁的 QR code 掃描視窗，用相機讀房間連結，畫面只在裝置上辨識 |
| NewRoomScene | [components/new-room-scene.tsx](../../components/new-room-scene.tsx) | 建立房間頁的收據、車票和紙團。按鈕和字是一般元素，紙畫在畫布上，程式在 `components/paper-scene/`。拖曳距離短才算點 |
| PaperCat | [components/paper-scene/paper-cat.ts](../../components/paper-scene/paper-cat.ts) | 建立房間頁的貓，接在 LiveCat 上，多了扯收據、撥紙團和使用者動到紙時的反應 |
| useReceiptCat | [components/receipt-cat.tsx](../../components/receipt-cat.tsx) | 分帳品項頁讀收據的演出順序。貓變成機器貓，點一下可以跳過 |
| LiveCat | [components/live-cat-engine.ts](../../components/live-cat-engine.ts) | 活貓的骨架與行為。用 `data-cat` 標出牠可以站的元素。要在別的地方多幾種動作時繼承它，改寫 `act` 和 `find` |
| Icons | [components/icons.tsx](../../components/icons.tsx) | 統一線寬的 SVG 圖示集合（含平分與按比例、依品項與依人切換圖示） |
