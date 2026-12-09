// HEIC / HEIF 画像を、ブラウザで表示できる JPEG に変換してからアップロードするためのヘルパー。
// 変換は利用者の端末（ブラウザ）の中で完結し、変換前のファイルがサーバーへ送られることはない。
// ブラウザ自体が HEIC を読み込める環境（iPhone / Mac の Safari など）でのみ変換できる。
// 読み込めない環境では、対処方法を案内するエラーを投げる。
function isHeicFile(file) {
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  return ext === "heic" || ext === "heif" || file.type === "image/heic" || file.type === "image/heif";
}

async function convertHeicToJpeg(file, maxDim = 0) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
    let w = img.naturalWidth;
    let h = img.naturalHeight;
    if (maxDim > 0 && Math.max(w, h) > maxDim) {
      const scale = maxDim / Math.max(w, h);
      w = Math.round(w * scale);
      h = Math.round(h * scale);
    }
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d").drawImage(img, 0, 0, w, h);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) throw new Error("convert-failed");
    let name = file.name.replace(/\.(heic|heif)$/i, ".jpg");
    if (!/\.jpg$/i.test(name)) name += ".jpg";
    return new File([blob], name, { type: "image/jpeg" });
  } catch {
    throw new Error("HEIC形式の変換は、このブラウザでは対応していません。iPhone／MacのSafariで開くか、JPEGに変換してからアップロードしてください。");
  } finally {
    URL.revokeObjectURL(url);
  }
}

// HEIC / HEIF なら JPEG に変換し、それ以外のファイルはそのまま返す。
// maxDim > 0 のときは、長辺がそのピクセル数に収まるよう縮小する（アイコン用）。
async function convertHeicIfNeeded(file, maxDim = 0) {
  return isHeicFile(file) ? convertHeicToJpeg(file, maxDim) : file;
}
