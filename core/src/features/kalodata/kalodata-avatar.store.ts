import {
  BadRequestException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';

export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function avatarMimeType(bytes: Buffer): string {
  if (bytes.length > MAX_AVATAR_BYTES)
    throw new PayloadTooLargeException('Avatar must be no larger than 2 MB');
  if (
    bytes.length >= 33 &&
    bytes.subarray(0, 8).equals(PNG_SIGNATURE) &&
    bytes.toString('latin1', 12, 16) === 'IHDR'
  )
    return 'image/png';
  if (
    bytes.length >= 4 &&
    bytes[0] === 255 &&
    bytes[1] === 216 &&
    bytes[2] === 255 &&
    bytes[bytes.length - 2] === 255 &&
    bytes[bytes.length - 1] === 217
  )
    return 'image/jpeg';
  if (
    bytes.length >= 20 &&
    bytes.toString('latin1', 0, 4) === 'RIFF' &&
    bytes.readUInt32LE(4) === bytes.length - 8 &&
    bytes.toString('latin1', 8, 12) === 'WEBP' &&
    ['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('latin1', 12, 16))
  )
    return 'image/webp';
  throw new BadRequestException('Upload a JPEG, PNG, or WebP image');
}

@Injectable()
export class KalodataAvatarStore {
  constructor(private readonly prisma: PrismaService) {}

  async save(id: string, file: Express.Multer.File | undefined) {
    if (!file) throw new BadRequestException('An avatar file is required');
    const mimeType = avatarMimeType(file.buffer);
    const image = {
      bytes: new Uint8Array(file.buffer),
      mimeType,
      etag: '"' + createHash('sha256').update(file.buffer).digest('hex') + '"',
    };
    try {
      const { updatedAt } = await this.prisma.kalodataAvatar.upsert({
        where: { creatorId: id },
        create: { creatorId: id, ...image },
        update: image,
        select: { updatedAt: true },
      });
      return { avatarUpdatedAt: updatedAt.toISOString() };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2003' || error.code === 'P2025')
      ) {
        throw new NotFoundException('Tracked Creator not found');
      }
      throw error;
    }
  }

  async remove(id: string): Promise<void> {
    const { count } = await this.prisma.kalodataAvatar.deleteMany({
      where: { creatorId: id },
    });
    if (
      !count &&
      !(await this.prisma.kalodataTrackedCreator.findUnique({
        where: { id },
        select: { id: true },
      }))
    ) {
      throw new NotFoundException('Tracked Creator not found');
    }
  }
}
