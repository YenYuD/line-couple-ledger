# 決定記錄

一行一個決定：做了什麼、為什麼。規格沒寫、或需要對照官方文件確認的事都記在這裡。

## 開工前對照官方文件確認的事（2026-11-30 查）

- **分法按鈕用 Flex Message 加 postback，不用 quick reply。** LINE 官方文件：quick reply 按鈕在「官方帳號、使用者或其他成員在聊天室傳了新訊息」時就會消失，點過也會消失。來源：<https://developers.line.biz/en/docs/messaging-api/using-quick-reply/>
- **postback 不設 `displayText`。** 官方文件：`displayText` 是「動作執行時，以使用者名義顯示在聊天畫面的文字」，選填；不填就不會在群組多出一則訊息。來源：<https://developers.line.biz/en/reference/messaging-api/#postback-action>
- **Flex 按鈕是否永久可點：官方文件沒有寫會過期，也沒有明說不會。** 所以 postback 處理寫成可重複點：同一顆按鈕再點一次只會得到同樣的結果。需要在真的群組實測。
- **reply token：只能用一次，收到 webhook 後一分鐘內要用掉，一次最多 5 則訊息。** 官方文件還註明這個時限可能不另行通知就改。所以 LLM 逾時設 10 秒，同一事件的訊息放進同一次 reply。來源：<https://developers.line.biz/en/reference/messaging-api/#send-reply-message>
- **用 `webhookEventId` 去重。** 官方文件：同一個事件可能送來不只一次；重送預設關閉，只在伺服器沒回 2xx 時發生。來源：<https://developers.line.biz/en/docs/messaging-api/receiving-messages/>
- **取得群組成員顯示名稱用 `GET /v2/bot/group/{groupId}/member/{userId}`**（SDK：`getGroupMemberProfile`）。對方沒加 bot 好友也拿得到，沒有認證帳號的限制。有限制的是另一支「取得群組所有成員 ID」，所以 bot 沒辦法在進群組時就知道有誰，只能等成員傳訊息時登記。來源：<https://developers.line.biz/en/reference/messaging-api/#get-group-member-profile>
- **postback 事件在群組裡是否帶 `source.userId`：官方文件沒有確認。** 所以按鈕的處理都不依賴「是誰點的」（分法按鈕以該筆記錄的付款人為準）。需要在真的群組實測。
- **模型 ID 是 `gpt-6-luna`**，沒有另外的日期版本。支援結構化輸出，用 Responses API（`responses.parse` 加 `zodTextFormat`）。`reasoning.effort` 設 `none`（預設是 `medium`，會拖慢回應），不傳 `temperature`。來源：<https://developers.openai.com/api/docs/models/gpt-6-luna>、<https://developers.openai.com/api/docs/guides/structured-outputs>

## 專案設定

- **套件管理用 npm。** 本機沒有 pnpm。
- **資料庫 driver 用 `pg`。** 它預設不用具名的 prepared statement，可以直接通過 Supabase 與 Neon 的 transaction 模式連線池。
- **測試用 PGlite（記憶體裡的 Postgres）套用同一份 `db/schema.sql`。** 不需要本機安裝 Postgres，也不會碰到正式資料庫。
- **建表 SQL 放在 `db/schema.sql`，全部用 `if not exists`。** 可以重複執行；`npm run db:schema` 會把它套到 `DATABASE_URL`。
- **`webhook_events` 的存取放在 `lib/db.ts`，不放 `lib/ledger.ts`。** 這張表不屬於任何帳本，沒有 `ledger_id` 可帶。
- **處理事件失敗時把去重記錄刪掉，並回覆「出了點問題，請再傳一次」。** 這樣使用者重傳或 LINE 重送時可以重做，不會被當成已處理。
- **webhook 簽章正確就一律回 200。** 個別事件失敗已經回覆使用者；回非 2xx 只會讓 LINE 重送整批事件。
