# 記帳君 - Line 記帳機器人
<img width="720" height="585" alt="個人檔案背景圖（搭配 B）@2x" src="https://github.com/user-attachments/assets/ffa3925e-3369-4044-a80e-e31ddce9f60f" />

LINE 上的記帳 bot，用口語記帳。加好友私訊它是你自己的個人帳本；把它加進兩個人的群組，就是共同帳本，它會追蹤誰墊了多少，傳「結算」時回答差額。

**加好友試用：** LINE ID [`@960cvqqy`](https://line.me/R/ti/p/@960cvqqy)（用手機點連結，或在 LINE 搜尋 ID 時連同 `@` 一起輸入）

- 完整規格：[`docs/spec.md`](docs/spec.md)
- 規格之後定的事與工作方式：[`CLAUDE.md`](CLAUDE.md)

## 怎麼用

在一個三人群組（兩位使用者加 bot）裡直接傳訊息：

| 想做的事 | 訊息範例 |
| --- | --- |
| 記一筆 | 晚餐 480 |
| 一次記好幾筆 | 一行一筆，換行分開（最多 5 筆） |
| 補記、幫對方記 | 昨天的計程車 250／他剛付了停車費 100 |
| 指定分法 | 晚餐 480 對半／電影 600 我請／房租 20000 我付 他出七成／午餐 480 我 280 他 200／幫他買耳機 1200 |
| 查差額 | 結算 |
| 個人花費（不影響結算） | 午餐 120 自己的／個人 咖啡 90 |
| 還款 | 還款 2000／已還清 |
| 修正 | 刪掉上一筆／上一筆改成 520 |
| 看這個月每個人花了多少、共同開銷多少、各分類多少（圖表） | 報表／這個月花了多少／上個月花多少 |
| 看某個人自己的分類（圓餅圖） | 在報表卡片上點名字 |
| 改預設分法 | 設定 |

兩個人都要先在群組傳過一則訊息，bot 才認得誰是誰。

### 個人帳本

加記帳君好友後，直接在一對一聊天傳「午餐 120」。這本帳只有你看得到，跟群組的共同帳互不相干。可以記一筆、刪掉或修改上一筆、傳「報表」看這個月的花費；沒有分法、結算和還款。

## 一則訊息怎麼被處理

幾乎每則文字訊息都會經過 LLM，但它只負責把一句話翻成固定格式。算錢、寫資料庫、決定回什麼，都是程式做的。

```mermaid
flowchart LR
    A[群組訊息] --> B[驗簽、去重] --> C[認人] --> D{要問 LLM 嗎}
    D -->|要| E[LLM 轉成固定格式] --> F[程式檢查] --> G[依 intent 處理] --> H[算錢、寫入] --> I[回覆]
    D -.->|「設定」、超過 300 字| G
    style E stroke:#d97706,stroke-width:2px
```

LLM 只出現在橘框那一步。它收到訊息文字、今天日期、對方的名字；拿不到 userId、groupId 和帳本裡的記錄。

中途會停下來的情況：

| 在哪一步 | 情況 | 結果 |
| --- | --- | --- |
| 驗簽、去重 | 簽章不對／LINE 重送的事件 | 拒絕（401）／略過 |
| 認人 | 只認得一個人／群組超過兩人 | 請另一位也傳訊息／說明後離開群組 |
| 程式檢查 | LLM 的輸出不合格（金額、日期、格式） | 回「我沒看懂」，不寫入 |
| 依 intent 處理 | 閒聊／看不懂 | 不回覆／回「我沒看懂」 |

按鈕（改分法、選分法）不經過 LLM，直接由程式處理。

LLM 輸出的十種 intent，程式各做什麼：

| intent | 訊息範例 | 程式做的事 |
| --- | --- | --- |
| `expense` | 晚餐 480 | 記一筆支出。沒講分法時照預設（對半、問你、或算付款人自己的） |
| `split_answer` | 我 300 他 180 | 把分法套到還沒選分法的那一筆 |
| `repayment` | 還款 2000 | 記一筆還款，回覆目前差額 |
| `settle_all` | 已還清 | 從目前差額算出金額，記一筆少付的人還給多付的人 |
| `balance` | 結算 | 算出誰該轉多少給誰 |
| `report` | 這個月花了多少 | 算出那個月的總額、每週與各分類的金額，畫成圖表卡 |
| `delete_last` | 刪掉上一筆 | 刪掉最近一筆。有指名項目時，對得上才刪 |
| `edit_last` | 上一筆改成 520 | 改金額，分攤照原本的分法重算 |
| `chat` | 今天好累 | 不回覆 |
| `unknown` | 晚餐（沒有金額） | 回「我沒看懂」，不寫入資料 |

分類（餐飲、日用品、交通、居住、娛樂、旅遊、其他）由 LLM 在 `expense` 時一併填好並存進資料庫，月報的分類統計用的就是它。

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
| `npm run preview:cards` | 印出每種卡片的 Flex JSON，貼到 [Flex Message Simulator](https://developers.line.biz/flex-simulator/) 預覽版面 |
| `npm run validate:cards` | 請 LINE 檢查卡片格式是否合法（只檢查、不送訊息）。改了 `lib/reply.ts` 的卡片後跑一次 |
| `npm run db:schema` | 把 `db/schema.sql` 套到 `DATABASE_URL`。可以重複執行 |

## 程式結構

```text
app/api/line/webhook/route.ts   Next.js Route Handler：讀原始 body 與簽章
lib/webhook.ts                  驗簽、去重、呼叫 handler、用 reply token 回覆
lib/handler.ts                  每個事件要做什麼、回什麼
lib/parse.ts                    LLM 解析（可抽換的 Parser 介面）與程式端驗證
lib/split.ts                    分攤換算（純函式）
lib/balance.ts                  差額計算（純函式）
lib/report.ts                   月報統計（純函式）
lib/pie.ts                      圓餅圖的比例與扇形（純函式）；圖片由 app/api/pie 產生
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
5. 建一個群組，邀請伴侶和記帳君加入。bot 會先問「沒講怎麼分的時候，要怎麼處理？」，兩個人再各傳一則訊息就可以開始記帳。
