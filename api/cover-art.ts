import type { ApiRequest, ApiResponse } from './_lib/mediaApi.ts';
import { handleCoverArt } from './_lib/mediaApi.ts';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  await handleCoverArt(req, res);
}
