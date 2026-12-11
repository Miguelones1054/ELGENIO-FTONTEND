import { apiFetch } from "@/lib/api";
import { getAdminToken } from "@/lib/admin-session";
import { apiUrl } from "@/lib/env";

export type ProductionFileKind = "image" | "video" | "zip";

export type ProductionFile = {
  id: string;
  kind: ProductionFileKind;
  originalName: string;
  mimeType: string;
  size: number;
  hasPreview: boolean;
  previewUrl: string;
  downloadUrl: string;
  streamUrl: string;
  createdAt: string;
};

export type AdminProduction = {
  id: string;
  reference: string;
  pin: string;
  description: string;
  files: ProductionFile[];
  createdAt: string;
  updatedAt: string;
};

export type ClientProduction = {
  id: string;
  reference: string;
  description: string;
  files: ProductionFile[];
  createdAt: string;
};

export type FileUploadStage = "queued" | "uploading" | "processing" | "done" | "error";

export type FileUploadProgress = {
  uploadedBytes: number;
  totalBytes: number;
  percent: number;
  stage: FileUploadStage;
};

/** Extensiones explícitas para iOS/Android (HEIC, MOV, ZIP, etc.). */
export const PRODUCTION_FILE_ACCEPT =
  "image/*,video/*,application/zip,application/x-zip-compressed,image/heic,image/heif,.heic,.heif,.jpg,.jpeg,.png,.webp,.gif,.bmp,.tif,.tiff,.avif,.mp4,.mov,.m4v,.webm,.mkv,.avi,.3gp,.3g2,.zip";

const IMAGE_EXTS = new Set([
  "jpg",
  "jpeg",
  "png",
  "webp",
  "gif",
  "heic",
  "heif",
  "bmp",
  "tif",
  "tiff",
  "avif",
  "dng",
  "cr2",
  "cr3",
  "nef",
  "arw",
]);

const VIDEO_EXTS = new Set([
  "mp4",
  "mov",
  "m4v",
  "webm",
  "mkv",
  "avi",
  "qt",
  "3gp",
  "3g2",
  "mts",
  "m2ts",
  "mxf",
]);

const ZIP_EXTS = new Set(["zip"]);

const ZIP_MIMES = new Set(["application/zip", "application/x-zip-compressed", "multipart/x-zip"]);

function requireAdminToken(): string {
  const token = getAdminToken();
  if (!token) {
    throw new Error("Tu sesión expiró. Vuelve a iniciar sesión.");
  }
  return token;
}

export function generateRandomPin(): string {
  if (typeof window !== "undefined" && window.crypto?.getRandomValues) {
    const arr = new Uint32Array(1);
    window.crypto.getRandomValues(arr);
    return String(arr[0] % 10000).padStart(4, "0");
  }
  return String(Math.floor(Math.random() * 10000)).padStart(4, "0");
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 1 : 2)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function resolveProductionMediaUrl(path: string): string {
  if (!path) return "";
  if (path.startsWith("http://") || path.startsWith("https://")) return path;
  return apiUrl(path);
}

function fileExtension(name: string): string {
  const base = name.split(/[/\\]/).pop() || name;
  const parts = base.split(".");
  if (parts.length < 2) return "";
  return (parts.pop() || "").toLowerCase();
}

function isMobileBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent);
}

export function detectProductionFileKind(file: File): ProductionFileKind | null {
  const mime = (file.type || "").toLowerCase().split(";")[0].trim();
  if (ZIP_MIMES.has(mime) || mime === "application/x-zip") return "zip";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";

  const ext = fileExtension(file.name || "");
  if (ZIP_EXTS.has(ext)) return "zip";
  if (IMAGE_EXTS.has(ext)) return "image";
  if (VIDEO_EXTS.has(ext)) return "video";

  // iOS a veces entrega nombres genéricos sin extensión útil.
  const lowerName = (file.name || "").toLowerCase();
  if (lowerName.endsWith(".zip") || lowerName.includes(".zip.")) return "zip";
  if (lowerName.startsWith("image") || lowerName.includes("photo") || lowerName.includes("img_")) {
    return "image";
  }
  if (lowerName.startsWith("video") || lowerName.includes("trim.") || lowerName.includes("reel")) {
    return "video";
  }

  return null;
}

export function ensureUploadFileName(file: File, kind: ProductionFileKind): string {
  const raw = (file.name || "").trim();
  const base = raw.split(/[/\\]/).pop() || raw;
  if (base && fileExtension(base)) {
    return base;
  }

  const mime = (file.type || "").toLowerCase();
  let ext = fileExtension(base);
  if (!ext) {
    if (mime.includes("zip")) ext = "zip";
    else if (mime.includes("heic")) ext = "heic";
    else if (mime.includes("heif")) ext = "heif";
    else if (mime.includes("png")) ext = "png";
    else if (mime.includes("webp")) ext = "webp";
    else if (mime.includes("gif")) ext = "gif";
    else if (mime.includes("quicktime") || mime.includes("mov")) ext = "mov";
    else if (mime.includes("webm")) ext = "webm";
    else if (mime.includes("mp4") || mime.includes("m4v")) ext = "mp4";
    else if (kind === "zip") ext = "zip";
    else if (kind === "video") ext = "mov";
    else ext = "jpg";
  }

  const fallbackStem = kind === "zip" ? "material" : kind === "video" ? "video" : "foto";
  const stem = (base || fallbackStem).replace(/\.[^.]+$/, "") || fallbackStem;
  return `${stem}.${ext}`;
}

export function productionKindLabel(kind: ProductionFileKind): string {
  if (kind === "zip") return "ZIP";
  if (kind === "video") return "Video";
  return "Foto";
}

export function buildDeliveryShareMessage(reference: string, pin: string): string {
  return `✨ ¡Gracias por confiar en El Genio!

Tu material ya está listo para descargar. Ingresa a elgenio.co/entregas y utiliza los siguientes datos para acceder:

🔐 Referencia: ${reference}
🔑 PIN de acceso: ${pin}

¡Esperamos que disfrutes tu material! 📸🎬`;
}

export async function listAdminProductions(): Promise<AdminProduction[]> {
  const token = requireAdminToken();
  const res = await apiFetch<{ productions: AdminProduction[] }>("/administrative-content/productions", {
    headers: { Authorization: `Bearer ${token}` },
  });
  return res.productions || [];
}

export async function createAdminProduction(input: {
  reference: string;
  pin: string;
  description: string;
}): Promise<AdminProduction> {
  const token = requireAdminToken();
  const res = await apiFetch<{ production: AdminProduction }>("/administrative-content/productions", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
  });
  return res.production;
}

export async function deleteAdminProduction(id: string): Promise<void> {
  const token = requireAdminToken();
  await apiFetch<{ deleted: boolean }>(`/administrative-content/productions/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
}

export async function deleteAdminProductionFile(productionId: string, fileId: string): Promise<void> {
  const token = requireAdminToken();
  await apiFetch<{ deleted: boolean }>(
    `/administrative-content/productions/${encodeURIComponent(productionId)}/files/${encodeURIComponent(fileId)}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    },
  );
}

function preferredChunkSize(serverChunkSize: number, fileSize: number): number {
  const fallback = 8 * 1024 * 1024;
  const base = serverChunkSize > 0 ? serverChunkSize : fallback;
  // En redes móviles usamos fragmentos más pequeños para evitar cortes/timeouts.
  if (isMobileBrowser()) {
    return Math.min(base, 2 * 1024 * 1024);
  }
  if (fileSize > 200 * 1024 * 1024) {
    return Math.min(base, 4 * 1024 * 1024);
  }
  return base;
}

function sendChunkXhr(
  url: string,
  token: string,
  chunk: Blob,
  onChunkProgress: (loadedBytes: number) => void,
  timeoutMs: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url, true);
    xhr.timeout = timeoutMs;
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");

    xhr.upload.onprogress = (event) => {
      const loaded = Math.min(event.loaded, chunk.size);
      onChunkProgress(loaded);
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onChunkProgress(chunk.size);
        resolve();
        return;
      }
      let message = `Error al subir fragmento (${xhr.status})`;
      if (xhr.responseText) {
        try {
          const parsed = JSON.parse(xhr.responseText) as { error?: string };
          if (parsed.error) message = parsed.error;
        } catch {
          // keep default message
        }
      }
      reject(new Error(message));
    };

    xhr.onerror = () => {
      reject(new Error("Error de red al subir el archivo. Verifica tu conexión."));
    };

    xhr.ontimeout = () => {
      reject(new Error("La subida tardó demasiado. Reintentando…"));
    };

    xhr.onabort = () => {
      reject(new Error("La subida fue cancelada."));
    };

    xhr.send(chunk);
  });
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export async function uploadProductionFileWithProgress(
  productionId: string,
  file: File,
  onProgress: (progress: FileUploadProgress) => void,
): Promise<{ file: ProductionFile; production: AdminProduction }> {
  const token = requireAdminToken();
  const kind = detectProductionFileKind(file);
  if (!kind) {
    throw new Error(`Formato no compatible para "${file.name || "archivo"}". Usa fotos, videos o ZIP.`);
  }
  if (!file.size || file.size <= 0) {
    throw new Error(`El archivo "${file.name || "seleccionado"}" llegó vacío. Vuelve a seleccionarlo desde la galería.`);
  }

  const filename = ensureUploadFileName(file, kind);

  onProgress({
    uploadedBytes: 0,
    totalBytes: file.size,
    percent: 0,
    stage: "uploading",
  });

  const init = await apiFetch<{ uploadId: string; chunkSize: number }>(
    `/administrative-content/productions/${encodeURIComponent(productionId)}/uploads/init`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        filename,
        mimeType: file.type || "",
        kind,
        size: file.size,
      }),
    },
  );

  const chunkSize = preferredChunkSize(init.chunkSize || 0, file.size);
  const uploadId = init.uploadId;
  const maxAttempts = isMobileBrowser() ? 4 : 2;
  const chunkTimeoutMs = isMobileBrowser() ? 180_000 : 120_000;

  try {
    let offset = 0;
    while (offset < file.size) {
      const end = Math.min(offset + chunkSize, file.size);
      const chunk = file.slice(offset, end);
      if (chunk.size <= 0) {
        throw new Error("No se pudo leer un fragmento del archivo. Vuelve a seleccionarlo e intenta de nuevo.");
      }

      const chunkUrl = apiUrl(
        `/administrative-content/productions/${encodeURIComponent(productionId)}/uploads/${encodeURIComponent(uploadId)}/chunk?offset=${offset}`,
      );

      let lastErr: unknown = null;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          await sendChunkXhr(
            chunkUrl,
            token,
            chunk,
            (loadedInChunk) => {
              const uploadedBytes = Math.min(offset + loadedInChunk, file.size);
              const percent = file.size > 0 ? Math.min(99, Math.round((uploadedBytes / file.size) * 100)) : 100;
              onProgress({
                uploadedBytes,
                totalBytes: file.size,
                percent,
                stage: "uploading",
              });
            },
            chunkTimeoutMs,
          );
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (attempt < maxAttempts - 1) {
            await wait(700 * (attempt + 1));
          }
        }
      }

      if (lastErr) {
        throw lastErr;
      }

      offset = end;
    }

    onProgress({
      uploadedBytes: file.size,
      totalBytes: file.size,
      percent: 100,
      stage: "processing",
    });

    const completed = await apiFetch<{ file: ProductionFile; production: AdminProduction }>(
      `/administrative-content/productions/${encodeURIComponent(productionId)}/uploads/${encodeURIComponent(uploadId)}/complete`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      },
    );

    onProgress({
      uploadedBytes: file.size,
      totalBytes: file.size,
      percent: 100,
      stage: "done",
    });

    return completed;
  } catch (err) {
    apiFetch(
      `/administrative-content/productions/${encodeURIComponent(productionId)}/uploads/${encodeURIComponent(uploadId)}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      },
    ).catch(() => {});
    throw err;
  }
}

export async function accessClientProduction(reference: string, pin: string): Promise<ClientProduction> {
  const res = await apiFetch<{ production: ClientProduction }>("/entregas/access", {
    method: "POST",
    body: JSON.stringify({
      reference: reference.trim(),
      pin: pin.trim(),
    }),
  });
  return res.production;
}
