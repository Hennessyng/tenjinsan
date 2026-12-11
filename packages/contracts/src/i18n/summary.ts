export const summaryEnglish = {
  "summary.nav": "Book summaries",
  "summary.eyebrow": "Saved reading · ordinary summary",
  "summary.intro":
    "Read saved summaries or deliberately review a new request. Opening this page never sends book text or creates a review.",
  "summary.new": "New summary review",
  "summary.saved": "Saved summaries and requests",
  "summary.empty": "No summary requests are saved for this source yet.",
  "summary.openSaved": "Read saved summary",
  "summary.read": "Read summary",
  "summary.openRequest": "Open saved request",
  "summary.model": "Summary model",
  "summary.study": "Study identity",
  "summary.chooseModel": "Choose a listed ChatGPT model",
  "summary.prepare": "Review summary request",
  "summary.preparing": "Saving a review only — no book text is being sent.",
  "summary.review": "Review before sending",
  "summary.send": "Send for summary",
  "summary.sending": "Saving your Send decision. The result is not yet confirmed.",
  "summary.refreshing": "Reading saved status only — no send or new review.",
  "summary.stopping":
    "Saving your stop decision; already transmitted work may still finish remotely.",
  "summary.account": "Reviewed account",
  "summary.workspace": "Reviewed workspace",
  "summary.destination": "Destination and connection generation",
  "summary.route": "ChatGPT subscription · Codex App Server",
  "summary.unrecorded": "Not reported",
  "summary.scope": "Reviewed source scope",
  "summary.scopeBody":
    "Every extracted block is included: {resources} resources, {blocks} blocks. Extraction is {coverage}. No text is silently truncated or split.",
  "summary.text": "Inspect all reviewed extracted text",
  "summary.omissions": "Extraction omissions",
  "summary.noOmissions":
    "No extraction omissions were recorded. This is not a guarantee of semantic completeness.",
  "summary.limits": "Application limits — not provider caps",
  "summary.limitRequest":
    "Tool-input JSON measured for this review: {bytes} UTF-8 bytes. Complete thread/start + turn/start inference frames must fit {limit} bytes before book text is sent; runtime framing can still refuse this review.",
  "summary.limitResponse":
    "Collected notification payloads and the saved receipt are each limited to {bytes} UTF-8 bytes. Active inference waiting is limited to {seconds} seconds. At most {attempts} application attempt per approved summary; no automatic retry or schema repair.",
  "summary.uncertainty":
    "Provider tokens, internal requests and cost are not controlled. The provider can reject an app-admitted input, consume existing credits or use account billing settings. Local cancellation cannot recall transmitted text or guarantee remote generation has stopped.",
  "summary.ackLimits":
    "Accept application limits and provider uncertainty for this exact source, destination and model.",
  "summary.ackOmissions":
    "I have reviewed the extraction omissions and agree to send only the extracted content shown here.",
  "summary.status": "Saved progress",
  "summary.refresh": "Refresh saved status",
  "summary.attempts": "Application attempts reserved: {used} / {limit}.",
  "summary.usageUnknown":
    "Provider usage is unknown. Unknown usage is not zero; no cost estimate is available.",
  "summary.usageNone":
    "No provider usage receipt yet. No provider usage or cost is inferred from this saved stage.",
  "summary.usageKnown":
    "Provider-reported tokens: {input} input, {output} output. This is not a bill or a cost cap.",
  "summary.state.review": "Not sent — review before Send",
  "summary.state.queued": "Queued — not yet sent",
  "summary.state.running": "Sending or waiting for summary",
  "summary.state.paused": "Paused — needs your decision",
  "summary.state.completed": "Saved summary — ready to read",
  "summary.state.failed": "Failed — no summary was accepted",
  "summary.state.cancelled": "Cancelled — no summary was accepted",
  "summary.unknown":
    "Outcome unknown. Do not retry automatically. Stop the uncertain request or inspect its saved job before deliberately approving any new request.",
  "summary.cancelPending":
    "Cancellation requested. Refresh saved status; already transmitted work may still finish remotely.",
  "summary.ackStop":
    "Stopping cannot recall transmitted text, erase provider charges or turn unknown usage into zero.",
  "summary.cancel": "Cancel summary",
  "summary.stopUnknown": "Stop uncertain summary",
  "summary.summary": "Summary",
  "summary.ideas": "Key ideas",
  "summary.qualifications": "Important qualifications",
  "summary.noQualifications": "No qualifications were returned. This is not proof that none apply.",
  "summary.coverage": "Coverage and limitations",
  "summary.coverageNote":
    "Coverage below is model-reported, not an independently verified completeness or fidelity guarantee.",
  "summary.back": "Back to this book’s summaries",
  "summary.source": "Read original extracted source",
  "summary.jobs": "Inspect saved job details",
  "summary.error.load":
    "Saved summary information is unavailable. Refresh this page; reading never requires reconnecting or generating again.",
  "summary.error.generic":
    "The action could not be confirmed. Refresh saved status before deciding again; nothing is retried automatically.",
  "summary.error.changed":
    "The reviewed source, model or destination changed. Return to the book’s summaries and explicitly create a fresh review.",
  "summary.error.destination":
    "The reviewed account or destination changed. Check the connection and create a fresh review; no automatic resend.",
  "summary.error.model":
    "The reviewed model is no longer available. Choose an available model in a fresh review.",
  "summary.error.connection":
    "The local ChatGPT connection is unavailable. Saved summaries remain readable without it. Connect only when you deliberately want a new request.",
  "summary.error.empty":
    "No readable text was extracted. Import a nonempty readable document; no request was sent.",
  "summary.error.large":
    "The complete application request exceeds this policy’s byte limit. Import a smaller source for a new review; no truncation or book-text transmission occurred.",
  "summary.error.invalid":
    "The provider returned an invalid summary. Nothing was accepted; inspect the saved status and limits before a fresh review.",
  "summary.error.provider":
    "The provider refused or could not complete this request. Inspect the saved job; a new attempt requires a deliberate fresh review.",
} as const

export const summaryJapanese: Readonly<Record<keyof typeof summaryEnglish, string>> = {
  "summary.nav": "本の要約",
  "summary.eyebrow": "保存した読書記録 · 通常の要約",
  "summary.intro":
    "保存済みの要約を読むか、新しい送信内容を明示的に確認できます。このページを開くだけで本文を送信したり、確認記録を作成したりすることはありません。",
  "summary.new": "新しい要約の送信内容を確認",
  "summary.saved": "保存した要約とリクエスト",
  "summary.empty": "この資料の要約リクエストはまだ保存されていません。",
  "summary.openSaved": "保存した要約を読む",
  "summary.read": "要約を読む",
  "summary.openRequest": "保存したリクエストを開く",
  "summary.model": "要約モデル",
  "summary.study": "学習記録の識別子",
  "summary.chooseModel": "一覧にある ChatGPT モデルを選択",
  "summary.prepare": "要約の送信内容を確認",
  "summary.preparing": "確認記録のみを保存しています。本文は送信していません。",
  "summary.review": "送信前の確認",
  "summary.send": "要約のために送信",
  "summary.sending": "送信の選択を保存しています。結果はまだ確認できていません。",
  "summary.refreshing":
    "保存状況の読み取りのみを行っています。送信や新しい確認記録の作成はしません。",
  "summary.stopping":
    "停止の選択を保存しています。送信済みの処理はリモート側で完了する可能性があります。",
  "summary.account": "確認したアカウント",
  "summary.workspace": "確認したワークスペース",
  "summary.destination": "送信先と接続世代",
  "summary.route": "ChatGPT サブスクリプション · Codex App Server",
  "summary.unrecorded": "報告されていません",
  "summary.scope": "確認した本文の範囲",
  "summary.scopeBody":
    "抽出された全ブロックを含みます。資料 {resources} 件、ブロック {blocks} 件。抽出状態: {coverage}。本文を黙って切り捨てたり分割したりしません。",
  "summary.text": "確認した抽出本文をすべて表示",
  "summary.omissions": "抽出できなかった内容",
  "summary.noOmissions":
    "抽出時の欠落は記録されていません。意味上の完全性を保証するものではありません。",
  "summary.limits": "アプリの上限 — プロバイダー側の上限ではありません",
  "summary.limitRequest":
    "この確認時のツール入力 JSON は UTF-8 で {bytes} バイトです。本文の送信前に thread/start と turn/start の推論リクエスト全体が {limit} バイト以内か検査します。実行時のフレーム情報によっては拒否されます。",
  "summary.limitResponse":
    "収集する通知ペイロードと保存する応答記録は、それぞれ UTF-8 で {bytes} バイト以内です。推論の待機は {seconds} 秒以内、承認した要約ごとのアプリ試行は最大 {attempts} 回です。自動再試行やスキーマ修復はしません。",
  "summary.uncertainty":
    "プロバイダー側のトークン数、内部リクエスト数、費用は制御できません。アプリが許可した入力でも拒否される場合があり、既存クレジットやアカウントの課金設定が使われる可能性があります。ローカルで中止しても送信済み本文は回収できず、リモート生成の停止も保証できません。",
  "summary.ackLimits":
    "この本文・送信先・モデルについて、アプリの上限とプロバイダー側の不確実性を了承します。",
  "summary.ackOmissions":
    "抽出時の欠落を確認し、ここに表示された抽出内容のみを送信することに同意します。",
  "summary.status": "保存された進行状況",
  "summary.refresh": "保存された状況を更新",
  "summary.attempts": "予約済みのアプリ試行: {used} / {limit} 回。",
  "summary.usageUnknown":
    "プロバイダーの使用量は不明です。不明はゼロではなく、費用も推定できません。",
  "summary.usageNone":
    "プロバイダーの使用量の応答記録はまだありません。この保存状況から使用量や費用を推測しません。",
  "summary.usageKnown":
    "プロバイダーが報告したトークン数: 入力 {input}、出力 {output}。請求額や費用の上限を示すものではありません。",
  "summary.state.review": "未送信 — 送信前に確認してください",
  "summary.state.queued": "待機中 — まだ送信されていません",
  "summary.state.running": "送信中、または要約を待機中",
  "summary.state.paused": "一時停止 — 明示的な判断が必要です",
  "summary.state.completed": "要約を保存済み — 読むことができます",
  "summary.state.failed": "失敗 — 要約は受理されていません",
  "summary.state.cancelled": "中止済み — 要約は受理されていません",
  "summary.unknown":
    "結果は不明です。自動で再試行しないでください。不明なリクエストを停止するか、保存したジョブを確認してから、新しいリクエストを明示的に承認してください。",
  "summary.cancelPending":
    "中止を要求しました。保存状況を更新してください。送信済みの処理はリモート側で完了する可能性があります。",
  "summary.ackStop":
    "停止しても送信済み本文は回収できず、課金を取り消したり不明な使用量をゼロにしたりすることはできません。",
  "summary.cancel": "要約を中止",
  "summary.stopUnknown": "結果不明の要約を停止",
  "summary.summary": "要約",
  "summary.ideas": "主な考え",
  "summary.qualifications": "重要な留保事項",
  "summary.noQualifications":
    "留保事項は返されませんでした。留保事項がないことを証明するものではありません。",
  "summary.coverage": "対象範囲と限界",
  "summary.coverageNote":
    "以下の対象範囲はモデルによる報告であり、完全性や原文への忠実性を独立に検証した保証ではありません。",
  "summary.back": "この本の要約一覧に戻る",
  "summary.source": "抽出された原文を読む",
  "summary.jobs": "保存されたジョブの詳細を確認",
  "summary.error.load":
    "保存された要約情報を取得できません。ページを更新してください。読むために再接続や再生成は必要ありません。",
  "summary.error.generic":
    "操作の結果を確認できませんでした。保存状況を更新してから判断してください。自動再試行はしません。",
  "summary.error.changed":
    "確認した本文、モデル、または送信先が変わりました。本の要約一覧に戻り、新しい確認記録を明示的に作成してください。",
  "summary.error.destination":
    "確認したアカウントまたは送信先が変わりました。接続を確認して新しい確認記録を作成してください。自動再送信はしません。",
  "summary.error.model":
    "確認したモデルが利用できなくなりました。新しい確認で利用可能なモデルを選択してください。",
  "summary.error.connection":
    "ローカル ChatGPT 接続を利用できません。保存済みの要約は接続せずに読めます。新しいリクエストを明示的に行うときだけ接続してください。",
  "summary.error.empty":
    "読める本文が抽出されませんでした。内容のある読み取り可能な資料を取り込んでください。リクエストは送信されていません。",
  "summary.error.large":
    "アプリのリクエスト全体がこの方針のバイト上限を超えています。より小さい資料を取り込んで新しく確認してください。本文の切り捨てや送信は行われていません。",
  "summary.error.invalid":
    "プロバイダーが無効な要約を返しました。要約は受理されていません。新しい確認を行う前に保存状況と上限を確認してください。",
  "summary.error.provider":
    "プロバイダーが拒否したか、処理を完了できませんでした。保存されたジョブを確認してください。新しい試行には明示的な確認と承認が必要です。",
}
