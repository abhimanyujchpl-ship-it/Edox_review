function getMimeFromDataUrl(url) {
  const match = String(url || "").match(/^data:([^;]+);/i);
  return match ? match[1].toLowerCase() : "";
}

function dataUrlToBlob(dataUrl) {
  const raw = String(dataUrl || "");
  const match = raw.match(/^data:([^;,]+)(;base64)?,(.*)$/i);
  if (!match) return null;
  const mime = String(match[1] || "application/octet-stream");
  const isBase64 = Boolean(match[2]);
  const dataPart = match[3] || "";
  try {
    if (isBase64) {
      const binary = atob(dataPart);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return new Blob([bytes], { type: mime });
    }
    return new Blob([decodeURIComponent(dataPart)], { type: mime });
  } catch {
    return null;
  }
}

function toSafeFilename(name, fallback = "attachment") {
  const cleaned = String(name || "").trim().replace(/[\\/:*?"<>|]/g, "_");
  return cleaned || fallback;
}

export function openAttachmentFile(attachment) {
  const fileUrl = String(attachment?.file_url || attachment?.fileUrl || attachment?.url || "").trim();
  if (!fileUrl) return false;

  const filename = toSafeFilename(attachment?.filename, "attachment");
  const lowerName = filename.toLowerCase();
  const isDataUrl = fileUrl.startsWith("data:");
  const mime = isDataUrl ? getMimeFromDataUrl(fileUrl) : "";

  const canOpenInline =
    mime.startsWith("image/") ||
    mime === "application/pdf" ||
    lowerName.endsWith(".pdf") ||
    lowerName.endsWith(".png") ||
    lowerName.endsWith(".jpg") ||
    lowerName.endsWith(".jpeg") ||
    lowerName.endsWith(".gif") ||
    lowerName.endsWith(".webp");

  // Convert data URLs into blob URLs to avoid browser limits causing blank tabs.
  if (isDataUrl) {
    const blob = dataUrlToBlob(fileUrl);
    if (blob) {
      const blobUrl = URL.createObjectURL(blob);
      if (canOpenInline) {
        const tab = window.open(blobUrl, "_blank", "noopener,noreferrer");
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
        return Boolean(tab);
      }
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
      return true;
    }
  }

  if (canOpenInline) {
    const tab = window.open(fileUrl, "_blank", "noopener,noreferrer");
    return Boolean(tab);
  }

  const link = document.createElement("a");
  link.href = fileUrl;
  link.download = filename;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  document.body.appendChild(link);
  link.click();
  link.remove();
  return true;
}
