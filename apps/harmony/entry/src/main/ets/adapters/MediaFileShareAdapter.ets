import { photoAccessHelper } from '@kit.MediaLibraryKit';
import { fileIo, picker } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';
import { common } from '@kit.AbilityKit';

export interface PickedAttachment {
  id: string;
  name: string;
  mimeType: string;
  bytes: number;
  uri: string;
}

const MIME_BY_EXT: Map<string, string> = new Map<string, string>([
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['png', 'image/png'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['heic', 'image/heic'],
  ['heif', 'image/heif'],
  ['bmp', 'image/bmp'],
  ['mp4', 'video/mp4'],
  ['mov', 'video/quicktime'],
  ['pdf', 'application/pdf'],
  ['txt', 'text/plain'],
  ['md', 'text/markdown'],
  ['csv', 'text/csv'],
  ['json', 'application/json'],
  ['zip', 'application/zip'],
  ['doc', 'application/msword'],
  ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['xls', 'application/vnd.ms-excel'],
  ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['ppt', 'application/vnd.ms-powerpoint'],
  ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
]);

function guessMimeType(name: string, fallback: string): string {
  const dot = name.lastIndexOf('.');
  if (dot < 0) return fallback;
  const ext = name.slice(dot + 1).toLowerCase();
  return MIME_BY_EXT.get(ext) ?? fallback;
}

/**
 * Media & File adapter using HarmonyOS PhotoViewPicker and DocumentViewPicker.
 * Uses system pickers so attaching photos/files requires no broad storage permissions.
 */
export class MediaFileShareAdapter {
  private readonly context: common.UIAbilityContext;

  constructor(context: common.UIAbilityContext) {
    this.context = context;
  }

  async pickMedia(maxCount: number): Promise<Array<PickedAttachment>> {
    const viewPicker = new photoAccessHelper.PhotoViewPicker();
    const options: photoAccessHelper.PhotoSelectOptions = {
      MIMEType: photoAccessHelper.PhotoViewMIMETypes.IMAGE_VIDEO_TYPE,
      maxSelectNumber: Math.min(5, Math.max(1, maxCount)),
    };
    const result = await viewPicker.select(options);
    return this.attachmentsFromUris(result.photoUris ?? [], 'media');
  }

  async pickDocuments(maxCount: number): Promise<Array<PickedAttachment>> {
    const docPicker = new picker.DocumentViewPicker(this.context);
    const options = new picker.DocumentSelectOptions();
    options.maxSelectNumber = Math.min(5, Math.max(1, maxCount));
    const uris = await docPicker.select(options);
    return this.attachmentsFromUris(uris, 'file');
  }

  /** Turns picked or shared file URIs into attachments, with the MIME type taken from the name. */
  attachmentsFromUris(uris: Array<string>, prefix: string): Array<PickedAttachment> {
    return uris.map((uri, idx): PickedAttachment => {
      const rawName = decodeURIComponent(uri.split('?')[0].split('/').pop() ?? '');
      const name = rawName.length > 0 ? rawName : `${prefix}-${idx}`;
      return {
        id: `${prefix}-${Date.now()}-${idx}`,
        name,
        mimeType: guessMimeType(name, prefix === 'media' ? 'image/jpeg' : 'application/octet-stream'),
        bytes: this.statSize(uri),
        uri,
      };
    });
  }

  async readChunkBase64(uri: string, offset: number, length: number): Promise<string> {
    const file = fileIo.openSync(uri, fileIo.OpenMode.READ_ONLY);
    try {
      const buffer = new ArrayBuffer(length);
      const readBytes = fileIo.readSync(file.fd, buffer, { offset, length });
      const helper = new util.Base64Helper();
      return helper.encodeToStringSync(new Uint8Array(buffer, 0, readBytes));
    } finally {
      fileIo.closeSync(file);
    }
  }

  async clearCache(): Promise<void> {
    const shareDir = `${this.context.cacheDir}/pibot-share`;
    try {
      if (fileIo.accessSync(shareDir)) {
        fileIo.rmdirSync(shareDir);
      }
    } catch {
      // Cache cleanup is best-effort.
    }
  }

  private statSize(uri: string): number {
    try {
      const file = fileIo.openSync(uri, fileIo.OpenMode.READ_ONLY);
      try {
        return fileIo.statSync(file.fd).size;
      } finally {
        fileIo.closeSync(file);
      }
    } catch {
      return 0;
    }
  }
}
