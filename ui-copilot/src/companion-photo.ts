/**
 * **他递进来的一张图。**
 *
 * 2026-11-25 22:52 老板："现在的 llm 是可以看图的，所以这个功能性缺失先修改。"
 *
 * ## 为什么之前她看不见
 *
 * `say` 接口只组了一块 `{ type: 'text' }`，图根本没进消息。
 * 而模型（`deepseek-flash`）是声明了 `inputModalities: ["text", "image"]` 的——
 * **眼睛是现成的，是我们没把东西递到她眼前。**
 *
 * ## 存在哪
 *
 * dsh 的附件库是**内容寻址**的：`~/.dsh/attachments/v1/objects/<前两位>/<sha256>`，
 * 没有索引文件。所以这里不需要接任何服务，算 sha256、写进去、组一个
 * `ImageAttachmentRef` 就够了。
 *
 * ## 一条设定上的克制
 *
 * **图是"他递进来的东西"，不是"他站在那里"。**
 *
 * 她世界里那条规矩没变：他没有脸、没有手、不占地方。
 * 所以图到了她这儿，不叫"他长这样"，叫**"他给了你一张纸"**。
 * 她可以猜"这是不是你"，但一张纸不会说话——**猜不准才是对的**。
 *
 * @module ui-copilot/companion-photo
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** 附件库里一张图的引用（跟 dsh 的 `ImageAttachmentRef` 同构）。 */
export interface PhotoRef {
  readonly attachmentId: string
  readonly mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
  readonly bytes: number
  readonly width: number
  readonly height: number
  readonly name?: string
}

const ATTACH_ROOT = join(process.env.HOME ?? homedir(), '.dsh', 'attachments', 'v1', 'objects')

/**
 * 从 data URL 或裸 base64 里认出格式与字节。
 *
 * @param input - `data:image/png;base64,xxx` 或纯 base64。
 * @returns 媒体类型与字节；认不出就是 undefined。
 */
export function decodeImage(input: string): { mediaType: PhotoRef['mediaType']; bytes: Buffer } | undefined {
  const raw = input.trim()
  if (raw === '') return undefined
  const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/s.exec(raw)
  const mediaType = (match?.[1] ?? guessType(raw)) as PhotoRef['mediaType'] | undefined
  const payload = match?.[2] ?? raw
  if (mediaType === undefined) return undefined
  try {
    const bytes = Buffer.from(payload.replace(/\s+/g, ''), 'base64')
    return bytes.length === 0 ? undefined : { mediaType, bytes }
  } catch {
    return undefined
  }
}

/** 没写 data URL 前缀时，看文件头认格式。 */
function guessType(base64: string): string | undefined {
  const head = Buffer.from(base64.slice(0, 24), 'base64')
  if (head.length >= 8 && head[0] === 0x89 && head[1] === 0x50) return 'image/png'
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8) return 'image/jpeg'
  if (head.length >= 12 && head.toString('ascii', 0, 4) === 'RIFF') return 'image/webp'
  if (head.length >= 6 && head.toString('ascii', 0, 3) === 'GIF') return 'image/gif'
  return undefined
}

/**
 * 读出图的宽高。
 *
 * **为什么要手写**：附件引用里 `width/height` 是必填的，
 * 而这台机器上没有一个现成的图片解码器（也不想为了一张图去装 sharp）。
 * PNG 读 IHDR、JPEG 扫 SOF 段，几十行，够了。
 *
 * @param bytes - 图的字节。
 * @param mediaType - 什么格式。
 * @returns 宽高；认不出就给 1×1（不拦，宁可显示小一点）。
 */
export function sizeOf(bytes: Buffer, mediaType: PhotoRef['mediaType']): { width: number; height: number } {
  try {
    if (mediaType === 'image/png' && bytes.length > 24) {
      return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
    }
    if (mediaType === 'image/gif' && bytes.length > 10) {
      return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) }
    }
    if (mediaType === 'image/jpeg') {
      let offset = 2
      while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff) { offset += 1; continue }
        const marker = bytes[offset + 1] ?? 0
        /** SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11 / SOF13..SOF15 都带尺寸。 */
        const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
        const length = bytes.readUInt16BE(offset + 2)
        if (isSof) {
          return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) }
        }
        offset += 2 + Math.max(2, length)
      }
    }
  } catch { /* 认不出就算了 */ }
  return { width: 1, height: 1 }
}

/**
 * **把一张图放进她的世界。**
 *
 * 两步：
 * 1. 存进附件库（内容寻址，同图不重复存）；
 * 2. 记到她的 `world_objects` —— 她屋里多一张纸。
 *
 * 第二步才是要紧的：**图不是塞进对话框的，是放在她屋里的。**
 * 她要走过去、拿起来、看清楚；而一张纸不会说话，所以她只能猜那是不是他。
 *
 * @param root - 陪伴型根目录（她的世界在这儿）。
 * @param input - 图（data URL 或 base64）、谁递的、现在。
 * @returns 存成没存成，以及那张纸。
 */
export async function receivePhoto(
  root: string,
  input: { readonly image: string; readonly by: string; readonly at: number; readonly place?: string },
): Promise<{ ok: boolean; ref?: PhotoRef; line: string }> {
  const decoded = decodeImage(input.image)
  if (decoded === undefined) return { ok: false, line: '这张图认不出来（只收 png / jpeg / webp / gif）。' }
  const id = createHash('sha256').update(decoded.bytes).digest('hex')
  await mkdir(join(ATTACH_ROOT, id.slice(0, 2)), { recursive: true })
  const file = join(ATTACH_ROOT, id.slice(0, 2), id)
  try {
    await readFile(file)
  } catch {
    await writeFile(file, decoded.bytes)
  }
  const size = sizeOf(decoded.bytes, decoded.mediaType)
  const ref: PhotoRef = {
    attachmentId: id,
    mediaType: decoded.mediaType,
    bytes: decoded.bytes.length,
    width: size.width,
    height: size.height,
    name: 'photo',
  }

  /**
   * 记到世界里：她屋里多一张纸。
   *
   * 只记"有一张纸"，不记"这是谁"——那得她自己问。
   */
  const objectsFile = join(root, 'world', 'objects.json')
  await mkdir(join(root, 'world'), { recursive: true })
  let rows: unknown[] = []
  try {
    const raw = JSON.parse(await readFile(objectsFile, 'utf8')) as unknown
    if (Array.isArray(raw)) rows = raw
  } catch { /* 没有就新建 */ }
  rows.push({
    id: `photo-${input.at}-${id.slice(0, 6)}`,
    kind: 'photo',
    place: input.place ?? 'room',
    text: '',
    by: input.by,
    at: input.at,
    ttlDays: 30,
    /** 附件 id 记在这儿：她调 `read_image` 时要用。 */
    attachmentId: id,
    mediaType: decoded.mediaType,
    width: size.width,
    height: size.height,
  })
  await writeFile(objectsFile, JSON.stringify(rows, null, 2), 'utf8')

  return {
    ok: true,
    ref,
    line: `一张纸搁在案上，上面印着东西。（${size.width}×${size.height}）`,
  }
}
