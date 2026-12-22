const messages = {
  zh: {
    adminReadyTopic: "話題模式。\n請在對應使用者的話題內回覆；傳送 /help 查看指令。",
    adminReadyDirect: "管理者私訊模式。\n請回覆 Bot 轉來的使用者訊息；傳送 /help 查看指令。",
    blockedNotice: "目前無法接收你的訊息。",
    welcome: "請在此傳送訊息。管理者可透過 Bot 回覆。\n傳送 /help 查看使用說明。",
    languageSaved: "已切換為中文。傳送 /start 可再次切換。",
    userHelp: `直接傳送文字或一般媒體，管理者可透過 Bot 回覆。

/start — 查看歡迎訊息
/help — 查看使用說明
/id — 查看自己的 User ID`,
    userCommand_start: "歡迎訊息與語言選擇",
    keywordsList: "關鍵字黑名單（{count} 個）：",
    keywordsEmpty: "關鍵字黑名單目前是空的。",
    keywordsLimit: "未變更：最多 {max} 個關鍵字，每個最多 {length} 字。",
    keywordsControls: "/keywords add 詞1,詞2 — 加入\n/keywords del 詞1,詞2 — 移除\n/keywords clear — 清空\n多個用英文逗號分隔；不分大小寫與全半形，英文與數字須整個單字相符，中日文出現即算。比對文字、說明、隱藏連結、按鈕、顯示名稱與轉貼來源，命中時不轉送並自動封鎖；可用 /unblock USER_ID 解除。管理者回覆過或手動解封過的使用者不再比對。管理者可在私訊或管理群組修改。",
    autoBlocked: "已自動封鎖",
    matchedKeyword: "觸發關鍵字",
    blockedManually: "手動封鎖",
    blockedAt: "時間",
    unblockHint: "解除封鎖",
    blockNoticeOn: "自動封鎖通知：已開啟",
    blockNoticeOff: "自動封鎖通知：已關閉",
    blockNoticeTopic: "通知會發到管理群組的 General。",
    blockNoticeDirect: "通知會發到管理者私訊。",
    blockNoticeControls: "/blocknotice on — 開啟\n/blocknotice off — 關閉",
    blockedList: "封鎖中的使用者",
    blockedListLatest: "（顯示最近 {count} 位）",
    blockedListEmpty: "目前沒有封鎖中的使用者。",
    blockedListHint: "用 /unblock USER_ID 解除封鎖。",
    command_blocked: "查看封鎖清單",
    command_blocknotice: "開關自動封鎖通知",
    command_blockreply: "設定自動封鎖時的回覆",
    blockReplyCurrent: "自動封鎖時回覆對方：",
    blockReplyEmpty: "自動封鎖時不回覆對方（預設）。",
    blockReplyControls: "/blockreply 文字 — 設定自動封鎖的回覆，可多行\n/blockreply off — 自動封鎖不回覆\n/blockreply manual 文字 — 設定手動封鎖的回覆\n/blockreply manual off — 手動封鎖不回覆\n回覆只在封鎖當下發一次。",
    blockReplyLimit: "未變更：回覆最多 {max} 字。",
    groupUnavailable: "管理群組目前無法使用，使用者訊息已改轉到這裡。直接回覆轉來的訊息即可送回；群組恢復後，新訊息會自動回到話題。此提示每小時最多一則。",
    failureReason: "原因",
    replyRequired: "這則訊息未送出。請使用「回覆」選擇 Bot 轉來的使用者訊息。",
    topicRequired: "這則訊息未送出。請在對應使用者的話題內回覆。",
    replyUnavailable: "這則訊息未送出：轉送對照已失效或不存在。請使用對方的新訊息或最新話題回覆。",
    retryStopped: "這則訊息未能確認處理完成，已停止自動重試。\n請先確認對方是否收到，再決定是否重送。",
    userId: "你的 Telegram User ID",
    rateLimit: "訊息傳送過快，請稍後再試。",
    blocked: "已封鎖此使用者。",
    unblocked: "已解除封鎖。",
    unknownCommand: "未知指令。請使用 /help 查看可用指令。",
    adminHelpTopic: `話題模式

在使用者的話題內：
/user — 查看使用者資料
/block — 封鎖使用者並刪除話題
/unblock — 解除封鎖
/close — 關閉話題，不封鎖使用者；新訊息會重開
/status — 查看近 24 小時處理狀態

私訊 Bot，或在管理群組任一處（含 General）：
/filters — 查看所有反垃圾設定
/keywords — 關鍵字黑名單；用 add／del／clear 修改
/regex — 正則規則；用 add／del／clear 修改
/blocktypes — 直接封鎖的訊息類型；用 on／off 切換
/ai — AI 判斷；用 on／off、threshold 調整
/blocked — 查看封鎖清單
/unblock USER_ID — 依 ID 解除封鎖
/blocknotice — 自動封鎖通知；用 on／off 開關
/blockreply — 封鎖時給對方的回覆，自動與手動分開設定
群組無法使用時，訊息改轉到私訊，直接回覆即可送回。

話題內的一般訊息會送給該使用者。`,
    adminHelpDirect: `管理者私訊模式

回覆 Bot 轉來的訊息：
/user — 查看使用者資料
/block — 封鎖使用者
/unblock — 解除封鎖

私訊 Bot：
/status — 查看近 24 小時處理狀態
/filters — 查看所有反垃圾設定
/keywords — 關鍵字黑名單；用 add／del／clear 修改
/regex — 正則規則；用 add／del／clear 修改
/blocktypes — 直接封鎖的訊息類型；用 on／off 切換
/ai — AI 判斷；用 on／off、threshold 調整
/blocked — 查看封鎖清單
/unblock USER_ID — 依 ID 解除封鎖
/blocknotice — 自動封鎖通知；用 on／off 開關
/blockreply — 封鎖時給對方的回覆，自動與手動分開設定

一般回覆會送給該使用者。`,
    adminStatus: "近 24 小時處理狀態",
    statusDone: "已完成",
    statusProcessing: "處理中",
    statusStalled: "處理逾時（計入處理中）",
    statusFailed: "等待重試",
    statusDiscarded: "停止重試",
    statusPending: "Webhook 待處理",
    statusLastRelay: "最近成功轉送",
    statusNoRelay: "暫無保留的轉送紀錄",
    statusLastError: "近 24 小時最近異常",
    statusNoError: "無",
    failureRateLimit: "Telegram 暫時限流",
    failureUnavailable: "Telegram 連線或服務暫時異常",
    failurePermission: "對方拒收或 Bot 權限不足",
    failureUnsupported: "訊息或操作未被 Telegram 接受",
    failureProcessing: "資料處理失敗",
    unknown: "暫時無法取得",
    notBlocked: "找不到已封鎖的使用者。",
    command_start: "更新指令選單",
    command_help: "查看管理指令",
    command_status: "查看近 24 小時狀態",
    command_user: "查看使用者資料",
    command_block: "封鎖使用者",
    command_unblock: "解除封鎖",
    command_close: "關閉使用者話題",
    command_keywords: "管理關鍵字黑名單",
    unsupportedMessage: "這類訊息目前無法轉送，請改用文字或一般媒體後再試。",
    deliveryFailed: "訊息無法送達；對方可能已封鎖 Bot，或該訊息類型不支援轉送。",
    albumFailed: "相簿無法完整送達；對方可能已封鎖 Bot，或其中包含不支援的內容。",
    untrackedDelivery: "訊息可能已送達，但轉送對照保存失敗。\nBot 已停止自動重送；請先與對方確認，再決定是否重送。",
    groupId: "此群組的 ADMIN_GROUP_ID",
    newChat: "新私訊",
    receivedChat: "收到私訊",
    userDetails: "使用者資料",
    name: "顯示名稱",
    username: "使用者名稱",
    status: "封鎖狀態",
    blockedStatus: "已封鎖",
    normalStatus: "未封鎖",
    notSet: "未設定",
    notProvided: "未提供",
    user: "使用者",
    matchedType: "訊息類型",
    matchedPattern: "觸發正則",
    matchedAi: "AI 判定為垃圾，信心度",
    type_poll: "投票／測驗",
    type_checklist: "待辦清單",
    type_buttons: "帶按鈕的訊息",
    type_contact: "聯絡人名片",
    topicRemoved: "已刪除該使用者的話題。",
    blockedTopicRemoved: "已封鎖使用者並刪除話題。",
    manualReplyCurrent: "手動封鎖（/block）時回覆對方：",
    manualReplyEmpty: "手動封鎖（/block）時不回覆對方（預設）。",
    patternList: "正則規則（{count} 條）：",
    patternEmpty: "目前沒有正則規則。",
    patternInvalid: "未變更：正則語法錯誤，或超過 {length} 字。",
    patternLimit: "未變更：最多 {max} 條正則規則。",
    patternControls: "/regex add 規則 — 加入一條（JavaScript 正則語法）\n/regex del 編號或規則 — 移除\n/regex clear — 清空\n比對範圍和關鍵字相同，比對前已轉小寫、統一全半形並去除不可見字元；命中時不轉送並自動封鎖。例如 加\\s*[v微薇] 可擋「加 V」「加微」。",
    typesTitle: "直接封鎖的訊息類型（陌生人一傳送就封鎖）：",
    typesControls: "/blocktypes on 類型 — 開啟，可用逗號列多個，或用 all\n/blocktypes off 類型 — 關閉\n類型：poll、checklist、buttons、contact",
    aiUnbound: "無法使用（Worker 沒有綁定 Workers AI）",
    aiOn: "已開啟，信心度達 {threshold}% 就自動封鎖",
    aiOff: "已關閉",
    aiThresholdInvalid: "未變更：門檻須介於 50 到 99。",
    aiControls: "/ai on — 開啟\n/ai off — 關閉\n/ai threshold 數字 — 封鎖門檻（50–99，越大越保守）\n關鍵字、正則與訊息類型都沒命中時，才把陌生人的文字或說明交給 Workers AI（{model}）判斷；失敗、逾時或額度用完時照常轉送。編輯過的訊息不再判斷。",
    filterTitle: "反垃圾設定（只檢查你還沒回覆過、也沒解封過的使用者）",
    filterKeywords: "關鍵字",
    filterPatterns: "正則",
    filterTypes: "封鎖類型",
    filterAi: "AI 判斷",
    filterNotice: "封鎖通知",
    filterReply: "自動封鎖回覆",
    filterManualReply: "手動封鎖回覆",
    filterCount: "{count} 個",
    filterNone: "無",
    filterOn: "開啟",
    filterOff: "關閉",
    filterSet: "已設定",
    filterUnset: "未設定",
    filterFooter: "任何封鎖（自動或 /block）都會刪除該使用者的話題。",
    command_filters: "查看所有反垃圾設定",
    command_regex: "管理正則規則",
    command_blocktypes: "設定直接封鎖的訊息類型",
    command_ai: "設定 AI 判斷",
    fieldSeparator: "："
  },
  ja: {
    adminReadyTopic: "トピックモードです。\nユーザーのトピックで返信してください。/help でコマンドを確認できます。",
    adminReadyDirect: "管理者個別チャットモードです。\n転送されたメッセージに返信してください。/help でコマンドを確認できます。",
    blockedNotice: "現在、メッセージを受け付けられません。",
    welcome: "ここにメッセージを送ってください。管理者はこのチャットに返信できます。\n/help で使い方を確認できます。",
    languageSaved: "日本語に変更しました。/start で再び変更できます。",
    userHelp: `テキストや一般的なメディアを送信すると、管理者が Bot を通して返信できます。

/start — 開始時のメッセージを表示
/help — 使い方を表示
/id — 自分の User ID を表示`,
    userCommand_start: "案内と言語選択",
    keywordsList: "キーワードのブロックリスト（{count} 件）：",
    keywordsEmpty: "キーワードのブロックリストは空です。",
    keywordsLimit: "変更していません：最大 {max} 件、各 {length} 文字までです。",
    keywordsControls: "/keywords add 語1,語2 — 追加\n/keywords del 語1,語2 — 削除\n/keywords clear — すべて削除\n複数は半角カンマで区切ります。大文字小文字・全角半角は区別しません。英字と数字は単語全体が一致した場合のみ、中国語・日本語は含まれていれば一致とします。テキスト、キャプション、隠しリンク、ボタン、表示名、転送元を照合し、一致すると転送せず自動でブロックします。/unblock USER_ID で解除できます。管理者が返信した、または手動で解除したユーザーは照合しません。管理者が個別チャットまたは管理グループで変更できます。",
    autoBlocked: "自動でブロックしました",
    matchedKeyword: "一致したキーワード",
    blockedManually: "手動ブロック",
    blockedAt: "日時",
    unblockHint: "解除",
    blockNoticeOn: "自動ブロック通知：有効",
    blockNoticeOff: "自動ブロック通知：無効",
    blockNoticeTopic: "通知は管理グループの General に送ります。",
    blockNoticeDirect: "通知は管理者の個別チャットに送ります。",
    blockNoticeControls: "/blocknotice on — 有効にする\n/blocknotice off — 無効にする",
    blockedList: "ブロック中のユーザー",
    blockedListLatest: "（最新 {count} 件を表示）",
    blockedListEmpty: "ブロック中のユーザーはいません。",
    blockedListHint: "/unblock USER_ID で解除できます。",
    command_blocked: "ブロック一覧を表示",
    command_blocknotice: "自動ブロック通知を設定",
    command_blockreply: "自動ブロック時の返信を設定",
    blockReplyCurrent: "自動ブロック時に相手へ送る返信：",
    blockReplyEmpty: "自動ブロック時は返信しません（既定）。",
    blockReplyControls: "/blockreply 文字 — 自動ブロック時の返信を設定（複数行可）\n/blockreply off — 自動ブロック時は返信しない\n/blockreply manual 文字 — 手動ブロック時の返信を設定\n/blockreply manual off — 手動ブロック時は返信しない\n返信はブロック時に一度だけ送ります。",
    blockReplyLimit: "変更していません：返信は最大 {max} 文字です。",
    groupUnavailable: "管理グループが現在使えないため、ユーザーのメッセージをこちらに転送しています。転送されたメッセージに返信すると相手に届きます。グループが復旧すると、新しいメッセージは自動でトピックに戻ります。この通知は1時間に最大1回です。",
    failureReason: "原因",
    replyRequired: "このメッセージは送信されていません。Bot が転送したユーザーのメッセージを選んで返信してください。",
    topicRequired: "このメッセージは送信されていません。該当ユーザーのトピックで返信してください。",
    replyUnavailable: "このメッセージは送信されていません。転送の対応情報が失効したか、存在しません。ユーザーの新しいメッセージか最新のトピックから返信してください。",
    retryStopped: "このメッセージの処理完了を確認できず、自動再試行を停止しました。\n再送する前に、相手に届いているか確認してください。",
    userId: "あなたの Telegram User ID",
    rateLimit: "メッセージの送信が速すぎます。しばらくしてからお試しください。",
    blocked: "このユーザーをブロックしました。",
    unblocked: "このユーザーのブロックを解除しました。",
    unknownCommand: "不明なコマンドです。/help で利用可能なコマンドを確認してください。",
    adminHelpTopic: `トピックモード

ユーザーのトピック内：
/user — ユーザー情報を表示
/block — ユーザーをブロックしてトピックを削除
/unblock — ブロックを解除
/close — トピックを閉じる（新着時に再開し、ブロックはしません）
/status — 過去24時間の処理状況を表示

Bot との個別チャット、または管理グループ内のどこでも（General を含む）：
/filters — スパム対策の設定をまとめて表示
/keywords — キーワードのブロックリスト（add／del／clear）
/regex — 正規表現ルール（add／del／clear）
/blocktypes — 即ブロックするメッセージの種類（on／off）
/ai — AI 判定（on／off、threshold）
/blocked — ブロック一覧を表示
/unblock USER_ID — ID でブロックを解除
/blocknotice — 自動ブロック通知（on／off）
/blockreply — ブロック時の返信（自動と手動を別々に設定）
グループが使えない間はメッセージをこの個別チャットに転送し、返信すると相手に届きます。

トピック内の通常のメッセージは、そのユーザーに送られます。`,
    adminHelpDirect: `管理者個別チャットモード

転送されたメッセージへの返信：
/user — ユーザー情報を表示
/block — ユーザーをブロック
/unblock — ブロックを解除

Bot との個別チャット：
/status — 過去24時間の処理状況を表示
/filters — スパム対策の設定をまとめて表示
/keywords — キーワードのブロックリスト（add／del／clear）
/regex — 正規表現ルール（add／del／clear）
/blocktypes — 即ブロックするメッセージの種類（on／off）
/ai — AI 判定（on／off、threshold）
/blocked — ブロック一覧を表示
/unblock USER_ID — ID でブロックを解除
/blocknotice — 自動ブロック通知（on／off）
/blockreply — ブロック時の返信（自動と手動を別々に設定）

通常の返信は、そのユーザーに送られます。`,
    adminStatus: "過去24時間の処理状況",
    statusDone: "完了",
    statusProcessing: "処理中",
    statusStalled: "処理期限切れ（処理中の内訳）",
    statusFailed: "再試行待ち",
    statusDiscarded: "再試行なし",
    statusPending: "Webhook の保留件数",
    statusLastRelay: "最後に転送に成功した時刻",
    statusNoRelay: "保存中の転送記録はありません",
    statusLastError: "過去24時間の直近のエラー",
    statusNoError: "なし",
    failureRateLimit: "Telegram の一時的な送信制限",
    failureUnavailable: "Telegram の接続またはサービスの一時的な問題",
    failurePermission: "相手の受信拒否または Bot の権限不足",
    failureUnsupported: "Telegram がメッセージまたは操作を受け付けませんでした",
    failureProcessing: "データ処理の失敗",
    unknown: "取得できません",
    notBlocked: "ブロック中のユーザーが見つかりません。",
    command_start: "コマンドメニューを更新",
    command_help: "管理コマンドを表示",
    command_status: "過去24時間の状況を表示",
    command_user: "ユーザー情報を表示",
    command_block: "ユーザーをブロック",
    command_unblock: "ブロックを解除",
    command_close: "ユーザートピックを閉じる",
    command_keywords: "キーワードのブロックリストを管理",
    unsupportedMessage: "この種類のメッセージは転送できません。テキストまたは一般的なメディアで再度お試しください。",
    deliveryFailed: "メッセージを届けられませんでした。相手が Bot をブロックしているか、この種類のメッセージを転送できない可能性があります。",
    albumFailed: "アルバムを完全には届けられませんでした。相手が Bot をブロックしているか、対応していない内容が含まれている可能性があります。",
    untrackedDelivery: "メッセージは届いた可能性がありますが、メッセージの対応情報を保存できませんでした。\n自動再送を停止しました。相手に確認してから再送を判断してください。",
    groupId: "このグループの ADMIN_GROUP_ID",
    newChat: "新しい個別チャット",
    receivedChat: "個別チャットを受信",
    userDetails: "ユーザー情報",
    name: "表示名",
    username: "ユーザー名",
    status: "ブロック状態",
    blockedStatus: "ブロック中",
    normalStatus: "ブロックなし",
    notSet: "未設定",
    notProvided: "未入力",
    user: "ユーザー",
    matchedType: "メッセージの種類",
    matchedPattern: "一致した正規表現",
    matchedAi: "AI がスパムと判定、確信度",
    type_poll: "投票／クイズ",
    type_checklist: "チェックリスト",
    type_buttons: "ボタン付きメッセージ",
    type_contact: "連絡先カード",
    topicRemoved: "このユーザーのトピックを削除しました。",
    blockedTopicRemoved: "ユーザーをブロックし、トピックを削除しました。",
    manualReplyCurrent: "手動ブロック（/block）時に相手へ送る返信：",
    manualReplyEmpty: "手動ブロック（/block）時は返信しません（既定）。",
    patternList: "正規表現ルール（{count} 件）：",
    patternEmpty: "正規表現ルールはありません。",
    patternInvalid: "変更していません：正規表現の書式が正しくないか、{length} 文字を超えています。",
    patternLimit: "変更していません：正規表現ルールは最大 {max} 件です。",
    patternControls: "/regex add ルール — 1 件追加（JavaScript の正規表現）\n/regex del 番号またはルール — 削除\n/regex clear — すべて削除\n照合範囲はキーワードと同じで、小文字化・全角半角の統一・不可視文字の除去を行ってから照合します。一致すると転送せず自動でブロックします。例：加\\s*[v微薇] で「加 V」「加微」を検出できます。",
    typesTitle: "即ブロックするメッセージの種類（知らない相手が送るとブロック）：",
    typesControls: "/blocktypes on 種類 — 有効にする（カンマ区切りで複数、または all）\n/blocktypes off 種類 — 無効にする\n種類：poll、checklist、buttons、contact",
    aiUnbound: "使用できません（Worker に Workers AI がバインドされていません）",
    aiOn: "有効。確信度 {threshold}% 以上で自動ブロック",
    aiOff: "無効",
    aiThresholdInvalid: "変更していません：しきい値は 50〜99 にしてください。",
    aiControls: "/ai on — 有効にする\n/ai off — 無効にする\n/ai threshold 数値 — ブロックのしきい値（50〜99、大きいほど慎重）\nキーワード・正規表現・種類のどれにも一致しなかった場合だけ、知らない相手のテキストやキャプションを Workers AI（{model}）で判定します。失敗・タイムアウト・無料枠超過のときはそのまま転送します。編集後のメッセージは判定しません。",
    filterTitle: "スパム対策の設定（まだ返信も解除もしていないユーザーだけが対象）",
    filterKeywords: "キーワード",
    filterPatterns: "正規表現",
    filterTypes: "ブロックする種類",
    filterAi: "AI 判定",
    filterNotice: "ブロック通知",
    filterReply: "自動ブロック時の返信",
    filterManualReply: "手動ブロック時の返信",
    filterCount: "{count} 件",
    filterNone: "なし",
    filterOn: "有効",
    filterOff: "無効",
    filterSet: "設定済み",
    filterUnset: "未設定",
    filterFooter: "ブロック（自動・/block とも）すると、そのユーザーのトピックを削除します。",
    command_filters: "スパム対策の設定を表示",
    command_regex: "正規表現ルールを管理",
    command_blocktypes: "即ブロックする種類を設定",
    command_ai: "AI 判定を設定",
    fieldSeparator: "："
  },
  en: {
    adminReadyTopic: "Topic mode.\nReply in the user's topic. Send /help for commands.",
    adminReadyDirect: "Admin private-chat mode.\nReply to a message relayed by the bot. Send /help for commands.",
    blockedNotice: "This bot is not accepting your messages right now.",
    welcome: "Send a message here. The admin can reply in this chat.\nSend /help for instructions.",
    languageSaved: "Language set to English. Use /start to change it again.",
    userHelp: `Send text or standard media here. The admin can reply through the bot.

/start — Show the welcome message
/help — Show instructions
/id — Show your User ID`,
    userCommand_start: "Welcome and language",
    keywordsList: "Keyword blocklist ({count}):",
    keywordsEmpty: "The keyword blocklist is empty.",
    keywordsLimit: "Not changed: up to {max} keywords, {length} characters each.",
    keywordsControls: "/keywords add word1,word2 — Add\n/keywords del word1,word2 — Remove\n/keywords clear — Remove all\nSeparate multiple keywords with commas. Matching ignores case and full/half width. Latin words and numbers must match as whole words; Chinese and Japanese match anywhere. Text, captions, hidden links, buttons, display names, and forward sources are checked; a match is not relayed and the sender is blocked automatically. Use /unblock USER_ID to undo. Users the admin has replied to or unblocked manually are no longer checked. Only the admin can change this, in their private chat or the admin group.",
    autoBlocked: "Blocked automatically",
    matchedKeyword: "Matched keyword",
    blockedManually: "Blocked manually",
    blockedAt: "Time",
    unblockHint: "Unblock",
    blockNoticeOn: "Auto-block notices: on",
    blockNoticeOff: "Auto-block notices: off",
    blockNoticeTopic: "Notices go to the admin group's General topic.",
    blockNoticeDirect: "Notices go to the admin's private chat.",
    blockNoticeControls: "/blocknotice on — Turn on\n/blocknotice off — Turn off",
    blockedList: "Blocked users",
    blockedListLatest: " (latest {count} shown)",
    blockedListEmpty: "No users are blocked.",
    blockedListHint: "Use /unblock USER_ID to unblock.",
    command_blocked: "Show blocked users",
    command_blocknotice: "Manage auto-block notices",
    command_blockreply: "Set the auto-block reply",
    blockReplyCurrent: "Reply sent to auto-blocked users:",
    blockReplyEmpty: "Auto-blocked users get no reply (default).",
    blockReplyControls: "/blockreply text — Set the auto-block reply (multiple lines allowed)\n/blockreply off — Send no reply on auto-blocks\n/blockreply manual text — Set the manual-block reply\n/blockreply manual off — Send no reply on manual blocks\nThe reply is sent once, at the moment of the block.",
    blockReplyLimit: "Not changed: the reply can be at most {max} characters.",
    groupUnavailable: "The admin group is currently unavailable, so user messages are being relayed here. Reply to a relayed message to send it back. Once the group works again, new messages return to topics automatically. This alert is sent at most once an hour.",
    failureReason: "Reason",
    replyRequired: "This message was not sent. Use Reply on a user message relayed by the bot.",
    topicRequired: "This message was not sent. Reply in the matching user's topic.",
    replyUnavailable: "This message was not sent: the relay mapping has expired or does not exist. Reply to a new message from the user or use their latest topic.",
    retryStopped: "Processing could not be confirmed for this message. Automatic retries have stopped.\nCheck whether the recipient received it before deciding to resend.",
    userId: "Your Telegram User ID",
    rateLimit: "You're sending messages too quickly. Please try again shortly.",
    blocked: "User blocked.",
    unblocked: "User unblocked.",
    unknownCommand: "Unknown command. Use /help to see available commands.",
    adminHelpTopic: `Topic mode

In a user's topic:
/user — Show user details
/block — Block this user and delete the topic
/unblock — Unblock this user
/close — Close the topic; new messages reopen it, without blocking the user
/status — Show processing status for the past 24 hours

In your private chat with the bot, or anywhere in the admin group (including General):
/filters — Show all anti-spam settings
/keywords — Keyword blocklist; use add/del/clear to edit it
/regex — Regex rules; use add/del/clear to edit them
/blocktypes — Message types that are blocked outright; use on/off
/ai — AI check; use on/off or threshold
/blocked — Show blocked users
/unblock USER_ID — Unblock by ID
/blocknotice — Auto-block notices; use on/off
/blockreply — Replies sent when blocking, set separately for auto and manual blocks
If the group is unavailable, messages are relayed to this private chat instead; reply to send them back.

Regular messages in the topic go to that user.`,
    adminHelpDirect: `Admin private-chat mode

Reply to a relayed message:
/user — Show user details
/block — Block this user
/unblock — Unblock this user

In your private chat with the bot:
/status — Show processing status for the past 24 hours
/filters — Show all anti-spam settings
/keywords — Keyword blocklist; use add/del/clear to edit it
/regex — Regex rules; use add/del/clear to edit them
/blocktypes — Message types that are blocked outright; use on/off
/ai — AI check; use on/off or threshold
/blocked — Show blocked users
/unblock USER_ID — Unblock by ID
/blocknotice — Auto-block notices; use on/off
/blockreply — Replies sent when blocking, set separately for auto and manual blocks

Regular replies go to that user.`,
    adminStatus: "Processing status — past 24 hours",
    statusDone: "Completed",
    statusProcessing: "Processing",
    statusStalled: "Timed out (included in processing)",
    statusFailed: "Awaiting retry",
    statusDiscarded: "Not retrying",
    statusPending: "Telegram webhook pending",
    statusLastRelay: "Last successful relay",
    statusNoRelay: "No retained relay records",
    statusLastError: "Latest issue in the past 24 hours",
    statusNoError: "None",
    failureRateLimit: "Temporary Telegram rate limit",
    failureUnavailable: "Temporary Telegram connection or service issue",
    failurePermission: "Recipient rejected delivery or the bot lacks permission",
    failureUnsupported: "Telegram rejected the message or operation",
    failureProcessing: "Data processing failed",
    unknown: "Unavailable",
    notBlocked: "No blocked user was found.",
    command_start: "Refresh command menus",
    command_help: "Show admin commands",
    command_status: "Show past 24-hour status",
    command_user: "Show user details",
    command_block: "Block user",
    command_unblock: "Unblock user",
    command_close: "Close user topic",
    command_keywords: "Manage keyword blocklist",
    unsupportedMessage: "This type of message cannot be forwarded. Please try text or a standard media message.",
    deliveryFailed: "Message could not be delivered. The recipient may have blocked the bot, or this message type may not be supported.",
    albumFailed: "The album could not be delivered in full. The recipient may have blocked the bot, or it may contain unsupported content.",
    untrackedDelivery: "The message may have arrived, but its relay mapping could not be saved.\nAutomatic resending has stopped. Confirm with the recipient before deciding to resend.",
    groupId: "ADMIN_GROUP_ID for this group",
    newChat: "New private chat",
    receivedChat: "Private chat received",
    userDetails: "User details",
    name: "Display name",
    username: "Username",
    status: "Block status",
    blockedStatus: "Blocked",
    normalStatus: "Not blocked",
    notSet: "Not set",
    notProvided: "Not provided",
    user: "User",
    matchedType: "Message type",
    matchedPattern: "Matched regex",
    matchedAi: "AI flagged as spam, confidence",
    type_poll: "Poll/quiz",
    type_checklist: "Checklist",
    type_buttons: "Message with buttons",
    type_contact: "Contact card",
    topicRemoved: "The user's topic was deleted.",
    blockedTopicRemoved: "User blocked and topic deleted.",
    manualReplyCurrent: "Reply sent on manual blocks (/block):",
    manualReplyEmpty: "Manual blocks (/block) send no reply (default).",
    patternList: "Regex rules ({count}):",
    patternEmpty: "There are no regex rules.",
    patternInvalid: "Not changed: the regex is invalid or longer than {length} characters.",
    patternLimit: "Not changed: up to {max} regex rules.",
    patternControls: "/regex add rule — Add one (JavaScript regex syntax)\n/regex del number-or-rule — Remove\n/regex clear — Remove all\nRules check the same fields as keywords, after lowercasing, unifying full/half width and removing invisible characters. A match is not relayed and the sender is blocked automatically. Example: 加\\s*[v微薇] catches “加 V” and “加微”.",
    typesTitle: "Message types blocked outright (a stranger sending one is blocked):",
    typesControls: "/blocktypes on type — Turn on (comma-separated, or all)\n/blocktypes off type — Turn off\nTypes: poll, checklist, buttons, contact",
    aiUnbound: "unavailable (the Worker has no Workers AI binding)",
    aiOn: "on; blocks at {threshold}% confidence or more",
    aiOff: "off",
    aiThresholdInvalid: "Not changed: the threshold must be between 50 and 99.",
    aiControls: "/ai on — Turn on\n/ai off — Turn off\n/ai threshold number — Block threshold (50–99; higher is more cautious)\nOnly when no keyword, regex or message type matched does a stranger's text or caption go to Workers AI ({model}). Errors, timeouts or an exhausted free quota relay the message as usual. Edited messages are not checked again.",
    filterTitle: "Anti-spam settings (only users you have not replied to or unblocked are checked)",
    filterKeywords: "Keywords",
    filterPatterns: "Regex",
    filterTypes: "Blocked types",
    filterAi: "AI check",
    filterNotice: "Block notices",
    filterReply: "Auto-block reply",
    filterManualReply: "Manual-block reply",
    filterCount: "{count}",
    filterNone: "none",
    filterOn: "on",
    filterOff: "off",
    filterSet: "set",
    filterUnset: "not set",
    filterFooter: "Any block (automatic or /block) deletes the user's topic.",
    command_filters: "Show all anti-spam settings",
    command_regex: "Manage regex rules",
    command_blocktypes: "Set message types blocked outright",
    command_ai: "Configure the AI check",
    fieldSeparator: ": "
  }
};

export function t(language, key) {
  return (messages[language] || messages.zh)[key];
}
