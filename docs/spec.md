# LINE 情侶記帳 Bot 規格書

Nov 30, 2026 · @Emily

## 概要

這是一個加進 LINE 群組的記帳機器人：兩個人用自然語言記共同支出，bot 追蹤誰墊了多少，並回答餘額與花費問題。

- **使用者**：先是作者與伴侶自己用，之後免費開放給其他情侶。
- **使用場所**：一個專門記帳的三人群組（兩位使用者加 bot）。群組裡每則訊息都視為給 bot 的，不需要喚醒詞。
- **定位**：side project，不收費、不做金流。

### 設計原則

1. **記一筆最多一則訊息加一次點擊。** 記一筆帳最多只要兩個動作：傳一則訊息（例如「晚餐 480」），需要時再點一個按鈕選分法。步驟再多，就會懶得記。
2. **沒講分法時，照帳本的設定處理。** 訊息沒講這筆怎麼分時，bot 照這本帳的設定處理：設成「一律對半」就直接記成對半，回覆附「改分法」按鈕；設成「每次問我」就跳按鈕問。這個設定在 bot 第一次進群組時問一次，之後可以改。
3. **每次回覆都複述解析結果。** bot 每次都把它聽懂的內容講回來，例如「已記：晚餐 480，Emily 付，各 240」。它聽錯時當下就看得到，說「刪掉上一筆」就能重來。
4. **架構照多帳本設計，功能照自己需要做。** 程式底層一開始就當作會有很多對情侶、各自一本帳來寫：一個群組一本帳，資料互不相通，之後開放給別人不用重寫。但只有別人用才需要的功能（新手引導、隱私說明、刪除帳本、用量上限）先不做。
5. **核心互動只用 reply。** LINE bot 傳訊息有兩種：回覆使用者剛傳的訊息（reply，不算則數），和 bot 主動傳（推播，免費方案每月 200 則）。記帳、查詢、看圖表都設計成「使用者先傳、bot 才回」，所以不吃額度，也不會因為額度用完而不能用。

## 範圍

第一版只做到「兩個人能每天用它記帳並知道差額」，其餘依試用結果再排。

| 批次 | 內容 |
| --- | --- |
| 第一版 | 記支出（當下記、補記）、全部分法、初始設定（沒講分法時一律對半或每次問）、改分法按鈕、查差額、還款、刪除與修改上一筆 |
| 第二批 | 重複記帳偵測、每月固定支出、拍照記帳、旅行等專案標籤、圖表（LIFF 網頁） |
| 第三批 | 外幣、公費（共同錢包）作為付款來源、agent 主動分析與月報 |
| 不做 | 收費、金流串接、銀行或發票載具自動匯入、獨立 App、三人以上分帳 |

## 使用情境

第一版涵蓋下列情境；「我」指傳訊息的人，「他」指帳本裡的另一位成員。

| 類別 | 情境 | 訊息範例 |
| --- | --- | --- |
| 記帳時機 | 結帳當下記 | 晚餐 480 |
| 記帳時機 | 事後補記 | 昨天的計程車 250 |
| 記帳時機 | 幫對方記 | 他剛付了停車費 100 |
| 分法 | 對半 | 晚餐 480 對半 |
| 分法 | 請客（付款人全額負擔） | 電影 600 我請 |
| 分法 | 按比例 | 房租 20000 我付 他出七成 |
| 分法 | 指定金額 | 午餐 480 我 280 他 200 |
| 分法 | 純代墊（對方全額負擔） | 幫他買耳機 1200 |
| 分法 | 沒講 | 晚餐 480（依帳本設定：直接記成對半，或 bot 詢問） |
| 修正 | 刪除上一筆 | 刪掉上一筆 |
| 修正 | 修改上一筆 | 上一筆改成 520 |
| 結算 | 查差額 | 結算／現在誰欠誰 |
| 結算 | 還款（全額或部分） | 還款 2000／我轉給他 2000 |

第二批之後才處理的情境：一則訊息多筆、拍收據、兩人重複記同一筆、退款、固定支出、專案帳、外幣、公費、有第三人同桌。

## 訊息互動規格

使用者不需要記格式：金額加項目即可，其他資訊用口語補充，由 LLM 解析。

### 解析預設值

| 欄位 | 訊息沒提到時 |
| --- | --- |
| 付款人 | 傳訊息的人 |
| 日期 | 今天（Asia/Taipei） |
| 分法 | 依帳本設定：一律對半，或進入詢問流程 |
| 分類 | 由 LLM 從項目推斷，推不出來填「其他」 |
| 幣別 | 新台幣，金額為整數元 |

### 記帳成功的回覆

```
已記：晚餐 480
Emily 付，各 240
```

- 第一行複述項目與金額，第二行複述付款人與分法。記帳的回覆不顯示差額，要看差額時傳「結算」。
- 差額一律寫成「某人多付 N」，不用「某人欠某人」。
- 對半遇到奇數金額時，多出的 1 元算付款人的。

帳本設為「一律對半」而訊息沒講分法時，這則回覆會多附一個「改分法」按鈕。

### 初始設定

每本帳有一個「預設分法」設定，決定訊息沒講怎麼分時 bot 怎麼做。

1. bot 被加進群組時建立帳本，並回覆一則帶兩個按鈕的訊息：「沒講怎麼分的時候，要怎麼處理？」
2. 按鈕為：一律對半、每次問我。任一成員點了就存到帳本上，bot 回覆確認。
3. 還沒選之前先當作「每次問我」，不會默默記成對半。
4. 之後傳「設定」，bot 再回覆同一則訊息，可以重選。「設定」由程式直接比對文字，不經過 LLM。

只問這一題，避免第一次用就要填問卷。按鈕的 postback 資料格式為 `setting:default_split:<half|ask>`。作者自己的帳本預計選「一律對半」。

### 分法未指定時

沒講分法時的處理依帳本的預設分法而定。

- **設為「一律對半」**：直接記成對半、狀態為已確認，回覆附「改分法」按鈕（postback 資料為 `resplit:<entry_id>`）。點了之後 bot 回覆下方同樣的四個選項，選了就改掉這筆的分法。
- **設為「每次問我」**：走下面的流程。

1. bot 把這筆存成待確認，回覆一則帶四個按鈕的訊息：「晚餐 480，Emily 付。怎麼分？」
2. 按鈕為：對半、算 Emily 的、算對方的、自訂。按鈕文字用成員的顯示名稱，不用「我」「他」，因為兩個人都看得到同一則訊息。
3. 任一成員點按鈕後，bot 把這筆改為已確認並回覆結果。
4. 點「自訂」時，bot 回覆「請輸入比例或金額，例如：我 300 他 180」，下一則訊息套用到這筆待確認。

分法按鈕直接做在 bot 的訊息裡（LINE 的 Flex Message 或 Buttons template 格式），所以會一直留在聊天記錄裡，隨時可以點。

- **點按鈕不會在群組多出一則訊息。** 按鈕用的是 postback 動作：被點時，LINE 悄悄把一段資料傳給 bot，群組畫面不變。
- **那段資料的格式是** `split:<entry_id>:<half|payer|other|custom>`，意思是「選分法：哪一筆帳：選了哪種」。例如 `split:abc123:half` 代表 abc123 這筆選對半；payer 是算付款人的，other 是算另一人的，custom 是自訂。
- **不用 quick reply（浮在輸入框上方的另一種按鈕）。** 就目前所知，群組一有新訊息它就會消失，對方剛好傳話就點不到。這點尚未實測，見待決事項。

### 查詢與修正

| 訊息 | bot 的動作 | 回覆範例 |
| --- | --- | --- |
| 結算／餘額／誰欠誰 | 計算已確認記錄的差額，並說明誰轉多少給誰可以結清 | 結算：Emily 多付 1,240。對方轉 1,240 給 Emily 即可結清 |
| 還款 2000 | 記一筆還款，付款人是傳訊者，收款人是另一人 | 已記：Emily 還款 2,000。目前差額：對方多付 760 |
| 刪掉上一筆 | 把該帳本最近一筆標為已刪除 | 已刪除：晚餐 480 |
| 上一筆改成 520 | 修改最近一筆的金額，分攤依原分法重算 | 已修改：晚餐 480 → 520，各 260 |

### 看不懂時

- 解析結果為 unknown，或缺金額：回覆「我沒看懂，可以再說一次嗎？例如：晚餐 480」，不寫入任何資料。
- 還有待確認的記錄時，在任何回覆後面加一行提醒：「還有 1 筆沒選分法：晚餐 480」。

## 處理流程與狀態

每則訊息只走一次 webhook 就回覆完畢；沒講分法的支出依帳本設定處理：一律對半就直接存為已確認；每次問我則先存成待確認，這段期間不計入差額。

（流程圖，文字版）

- 初始設定（每本帳一次）：bot 被加進群組 → 詢問沒講分法時怎麼辦 → 存下選擇（一律對半／每次問我）
- 之後每次記帳：使用者傳訊息 → 驗簽與去重 → LLM 解析 → 要問分法？
  - 不用（有講分法，或帳本設為一律對半）→ 存為已確認 → 回覆結果
  - 要（沒講分法，且帳本設為每次問我）→ 存為待確認，回覆按鈕 → 成員點按鈕 → 改為已確認 → 回覆結果
- 查詢、修改、刪除與還款不走這個分支：解析後直接處理並回覆。

圖中強調的那一格，是整個流程裡唯一需要使用者多做一步的地方，只有帳本設為「每次問我」時才會走到。

### 步驟

1. LINE 把群組事件 POST 到 webhook。用 Channel secret 驗證 `X-Line-Signature`，不符就回 401。
2. 用事件的 `webhookEventId` 去重，處理過的直接回 200。LINE 可能重送同一個事件。
3. 依事件類型分流：bot 被加入群組時建立帳本並詢問預設分法；文字訊息進入解析；postback 進入分法確認、改分法或設定。
4. 登記成員：第一次看到某個 userId 時，用群組成員 API 取得顯示名稱並寫入 members。帳本已有兩位成員時，第三人的訊息不處理，回覆說明目前只支援兩人。
5. 這個帳本若有一筆正在等自訂分法的記錄，先嘗試把這則訊息當成分法套用上去。
6. 其餘文字訊息交給 LLM 解析成固定結構，再用程式驗證（金額為正整數、分攤合計等於金額）。驗證不過視同看不懂。
7. 依意圖寫入或查詢資料庫。支出沒講分法時，帳本設為一律對半就以對半存為已確認，設為每次問我就存為待確認。
8. 意圖是結算或還款時，計算差額。
9. 用 reply token 回覆。同一事件的所有訊息放進同一次 reply 呼叫，因為 token 只能用一次。

### 記錄狀態

| 狀態 | 意義 | 計入差額 |
| --- | --- | --- |
| pending | 已記下但還沒選分法 | 否 |
| confirmed | 分法已確定 | 是 |
| deleted | 使用者刪除，保留資料不顯示 | 否 |

刪除一律用狀態標記，不真的刪資料，之後才有辦法做「復原」和除錯。

### 時效

reply token 要在收到事件後很短的時間內用掉（約一分鐘內）。LLM 呼叫設 10 秒逾時，逾時就回覆「處理逾時，請再傳一次」，不改用推播補送。

## 資料模型

四張表：帳本、成員、記錄、已處理事件。所有查詢都以 `ledger_id` 為條件，這是之後開放給別人用時的隔離邊界。

```sql
create table ledgers (
  id          text primary key,              -- LINE groupId
  default_split text check (default_split in ('half', 'ask')),  -- 沒講分法時：half 一律對半、ask 每次問；null 表示還沒選，當作 ask
  created_at  timestamptz not null default now()
);

create table members (
  ledger_id     text not null references ledgers(id),
  line_user_id  text not null,
  display_name  text not null,
  joined_at     timestamptz not null default now(),
  primary key (ledger_id, line_user_id)
);

create table entries (
  id            uuid primary key default gen_random_uuid(),
  ledger_id     text not null references ledgers(id),
  kind          text not null check (kind in ('expense', 'repayment')),
  status        text not null default 'confirmed'
                check (status in ('pending', 'confirmed', 'deleted')),
  awaiting_custom_split boolean not null default false,
  payer_id      text not null,
  amount        integer not null check (amount > 0),   -- 新台幣整數元
  item          text,
  category      text,
  shares        jsonb,                -- {"<line_user_id>": 240, ...}；pending 時為 null
  occurred_on   date not null,
  raw_text      text not null,        -- 使用者原始訊息
  created_by    text not null,        -- 傳訊息的人，可能不是付款人
  created_at    timestamptz not null default now(),
  foreign key (ledger_id, payer_id) references members (ledger_id, line_user_id)
);

create index entries_ledger_idx on entries (ledger_id, status, created_at desc);

create table webhook_events (
  id           text primary key,      -- LINE webhookEventId
  received_at  timestamptz not null default now()
);
```

### shares 欄位的規則

- 支出：記錄每位成員該負擔的金額，合計必須等於 `amount`。
- 還款：只有一個鍵，是收款人，值等於 `amount`。
- 存金額不存比例。比例在寫入時就換算成金額，之後改規則不會影響舊資料。

| 情況 | payer\_id | shares |
| --- | --- | --- |
| 晚餐 480，A 付，對半 | A | A: 240, B: 240 |
| 電影 600，A 請客 | A | A: 600 |
| 幫 B 買耳機 1200，A 付 | A | B: 1200 |
| 房租 20000，A 付，B 出七成 | A | A: 6000, B: 14000 |
| A 還款 2000 給 B | A | B: 2000 |

### 差額計算

對帳本內每一筆 confirmed 記錄：付款人的淨額加上 `amount`，`shares` 裡每個人的淨額減去他的分攤金額。算完後淨額為正的人就是多付的人，兩人的淨額一正一負、絕對值相同。

支出和還款用同一條公式，不需要分開處理。資料量小，每次查詢直接全部加總即可，不用另存餘額。

### 保留 raw\_text 的原因

解析一定會出錯。留著原始訊息，之後可以回頭查某筆為什麼記錯，也可以在改了 prompt 之後重跑舊訊息驗證。

## LLM 解析

LLM 只負責把一句話轉成固定結構，不碰資料庫、不算錢；所有金額計算和寫入都由程式做。

### 輸出結構

```ts
type Parsed = {
  intent:
    | 'expense'       // 記一筆支出
    | 'repayment'     // 還款
    | 'balance'       // 查差額
    | 'delete_last'   // 刪除上一筆
    | 'edit_last'     // 修改上一筆金額
    | 'split_answer'  // 只講了分法，用來回答待確認的那筆
    | 'unknown';
  amount: number | null;          // 新台幣整數
  item: string | null;
  category: '餐飲' | '日用品' | '交通' | '居住' | '娛樂' | '旅遊' | '其他' | null;
  payer: 'sender' | 'other' | null;   // 相對於傳訊息的人
  split:
    | { type: 'unspecified' }
    | { type: 'half' }
    | { type: 'sender_all' }      // 傳訊者全額負擔
    | { type: 'other_all' }       // 另一人全額負擔
    | { type: 'ratio'; sender_ratio: number }            // 0 到 1
    | { type: 'amounts'; sender_amount: number; other_amount: number };
  date: string | null;            // YYYY-MM-DD
};
```

付款人和分法都用「傳訊者／另一人」表示，不讓模型輸出名字或 userId。程式再依這則訊息是誰傳的換成實際成員，這樣模型不需要知道任何個人資料。

訊息沒講分法時，模型一律輸出 unspecified。要不要當成對半由程式依帳本設定決定，模型不需要知道這個設定，prompt 也不用分兩套。

### 解析 prompt

```text
你是一個記帳訊息解析器。使用者是一對共用帳本的伴侶，會在 LINE 群組裡用口語記錄共同支出。
把使用者的訊息轉成指定的 JSON 結構，只輸出 JSON，不要輸出其他文字。

今天是 {today}（時區 Asia/Taipei）。

規則：
1. 「我」指傳訊息的人，輸出 sender。「他」「她」「對方」「你」以及另一位成員的名字（{other_name}）指另一人，輸出 other。
2. 沒提到誰付錢時，payer 填 sender。
3. 沒提到怎麼分時，split 一律填 {"type":"unspecified"}。絕對不要自行假設對半。
4. 分法的判斷：
   - 「對半」「平分」「AA」「一人一半」→ half
   - 「我請」「算我的」→ sender_all；「他請」「算他的」「幫他買」「幫他墊」→ other_all
   - 「他出七成」→ ratio，sender_ratio 填 0.3；「我出六成」→ ratio，sender_ratio 填 0.6
   - 「我 280 他 200」→ amounts
5. 金額是新台幣整數。訊息裡沒有金額的支出或還款，intent 填 unknown。
6. 日期：沒提到填 null；「昨天」「上週五」這類說法換算成 YYYY-MM-DD。
7. 「還款」「還他」「轉給他」「他還我」是 repayment，payer 是付出錢的那一方。
8. 「結算」「餘額」「誰欠誰」「差多少」是 balance。
9. 「刪掉上一筆」「剛剛那筆不算」是 delete_last；「上一筆改成 520」是 edit_last，amount 填新金額。
10. 訊息只有分法、沒有金額和項目（例如「對半」「我 300 他 180」）時，intent 填 split_answer。
11. 閒聊、看不懂、或不確定時，intent 填 unknown。寧可填 unknown 也不要猜。

範例：
「晚餐 480」→ {"intent":"expense","amount":480,"item":"晚餐","category":"餐飲","payer":"sender","split":{"type":"unspecified"},"date":null}
「昨天計程車 250 他付 對半」→ {"intent":"expense","amount":250,"item":"計程車","category":"交通","payer":"other","split":{"type":"half"},"date":"{yesterday}"}
「電影 600 我請」→ {"intent":"expense","amount":600,"item":"電影","category":"娛樂","payer":"sender","split":{"type":"sender_all"},"date":null}
「房租 20000 我付 他出七成」→ {"intent":"expense","amount":20000,"item":"房租","category":"居住","payer":"sender","split":{"type":"ratio","sender_ratio":0.3},"date":null}
「我轉給他 2000」→ {"intent":"repayment","amount":2000,"item":null,"category":null,"payer":"sender","split":{"type":"unspecified"},"date":null}
「現在誰欠誰」→ {"intent":"balance","amount":null,"item":null,"category":null,"payer":null,"split":{"type":"unspecified"},"date":null}
「今天好累」→ {"intent":"unknown","amount":null,"item":null,"category":null,"payer":null,"split":{"type":"unspecified"},"date":null}
```

### 程式端的驗證

- 用 zod 之類的工具驗證結構，不合就視為 unknown。
- ratio 換算金額時四捨五入到整數，差額的 1 元算付款人的。
- amounts 的兩個金額加起來不等於總額時，回覆「金額加起來不是 480，請再確認」，不寫入。
- 第 3 條規則是最容易失敗的地方。準備 20 則左右的測試訊息，改 prompt 或換模型時重跑一次。

## 技術架構與選型

整個系統是一支 serverless webhook 加一個 Postgres，沒有常駐服務。

| 元件 | 選擇 | 理由 |
| --- | --- | --- |
| Webhook | Next.js Route Handler，部署在 Vercel | 熟悉的技術；之後的 LIFF 圖表頁可以放同一個專案 |
| LINE 串接 | 官方 `@line/bot-sdk` | 驗簽、reply、取得成員資料都有包好 |
| 資料庫 | Supabase 或 Neon 的免費 Postgres | 用量極小；JSONB 適合存分攤金額 |
| 解析 | 任一家支援結構化輸出的 LLM，選小而快的模型 | 任務單純，速度比能力重要 |
| 驗證 | zod | 同一份 schema 可同時給 LLM 和程式用 |
| 圖表（第二批） | LIFF 網頁 | 互動圖表比靜態圖片好讀，也是前端強項 |

### 環境變數

- `LINE_CHANNEL_SECRET`：驗證 webhook 簽章
- `LINE_CHANNEL_ACCESS_TOKEN`：呼叫 reply 與成員 API
- `DATABASE_URL`
- LLM 的 API key

### 訊息費用

LINE 只對主動推播計算則數，reply 不算（[LINE Developers 的說明](https://developers.line.biz/en/tips/2026/05/28/how-to-count-messages/)）。免費方案每月有 200 則推播額度。第一版完全不用推播，這個額度留給第三批的月報。

### 建議的程式結構

```text
app/api/line/webhook/route.ts   驗簽、去重、分流
lib/parse.ts                    呼叫 LLM、zod 驗證
lib/ledger.ts                   寫入記錄、計算差額
lib/reply.ts                    組回覆文字與按鈕
lib/db.ts                       資料庫連線
tests/parse.test.ts             解析測試訊息集
```

把差額計算和分攤換算寫成不碰資料庫的純函式，方便單獨測試。這兩塊算錯的代價最高。

## LINE 後台設定步驟

設定分散在兩個後台：LINE Official Account Manager（帳號本身）和 LINE Developers Console（API 金鑰與 webhook）。以下選項名稱可能隨改版略有不同，以實際畫面為準。

1. 在 LINE Official Account Manager 建立一個官方帳號，方案選免費的輕用量。
2. 在帳號的「設定」裡啟用 Messaging API，並選擇或建立一個 provider。
3. 到 LINE Developers Console 打開這個 channel，記下 Channel secret，並發行一組長期的 Channel access token。
4. 部署 webhook 後，把網址填進 Webhook URL，打開「Use webhook」，按 Verify 確認回應 200。
5. 回到 Official Account Manager 的「回應設定」：關閉自動回應訊息，確認 webhook 為開啟。否則內建的自動回覆會跟 bot 的回覆一起出現。
6. 在「帳號設定」的功能切換裡，打開「接受邀請加入群組或多人聊天室」。預設是關的。
7. 用個人帳號把這個官方帳號加為好友。
8. 建立一個群組，邀請伴侶和這個官方帳號加入。
9. 在群組裡傳「測試 100」，確認 bot 有回覆。

## 多帳本與隱私

第一版就按多帳本寫，這樣別人把 bot 拉進自己的群組時會自動得到一本獨立的帳，不需要改程式。

### 現在就做

- **帳本以 groupId 識別**，成員存在資料庫，程式裡不寫死任何 userId。
- **每一個查詢都帶 `ledger_id` 條件。** 把資料存取包在 `lib/ledger.ts`，函式簽章強制要求 ledgerId，避免漏寫。
- **LLM 只收到訊息文字和另一位成員的顯示名稱**，不傳 userId、groupId 或歷史記錄。
- **bot 只處理群組訊息。** 有人私訊時回覆使用說明，不建立帳本。

### 開放給別人之前再做

- **新手引導**：bot 加入群組時傳一則說明，列出三個最常用的訊息範例。
- **隱私說明**：用一頁寫清楚存了什麼、訊息會送到哪一家 LLM、怎麼刪除整本帳。
- **刪除帳本**：bot 被踢出群組或使用者要求時，能清掉該帳本所有資料。
- **成本上限**：每個帳本每天的 LLM 呼叫次數設上限。不收費的前提下，別人的每一則訊息都是作者出錢。
- **非記帳群組的處理**：別人可能把 bot 拉進平常聊天的群組，這時每則閒聊都會送去解析。需要決定是要求專用群組，還是加上喚醒詞模式。

## 里程碑

每個階段都以「兩個人實際在用」為完成標準，沒有排日期。

| 階段 | 內容 | 完成的定義 |
| --- | --- | --- |
| M0 打通 | 官方帳號、webhook、群組內能收發訊息 | 在群組傳任何文字，bot 原文回覆 |
| M1 記帳 | 解析、寫入、初始設定與兩種分法模式、差額 | 用它記滿一天的支出，差額與手算一致 |
| M2 修正與結算 | 刪除、修改上一筆、還款、待確認提醒 | 連續用兩週，沒有需要進資料庫手動改的情況 |
| M3 第二批 | 重複偵測、固定支出、拍照、專案標籤、LIFF 圖表 | 依兩週試用的觀察結果挑順序 |
| M4 開放 | 引導、隱私說明、刪除帳本、成本上限 | 一對朋友在沒有口頭說明的情況下能開始用 |

M0 到 M1 是第一個週末的範圍。M2 做完就是規格書所說的第一版。

## 待決事項

下列幾點我沒有實測或還沒有足夠資訊決定，開工時需要確認。

- [ ] **按鈕用哪種訊息類型。** 規格寫的是 Flex Message 或 Buttons template，因為就我所知 quick reply 的按鈕在群組有新訊息進來後就會消失，對方剛好傳了話就點不到。這點請在 M1 實測。
- [ ] **LINE 後台的實際選項名稱。** 設定步驟是憑既有知識寫的，沒有對照目前的畫面。
- [ ] **reply token 的實際時效。** 規格假設約一分鐘，實作時以 LINE 官方文件為準。
- [ ] **用哪一家 LLM。** 需求是結構化輸出穩定、回應在幾秒內。用測試訊息集比較兩三個小模型再決定。
- [ ] **「修改上一筆」指的是誰的上一筆。** 目前定義為整本帳最近一筆，不分是誰記的。兩人同時記帳時可能刪錯，試用後再看要不要改成「自己記的最近一筆」。
- [ ] **待確認要不要有期限。** 目前只提醒、不自動處理。

### 試用兩週要觀察的事

這些觀察決定第二批的優先順序，以及預設分法的設定要不要調整。

1. 實際上哪一種分法最常用？如果某個分類八成以上都是同一種，就值得做「依分類記住常用分法」。
2. 詢問分法的那一步，會不會煩到讓人懶得記？
3. 兩個人記帳的頻率差多少？有沒有一方幾乎不記？
4. 是當下記還是晚上補記？漏記的通常是哪種支出？
5. 解析錯誤出現在哪些說法？把這些訊息加進測試集。
6. 多久看一次差額？多久真的轉帳結清一次？