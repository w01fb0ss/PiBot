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
    return (result.photoUris ?? []).map((uri, idx): PickedAttachment => ({
      id: `media-${Date.now()}-${idx}`,
      name: uri.split('/').pop() ?? `media-${idx}`,
      mimeType: 'image/jpeg',
      bytes: this.statSize(uri),
      uri,
    }));
  }

  async pickDocuments(maxCount: number): Promise<Array<PickedAttachment>> {
    const docPicker = new picker.DocumentViewPicker(this.context);
    const options = new picker.DocumentSelectOptions();
    options.maxSelectNumber = Math.min(5, Math.max(1, maxCount));
    const uris = await docPicker.select(options);
    return uris.map((uri, idx): PickedAttachment => ({
      id: `doc-${Date.now()}-${idx}`,
      name: uri.split('/').pop() ?? `file-${idx}`,
      mimeType: 'application/octet-stream',
      bytes: this.statSize(uri),
      uri,
    }));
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
