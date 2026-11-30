# 記帳君 - Line 記帳機器人
<img width="720" height="585" alt="個人檔案背景圖（搭配 B）@2x" src="https://github.com/user-attachments/assets/ffa3925e-3369-4044-a80e-e31ddce9f60f" />

加進 LINE 群組的記帳 bot：兩個人用口語記共同支出，bot 追蹤誰墊了多少，傳「結算」時回答差額。

- 完整規格：[`docs/spec.md`](docs/spec.md)
- 規格之後定的事與工作方式：[`CLAUDE.md`](CLAUDE.md)

## 怎麼用

在一個三人群組（兩位使用者加 bot）裡直接傳訊息：

| 想做的事 | 訊息範例 |
| --- | --- |
| 記一筆 | 晚餐 480 |
| 補記、幫對方記 | 昨天的計程車 250／他剛付了停車費 100 |
| 指定分法 | 晚餐 480 對半／電影 600 我請／房租 20000 我付 他出七成／午餐 480 我 280 他 200／幫他買耳機 1200 |
| 查差額 | 結算 |
| 個人花費（不影響結算） | 午餐 120 自己的／個人 咖啡 90 |
| 還款 | 還款 2000／已還清 |
| 修正 | 刪掉上一筆／上一筆改成 520 |
| 改預設分法 | 設定 |

兩個人都要先在群組傳過一則訊息，bot 才認得誰是誰。

## 開發

需要 Node.js 22 以上。

```bash
npm install
cp .env.example .env   # 填入四個環境變數
npm test               # 全部測試；不會連到真的 LINE、LLM 或資料庫
npm run typecheck
npm run dev
```

| 指令 | 作用 |
| --- | --- |
| `npm test` | 單元測試與流程測試。資料庫用記憶體裡的 PGlite，LLM 與 LINE 都是假的實作 |
| `npm run eval:parse` | 用真的模型跑 `tests/parse.fixtures.ts`（會花一點 API 費用）。改 prompt 或換模型後跑一次 |
| `npm run db:schema` | 把 `db/schema.sql` 套到 `DATABASE_URL`。可以重複執行 |

## 程式結構

```text
app/api/line/webhook/route.ts   Next.js Route Handler：讀原始 body 與簽章
lib/webhook.ts                  驗簽、去重、呼叫 handler、用 reply token 回覆
lib/handler.ts                  每個事件要做什麼、回什麼
lib/parse.ts                    LLM 解析（可抽換的 Parser 介面）與程式端驗證
lib/split.ts                    分攤換算（純函式）
lib/balance.ts                  差額計算（純函式）
lib/ledger.ts                   所有帳本資料存取，每個函式都要帶 ledgerId
lib/reply.ts                    回覆文字與按鈕，轉成 LINE 訊息物件
lib/line.ts                     LINE Messaging API 的包裝
lib/db.ts                       資料庫連線與 webhook 事件去重
db/schema.sql                   資料表
tests/parse.fixtures.ts         解析測試訊息集
```

換模型或換 LLM 供應商只需要改 `lib/parse.ts`。

## 部署

1. **資料庫**：在 Supabase 或 Neon 建一個 Postgres，把連線字串填進 `.env` 的 `DATABASE_URL`，執行 `npm run db:schema`。
2. **Vercel**：匯入這個 repo，在專案設定填入 `.env.example` 列的四個環境變數，部署。
3. **LINE Developers Console**：Webhook URL 填 `https://<你的網域>/api/line/webhook`，打開「Use webhook」，按 Verify 確認回應 200。
4. **LINE Official Account Manager**：關閉自動回應訊息，打開「接受邀請加入群組或多人聊天室」。
5. 建一個群組，邀請伴侶和分帳君加入。bot 會先問「沒講怎麼分的時候，要怎麼處理？」，兩個人再各傳一則訊息就可以開始記帳。
