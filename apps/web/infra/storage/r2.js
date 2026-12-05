import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { STORAGE_DOWNLOAD_TTL_SECONDS, STORAGE_UPLOAD_TTL_SECONDS } from "lib/storageUrl";

/**
 * Driver **Cloudflare R2** — produção.
 *
 * R2 é S3 na API, mas não é S3 no custo: **não cobra egress**. A conta que o
 * roadmap manda decidir antes do primeiro upload de binário é justamente essa
 * — "um jogo de 300 MB baixado mil vezes são 300 GB" é a linha que decide se a
 * plataforma pode hospedar. Com R2 a variável que sobra é armazenamento
 * (GB/mês) e operações, e o teto por arquivo e por jogo vive em
 * `lib/gameBuilds.js`.
 *
 * ## O navegador fala direto com o bucket
 *
 * `createUploadUrl`/`createDownloadUrl` devolvem URL **pré-assinada**: o
 * arquivo não passa pelo Next. Isso é o desenho, não um atalho — 2 GB
 * atravessando uma função serverless (ou o VPS) custaria memória, tempo de
 * execução e a mesma banda que o R2 não cobra.
 *
 * Consequência prática: o servidor **não vê** o conteúdo no envio. Quem
 * confirma que o arquivo chegou e com que tamanho é `headObject`, chamado
 * depois do PUT (`models/gameBuild.js` → `confirmUpload`). Sem esse passo, uma
 * linha `pending` viraria download de um objeto inexistente.
 */

let cachedClient = null;

function env(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Variável de ambiente ${name} não configurada para o storage R2.`);
  }
  return value;
}

function bucket() {
  return env("R2_BUCKET");
}

function client() {
  if (cachedClient) return cachedClient;

  cachedClient = new S3Client({
    // `<account>.r2.cloudflarestorage.com` é o endpoint S3-compatível da conta.
    endpoint: `https://${env("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`,
    // R2 é global: `auto` evita que o SDK exija uma região que não existe.
    region: "auto",
    credentials: {
      accessKeyId: env("R2_ACCESS_KEY_ID"),
      secretAccessKey: env("R2_SECRET_ACCESS_KEY"),
    },
  });

  return cachedClient;
}

/**
 * URL de `PUT` para o envio direto.
 *
 * **O `Content-Type` não entra na assinatura**: quando ele vai no
 * `PutObjectCommand`, o cliente precisa mandar exatamente o mesmo header — e
 * um navegador que não o envie recebe `403 SignatureDoesNotMatch`, um erro que
 * parece credencial errada e não header faltando. O tipo do arquivo não muda
 * nada aqui: o download sempre sai como `application/octet-stream` com
 * `Content-Disposition: attachment`.
 */
async function createUploadUrl({ key }) {
  const command = new PutObjectCommand({ Bucket: bucket(), Key: key });

  return getSignedUrl(client(), command, { expiresIn: STORAGE_UPLOAD_TTL_SECONDS });
}

/**
 * URL de `GET` que baixa com o nome original.
 *
 * `ResponseContentDisposition` é assinado junto: sem ele o navegador salvaria
 * o arquivo com a chave do bucket (`jogo-abc123.zip`) em vez do nome que o
 * estúdio publicou.
 */
async function createDownloadUrl({ key, fileName = "" }) {
  const command = new GetObjectCommand({
    Bucket: bucket(),
    Key: key,
    ResponseContentType: "application/octet-stream",
    ...(fileName ? { ResponseContentDisposition: `attachment; filename="${fileName.replace(/"/g, "")}"` } : {}),
  });

  return getSignedUrl(client(), command, { expiresIn: STORAGE_DOWNLOAD_TTL_SECONDS });
}

/** `null` quando o objeto não existe — "ainda não enviado" não é erro. */
async function headObject(key) {
  try {
    const result = await client().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));

    return { size: Number(result.ContentLength) || 0, contentType: result.ContentType || null };
  } catch (error) {
    if (error.$metadata?.httpStatusCode === 404 || error.name === "NotFound" || error.name === "NoSuchKey") {
      return null;
    }
    throw error;
  }
}

async function deleteObject(key) {
  await client().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
}

const r2 = {
  name: "r2",
  createUploadUrl,
  createDownloadUrl,
  headObject,
  deleteObject,
};

export default r2;
