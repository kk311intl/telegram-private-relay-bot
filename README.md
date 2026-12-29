# Telegram Private Relay Bot

[中文](#zh) · [日本語](#ja) · [English](#en)

Version: v1.11.0 · License: [GPL-3.0-only](LICENSE)

<a id="zh"></a>

## 中文

轉送 Telegram 私訊，讓管理者透過 Bot 回覆。可選擇話題模式（Topic，每位使用者一個話題）或管理者私訊模式。使用 Cloudflare Workers 與 D1，無需常駐主機。

### AI 部署提示詞

把倉庫連結和以下提示詞交給能讀取檔案、執行命令的 AI 程式助理。登入、BotFather 操作和安全輸入仍由你完成。

> 我沒有程式經驗。請閱讀 README，直接帶我部署這個 Telegram 私訊轉送 Bot。由你處理檔案、命令、本機設定與驗證；我只做登入、BotFather、授權及安全輸入。每次說明我需要做的一個操作，確認結果後繼續。
>
> 先檢查作業系統、Node.js 24 以上、pnpm、Windows 的 PowerShell 7，以及 Cloudflare／Telegram 準備狀態。只問缺少的選項：新建或沿用部署、管理端及預設語言 `zh`／`ja`／`en`、話題模式或管理者私訊模式。歡迎、封鎖、節流、無法轉送提示，以及訊息間隔可自訂；未指定就用安全預設。缺少工具時先引導我安裝。
>
> 使用我的 Worker、D1 和 Bot，透過 `tools/` 安全取得管理者與群組 ID。依下方流程完成依賴、測試、`wrangler.jsonc`、`vars.BOT_LANGUAGE`、資料庫遷移、Secrets／Variables 和 Worker 部署。新部署確認 `/ready` 成功後才註冊 Webhook；既有部署先辨識資源、備份 D1，再沿用原設定和憑證。
>
> 遵守下方公開內容規則。Token 僅透過本機安全輸入或 Secret 欄位處理，不放入聊天、輸出或 Git；私有資料留在受 Git 忽略的位置。未經我要求，不覆寫既有設定、重建資源、輪替憑證、刪除還原備份、改寫程式、推送 GitHub 或建立 Release／tag。
>
> 一般訊息直接轉送，答題驗證預設關閉；垃圾訊息用關鍵字黑名單處理。升級時先套用所有待執行的資料庫遷移，並用測試帳號確認 `/start` 顯示歡迎與語言按鈕、歡迎訊息的按鈕可切換並保存三語偏好、一般訊息直接轉送；再由管理者在「過濾設定 → 關鍵字」加入測試詞，確認含該詞的訊息不轉送且自動封鎖，最後在封鎖清單解除測試帳號並移除測試詞。
>
> 最後檢查 `/health`、`/ready`、Webhook 和安全探針，指導我用非管理者帳號完成私訊往返測試。管理者私訊 `/start` 開啟選單，再點「處理狀態」確認。遇到阻礙時說明原因及下一個操作，不把未驗證項目當作完成。交付 Bot 連結、Worker 網址、模式、語言、驗證結果與憑證保管位置，不顯示秘密值。

### 準備

- Node.js 24 以上、pnpm、Cloudflare 帳號和 Telegram Bot Token；Windows 腳本另需 PowerShell 7。本機測試使用 [--test-isolation](https://nodejs.org/api/cli.html#--test-isolationmode) 與 `node:sqlite`。
- 話題模式需要啟用話題的超級群組，Bot 須有傳送訊息、管理話題及刪除訊息權限；封鎖時刪除話題需要刪除訊息權限，缺少時只封鎖、不刪話題。
- `tools/*.ps1` 使用 Windows DPAPI 儲存本機加密憑證，只能由同一 Windows 使用者環境解密，不能當作跨機可攜的憑證。其他系統可直接使用 Wrangler 並自行安全管理 Token；首次部署完成後，也可以改用下方的 GitHub Actions 部署，不需要 Windows。

### 部署

以下是**新部署**流程，在工程目錄的 PowerShell 7 執行；不要直接套用到既有部署。更新既有 Bot 時，先備份 D1、沿用原設定與憑證、套用尚未執行的 資料庫遷移，再用 `--keep-vars` 部署。不要重新建立 D1，也不要為更新文件而重新註冊 Webhook 或輪替 Secret。

```powershell
pnpm install --frozen-lockfile
pnpm run check
if (-not (Test-Path -LiteralPath wrangler.jsonc)) {
    Copy-Item wrangler.jsonc.example wrangler.jsonc
}
```

先在 `wrangler.jsonc` 設定自己的 Worker 名稱、D1 名稱及 `vars.BOT_LANGUAGE`（`zh`、`ja` 或 `en`，預設 `zh`）。這是管理端及尚未選擇語言的使用者所用語言；使用者可在同一 Bot 內自行切換三語，不會改變管理端語言，也不會翻譯聊天內容。

新 Bot 尚未註冊 Webhook 時，先用自己的 Telegram 帳號私訊該 Bot 傳送 `/start`，再執行 `./tools/Get-TelegramUserId.ps1` 取得並確認自己的數字 `ADMIN_USER_ID`。腳本隱藏輸入 Bot Token、不保存它；若顯示多個候選 ID，請確認哪個帳號是自己。已有 Webhook 的部署則從現有設定取得 ID，不要用 [getUpdates](https://core.telegram.org/bots/api#getupdates)。

```powershell
if (-not (Test-Path -LiteralPath private-credentials/cloudflare-token.dpapi)) {
    ./tools/Save-CloudflareToken.ps1
}
./tools/Test-CloudflareToken.ps1
# 只有新資料庫才執行下一行：
./tools/Invoke-WithCloudflareToken.ps1 d1 create YOUR_D1_NAME
```

把建立資料庫後傳回的 `database_id` 填回 `wrangler.jsonc`，再執行：

```powershell
./tools/Invoke-WithCloudflareToken.ps1 d1 migrations apply BOT_DB --remote --config wrangler.jsonc
./tools/Invoke-WithCloudflareToken.ps1 deploy --keep-vars --config wrangler.jsonc
```

這次先建立 Worker；尚未填齊必要設定時 `/ready` 回傳 503 是預期結果，先不要註冊 Webhook。使用部署命令回傳的 HTTPS 根網址，將下方 `YOUR_WORKER.YOUR_SUBDOMAIN` 換成自己的值；腳本會自行加上 `/webhook`。

Cloudflare API Token 需要該帳戶的 Workers Scripts Edit 和 D1 Edit 權限。加密副本只留在本機 `private-credentials/`；保存腳本不覆寫既有副本，明確更新才加 `-Force`。[keep_vars](https://developers.cloudflare.com/workers/wrangler/configuration/#source-of-truth) 保留控制台中未被設定檔明確覆蓋的變數，不能阻止錯誤設定覆蓋原值。

在 Cloudflare Worker 的 Variables and Secrets 設定：

| 名稱 | 類型 | 說明 |
|---|---|---|
| `BOT_TOKEN` | Secret | 從 BotFather 取得 |
| `WEBHOOK_SECRET` | Secret | 使用下方腳本產生，與註冊 Webhook 使用同一值 |
| `ADMIN_USER_ID` | Text | 管理者的數字 Telegram User ID |
| `ADMIN_GROUP_ID` | Text，可選 | 啟用話題的超級群組 ID；省略則使用管理者私訊模式 |
| `BOT_LANGUAGE` | Text，可選 | `zh`／`ja`／`en`，預設 `zh`；與設定檔 `vars.BOT_LANGUAGE` 一致 |
| `WELCOME_MESSAGE` | Text，可選 | 覆蓋該部署語言的 `/start` 歡迎訊息 |
| `BLOCKED_MESSAGE` | Text，可選 | 覆蓋封鎖使用者收到的提示 |
| `RATE_LIMIT_MESSAGE` | Text，可選 | 覆蓋傳送過快提示 |
| `UNSUPPORTED_MESSAGE` | Text，可選 | 覆蓋訊息無法轉送提示 |
| `BLOCK_REPLY_LAST_LINE` | Text，可選 | 覆蓋封鎖回覆的最後一行，最多 1000 字 |
| `MESSAGE_INTERVAL_SECONDS` | Text，可選 | 一般訊息間隔，預設 2 秒，範圍 0–60 |
| `TIME_ZONE` | Text，可選 | 自動封鎖通知與封鎖清單的時區，IANA 名稱如 `Asia/Taipei`，預設 `UTC` |

未設定的提示訊息使用對應語言的預設翻譯；自訂文字只覆蓋部署語言，最多 4096 字元，其他語言仍使用內建翻譯。這四種文字只能用變數修改；訊息間隔也能在「過濾設定」用按鈕修改，按鈕的設定優先於變數。[排程](https://developers.cloudflare.com/workers/configuration/cron-triggers/)在 `triggers.crons` 設定；範例 `* * * * *` 每分鐘執行，用來刪除到期的管理選單、檢查已註銷的帳號，並在每日 03:17 UTC 清理舊資料。改成其他排程時，每次執行都會做這三件事，選單會較晚刪除，帳號檢查也會變慢（每次最多 20 人）；關閉排程則全部停用。

```powershell
if (-not (Test-Path -LiteralPath private-credentials/telegram-webhook-secret.dpapi)) {
    ./tools/New-WebhookSecret.ps1
}
./tools/Copy-WebhookSecret.ps1
# 貼入 Cloudflare 的 WEBHOOK_SECRET、填齊上表並儲存後：
Set-Clipboard $null
./tools/Invoke-WithCloudflareToken.ps1 deploy --keep-vars --config wrangler.jsonc
Invoke-RestMethod 'https://YOUR_WORKER.YOUR_SUBDOMAIN.workers.dev/ready'
# /ready 成功後才註冊：
./tools/Register-TelegramWebhook.ps1 -WorkerUrl 'https://YOUR_WORKER.YOUR_SUBDOMAIN.workers.dev'
```

最後一個腳本會隱藏輸入 Bot Token，並訂閱 `message`、`edited_message` 和語言按鈕所需的 `callback_query`。已有 Secret 時，`New-WebhookSecret.ps1` 會拒絕覆寫；若要輪替，須同步更新 Cloudflare Secret 和 Telegram Webhook。

不知道群組 ID 時，先省略 `ADMIN_GROUP_ID` 以管理者私訊模式完成部署及 Webhook 註冊，再由管理者在啟用話題的目標群組傳送 `/start`，把回覆的 ID 填入 `ADMIN_GROUP_ID` 並儲存部署。Webhook 尚未註冊時，也可在群組傳 `/start` 後執行 `./tools/Get-TelegramChatIds.ps1`。已有 Webhook 時不要用 `getUpdates` 查 ID。

### 用 GitHub Actions 部署（選用）

首次部署和 Webhook 註冊完成後，可以改由 `.github/workflows/deploy.yml` 部署。每次 push 和 Pull Request 都會跑測試；測試通過後，只有 `main` 會套用 D1 migration 並部署 Worker。`production` environment 有設 required reviewer 時，會先等核准再部署；沒設就直接部署。

1. 在倉庫建立 `production` environment，部署分支限定為 `main`。想在每次部署前確認，就把自己設為 required reviewer；只有一位維護者時，不要勾選 “Prevent self-review”。
2. 在該 environment 加入 Secrets：
   - `CLOUDFLARE_API_TOKEN`：只給這個帳戶的 Workers Scripts 和 D1 編輯權限。
   - `CLOUDFLARE_ACCOUNT_ID`。
   - `D1_DATABASE_ID`。
   - 選填 `HEALTH_BASE_URL`：沒用 workers.dev 網址時，用來做部署後檢查。
3. 選填的 environment Variables：
   - `WORKER_NAME`、`D1_DATABASE_NAME`：預設跟 `wrangler.jsonc.example` 相同。
   - `WORKER_VARS`：要由部署寫入的一般變數，JSON 格式，例如 `{"TIME_ZONE":"Asia/Tokyo"}`。沒寫到的變數會保留 Cloudflare 上的值，所以管理者 ID 等設定可以繼續只放在 Cloudflare。
4. 在倉庫 Variables 加 `CLOUDFLARE_DEPLOY` = `true`，啟用部署 job。

`BOT_TOKEN`、`WEBHOOK_SECRET` 仍是 Cloudflare Secret，不要放進 GitHub。公開倉庫的 Actions 日誌任何人都看得到：部署前，workflow 會先遮蔽 workers.dev 網址再印出日誌；私密值請只放在 Secrets，GitHub 會自動遮蔽。workflow 不會備份 D1；有 migration 時，日誌會先印出套用前的 UTC 時間，必要時可以用 D1 Time Travel 還原到那個時間點。

### 使用方式

使用者私訊 Bot；話題模式由管理者在對應話題回覆，管理者私訊模式須直接回覆 Bot 轉來的訊息。支援文字、可複製的一般媒體、相簿，以及文字／媒體說明的編輯同步，不支援替換媒體。

除了解除封鎖用 `/unblock USER_ID`，其他操作都從 `/start` 的按鈕進行。傳其他指令也只會開啟同一個選單，不會轉送給對方。`/start` 依傳送的位置顯示：

| 位置 | 顯示內容 |
|---|---|
| 使用者私訊 Bot | 歡迎訊息與語言按鈕 |
| 管理者私訊 Bot，或管理群組的 General | 管理選單：過濾設定、封鎖回覆、封鎖清單、處理狀態、使用說明 |
| 管理群組的使用者話題 | 使用者資訊，下方是封鎖與關閉話題按鈕 |
| 管理者私訊中，回覆 Bot 轉來的訊息 | 該使用者的資訊與封鎖按鈕 |

- **封鎖與關閉話題**：按鈕在每個話題開頭的使用者資訊下方；私訊模式則在每位使用者的資訊下方。較早開的話題沒有按鈕時，開啟一次管理選單，就會替最近 10 個未封鎖的話題補上。封鎖要再按一次確認。
- **解除封鎖**：在封鎖清單點一下對方的 ID 複製，再於私訊或管理群組任一處傳送 `/unblock USER_ID`；也可點封鎖通知上的按鈕。這個指令不列在輸入框旁的選單。
- **開關類設定**：通知、訊息類型、AI 與門檻直接點按鈕切換。
- **開關**：按鈕直接顯示「開啟」或「關閉」，點一下就切換；過濾設定的「AI 判斷」則點開後再切換。
- **需要打字的設定**：關鍵字、正則與回覆文字，點按鈕後選單會變成輸入提示，**直接傳送內容**即可（不必回覆），10 分鐘內有效。按「返回」、改點其他按鈕或傳送指令就會取消。
- **自動刪除**：選單和你叫出選單的指令，會在約 10 分鐘後刪除；操作選單會重新計時。通知、轉送的訊息、使用者資料卡與一般使用者的訊息不會刪。Bot 在管理群組需要刪除訊息權限。

按鈕與輸入只接受管理者操作。

管理權限只認 `ADMIN_USER_ID`。管理者在私訊或管理群組傳送 `/start`，會更新預設使用者選單及本人可見的管理選單（只有 `/start`），並為一般 HTTPS Webhook 補訂閱 `callback_query`；自訂憑證的 Webhook 須自行更新訂閱。選單不會在每則訊息重設。

話題模式的群組無法使用時（Bot 被移出、被禁言或失去權限、群組關閉話題功能或已不存在），使用者訊息與相簿會改轉到管理者私訊，附上使用者資料；對方不會收到錯誤提示。管理者在私訊回覆或編輯這些轉來的訊息即可送回，並私訊收到「群組無法使用」與原因，每小時最多一則。自動封鎖通知發不到 General 時也改發私訊。群組修復後，新訊息自動回到話題，無須切換設定。單一話題被關閉或刪除仍照原方式重開或重建；Telegram 暫時錯誤交給重試，不改走私訊。

一般用戶的指令選單只顯示 `/start`，歡迎訊息下的按鈕可選中文、English、日本語；偏好會保存。每次 `/start` 也更新本人選單，移除舊項目。未選語言時沿用部署預設，不依 Telegram 語言自動切換。正常聊天重用既有使用者查詢，不多讀寫 D1；只在選語言時保存偏好。升級前套用 `0007_user_language.sql`。開啟歡迎訊息時會自動確認按鈕訂閱，每個暖 Worker 只檢查一次；管理者 `/start` 更新預設選單及管理選單。

關閉話題不會封鎖使用者；新訊息會優先重開原話題，找不到話題才另建。要停止接收訊息請用封鎖。管理者回覆失效對照、舊話題或錯誤位置時會收到「未送出」提示；話題無法發送提示時改私訊管理者。

處理狀態顯示近 24 小時的處理數與 Webhook 待處理數，排除查詢本身，並顯示最近成功轉送距今多久及近 24 小時最近異常的簡短原因。這些資訊只在手動查詢時從既有紀錄讀取，不新增輪詢、資料表或排程；轉送時間以仍保留的對照為準。

### 傳訊限制

在「過濾設定」修改，保存在 D1，不必重新部署。

- **傳訊間隔**：同一位使用者兩則訊息的最短間隔，可選 0、2、5、10、30 秒，0 是不限制。

<a id="zh-quiz"></a>

**答題驗證**（預設關閉）：開啟後，第一次傳訊的人要先答對一題兩位數加法，才能聯絡管理者。題目隨機產生，選單只有開關。

- 答錯一次就自動封鎖，和其他自動封鎖一樣會發封鎖通知與封鎖回覆；題目會先提醒對方。誤封時在封鎖清單解除，之後不用再答題。
- 題目送出後 5 秒內傳來的其他文字不算作答（通常是對方還沒看到題目）；圖片等非文字訊息也不算。題目 10 分鐘內有效，逾時換一題。題目沒有成功送達時會重新出題，不封鎖。
- 答對前的訊息不轉送也不保存，答對後請對方重新傳送。
- 已轉送過訊息、管理者回覆過或解除過封鎖的人不用回答。
- 答對前仍會比對關鍵字、AI 黑名單與正則，命中就封鎖；訊息類型與 AI 判斷在答對後才檢查，可減少 AI 用量。

這只能擋住不會答題的自動程式，擋不住真人或有針對性的程式。

### 關鍵字黑名單

一般使用者直接傳訊即可；需要時可開啟[答題驗證](#zh-quiz)。使用者的文字、媒體說明、隱藏在文字下的連結、訊息按鈕、顯示名稱或轉貼來源含黑名單中任一關鍵字時，Bot 不轉送，並自動封鎖該使用者（預設不回覆，可在「封鎖回覆」設定）。比對不分大小寫與全半形，忽略不可見字元；英文與數字須整個單字相符（`ad` 不會命中 `address`），中日文沒有詞的邊界，出現即算，太短的中文詞可能誤擋。封鎖後 1 小時內不回應，之後沿用一般封鎖提示；誤判時在封鎖清單解除。使用者把已轉送的訊息編輯成含關鍵字時，同樣不同步並封鎖。相簿逐則判斷，觸發封鎖後其餘項目不再轉送，已送出的不撤回。

在「過濾設定 → 關鍵字」查看、加入、移除或清空名單；加入與移除可一次輸入多個，用逗號分隔（半形、全形都可以）。最多 500 個、每個 30 字以內，重複的自動略過；清單每頁最多顯示 100 個。名單保存在 D1，修改無須重新部署。

每次自動封鎖會發一則通知，列出觸發的關鍵字、時間、名稱、使用者名稱、User ID，並附解除封鎖按鈕；話題模式發到管理群組的 General，私訊模式發給管理者。同一人只在被封鎖的那一次通知，不轉送原訊息內容。可在過濾設定開關，設定保存在 D1；關閉通知不影響自動封鎖。通知發送失敗只記錄日誌，不影響封鎖。封鎖清單由新到舊分頁列出所有封鎖中的使用者與封鎖原因（關鍵字、正則、訊息類型、AI 信心度或手動封鎖；舊版封鎖的沒有原因）。時間依 `TIME_ZONE` 顯示，未設定則為 UTC。

用量：名單在每個暖 Worker 的記憶體快取 1 分鐘，正常訊息最多每分鐘多讀一筆設定；比對新增的欄位只在記憶體內進行，不增加 D1 用量。處理修改的 Worker 立即生效，其他 Worker 最遲 1 分鐘。命中時只寫入一筆封鎖並發一則通知，不建立話題或對照。沒有新增依賴、服務或排程；每個 Webhook 的既有去重寫入仍會消耗額度，這不是抗流量攻擊服務。

黑名單只擋陌生人：管理者回覆過某位使用者（話題或私訊回覆送達對方）之後，或解除過封鎖的使用者，之後的訊息不再比對關鍵字，避免正常對話中提到相同字詞時被誤封。手動封鎖不受影響。

封鎖預設不回覆對方。在「封鎖回覆」可設定自動封鎖當下回給對方的一則訊息（可多行，最多 1000 字，例如嘲諷或說明），並可開關；最後一行自動加上「基於系統自動判定 你已被封鎖」，只能用 `BLOCK_REPLY_LAST_LINE` 變數修改。關閉時保留內容，重新輸入內容會自動開啟；設定保存在 D1。手動封鎖不回覆對方。

### 其他反垃圾規則

以下規則和關鍵字一樣，只檢查管理者還沒回覆過、也沒解封過的使用者。命中時不轉送、自動封鎖，並發同樣的封鎖通知，通知會寫出觸發原因。

- **直接封鎖的訊息類型**：投票／測驗（`poll`）、待辦清單（`checklist`）、帶按鈕的訊息（`buttons`，通常經由其他 Bot 發出）、聯絡人名片（`contact`），預設全部封鎖，點按鈕切換「封鎖」或「放行」。
- **正則規則**：一次加一條（JavaScript 正則語法，最多 30 條、每條 200 字），依清單編號移除，也可全部清空。比對範圍和關鍵字相同，比對前已轉小寫、統一全半形並去除不可見字元，適合抓拆字或變形，例如 `加\s*[v微薇]`。規則只由管理者設定；過於複雜的正則可能拖慢處理。
- **AI 判斷**：上述規則都沒命中時，把陌生人的文字或說明連同顯示名稱交給 [Workers AI](https://developers.cloudflare.com/workers-ai/)（`@cf/meta/llama-3.1-8b-instruct-fast`）判斷，信心度達門檻（預設 70%）就封鎖。用按鈕開關，門檻可選 60%、70%、80%、90%。Wrangler 設定須綁定 `"ai": { "binding": "AI" }`（範例已包含），沒綁定時自動停用。逾時、錯誤或免費額度用完時照常轉送；編輯過的訊息不再判斷。小模型可能誤判，誤封時在封鎖清單解除。訊息內容會送到 Cloudflare 的 Workers AI 處理，用量計入 Workers AI 的每日免費額度。
- **AI 黑名單**：獨立於關鍵字黑名單，只有 AI 能寫入，管理者可以刪除或清空。AI 判斷以 80% 以上信心度封鎖陌生人時，會再問一次 AI，從那則訊息的原文或顯示名稱挑最多 2 個廣告片語加入（通常 4 到 10 字）；之後的陌生人命中這些詞就直接封鎖，不必再用 AI 判斷。太短的詞、問候與日常用語、「长期合作」這類一般商業用語、單一英文單字、既有關鍵字已涵蓋的詞不收。封鎖通知會列出新加的詞。刪掉的詞 AI 不會再加；解除封鎖某人時，從他學到的詞也會移除。最多 100 個，滿了淘汰最舊的。「AI 自動加詞」可關閉（預設開啟），關閉後名單內的詞仍會攔截。

任何封鎖（自動或手動）都會刪除該使用者的話題；手動封鎖的確認改發到 General。解封後對方再傳訊息，會開新的話題。

規則與類型檢查都在記憶體內進行，不增加 D1 用量。

升級前套用 `0008_keyword_blocklist.sql`、`0009_block_notice.sql`、`0010_group_fallback.sql`、`0011_keyword_exemption.sql`、`0012_spam_filters.sql`、`0013_ai_keywords.sql`、`0014_input_prompts.sql`、`0015_block_reply_switch.sql`、`0016_custom_settings.sql`、`0017_ai_threshold_steps.sql`、`0018_blocked_messages.sql`、`0019_menu_messages.sql`、`0020_message_deletions.sql` 與 `0021_account_checks.sql`，並把 `triggers.crons` 改成 `* * * * *`；`0021` 記錄每位使用者的帳號檢查時間，升級後會立刻開始第一輪檢查並刪除已註銷帳號的資料；`0020` 記錄待刪除的管理選單，取代 `0019`；`0018` 新增自動封鎖原文的留存；`0017` 把先前的 AI 門檻進位到新的選項（例如 65% 變成 70%）；`0016` 新增傳訊間隔與答題驗證的設定，答題驗證預設關閉，不受舊設定影響；`0015` 新增封鎖回覆的開關，既有內容維持開啟；`0014` 記錄正在等待輸入的設定；`0013` 新增 AI 黑名單並預設開啟 AI 加詞；`0012` 預設開啟四種訊息類型的封鎖與 AI 判斷；`0011` 會把已被管理者回覆過的既有使用者設為免比對。v1.3 的舊算術驗證已移除，舊的 `CAPTCHA_ENABLED` 變數會被忽略；舊資料欄位保留不刪。升級時仍在答題的使用者之後直接轉送，暫存的第一則訊息不再補送。

### 資料與限制

D1 保存路由所需的 User ID、顯示名稱／使用者名稱、話題／訊息 ID、語言偏好與處理狀態；正常轉送的訊息不保存文字，任何訊息都不保存媒體本體。觸發自動封鎖的那則訊息會把 Telegram 傳來的完整內容（文字、連結、按鈕、傳送者資料）存進 D1 的 `blocked_messages`，供部署者備查，180 天後由排程清理刪除；Bot 不提供查詢，封鎖後的其他訊息與手動封鎖不留存。開啟 AI 判斷時，陌生人的文字會送到 Cloudflare Workers AI 判斷；AI 黑名單會保存從垃圾訊息挑出的短詞與來源 User ID。管理端會看到使用者基本資料，這不是匿名服務；話題也不是獨立閱讀權限，管理群組只應加入可信任成員。

**已註銷帳號**：每位使用者每 24 小時用 `getChat` 查一次，每分鐘最多 20 人。確認帳號已註銷時，刪除該使用者在 D1 的資料、封鎖狀態與訊息對照；自動封鎖原文仍保留到 180 天，AI 黑名單與 Telegram 話題也保留。查詢失敗或回報找不到對話不算註銷，資料不會刪除。

儲存資料由部署者管理；Bot 不提供使用者自行清除資料的功能。Telegram 兩端已有的聊天訊息與既有備份需另行管理。封鎖狀態保留至管理者解除或帳號註銷；處理狀態不能替代真人收發測試。

超過 30 天的轉送對照會在下一次排程清理刪除；對照過期後，舊訊息編輯及管理者私訊模式的回覆可能無法路由。若 Telegram 已轉送卻沒有返回結果，重試仍可能重複送達；先核對兩端再決定重送。保存對照失敗時會重試保存，再嘗試撤回副本；兩者都失敗則停止自動重送並提示發送者。

處理重試耗盡時，Bot 會盡力通知原發送者停止重試；重複更新不會重複觸發通知。提示不代表確定未送達，請先向對方確認。Telegram 不可用時通知也可能失敗；提示失敗不會重啟原訊息的轉送。

### 驗證與排查

```powershell
Invoke-RestMethod 'https://YOUR_WORKER.YOUR_SUBDOMAIN.workers.dev/health'
Invoke-RestMethod 'https://YOUR_WORKER.YOUR_SUBDOMAIN.workers.dev/ready'
./tools/Get-TelegramWebhookInfo.ps1
./tools/Test-WorkerRuntime.ps1 -WorkerUrl 'https://YOUR_WORKER.YOUR_SUBDOMAIN.workers.dev'
```

`/ready` 檢查設定與 D1 結構，不檢查 Telegram 權限。正式環境探針會送安全的測試更新並清除其 D1 紀錄，但不會驗證 Telegram 實際收發；仍須用非管理者帳號實測「私訊 → 管理端收到 → 管理者回覆 → 使用者收到」。若使用自訂設定檔，探針也須加上 `-Config '你的設定檔路徑'`，以清理正確的 D1。

- `/ready` 回傳 503：核對必填設定、`BOT_DB` 綁定及 資料庫遷移，不要刪除資料庫來修復。
- Webhook 回傳 403：核對 Cloudflare 與 Telegram 使用同一個 `WEBHOOK_SECRET`，不要直接重產 Secret。
- 收不到訊息或選單不完整：查看處理狀態與 Webhook 錯誤，確認管理者／群組 ID、Bot 群組權限與回覆位置；管理者再私訊 `/start` 更新選單。

### 公開內容邊界

公開倉庫只放共用程式、必要文件、授權和去識別範例。實際設定、ID／網址、憑證（含 DPAPI 檔）、使用者資料、D1 匯出、備份與運行紀錄留在私有位置；截圖和錯誤輸出也須去識別。推送前檢查差異與歷史，`.gitignore` 不會移除已提交的內容。整理公開檔案不等於刪除本機憑證或還原備份。

### 授權

本專案採 [GPL-3.0-only](LICENSE)。Topic 分流概念參考 [Roddy-D/cloudflare-telegrambot](https://github.com/Roddy-D/cloudflare-telegrambot)。

<a id="ja"></a>

## 日本語

Telegram の個別チャットを管理者へ転送し、Bot を通して返信できます。ユーザーごとにトピックを作るトピックモードと、管理者個別チャットモードを選べます。Cloudflare Workers と D1 で動作し、常時稼働のサーバーは不要です。

### AI デプロイ用プロンプト

リポジトリのリンクと以下のプロンプトを、ファイルの読み取りとコマンド実行ができる AI アシスタントに渡してください。ログイン、BotFather、安全な入力は本人が行います。

> プログラミングの経験がありません。README を読み、この Telegram 転送 Bot のデプロイを進めてください。ファイル、コマンド、ローカル設定、検証はあなたが担当し、私はログイン、BotFather、権限の承認、安全な入力だけ行います。必要な操作を一つずつ案内し、結果を確認してから次に進んでください。
>
> OS、Node.js 24 以降、pnpm、Windows なら PowerShell 7、Cloudflare／Telegram の準備状況を確認してください。未決定の項目だけ質問してください：新規か既存か、管理側と既定の言語 `zh`／`ja`／`en`、トピックモードか管理者個別チャットモードか。開始時・ブロック時・送信頻度制限時・転送不可の案内、送信間隔は任意で変更し、指定がなければ安全な既定値を使ってください。不足するツールは導入を案内してください。
>
> 私の Worker、D1、Bot を使い、`tools/` で管理者／グループ ID を安全に取得してください。下の手順で依存関係、テスト、`wrangler.jsonc`、`vars.BOT_LANGUAGE`、データベース移行、Secrets／Variables、Worker のデプロイを進めてください。新規なら `/ready` の成功後に Webhook を登録してください。既存なら対象のリソースを確認して D1 をバックアップし、元の設定と認証情報を使ってください。
>
> 下の公開ルールを守り、Token はローカルの安全な入力か Secret 欄だけで扱い、チャット・出力・Git に含めないでください。私有データは Git の対象外に置きます。依頼なしに既存設定の上書き、リソースの再作成、認証情報の更新、復旧用バックアップの削除、コード変更、GitHub への push、Release／tag の作成をしないでください。
>
> 通常のメッセージはそのまま転送し（質問による確認は既定でオフ）、迷惑メッセージはキーワードのブロックリストで扱ってください。未適用のデータベース移行を先に適用し、テストアカウントで `/start` の案内と言語ボタン、歓迎メッセージのボタンによる3言語の選択と保存、通常メッセージの転送を試してください。その後、管理者が「フィルター設定 → キーワード」でテスト用の語を追加し、その語を含むメッセージが転送されず自動ブロックされることを確認し、最後にブロック一覧でテストアカウントを解除して語を削除してください。
>
> 最後に `/health`、`/ready`、Webhook、安全なプローブを確認し、管理者以外のアカウントで送信と返信を試せるよう案内してください。管理者には Bot との個別チャットで `/start` を送ってもらい、「処理状況」を確認してください。止まったら理由と次の操作を説明し、未確認の項目を完了扱いにしないでください。Bot のリンク、Worker URL、モード、言語、検証結果、認証情報の保管場所をまとめ、秘密の値は表示しないでください。

### 必要なもの

- Node.js 24 以降、pnpm、Cloudflare アカウント、Telegram Bot Token。Windows のスクリプトには PowerShell 7 も必要です。ローカルテストは [--test-isolation](https://nodejs.org/api/cli.html#--test-isolationmode) と `node:sqlite` を使います。
- トピックを使う場合はトピックを有効にしたスーパーグループと、Bot の送信・トピック管理・メッセージ削除権限。ブロック時のトピック削除にはメッセージ削除権限が必要で、ない場合はブロックだけ行いトピックは残ります。
- `tools/*.ps1` は Windows DPAPI で認証情報を暗号化し、元の Windows ユーザー環境でのみ復号できます。他の PC にそのまま持ち運べる認証情報ではありません。他の OS では Wrangler を直接使い、Token を安全に管理してください。初回デプロイ後は、下記の GitHub Actions でもデプロイでき、Windows は不要です。

### デプロイ

以下は**新規デプロイ**の手順で、プロジェクトのディレクトリで PowerShell 7 から実行します。既存の Bot を更新する場合は D1 をバックアップし、元の設定・認証情報を使い、未適用の データベース移行 を適用して `--keep-vars` でデプロイしてください。D1 の再作成や、文書更新のための Webhook 再登録・Secret の変更は不要です。

```powershell
pnpm install --frozen-lockfile
pnpm run check
if (-not (Test-Path -LiteralPath wrangler.jsonc)) {
    Copy-Item wrangler.jsonc.example wrangler.jsonc
}
```

`wrangler.jsonc` に自分の Worker 名、D1 名、`vars.BOT_LANGUAGE`（`zh`、`ja`、`en`。既定は `zh`）を設定します。管理側と未選択ユーザーの言語です。ユーザーは同じ Bot 内で3言語を選べます。管理側の言語や会話の本文は変更しません。

新しい Bot で Webhook を登録する前に、自分の Telegram アカウントから Bot に `/start` を個別チャットし、`./tools/Get-TelegramUserId.ps1` を実行して自分の数字の `ADMIN_USER_ID` を確認します。Bot Token の入力は非表示で、保存されません。候補が複数ある場合は自分のアカウントを確認してください。すでに Webhook がある場合は既存の設定から ID を取得し、[getUpdates](https://core.telegram.org/bots/api#getupdates) は使用しません。

```powershell
if (-not (Test-Path -LiteralPath private-credentials/cloudflare-token.dpapi)) {
    ./tools/Save-CloudflareToken.ps1
}
./tools/Test-CloudflareToken.ps1
# 新しいデータベースを作る場合だけ次の行を実行：
./tools/Invoke-WithCloudflareToken.ps1 d1 create YOUR_D1_NAME
```

返された `database_id` を `wrangler.jsonc` に記入してから実行します。

```powershell
./tools/Invoke-WithCloudflareToken.ps1 d1 migrations apply BOT_DB --remote --config wrangler.jsonc
./tools/Invoke-WithCloudflareToken.ps1 deploy --keep-vars --config wrangler.jsonc
```

まず Worker を作成します。必須の設定が揃うまでは `/ready` の 503 は想定内なので、Webhook はまだ登録しません。下記の `YOUR_WORKER.YOUR_SUBDOMAIN` はデプロイ結果の HTTPS ルート URL に置き換えてください。スクリプトが `/webhook` を追加します。

Cloudflare API Token には対象アカウントの Workers Scripts Edit と D1 Edit が必要です。暗号化したコピーは `private-credentials/` に保存し、保存スクリプトは既存のコピーを上書きしません。意図的に更新する場合だけ `-Force` を使ってください。[keep_vars](https://developers.cloudflare.com/workers/wrangler/configuration/#source-of-truth) は設定ファイルで明示的に上書きされない変数を保持しますが、誤った設定から元の値を保護するものではありません。

Cloudflare Worker の Variables and Secrets に次を設定します。

| 名前 | 種類 | 内容 |
|---|---|---|
| `BOT_TOKEN` | Secret | BotFather で取得 |
| `WEBHOOK_SECRET` | Secret | 下記スクリプトで生成し、Webhook 登録にも同じ値を使用 |
| `ADMIN_USER_ID` | Text | 管理者の数字の Telegram User ID |
| `ADMIN_GROUP_ID` | Text、省略可 | トピックを有効にしたスーパーグループの ID。省略時は管理者への個別チャットを使用 |
| `BOT_LANGUAGE` | Text、省略可 | `zh`／`ja`／`en`。既定は `zh`。`vars.BOT_LANGUAGE` と一致させる |
| `WELCOME_MESSAGE` | Text、省略可 | デプロイ言語の `/start` 応答文を上書き |
| `BLOCKED_MESSAGE` | Text、省略可 | ブロックされたユーザーへの案内を上書き |
| `RATE_LIMIT_MESSAGE` | Text、省略可 | 送信頻度の案内を上書き |
| `UNSUPPORTED_MESSAGE` | Text、省略可 | 転送できないメッセージの案内を上書き |
| `BLOCK_REPLY_LAST_LINE` | Text、省略可 | ブロック時の返信の最後の行を上書き（最大1000文字） |
| `MESSAGE_INTERVAL_SECONDS` | Text、省略可 | 通常メッセージの間隔。既定は 2 秒、範囲は 0–60 |
| `TIME_ZONE` | Text、省略可 | 自動ブロック通知とブロック一覧のタイムゾーン。`Asia/Tokyo` などの IANA 名、既定は `UTC` |

未設定の案内は対応する言語の既定の翻訳を使います。カスタム文はデプロイ言語だけに適用し、最大 4096 文字です。他言語には組み込みの翻訳を使います。この4種類の文言は変数でのみ変更します。送信間隔は「フィルター設定」のボタンでも変更でき、ボタンの設定が変数より優先されます。[クリーンアップのスケジュール](https://developers.cloudflare.com/workers/configuration/cron-triggers/)は `triggers.crons` で設定します。例の `* * * * *` は毎分実行し、期限が来た管理メニューの削除と、削除済みアカウントの確認を行うほか、毎日 03:17 UTC に古いデータを整理します。ほかのスケジュールにすると、実行のたびに3つとも行うため、メニューの削除は遅くなり、アカウントの確認も遅くなります（1回最大20人）。無効にするとすべて停止します。

```powershell
if (-not (Test-Path -LiteralPath private-credentials/telegram-webhook-secret.dpapi)) {
    ./tools/New-WebhookSecret.ps1
}
./tools/Copy-WebhookSecret.ps1
# Cloudflare の WEBHOOK_SECRET に貼り付け、表の必須設定を保存した後：
Set-Clipboard $null
./tools/Invoke-WithCloudflareToken.ps1 deploy --keep-vars --config wrangler.jsonc
Invoke-RestMethod 'https://YOUR_WORKER.YOUR_SUBDOMAIN.workers.dev/ready'
# /ready の成功後に登録：
./tools/Register-TelegramWebhook.ps1 -WorkerUrl 'https://YOUR_WORKER.YOUR_SUBDOMAIN.workers.dev'
```

最後のスクリプトは Bot Token を非表示で入力し、`message` と `edited_message` のみを購読します。既存の Secret は `New-WebhookSecret.ps1` で上書きされません。変更時は Cloudflare Secret と Telegram Webhook を同時に更新してください。

グループ ID が不明なら `ADMIN_GROUP_ID` を省略して管理者個別チャットモードでデプロイ・Webhook 登録を済ませ、管理者が対象のトピック付きグループで `/start` を送ります。返された ID を `ADMIN_GROUP_ID` に設定し、保存・デプロイしてください。Webhook 登録前ならグループで `/start` を送り、`./tools/Get-TelegramChatIds.ps1` を使う方法もあります。登録済みの場合は ID の確認に `getUpdates` を使わないでください。

### GitHub Actions でのデプロイ（任意）

初回デプロイと Webhook 登録が終わったら、`.github/workflows/deploy.yml` でデプロイできます。push と Pull Request のたびにテストが走ります。テストに通ると、`main` でのみ D1 migration を適用して Worker をデプロイします。`production` environment に required reviewer を設定している場合は承認を待ち、設定していなければそのままデプロイします。

1. リポジトリに `production` environment を作り、デプロイ対象ブランチを `main` に限定します。毎回デプロイ前に確認したい場合は自分を required reviewer にします。メンテナーが一人なら “Prevent self-review” はオフにしてください。
2. その environment に Secrets を追加します：
   - `CLOUDFLARE_API_TOKEN`：このアカウントの Workers Scripts と D1 の編集権限だけを付けます。
   - `CLOUDFLARE_ACCOUNT_ID`。
   - `D1_DATABASE_ID`。
   - 任意で `HEALTH_BASE_URL`：workers.dev のアドレスを使わない場合のデプロイ後チェック用です。
3. 任意の environment Variables：
   - `WORKER_NAME`、`D1_DATABASE_NAME`：既定値は `wrangler.jsonc.example` と同じです。
   - `WORKER_VARS`：デプロイで書き込む通常の変数を JSON で指定します（例：`{"TIME_ZONE":"Asia/Tokyo"}`）。書かなかった変数は Cloudflare 上の値が残るので、管理者 ID などは Cloudflare だけに置いたままにできます。
4. リポジトリの Variables に `CLOUDFLARE_DEPLOY` = `true` を追加すると、デプロイ job が有効になります。

`BOT_TOKEN` と `WEBHOOK_SECRET` は引き続き Cloudflare Secret です。GitHub には置かないでください。公開リポジトリの Actions ログは誰でも見られます。workflow はログを出す前に workers.dev のアドレスをマスクします。非公開の値は Secrets にだけ置いてください。GitHub が自動でマスクします。workflow は D1 をバックアップしません。migration がある場合は適用前の UTC 時刻をログに出すので、必要なら D1 Time Travel でその時点に戻せます。

### 使い方

ユーザーは Bot に個別チャットを送ります。管理者は該当トピックで、または管理者個別チャットモードで転送されたメッセージへの返信として返答します。テキスト、コピー可能な通常のメディア、アルバム、テキスト／キャプションの編集同期に対応し、メディアの置換には対応しません。

ブロック解除の `/unblock USER_ID` を除き、操作はすべて `/start` のボタンから行います。ほかのコマンドを送っても同じメニューが開くだけで、相手には転送しません。`/start` は送った場所に合わせて表示します。

| 場所 | 表示内容 |
|---|---|
| Bot との個別チャット（ユーザー） | 開始時のメッセージと言語ボタン |
| Bot との個別チャット（管理者）、または管理グループの General | 管理メニュー：フィルター設定、ブロック時の返信、ブロック一覧、処理状況、使い方 |
| 管理グループのユーザートピック | ユーザー情報と、その下にブロック・トピックを閉じるボタン |
| 管理者の個別チャットで、転送されたメッセージへの返信 | そのユーザーの情報とブロックボタン |

- **ブロックとトピックを閉じる**：ボタンは各トピック先頭のユーザー情報の下にあります。個別チャットモードでは各ユーザー情報の下にあります。以前のトピックにボタンがない場合は、管理メニューを一度開くと、ブロックしていない直近10件に追加します。ブロックは確認のためもう一度押します。
- **ブロック解除**：ブロック一覧で相手の ID をタップしてコピーし、個別チャットか管理グループのどこかで `/unblock USER_ID` を送ります。ブロック通知のボタンも使えます。このコマンドは入力欄横のメニューには表示しません。
- **切り替え式の設定**：通知、メッセージの種類、AI としきい値はボタンで切り替えます。
- **スイッチ**：ボタンに「有効」「無効」を表示し、押すとその場で切り替わります。フィルター設定の「AI 判定」は開いた画面で切り替えます。
- **入力が必要な設定**：キーワード、正規表現、返信文は、ボタンを押すとメニューが入力案内に変わるので、**そのまま内容を送信**します（返信は不要）。10分以内に送信してください。「戻る」、別のボタン、コマンドで取り消せます。
- **自動削除**：メニューと、メニューを開いた管理者のコマンドは約10分後に削除します。メニューを操作すると時間を数え直します。通知、転送したメッセージ、ユーザー情報カード、ユーザーのメッセージは削除しません。管理グループではメッセージ削除権限が必要です。

ボタンと入力を使えるのは管理者だけです。

管理権限は `ADMIN_USER_ID` だけで判定します。管理者が個別チャットか管理グループで `/start` を送ると（表示するのは `/start` だけです）、既定のユーザー用メニューと本人専用の管理メニューを更新し、通常の HTTPS Webhook に `callback_query` を追加します。独自の証明書を使う Webhook は手動で更新してください。メニューはメッセージごとに設定し直しません。

トピックモードのグループが使えない場合（Bot の削除・発言制限・権限の取り消し、トピック機能の無効化、グループの消失）、ユーザーのメッセージとアルバムはユーザー情報付きで管理者の個別チャットに転送し、相手にはエラーを表示しません。管理者は転送されたメッセージに個別チャットで返信・編集すれば相手に届きます。「グループが使えない」旨と原因は1時間に最大1回通知します。自動ブロック通知が General に送れない場合も個別チャットに送ります。グループが復旧すると、新しいメッセージは設定変更なしでトピックに戻ります。個別トピックの終了や削除は従来どおり再開・再作成し、Telegram の一時的なエラーは個別チャットに切り替えず再試行します。

ユーザーのコマンドメニューは `/start` のみです。案内のボタンで中文・English・日本語を選び、設定を保存できます。`/start` は本人の古いメニューも更新します。未選択時はデプロイの既定値を使い、Telegram の言語では自動切り替えしません。通常の会話は既存のユーザー照会を使い、D1 の追加読み書きはありません。更新前に `0007_user_language.sql` を適用してください。案内表示時にボタンの受信設定を自動確認し、稼働中の Worker ごとに一度だけ照会します。管理者の `/start` は既定メニューと管理メニューを更新します。

トピックを閉じてもユーザーはブロックされません。新着時は元のトピックを再開し、見つからない場合にのみ新規作成します。受信を止めるにはブロックしてください。失効した対応情報、古いトピック、誤った場所への管理者の返信には未送信の案内を返します。トピックに案内を送れない場合は管理者へ個別送信します。

処理状況は過去24時間の件数と Webhook の保留件数を示します。自身のリクエストは集計から除き、最後の転送成功からの経過時間と過去24時間の直近のエラー概要を表示します。手動確認時に既存の記録を読むだけで、ポーリング・テーブル・定期処理は追加しません。転送時刻は保存中の対応情報に基づきます。

### 送信の制限

「フィルター設定」のボタンで変更します。D1 に保存するため再デプロイは不要です。

- **送信間隔**：同じユーザーのメッセージ間隔の最短秒数を 0、2、5、10、30 から選びます。0 は制限なしです。

<a id="ja-quiz"></a>

**質問による確認**（既定はオフ）：オンにすると、初めて送信する人は2桁の足し算に正解するまで管理者に連絡できません。問題は毎回ランダムで、メニューにはオン・オフだけがあります。

- 1回でも間違えると自動でブロックし、ほかの自動ブロックと同じくブロック通知とブロック時の返信を送ります。質問文で事前に知らせます。誤ってブロックした場合はブロック一覧で解除すると、以後は質問しません。
- 質問の送信から5秒以内に届いた別のテキストは回答とみなしません（質問を見る前に送ったものがほとんどのため）。画像などテキスト以外も同様です。質問は10分間有効で、過ぎると新しい質問を出します。質問が届かなかった場合は、ブロックせずに質問し直します。
- 正解前のメッセージは転送も保存もしません。正解後に送り直してもらいます。
- 転送済みの人、管理者が返信した人、ブロックを解除した人には表示しません。
- 正解前でもキーワード、AI ブロックリスト、正規表現は照合し、一致すればブロックします。メッセージの種類と AI 判定は正解後に確認するため、AI の使用量を減らせます。

防げるのは質問に答えられない自動プログラムだけで、人や狙いを定めたプログラムは防げません。

### キーワードのブロックリスト

ユーザーはそのまま送信できます。必要なら[質問による確認](#ja-quiz)をオンにできます。テキスト、メディアのキャプション、文字に埋め込まれたリンク、メッセージのボタン、表示名、転送元のいずれかにブロックリストのキーワードが含まれると、Bot は転送せず、そのユーザーを自動でブロックします（既定では返信なし。「ブロック時の返信」で設定可）。大文字小文字・全角半角を区別せず、不可視文字は無視します。英字と数字は単語全体の一致が必要で（`ad` は `address` に一致しません）、中国語・日本語は単語の境界がないため含まれていれば一致し、短すぎる語は誤検知の原因になります。ブロック後1時間は応答せず、その後は通常のブロック通知を使います。誤検知はブロック一覧で解除してください。転送済みメッセージをキーワード入りに編集した場合も同期せずブロックします。アルバムは1件ずつ判定し、ブロック後の残りは転送しません。送信済みの分は取り消しません。

「フィルター設定 → キーワード」で一覧の確認、追加、削除、全削除ができます。追加と削除はカンマ区切り（半角・全角どちらも可）で複数を一度に入力できます。最大500件、各30文字までで、重複は自動で除外します。一覧は1ページに最大100件を表示します。一覧は D1 に保存され、変更に再デプロイは不要です。

自動ブロックのたびに、一致したキーワード、日時、名前、ユーザー名、User ID を、解除ボタン付きで通知します。トピックモードでは管理グループの General、個別チャットモードでは管理者に送ります。通知はブロックした1回だけで、元のメッセージ内容は転送しません。フィルター設定で切り替えられ、設定は D1 に保存されます。通知を無効にしても自動ブロックは続きます。通知の送信失敗はログに記録するだけで、ブロックには影響しません。ブロック一覧はブロック中のすべてのユーザーを新しい順にページ分けし、ブロックの理由（キーワード、正規表現、種類、AI の確信度、手動）とともに表示します。旧バージョンでのブロックには理由がありません。日時は `TIME_ZONE` に従い、未設定なら UTC です。

使用量：一覧は稼働中の Worker ごとに1分間メモリにキャッシュするため、通常メッセージで追加される読み取りは1分に最大1件です。追加した照合項目はメモリ内で処理し、D1 の使用量は増えません。変更を処理した Worker では即時、他の Worker でも1分以内に反映されます。一致時はブロックを1件書き込み通知を1件送るだけで、トピックや対応記録は作りません。依存関係・サービス・定期処理の追加はありませんが、Webhook の既存の重複防止処理は引き続き枠を消費します。大量アクセスを防ぐ仕組みではありません。

ブロックリストは見知らぬ相手だけに適用します。管理者が一度返信した（トピックまたは個別チャットの返信が相手に届いた）ユーザーと、手動で解除したユーザーは、以後キーワードを照合しません。通常の会話で同じ語に触れても誤ってブロックされないためです。手動ブロックは変わりません。

ブロック時は既定で相手に返信しません。「ブロック時の返信」で、自動ブロック時に一度だけ送る返信（複数行可、最大1000文字。皮肉や説明など）を設定でき、オン・オフを切り替えられます。最後の行には「システムの自動判定により、あなたはブロックされました」が自動で付き、変更は変数 `BLOCK_REPLY_LAST_LINE` だけで行えます。オフにしても内容は残り、新しい内容を入力するとオンになります。設定は D1 に保存されます。手動ブロックでは返信しません。

### その他のスパム対策

以下のルールもキーワードと同じく、管理者がまだ返信も解除もしていないユーザーだけを対象にします。一致すると転送せず自動でブロックし、同じブロック通知を送ります。通知にはブロックの理由が入ります。

- **即ブロックするメッセージの種類**：投票／クイズ（`poll`）、チェックリスト（`checklist`）、ボタン付きメッセージ（`buttons`。多くは他の Bot 経由）、連絡先カード（`contact`）。既定ではすべてブロックし、ボタンで「ブロック」と「許可」を切り替えます。
- **正規表現ルール**：1件ずつ追加し（JavaScript の正規表現、最大30件、各200文字）、一覧の番号で削除します。全削除もできます。照合範囲はキーワードと同じで、小文字化・全角半角の統一・不可視文字の除去を行ってから照合するため、`加\s*[v微薇]` のような分割や言い換えの検出に向きます。ルールを設定できるのは管理者だけです。複雑すぎる正規表現は処理を遅くすることがあります。
- **AI 判定**：上のルールに一致しなかった場合だけ、知らない相手のテキストやキャプションと表示名を [Workers AI](https://developers.cloudflare.com/workers-ai/)（`@cf/meta/llama-3.1-8b-instruct-fast`）で判定し、確信度がしきい値（既定70%）以上ならブロックします。ボタンで切り替え、しきい値は 60%・70%・80%・90% から選びます。Wrangler の設定に `"ai": { "binding": "AI" }` が必要で（設定例に含まれています）、バインドがなければ自動で無効になります。タイムアウト、エラー、無料枠超過のときはそのまま転送し、編集後のメッセージは判定しません。小さなモデルなので誤判定があり得ます。誤ってブロックした場合はブロック一覧で解除してください。メッセージ内容は Cloudflare の Workers AI で処理され、使用量は Workers AI の1日の無料枠に計上されます。
- **AI ブロックリスト**：キーワードのブロックリストとは別の一覧で、追加できるのは AI だけ、管理者は削除と全削除ができます。AI 判定が確信度80%以上で知らない相手をブロックすると、もう一度 AI に尋ね、そのメッセージの原文か表示名から広告用の語句を最大2つ（通常4〜10文字）追加します。以後その語に一致した知らない相手は、AI 判定を使わずにブロックします。短すぎる語、あいさつや日常語、「长期合作」のような一般的な商用語、英単語1語だけのもの、既存のキーワードで足りる語は追加しません。追加した語はブロック通知に表示します。削除した語を AI が再び追加することはなく、ユーザーのブロックを解除すると、そこから追加した語も削除します。最大100件で、超えると古いものから消えます。「AI による追加」はオフにでき（既定はオン）、オフでも一覧の語は引き続き有効です。

ブロック（自動・手動とも）すると、そのユーザーのトピックを削除します。手動ブロックの確認は General に送ります。解除後に相手が再度送ると新しいトピックを作ります。

ルールと種類の照合はメモリ内で行い、D1 の使用量は増えません。

更新前に `0008_keyword_blocklist.sql`、`0009_block_notice.sql`、`0010_group_fallback.sql`、`0011_keyword_exemption.sql`、`0012_spam_filters.sql`、`0013_ai_keywords.sql`、`0014_input_prompts.sql`、`0015_block_reply_switch.sql`、`0016_custom_settings.sql`、`0017_ai_threshold_steps.sql`、`0018_blocked_messages.sql`、`0019_menu_messages.sql`、`0020_message_deletions.sql`、`0021_account_checks.sql` を適用し、`triggers.crons` を `* * * * *` に変更してください。`0021` はユーザーごとのアカウント確認日時を記録します。更新後すぐに最初の確認を始め、削除済みアカウントのデータを消去します。`0020` は削除予定の管理メニューを記録し、`0019` を置き換えます。`0018` は自動ブロックのきっかけになったメッセージの保存を追加します。`0017` は以前の AI しきい値を新しい選択肢に切り上げます（65% は 70% になります）。`0016` は送信間隔と質問による確認の設定を追加します。質問による確認は以前の設定に関係なくオフです。`0015` はブロック時の返信のオン・オフを追加し、既存の内容はオンのままです。`0014` は入力待ちの設定を記録します。`0013` は AI ブロックリストを追加し、AI による追加を既定でオンにします。`0012` は4種類のメッセージの即ブロックと AI 判定を既定で有効にします。`0011` は管理者がすでに返信したユーザーを照合対象から外します。従来の計算確認は削除し、古い `CAPTCHA_ENABLED` 変数は無視されます。古いデータ列は残します。更新時に回答待ちだったユーザーはその後そのまま転送され、一時保存された最初のメッセージは自動転送されません。

### データと制限

D1 には転送に必要な User ID、表示名／ユーザー名、トピック／メッセージ ID、言語設定、処理状況を保存します。通常どおり転送したメッセージの本文は保存せず、メディア本体はどのメッセージでも保存しません。自動ブロックのきっかけになったメッセージだけは、Telegram から届いた内容全体（テキスト、リンク、ボタン、送信者情報）を後で確認できるよう D1 の `blocked_messages` に保存し、180日を過ぎると定期クリーンアップで削除します。Bot からは閲覧できず、ブロック後のほかのメッセージと手動ブロックは保存しません。AI 判定を有効にすると、知らない相手のテキストを Cloudflare Workers AI に送って判定します。AI ブロックリストには、スパムから選んだ短い語と元の User ID を保存します。管理側にはユーザーの基本情報が表示され、匿名サービスではありません。トピックは独立した閲覧権限でもないため、管理グループには信頼できるメンバーだけを招待してください。

**削除済みアカウント**：ユーザーごとに24時間に1回 `getChat` で確認します（1分あたり最大20人）。アカウントの削除を確認すると、D1 にあるそのユーザーのデータ、ブロック状態、メッセージの対応情報を削除します。自動ブロック時のメッセージは180日まで残し、AI ブロックリストと Telegram のトピックも残します。確認に失敗した場合や、チャットが見つからないと返された場合は削除済みとみなさず、データは消しません。

保存データはデプロイした管理者が管理し、ユーザー自身による消去機能はありません。Telegram の既存メッセージやバックアップは別途管理してください。ブロックは管理者が解除するか、アカウントが削除されるまで保持します。処理状況の表示は実際の送受信テストの代わりにはなりません。

30 日を超えたメッセージの対応情報は次の定期クリーンアップで削除します。対応が失効すると古いメッセージの編集や管理者個別チャットモードの返信を転送できない場合があります。Telegram のコピー実行後に応答が失われると再試行で重複する可能性があるため、再送前に両側を確認してください。対応の保存は再試行し、失敗時はコピーの取り消しを試みます。両方失敗すると自動再送を止め、送信者に通知します。

再試行の上限に達すると、元の送信者への停止通知を試みます。同じ更新の再配信で通知を繰り返しません。未着が確定したわけではないため、再送前に相手へ確認してください。Telegram が利用できない場合は通知も失敗し得ますが、元のメッセージの転送は再開しません。

### 確認とトラブル対応

```powershell
Invoke-RestMethod 'https://YOUR_WORKER.YOUR_SUBDOMAIN.workers.dev/health'
Invoke-RestMethod 'https://YOUR_WORKER.YOUR_SUBDOMAIN.workers.dev/ready'
./tools/Get-TelegramWebhookInfo.ps1
./tools/Test-WorkerRuntime.ps1 -WorkerUrl 'https://YOUR_WORKER.YOUR_SUBDOMAIN.workers.dev'
```

`/ready` は設定と D1 の構造を確認しますが、Telegram 側の権限は確認しません。運用テストは安全な更新を送信して D1 のテスト行を消去しますが、Telegram での実際の送受信は検証しません。最後に管理者以外のアカウントで「個別チャット → 管理側への到着 → 管理者の返信 → ユーザーへの到着」を確認してください。独自の設定ファイルを使う場合は、テストにも `-Config '設定ファイルのパス'` を指定し、正しい D1 のテスト行を消去してください。

- `/ready` が 503：必須設定、`BOT_DB`、データベース移行 を確認し、修復目的で D1 を削除しないでください。
- Webhook が 403：Cloudflare と Telegram の `WEBHOOK_SECRET` が同じか確認し、安易に再生成しないでください。
- 届かない／メニュー不足：処理状況と Webhook エラー、管理者／グループ ID、Bot の権限、返信場所を確認し、管理者が `/start` を個別チャットしてメニューを更新します。

### 公開する内容

公開するのは共通コード、必要な文書、ライセンス、個人情報を除いた設定例だけです。実際の設定、ID／URL、認証情報（DPAPI ファイルも含む）、ユーザーデータ、D1 エクスポート、バックアップ、運用記録は私有の場所に置き、画像やエラー出力からも不要な情報を除きます。push 前に差分と履歴を確認してください。`.gitignore` は既存のコミットを消しません。公開ファイルの整理で私有の認証情報や復旧用バックアップを削除しないでください。

### ライセンス

このプロジェクトは [GPL-3.0-only](LICENSE) で公開しています。トピックへの振り分けは [Roddy-D/cloudflare-telegrambot](https://github.com/Roddy-D/cloudflare-telegrambot) のアイデアを参考にしました。

<a id="en"></a>

## English

Relay Telegram private messages to an admin, who replies through the bot. Choose topic mode, with one topic per user, or admin private-chat mode. Runs on Cloudflare Workers and D1 without an always-on server.

### AI deployment prompt

Give the repository link and this prompt to an AI coding assistant that can read files and run commands. You handle sign-in, BotFather, and secure input.

> I have no coding experience. Read the README and deploy this Telegram private-message relay bot with me. Handle files, commands, local configuration, and verification. I will handle sign-in, BotFather, permissions, and secure input. Give me one action at a time, check its result, and continue.
>
> Check my OS, Node.js 24 or newer, pnpm, PowerShell 7 on Windows, and Cloudflare/Telegram setup. Ask only for missing choices: new or existing deployment, admin and default language `zh`/`ja`/`en`, and topic mode or admin private-chat mode. Offer optional welcome, blocked-user, rate-limit, and unsupported-message notices, and a message interval; otherwise use safe defaults. Help me install any missing tools.
>
> Use my Worker, D1, and bot, and obtain my numeric admin/group IDs safely with `tools/`. Follow the steps below for dependencies, tests, `wrangler.jsonc`, `vars.BOT_LANGUAGE`, database migrations, Secrets/Variables, and Worker deployment. For a new deployment, confirm `/ready` before registering the webhook. For an existing deployment, identify its resources, back up D1, and reuse its settings and credentials.
>
> Follow the public-content rules below. Handle tokens only through secure local input or Secret fields, never chat, output, or Git; keep private data in Git-ignored locations. Without my request, do not overwrite existing settings, recreate resources, rotate credentials, delete recovery backups, change source code, push to GitHub, or create a Release/tag.
>
> Relay normal messages directly (the question check is off by default); handle spam with the keyword blocklist. Apply all pending database migrations before upgrading. With a test account, verify the welcome and language buttons on `/start`, all three saved language choices, and normal relay. Then have the admin add a test word under Filter settings → Keywords, confirm a message containing it is not relayed and the sender is blocked automatically, and finally unblock the test account in Blocked users and remove the word.
>
> Verify `/health`, `/ready`, webhook status, and the safe runtime probe, then guide me through a real send-and-reply test with a non-admin account. Have the admin send `/start` privately to the bot and open Relay status. If blocked, explain why and give my next action; do not report unverified work as complete. Finish with the bot link, Worker URL, mode, language, checks, and credential storage location, without secret values.

### Requirements

- Node.js 24 or newer, pnpm, a Cloudflare account, and a Telegram Bot Token; the Windows scripts also need PowerShell 7. Local tests use [--test-isolation](https://nodejs.org/api/cli.html#--test-isolationmode) and `node:sqlite`.
- Topic mode requires a supergroup with topics enabled and permission for the bot to send messages, manage topics, and delete messages. Deleting a topic on block needs the delete permission; without it the user is still blocked but the topic stays.
- `tools/*.ps1` encrypt credentials with Windows DPAPI for the original Windows user environment; these files are not portable credentials for another machine. On other systems, use Wrangler directly and manage the token securely. After the first deployment, you can also deploy with GitHub Actions (below), which needs no Windows machine.

### Deploy

The following is for a **new deployment**, using PowerShell 7 in the project directory. To update an existing bot, back up D1, reuse its configuration and credentials, apply pending migrations, and deploy with `--keep-vars`. Do not recreate D1, re-register its webhook, or rotate secrets just to update documentation.

```powershell
pnpm install --frozen-lockfile
pnpm run check
if (-not (Test-Path -LiteralPath wrangler.jsonc)) {
    Copy-Item wrangler.jsonc.example wrangler.jsonc
}
```

Set your Worker and D1 names and `vars.BOT_LANGUAGE` (`zh`, `ja`, or `en`; default `zh`) in `wrangler.jsonc`. This sets the admin language and the default for users who have not chosen one. Users can choose any of the three languages in the same bot; the admin language and conversation content remain unchanged.

For a new Bot, before registering its webhook, send `/start` in a private chat with it from your own Telegram account. Run `./tools/Get-TelegramUserId.ps1` and confirm your numeric `ADMIN_USER_ID`. The script hides the bot Token input and does not save it; if multiple IDs appear, identify your own account. For a deployment with an existing webhook, get the ID from its current configuration instead of using [getUpdates](https://core.telegram.org/bots/api#getupdates).

```powershell
if (-not (Test-Path -LiteralPath private-credentials/cloudflare-token.dpapi)) {
    ./tools/Save-CloudflareToken.ps1
}
./tools/Test-CloudflareToken.ps1
# Run the next line only for a new database:
./tools/Invoke-WithCloudflareToken.ps1 d1 create YOUR_D1_NAME
```

Put the returned `database_id` in `wrangler.jsonc`, then run:

```powershell
./tools/Invoke-WithCloudflareToken.ps1 d1 migrations apply BOT_DB --remote --config wrangler.jsonc
./tools/Invoke-WithCloudflareToken.ps1 deploy --keep-vars --config wrangler.jsonc
```

This first creates the Worker. `/ready` returning 503 is expected until its required settings are complete; do not register the webhook yet. Replace `YOUR_WORKER.YOUR_SUBDOMAIN` below with the HTTPS root URL returned by deployment. The scripts append `/webhook` themselves.

The Cloudflare API Token needs Workers Scripts Edit and D1 Edit for the target account. Its encrypted copy stays under `private-credentials/`; the save script refuses to overwrite it unless you explicitly use `-Force`. [keep_vars](https://developers.cloudflare.com/workers/wrangler/configuration/#source-of-truth) preserves dashboard variables not explicitly overridden by the config; it cannot protect existing values from an incorrect configuration.

Set these under the Worker's Variables and Secrets in Cloudflare:

| Name | Type | Purpose |
|---|---|---|
| `BOT_TOKEN` | Secret | From BotFather |
| `WEBHOOK_SECRET` | Secret | Generated below; use the same value when registering the webhook |
| `ADMIN_USER_ID` | Text | The admin's numeric Telegram User ID |
| `ADMIN_GROUP_ID` | Text, optional | Supergroup ID with topics enabled; omit for admin private-chat mode |
| `BOT_LANGUAGE` | Text, optional | `zh` / `ja` / `en`; default `zh`; keep it consistent with `vars.BOT_LANGUAGE` |
| `WELCOME_MESSAGE` | Text, optional | Overrides the `/start` reply for this deployment language |
| `BLOCKED_MESSAGE` | Text, optional | Overrides the notice sent to blocked users |
| `RATE_LIMIT_MESSAGE` | Text, optional | Overrides the rate-limit notice |
| `UNSUPPORTED_MESSAGE` | Text, optional | Overrides the unsupported-message notice |
| `BLOCK_REPLY_LAST_LINE` | Text, optional | Overrides the last line of the block reply (up to 1000 characters) |
| `MESSAGE_INTERVAL_SECONDS` | Text, optional | Minimum interval for ordinary messages; default 2 seconds, range 0–60 |
| `TIME_ZONE` | Text, optional | Time zone for auto-block notices and the blocked list, as an IANA name such as `Europe/London`; default `UTC` |

Unset notices use the matching language's defaults. Custom text applies only to the deployment language and is limited to 4096 characters; other languages use built-in translations. These four texts can only be changed with variables. The message interval can also be changed under Filter settings in the admin menu, which takes priority over the variable. The [schedule](https://developers.cloudflare.com/workers/configuration/cron-triggers/) is set under `triggers.crons`: the example `* * * * *` runs every minute to delete expired admin menus and check for deleted accounts, and cleans up old data daily at 03:17 UTC. With any other schedule, each run does all three, so menus are deleted later and account checks take longer (up to 20 users per run). Disabling the schedule stops them all.

```powershell
if (-not (Test-Path -LiteralPath private-credentials/telegram-webhook-secret.dpapi)) {
    ./tools/New-WebhookSecret.ps1
}
./tools/Copy-WebhookSecret.ps1
# After pasting into WEBHOOK_SECRET and saving all required settings above:
Set-Clipboard $null
./tools/Invoke-WithCloudflareToken.ps1 deploy --keep-vars --config wrangler.jsonc
Invoke-RestMethod 'https://YOUR_WORKER.YOUR_SUBDOMAIN.workers.dev/ready'
# Register only after /ready succeeds:
./tools/Register-TelegramWebhook.ps1 -WorkerUrl 'https://YOUR_WORKER.YOUR_SUBDOMAIN.workers.dev'
```

The last script prompts for the bot Token without displaying it and subscribes to `message` and `edited_message` only. `New-WebhookSecret.ps1` refuses to overwrite an existing secret. If you rotate it, update the Cloudflare Secret and Telegram webhook together.

If you do not know the group ID, omit `ADMIN_GROUP_ID` to complete deployment and webhook registration in admin private-chat mode. Have the admin send `/start` in the target group with topics enabled, then set the returned ID as `ADMIN_GROUP_ID` and save/deploy. Before webhook registration, you can instead send `/start` in the group and run `./tools/Get-TelegramChatIds.ps1`. Do not use `getUpdates` to discover IDs when a webhook is already registered.

### Deploying with GitHub Actions (optional)

After the first deployment and Webhook registration, you can deploy with `.github/workflows/deploy.yml`. Tests run on every push and pull request. Once they pass, only `main` applies D1 migrations and deploys the Worker. If the `production` environment has required reviewers, the deployment waits for approval first; otherwise it runs right away.

1. Create a `production` environment in the repository and limit deployment branches to `main`. To confirm each deployment first, add yourself as a required reviewer; with a single maintainer, leave “Prevent self-review” off.
2. Add these Secrets to that environment:
   - `CLOUDFLARE_API_TOKEN`: give it edit access to Workers Scripts and D1 for this account only.
   - `CLOUDFLARE_ACCOUNT_ID`.
   - `D1_DATABASE_ID`.
   - Optional `HEALTH_BASE_URL`: used for post-deploy checks if you do not use the workers.dev address.
3. Optional environment Variables:
   - `WORKER_NAME`, `D1_DATABASE_NAME`: default to the values in `wrangler.jsonc.example`.
   - `WORKER_VARS`: plain variables the deploy should write, as JSON, e.g. `{"TIME_ZONE":"Asia/Tokyo"}`. Variables left out keep their Cloudflare values, so settings such as administrator IDs can stay on Cloudflare only.
4. Add the repository Variable `CLOUDFLARE_DEPLOY` = `true` to enable the deploy job.

`BOT_TOKEN` and `WEBHOOK_SECRET` stay as Cloudflare Secrets; do not put them in GitHub. Actions logs of a public repository are visible to everyone. The workflow masks the workers.dev address before printing deploy logs. Keep private values in Secrets only; GitHub masks them automatically. The workflow does not back up D1. When there are migrations, it first logs the UTC time, so you can restore to that point with D1 Time Travel if needed.

### Usage

Users message the bot privately. The admin replies in the matching topic or, in admin private-chat mode, as a reply to the relayed message. Text, ordinary copyable media, albums, and text/caption edit syncing are supported; media replacement is not.

Apart from `/unblock USER_ID`, everything is done with the buttons from `/start`. Any other command just opens the same menu and is never relayed. What `/start` shows depends on where it is sent:

| Where | What appears |
|---|---|
| User's private chat with the bot | Welcome message and language buttons |
| Admin's private chat, or General in the admin group | Admin menu: filter settings, block reply, blocked users, relay status, how to use |
| User topic in the admin group | The user card with block and close buttons under it |
| Admin's private chat, as a reply to a relayed message | That user's card with a block button |

- **Block and close**: the buttons are under the user card at the top of each topic, or under each user card in private-chat mode. If an older topic has none, open the admin menu once; it adds them to the 10 most recent topics of unblocked users. Blocking asks for a second tap.
- **Unblock**: in the blocked list, tap the person's ID to copy it, then send `/unblock USER_ID` in private chat or anywhere in the admin group; or tap the button on the block notice. This command is not listed in the menu next to the input box.
- **Switches**: notices, message types, the AI check, and its threshold change with a tap.
- **Switches**: buttons show "on" or "off" and switch when tapped; AI check under Filter settings opens a page with its switch.
- **Settings you type**: for keywords, regex rules, and reply texts, the menu turns into a prompt after you tap the button; **just send the value** within 10 minutes, no reply needed. Back, any other button, or a command cancels it.
- **Auto-delete**: a menu and the admin command that opened it are deleted after about 10 minutes; using the menu restarts the time. Notices, relayed messages, user cards, and users' messages are never deleted. In the admin group the bot needs the delete messages permission.

Only the admin can use the buttons and prompts.

Only `ADMIN_USER_ID` grants admin access. The admin sends `/start` privately or in the admin group to refresh the default user menu and their admin menus (they list only `/start`), and subscribe standard HTTPS webhooks to `callback_query`. Webhooks with a custom certificate need a manual subscription update. Menus are not reset on every message.

If the topic-mode group becomes unusable (the bot is removed, muted, or loses its rights, topics are disabled, or the group no longer exists), user messages and albums are relayed to the admin's private chat with the user's details, and the sender sees no error. The admin replies to or edits those relayed messages privately to answer, and receives a "group unavailable" alert with the reason at most once an hour. Auto-block notices that cannot reach General also go to the private chat. Once the group works again, new messages return to topics with no setting change. A single closed or deleted topic is still reopened or recreated as before, and temporary Telegram errors are retried instead of switching to the private chat.

The user command menu contains only `/start`. Buttons below the welcome message select 中文, English, or 日本語 and save the choice. Each `/start` also replaces that user's old menu. Users without a choice use the deployment default, regardless of Telegram language. Normal chat reuses existing user queries with no extra D1 reads or writes. Apply `0007_user_language.sql` before upgrading. Opening the welcome message checks button subscriptions once per warm Worker; the admin's `/start` refreshes default and admin menus.

Closing a topic does not block the user. New messages reopen the original topic; a new topic is created only if the old one cannot be found. Block the user to stop accepting messages. Admin replies with expired mappings, in old topics, or in the wrong place receive a not-sent notice. If the topic cannot receive that notice, it is sent privately to the admin.

Relay status shows 24-hour counts and pending webhook updates, excluding its own request, plus the time since the latest successful relay and a brief summary of the latest issue in the past 24 hours. It reads existing records only when requested, with no added polling, tables, or schedules. Relay times reflect retained mappings.

### Sending limits

Change these under Filter settings. They are stored in D1, so no redeployment is needed.

- **Message interval**: the shortest time between two messages from the same user: 0, 2, 5, 10, or 30 seconds, where 0 means no limit.

<a id="en-quiz"></a>

**Question check** (off by default): when on, first-time senders must solve a two-digit sum before they can reach the admin. The sum is random and the menu only has an on/off switch.

- One wrong answer blocks the sender automatically, with the same block notice and block reply as other automatic blocks; the question warns about this. Unblock mistakes in the blocked list, and that user is not asked again.
- Other text arriving within 5 seconds of the question does not count as an answer, since it was usually sent before the question was seen; neither do images or other non-text messages. A question is valid for 10 minutes, then a new one is asked. If the question was not delivered, a new one is asked instead of blocking.
- Messages sent before the correct answer are neither relayed nor stored; the sender is asked to send them again.
- People already relayed, answered by the admin, or unblocked are not asked.
- Keywords, the AI blocklist, and regex rules still apply before the answer and block on a match. Message types and the AI check run only after it, which saves AI usage.

This stops only automated senders that cannot answer; it does not stop people or programs written for it.

### Keyword blocklist

Users simply send messages; you can switch on a [question check](#en-quiz) if you need one. If a user's text, media caption, hidden link, message button, display name, or forward source contains any keyword on the blocklist, the bot does not relay it and blocks the sender automatically (with no reply unless you set one under Block reply). Matching ignores case, full/half width, and invisible characters. Latin words and numbers must match whole (`ad` does not match `address`); Chinese and Japanese have no word boundaries and match anywhere, so very short CJK keywords can cause false positives. Blocked users get no response for the first hour, then the usual blocked notice. Undo a false positive in the blocked list. Editing a relayed message to include a keyword also blocks the sender without syncing the edit. Albums are checked item by item; after a block, remaining items are not relayed, and items already sent are not withdrawn.

Under Filter settings → Keywords the admin can view, add, remove, or clear keywords; several can be added or removed at once, separated by commas (full-width commas also work). Up to 500 keywords of 30 characters each; duplicates are skipped, and the list shows up to 100 per page. The list is stored in D1 and changes need no redeploy.

Each automatic block sends one notice with the matched keyword, time, name, username, and User ID, with an unblock button: to the admin group's General topic in topic mode, or to the admin in private-chat mode. A sender is reported only when blocked, and the original message is not relayed. Notices are switched on or off in the filter settings; the setting is stored in D1, and turning notices off does not stop automatic blocking. A failed notice is only logged and does not affect the block. The blocked list pages through every blocked user, newest first, with the reason (keyword, regex, message type, AI confidence, or manual); blocks made by older versions have none. Times use `TIME_ZONE`, or UTC when unset.

Usage: each warm Worker caches the list in memory for one minute, so normal messages add at most one settings read per minute; the extra checked fields are compared in memory and add no D1 usage. The Worker handling a change applies it immediately, others within a minute. A match writes one block record and sends one notice, creating no topic or mapping. No dependencies, services, or schedules are added. Existing webhook deduplication still consumes quota on each update; this is not flood protection.

The blocklist only applies to strangers. Once the admin has replied to a user (a topic or private reply reached them), or has lifted a block, that user's later messages are no longer checked, so a normal conversation that mentions the same words is not blocked by mistake. Manual blocks are unaffected.

By default a blocked user gets no reply. Under Block reply the admin can set one reply, sent once at the moment of an automatic block (multiple lines, up to 1000 characters; a taunt or an explanation, for example), and switch it on or off. "You have been blocked by an automatic system decision" is added as its last line and can only be changed with the `BLOCK_REPLY_LAST_LINE` variable. Switching off keeps the text, and entering new text switches it on; the settings are stored in D1. Manual blocks send no reply.

### Other anti-spam rules

Like keywords, these rules only check users the admin has not replied to or unblocked. A match is not relayed; the sender is blocked automatically and the usual block notice is sent, stating what triggered it.

- **Message types blocked outright**: polls and quizzes (`poll`), checklists (`checklist`), messages with buttons (`buttons`, usually sent through another bot), and contact cards (`contact`), all blocked by default. Tap to switch each one between block and allow.
- **Regex rules**: add one at a time (JavaScript regex syntax; up to 30 rules of 200 characters), remove by list number, or clear all. Rules check the same fields as keywords, after lowercasing, unifying full/half width, and removing invisible characters, which suits split or disguised words such as `加\s*[v微薇]`. Only the admin sets rules; an overly complex regex can slow processing.
- **AI check**: when none of the rules above matched, a stranger's text or caption and display name go to [Workers AI](https://developers.cloudflare.com/workers-ai/) (`@cf/meta/llama-3.1-8b-instruct-fast`), and the sender is blocked when the confidence reaches the threshold (70% by default). Tap to toggle it, and choose a threshold of 60%, 70%, 80%, or 90%. The Wrangler config needs `"ai": { "binding": "AI" }` (included in the example); without the binding the check is off. Timeouts, errors, or an exhausted free quota relay the message as usual, and edited messages are not checked again. A small model can be wrong; undo a false positive in the blocked list. Message content is processed by Cloudflare Workers AI, and usage counts toward its daily free allocation.
- **AI blocklist**: a list separate from your keywords that only the AI writes; you can remove words or clear it. When the AI check blocks a stranger with 80% confidence or more, the AI is asked once more to pick up to 2 advertising phrases (usually 4 to 10 characters in Chinese or Japanese) found in that message or display name. Later strangers who match them are blocked without another AI check. Very short words, greetings and everyday words, common business terms such as "长期合作", single plain English words, and words your keywords already cover are refused. The block notice lists the words added. The AI never adds a removed word again, and unblocking someone removes the words learned from them. The list holds 100 words and drops the oldest when full. "AI adds words" can be switched off (on by default); listed words still block.

Any block, automatic or manual, deletes the user's topic; a manual block is confirmed in General instead. If the user writes again after an unblock, a new topic is opened.

Rule and type checks run in memory and add no D1 usage.

Apply `0008_keyword_blocklist.sql`, `0009_block_notice.sql`, `0010_group_fallback.sql`, `0011_keyword_exemption.sql`, `0012_spam_filters.sql`, `0013_ai_keywords.sql`, `0014_input_prompts.sql`, `0015_block_reply_switch.sql`, `0016_custom_settings.sql`, `0017_ai_threshold_steps.sql`, `0018_blocked_messages.sql`, `0019_menu_messages.sql`, `0020_message_deletions.sql`, and `0021_account_checks.sql` before upgrading, and change `triggers.crons` to `* * * * *`. `0021` records when each user's account was last checked; the first round starts right after the upgrade and removes the data of deleted accounts. `0020` records the admin menus to delete and replaces `0019`. `0018` starts keeping the message behind each automatic block. `0017` moves an earlier AI threshold up to the next new choice (65% becomes 70%). `0016` adds the message interval and question check settings; the question check is off whatever the old settings were. `0015` adds the on/off switch for the block reply, leaving existing replies on. `0014` records which setting is waiting for input. `0013` adds the AI blocklist, with AI additions on by default. `0012` turns on blocking of the four message types and the AI check by default. `0011` exempts existing users the admin has already replied to. The arithmetic check was removed, and an old `CAPTCHA_ENABLED` variable is ignored. Old data columns are kept. Users still answering a question when you upgrade are relayed directly afterwards; their staged first message is not replayed.

### Data and limits

D1 stores routing-related User IDs, display names/usernames, topic/message IDs, language preferences, and processing state. The text of normally relayed messages is not stored, and media content never is. Only the message that triggers an automatic block is kept in full as Telegram sent it (text, links, buttons, sender details), in the D1 table `blocked_messages`, so the deployment owner can review it later; the scheduled cleanup deletes it after 180 days. The bot offers no way to view it, and later messages from a blocked user and manual blocks are not kept. With the AI check on, strangers' text is sent to Cloudflare Workers AI for classification; the AI blocklist stores short terms picked from spam and the source User ID. The admin sees basic user information; this is not an anonymous service. Topics are not separate read-access boundaries, so invite only trusted members to the admin group.

**Deleted accounts**: each user is looked up with `getChat` once every 24 hours, up to 20 users a minute. When the account turns out to be deleted, that user's D1 data, block status, and message mappings are removed. The message behind an automatic block still stays for up to 180 days, and the AI blocklist and Telegram topic stay too. A failed lookup or a "chat not found" answer does not count as deleted, and nothing is removed.

Stored data is managed by the deployment owner; there is no user self-service erasure. Existing Telegram messages and backups are managed separately. Blocks remain until the admin removes them or the account is deleted. Relay status does not replace a real send-and-reply test.

Mappings older than 30 days are removed at the next scheduled cleanup. Once a mapping expires, old-message edits or replies in admin private-chat mode may no longer be routable. If Telegram copies a message but its response is lost, retrying can still deliver a duplicate; check both sides before resending. Mapping saves are retried, then the bot tries to remove the copy. If both fail, it stops automatic resending and notifies the sender.

When processing retries are exhausted, the bot attempts to notify the original sender that retries have stopped. Duplicate updates do not trigger the notice again. This does not confirm non-delivery: check with the recipient before resending. The notice can also fail if Telegram is unavailable; that failure does not restart relay attempts.

### Verification and troubleshooting

```powershell
Invoke-RestMethod 'https://YOUR_WORKER.YOUR_SUBDOMAIN.workers.dev/health'
Invoke-RestMethod 'https://YOUR_WORKER.YOUR_SUBDOMAIN.workers.dev/ready'
./tools/Get-TelegramWebhookInfo.ps1
./tools/Test-WorkerRuntime.ps1 -WorkerUrl 'https://YOUR_WORKER.YOUR_SUBDOMAIN.workers.dev'
```

`/ready` checks configuration and the D1 schema, not Telegram permissions. The runtime probe sends a safe update and removes its D1 row, but does not test actual Telegram delivery. Also test the full flow with a non-admin account: private message → admin receives it → admin replies → user receives the reply. If you use a custom config file, pass `-Config 'path/to/config'` to the probe so it cleans up the correct D1 database.

- `/ready` returns 503: check required settings, the `BOT_DB` binding, and migrations; do not delete D1 to repair it.
- Webhook returns 403: check that Cloudflare and Telegram use the same `WEBHOOK_SECRET`; do not simply regenerate it.
- Missing delivery or menu: check Relay status, webhook errors, admin/group IDs, Bot permissions, and reply location; have the admin send `/start` privately to refresh the menu.

### What belongs in the public repository

Publish only shared code, necessary documents, the license, and de-identified examples. Keep actual settings, IDs/URLs, credentials (including DPAPI files), user data, D1 exports, backups, and operational records private; redact screenshots and error output too. Check the diff and history before pushing: `.gitignore` does not remove committed content. Cleaning public files does not mean deleting private credentials or recovery backups.

### License

This project is licensed under [GPL-3.0-only](LICENSE). Topic routing was inspired by [Roddy-D/cloudflare-telegrambot](https://github.com/Roddy-D/cloudflare-telegrambot).
