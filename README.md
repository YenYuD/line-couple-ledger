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

## 一則訊息怎麼被處理

幾乎每則文字訊息都會經過 LLM，但它只負責把一句話翻成固定格式。算錢、寫資料庫、決定回什麼，都是程式做的。

```mermaid
flowchart TD
    A["LINE 群組裡的訊息<br/>例如「晚餐 480」"] -->|LINE 呼叫 webhook| B[驗簽章、擋掉重複事件]
    B -->|通過| C["認出是誰傳的<br/>第一次說話時登記進帳本"]
    C -->|兩個人都登記了| D["程式先看一眼<br/>有兩種訊息不送給 LLM"]
    D -->|其他所有文字| E["LLM（gpt-6-luna）<br/>把一句話轉成固定格式<br/>不算錢、不碰資料庫"]
    E -->|"intent、金額、項目、分類、<br/>付款人、分法、日期"| F["程式檢查 LLM 的輸出<br/>金額是正整數、日期真的存在、格式正確"]
    F -->|合格| G[依 intent 決定要做什麼]
    G -->|記帳、還款、刪改、結算| H["程式算分攤與差額，寫入資料庫<br/>每一筆查詢都帶著這個群組的帳本編號"]
    H -->|文字或按鈕| I[回覆到群組]

    B -.-> B1["簽章不對：拒絕（401）<br/>LINE 重送的事件：略過"]
    C -.-> C1["只認得一個人：請另一位也傳訊息<br/>第三個人：不處理"]
    D -.-> D1["「設定」：直接問預設分法<br/>超過 300 字：不回覆"]
    F -.-> F1["不合格：當作看不懂<br/>回「我沒看懂」，不寫入資料"]
    G -.-> G1["閒聊（chat）：不回覆<br/>看不懂（unknown）：回「我沒看懂」"]
```

實線是一則記帳訊息走的主線，虛線是中途離開的情況。LLM 只出現在一格：

- **收到**：訊息文字、今天日期、對方的名字。
- **拿不到**：userId、groupId、帳本裡的記錄。

按鈕（改分法、選分法）不走這條線，直接由程式處理。

LLM 輸出的九種 intent，程式各做什麼：

| intent | 訊息範例 | 程式做的事 |
| --- | --- | --- |
| `expense` | 晚餐 480 | 記一筆支出。沒講分法時照預設（對半或問你） |
| `split_answer` | 我 300 他 180 | 把分法套到還沒選分法的那一筆 |
| `repayment` | 還款 2000 | 記一筆還款，回覆目前差額 |
| `settle_all` | 已還清 | 從目前差額算出金額，記一筆少付的人還給多付的人 |
| `balance` | 結算 | 算出誰該轉多少給誰 |
| `delete_last` | 刪掉上一筆 | 刪掉最近一筆。有指名項目時，對得上才刪 |
| `edit_last` | 上一筆改成 520 | 改金額，分攤照原本的分法重算 |
| `chat` | 今天好累 | 不回覆 |
| `unknown` | 晚餐（沒有金額） | 回「我沒看懂」，不寫入資料 |

分類（餐飲、日用品、交通、居住、娛樂、旅遊、其他）由 LLM 在 `expense` 時一併填好並存進資料庫，但第一版還沒有任何功能讀它。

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
