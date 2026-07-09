import { promises as fs } from "node:fs";
import path from "node:path";

/**
 * Artifact storage seam (pre-beta hardening §2). The worker WRITES resume
 * artifacts and the web tier READS them (preview, PDF export, rescore) — on a
 * multi-instance deployment those are different machines, so local disk is a
 * correctness bug, not a nicety. This seam routes both sides:
 *
 *   - `ARTIFACT_S3_BUCKET` unset (solo dev, default) → local filesystem,
 *     byte-identical to the pre-seam behavior.
 *   - `ARTIFACT_S3_BUCKET` set → S3 (or any S3-compatible store via
 *     `ARTIFACT_S3_ENDPOINT`, e.g. R2/MinIO). Region/credentials come from the
 *     standard AWS env/config chain (`AWS_REGION`, `AWS_ACCESS_KEY_ID`, …).
 *
 * The DB keeps storing the local-style path strings it always has
 * (`resume_versions.html_path` etc.); the S3 object key is derived from the
 * path's stable tail (everything under `output/`), so keys are identical
 * across instances regardless of each machine's cwd. Server-only.
 */

export function artifactS3Enabled(): boolean {
  return Boolean(process.env.ARTIFACT_S3_BUCKET);
}

/** Stable S3 key for a stored artifact path: the part under `output/`.
 * Normalizes both separators so keys survive cross-platform path strings. */
export function artifactKey(p: string): string {
  const norm = p.replace(/\\/g, "/");
  const marker = "/output/";
  const i = norm.lastIndexOf(marker);
  if (i >= 0) return norm.slice(i + marker.length);
  // Fallback for unexpected shapes: strip drive/leading slashes only.
  return norm.replace(/^[a-zA-Z]:\//, "").replace(/^\/+/, "");
}

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json",
  ".pdf": "application/pdf",
};

function contentTypeFor(p: string): string {
  return CONTENT_TYPES[path.extname(p).toLowerCase()] ?? "application/octet-stream";
}

// Lazy client so the SDK is only touched when S3 is actually enabled.
let _s3: import("@aws-sdk/client-s3").S3Client | null = null;
async function s3(): Promise<import("@aws-sdk/client-s3").S3Client> {
  if (!_s3) {
    const { S3Client } = await import("@aws-sdk/client-s3");
    _s3 = new S3Client({
      ...(process.env.ARTIFACT_S3_ENDPOINT
        ? { endpoint: process.env.ARTIFACT_S3_ENDPOINT, forcePathStyle: true }
        : {}),
    });
  }
  return _s3;
}

/** Write one artifact (creates the local directory when on the fs backend). */
export async function writeArtifact(
  p: string,
  body: string | Uint8Array,
): Promise<void> {
  if (artifactS3Enabled()) {
    const { PutObjectCommand } = await import("@aws-sdk/client-s3");
    await (await s3()).send(
      new PutObjectCommand({
        Bucket: process.env.ARTIFACT_S3_BUCKET,
        Key: artifactKey(p),
        Body: body,
        ContentType: contentTypeFor(p),
      }),
    );
    return;
  }
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p, body);
}

/** Read one text artifact. Throws (like fs) when the object/file is missing —
 * callers already map that to their "file missing" 404s. */
export async function readArtifactText(p: string): Promise<string> {
  if (artifactS3Enabled()) {
    const { GetObjectCommand } = await import("@aws-sdk/client-s3");
    const res = await (await s3()).send(
      new GetObjectCommand({
        Bucket: process.env.ARTIFACT_S3_BUCKET,
        Key: artifactKey(p),
      }),
    );
    if (!res.Body) throw new Error(`Artifact ${artifactKey(p)} has no body`);
    return res.Body.transformToString("utf-8");
  }
  return fs.readFile(p, "utf8");
}
