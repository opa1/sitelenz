import { v2 as cloudinary } from 'cloudinary';
import type { AppConfigService } from '../config';
import { CloudinaryService } from './cloudinary.service';

jest.mock('cloudinary', () => ({
  v2: { config: jest.fn(), uploader: { upload_stream: jest.fn() } },
}));

describe('CloudinaryService upload folder', () => {
  const uploadStream = cloudinary.uploader
    .upload_stream as unknown as jest.Mock;

  it.each(['sitelenz', 'sitelenz-staging'])(
    'uploads under the configured folder (%s)',
    async (folder) => {
      uploadStream.mockImplementation(
        (_options: unknown, done: (e: null, r: object) => void) => ({
          end: () => done(null, { secure_url: 'url', public_id: 'id' }),
        }),
      );
      const service = new CloudinaryService({
        cloudinaryFolder: folder,
      } as AppConfigService);

      await service.uploadScreenshot(Buffer.from('x'), 'job1', 'desktop');

      expect(uploadStream).toHaveBeenLastCalledWith(
        expect.objectContaining({
          folder: `${folder}/screenshots/job1`,
          public_id: 'job1-desktop',
        }),
        expect.any(Function),
      );
    },
  );
});
