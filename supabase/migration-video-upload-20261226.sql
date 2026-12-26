-- うさねこLT 動画アップロード対応（2026-12-26）
-- Supabase ダッシュボードの SQL Editor で実行してください。再実行しても安全です。
-- slides バケットの許可MIMEに動画形式を追加します（サイズ上限40MBは維持）。

update storage.buckets
set allowed_mime_types = array[
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.apple.keynote',
      'application/x-iwork-keynote-sffkey',
      'image/png', 'image/jpeg', 'image/gif', 'image/webp',
      'text/plain', 'text/markdown',
      'application/octet-stream',
      'video/mp4', 'video/quicktime', 'video/x-m4v', 'video/webm',
      'video/x-matroska', 'video/x-msvideo', 'video/x-ms-wmv',
      'video/mpeg', 'video/3gpp'
    ]
where id = 'slides';
