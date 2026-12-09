import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Put,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { Roles } from '../../common/auth/roles.decorator.js';
import { RolesGuard } from '../../common/auth/roles.guard.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { UpdateKalodataSettingsDto } from './dto/creator-detail.dto.js';
import { TrackedCreatorsSync } from './tracked-creators.sync.js';
import {
  KalodataAvatarStore,
  MAX_AVATAR_BYTES,
} from './kalodata-avatar.store.js';

@Controller('kalodata')
export class KalodataSettingsController {
  constructor(
    private readonly sync: TrackedCreatorsSync,
    private readonly prisma: PrismaService,
    private readonly avatars: KalodataAvatarStore,
  ) {}
  @Get('settings')
  settings() {
    return this.sync.settings();
  }
  @Patch('settings')
  @HttpCode(202)
  @UseGuards(RolesGuard)
  @Roles('admin')
  update(@Body() body: UpdateKalodataSettingsDto) {
    return this.sync.changePeriod(body.date_range, body.revision);
  }
  @Get('sync-runs/:id')
  run(@Param('id', ParseUUIDPipe) id: string) {
    return this.sync.run(id);
  }
  @Put('tracked-creators/:id/avatar')
  @UseGuards(RolesGuard)
  @Roles('admin')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_AVATAR_BYTES + 1, files: 1, fields: 0 },
    }),
  )
  uploadAvatar(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.avatars.save(id, file);
  }

  @Delete('tracked-creators/:id/avatar')
  @HttpCode(204)
  @UseGuards(RolesGuard)
  @Roles('admin')
  removeAvatar(@Param('id', ParseUUIDPipe) id: string) {
    return this.avatars.remove(id);
  }

  @Get('tracked-creators/:id/avatar')
  async avatar(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-none-match') etag: string | undefined,
    @Res() response: Response,
  ) {
    const image = await this.prisma.kalodataAvatar.findUnique({
      where: { creatorId: id },
    });
    if (!image) throw new NotFoundException('Creator avatar not available');
    response.set({
      ETag: image.etag,
      'Cache-Control': 'private, no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Content-Type': image.mimeType,
    });
    if (etag === image.etag) {
      response.status(304).end();
      return;
    }
    response.send(Buffer.from(image.bytes));
  }
}
