# 記帳君（LINE 情侶記帳 bot）

完整規格在 `docs/spec.md`。規格與本檔衝突時，以本檔為準（本檔記錄規格書之後才定的事）。

## 這是什麼

加進 LINE 群組的記帳 bot：兩個人用口語記共同支出，bot 追蹤誰墊了多少，傳「結算」時回答差額。
目前只有作者與伴侶使用，之後免費開放給其他情侶。

## 已經定案的事

- LINE 官方帳號名稱：記帳君（原名分帳君）。Messaging API 已啟用，自動回應與歡迎訊息已關閉。
- LLM：OpenAI 的 GPT-6 Luna（目前最便宜的一檔）。模型 ID 請對照 OpenAI 官方模型列表確認，不要憑印象寫；
  用結構化輸出（JSON schema）。`lib/parse.ts` 要寫成可抽換的介面，換模型或換供應商只改一個檔案。
- 資料庫：標準 Postgres，不使用 Supabase 或 Neon 專屬功能，兩家都要能接。
- 部署：Next.js Route Handler，部署在 Vercel。
- 沒講分法時依帳本的 `default_split` 設定處理（half 一律對半／ask 每次問；null 當作 ask）。
  作者自己的帳本會選 half。
- 記帳、刪除、修改的回覆不顯示差額；只有「結算」和還款的回覆顯示差額。
- 範圍：做到規格書的 M2（第一版），另外加做了一對一的個人帳本與月報圖表（2026-11-30 決定，見 `docs/decisions.md`）。
  其他第二批、第三批的功能不要做。

## 工作方式

- 無人看管時不要停下來問問題。遇到規格沒寫的決定，選最合理的做法，並記在 `docs/decisions.md`
  （一行一個決定：做了什麼、為什麼）。
- 差額計算與分攤換算寫成不碰資料庫的純函式，並有單元測試。這兩塊算錯的代價最高。
- 所有資料存取都必須帶 `ledger_id`，包在 `lib/ledger.ts`。
- LLM 只把一句話轉成固定結構；不算錢、不碰資料庫、不接收 userId 或 groupId。
- 測試不可以呼叫真的 LINE 或真的 LLM：LLM 用假的實作替換，另外保留一份
  `tests/parse.fixtures.ts`（20 則左右的測試訊息與期望輸出），之後填了 API key 才用真的模型跑。
- 金鑰只從環境變數讀，並提供 `.env.example`。不要把任何金鑰寫進程式或提交進 repo。
- 每完成一個里程碑就 commit 一次；全部完成後開一個 PR，說明做了什麼、哪些還沒用真的服務驗證過。

## 開工前要對照官方文件確認的三件事

規格書的「待決事項」裡，這三項是憑印象寫的，請先查 LINE Developers 官方文件再實作，
並把查到的結果寫進 `docs/decisions.md`：

1. quick reply 按鈕在群組有新訊息後是否會消失（決定分法按鈕用 Flex Message／Buttons template）。
2. reply token 的實際時效。
3. 取得群組成員顯示名稱要用哪一支 API。

## 環境變數(在.env中)

- `LINE_CHANNEL_SECRET`
- `LINE_CHANNEL_ACCESS_TOKEN`
- `DATABASE_URL`
- `OPENAI_API_KEY`